import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import { api, setCsrf } from './api.js'
import { setOperationalTimeZone } from './calendar-date.js'
import { sessionScope, SESSION_CHANGED_EVENT, SESSION_SIGNAL_KEY } from './session-scope.js'
import { applyTenantBranding } from './theme.js'

const AuthContext = createContext(null)

function sameIdentity(a, b) {
  return Boolean(a && b && a.tenant?.id === b.tenant?.id && a.user?.id === b.user?.id && a.csrfToken === b.csrfToken)
}

function notifyOtherTabs(kind) {
  // Only a non-secret invalidation signal, never identity, zone or credentials.
  try {
    localStorage.setItem(SESSION_SIGNAL_KEY, JSON.stringify({ kind, id: globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random() }))
  } catch {
    // Storage can be disabled by browser policy; use a transient channel when
    // available. Do not persist any session identifiers in either mechanism.
    try {
      const channel = new BroadcastChannel(SESSION_SIGNAL_KEY)
      channel.postMessage({ kind })
      channel.close()
    } catch {}
  }
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [sessionEpoch, setSessionEpoch] = useState(0)
  const [loading, setLoading] = useState(true)
  const current = useRef(null)
  const generation = useRef(0)
  const mutation = useRef(false)
  const pendingExternalChange = useRef(false)

  const clearSession = useCallback(() => {
    sessionScope.invalidate()
    current.current = null
    setCsrf(null)
    setOperationalTimeZone(null)
    applyTenantBranding({ theme: 'light' })
    setSession(null)
    setSessionEpoch(sessionScope.capture().epoch)
  }, [])

  const applySession = useCallback((data, readScope) => {
    // Authentication now returns identity and zone in one response. Never
    // combine /auth/me from one cookie with /settings from another.
    const previous = current.current
    if (sameIdentity(previous, data) && readScope && !sessionScope.isSettingsCurrent(readScope)) {
      data = { ...data, tenant: { ...data.tenant, operationalTimeZone: previous.tenant.operationalTimeZone, operationalTimeZoneConfirmed: previous.tenant.operationalTimeZoneConfirmed } }
    }
    if (!sameIdentity(previous, data) && previous) applyTenantBranding({ theme: 'light' })
    const scope = sessionScope.accept(data)
    setCsrf(data.csrfToken)
    const operationalTimeZone = setOperationalTimeZone(data.tenant?.operationalTimeZone)
    const next = { ...data, tenant: { ...data.tenant, operationalTimeZone } }
    current.current = next
    setSession(next)
    setSessionEpoch(scope.epoch)
    return next
  }, [])

  const loadSession = useCallback(async ({ preserveSessionOnTransientError = false } = {}) => {
    if (mutation.current) return current.current
    const request = ++generation.current
    const scope = sessionScope.capture()
    try {
      const data = await api.get('/auth/me')
      if (request !== generation.current) return null
      if (!data?.tenant?.id || !data?.user) {
        clearSession()
        return null
      }
      return applySession(data, scope)
    } catch (error) {
      if (request !== generation.current) return null
      if (preserveSessionOnTransientError && (!error.status || error.status >= 500 || error.status === 429)) throw error
      clearSession()
      return null
    } finally {
      if (request === generation.current) setLoading(false)
    }
  }, [applySession, clearSession])

  const reconcileExternalSession = useCallback(() => {
    ++generation.current
    clearSession()
    setLoading(true)
    if (mutation.current) {
      pendingExternalChange.current = true
      return
    }
    void loadSession()
  }, [clearSession, loadSession])

  useEffect(() => {
    void loadSession()
    const onSignal = kind => {
      if (kind === 'session') reconcileExternalSession()
      if (kind === 'settings' && !mutation.current) void loadSession({ preserveSessionOnTransientError: true }).catch(() => {})
    }
    const onStorage = event => {
      if (event.key !== SESSION_SIGNAL_KEY || !event.newValue) return
      try { onSignal(JSON.parse(event.newValue).kind) } catch {}
    }
    let channel
    try {
      channel = new BroadcastChannel(SESSION_SIGNAL_KEY)
      channel.onmessage = event => onSignal(event.data?.kind)
    } catch {}
    const onFocus = () => {
      if (!mutation.current && current.current) void loadSession({ preserveSessionOnTransientError: true }).catch(() => {})
    }
    const onVisibility = () => { if (document.visibilityState === 'visible') onFocus() }
    window.addEventListener('storage', onStorage)
    window.addEventListener(SESSION_CHANGED_EVENT, reconcileExternalSession)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      ++generation.current
      channel?.close()
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(SESSION_CHANGED_EVENT, reconcileExternalSession)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [loadSession, reconcileExternalSession])

  const finishMutation = async () => {
    mutation.current = false
    if (pendingExternalChange.current) {
      pendingExternalChange.current = false
      return loadSession()
    }
    return current.current
  }

  const login = async ({ rut, email, password, mfaCode }) => {
    if (mutation.current) throw new Error('Hay una operación de sesión en curso.')
    mutation.current = true
    ++generation.current
    try {
      const data = await api.post('/auth/login', { rut, email, password, mfaCode })
      try { sessionStorage.setItem('nexo:login-instance', globalThis.crypto?.randomUUID?.() || String(Date.now())) } catch {}
      if (!pendingExternalChange.current) applySession(data)
      notifyOtherTabs('session')
    } finally {
      await finishMutation()
      setLoading(false)
    }
    if (!current.current) throw new Error('No fue posible verificar la sesión. Inicia sesión nuevamente.')
    return current.current
  }

  const logout = async ({ requireSuccess = false } = {}) => {
    if (mutation.current) return
    mutation.current = true
    ++generation.current
    try {
      try { await api.post('/auth/logout') }
      catch (error) {
        // A 401 confirms there is no server session left to close.
        if (requireSuccess && error.status !== 401) throw error
      }
      try { sessionStorage.removeItem('nexo:login-instance') } catch {}
      clearSession()
      notifyOtherTabs('session')
    } finally {
      await finishMutation()
    }
  }

  const commitOperationalSettings = useCallback((scope, result) => {
    const value = result?.operationalZone?.effective ?? result?.catalogs?.operationalTimeZone
    if (!current.current || !value || !sessionScope.commitSettings(scope, result?.tenantId)) return false
    const operationalTimeZone = setOperationalTimeZone(value)
    const operationalTimeZoneConfirmed = result?.operationalZone?.confirmed ?? current.current.tenant.operationalTimeZoneConfirmed
    const next = { ...current.current, tenant: { ...current.current.tenant, operationalTimeZone, operationalTimeZoneConfirmed } }
    current.current = next
    setSession(next)
    notifyOtherTabs('settings')
    return true
  }, [])

  return (
    <AuthContext.Provider value={{ session, sessionEpoch, loading, login, logout, reload: loadSession, commitOperationalSettings }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
