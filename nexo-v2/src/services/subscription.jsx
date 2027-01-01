import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { useAuth } from './auth.jsx'
import { sessionScope } from './session-scope.js'
import { errorMessage } from './subscriptions.js'

const SubscriptionContext = createContext({ summary: null, loading: false, error: '', refresh: async () => {}, administration: null, administrationLoading: false, administrationError: '', refreshAdministration: async () => {}, newRequestCount: null })
export function SubscriptionProvider({ children }) {
  const { session, sessionEpoch, loading: authLoading } = useAuth()
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [accessSnapshot, setAccessSnapshot] = useState(null)
  const [administrationLoading, setAdministrationLoading] = useState(true)
  const [administrationError, setAdministrationError] = useState('')
  const [requestNotice, setRequestNotice] = useState(null)
  const summaryGeneration = useRef(0)
  const accessGeneration = useRef(0)
  // Only probe global subscription access for server-identified platform
  // administrators and active delegated operators; never for company users.
  // The protected backend endpoint remains the authority for each request.
  const role = session?.user?.role
  const canReadAdministration = Boolean(session?.user?.id) && !authLoading && (role === 'domian_admin' || session.user.subscriptionAdminEligible === true)
  // Neither cached authority nor a global notice belongs to the next session.
  const accessCurrent = canReadAdministration && accessSnapshot !== null && accessSnapshot.epoch === sessionEpoch && accessSnapshot.role === role
  const administration = accessCurrent ? accessSnapshot.data : null
  const refresh = useCallback(async () => {
    const generation = ++summaryGeneration.current
    setLoading(true)
    try { const data = await api.get('/subscription'); if (generation !== summaryGeneration.current) return null; setSummary(data); setError(''); return data }
    catch (failure) { if (generation === summaryGeneration.current) setError(errorMessage(failure)); return null }
    finally { if (generation === summaryGeneration.current) setLoading(false) }
  }, [session?.user?.id, session?.tenant?.id])
  const refreshAdministration = useCallback(async () => {
    if (!canReadAdministration) {
      accessGeneration.current += 1
      setAccessSnapshot(null)
      setAdministrationError('')
      setAdministrationLoading(false)
      return null
    }
    const scope = sessionScope.capture()
    if (scope.epoch !== sessionEpoch) return null
    const generation = ++accessGeneration.current
    const current = () => generation === accessGeneration.current && sessionScope.isCurrent(scope)
    setAdministrationLoading(true)
    try {
      const data = await api.get('/subscriptions/admin/access')
      if (!current()) return null
      setAccessSnapshot({ epoch: sessionEpoch, role, data })
      setAdministrationError('')
      return data
    } catch (failure) {
      if (current()) {
        setAccessSnapshot({ epoch: sessionEpoch, role, data: null })
        setAdministrationError([401, 403].includes(failure.status) ? '' : errorMessage(failure))
      }
      return null
    } finally { if (current()) setAdministrationLoading(false) }
  }, [sessionEpoch, role, canReadAdministration])
  useEffect(() => { setSummary(null); setError(''); refresh(); return () => { summaryGeneration.current++ } }, [refresh])
  useEffect(() => {
    setAccessSnapshot(null)
    setAdministrationError('')
    if (!canReadAdministration) {
      setAdministrationLoading(false)
      return () => { accessGeneration.current++ }
    }
    refreshAdministration()
    return () => { accessGeneration.current++ }
  }, [refreshAdministration, canReadAdministration])
  useEffect(() => { const update = () => { refresh() }; window.addEventListener('nexo:subscription-changed', update); return () => window.removeEventListener('nexo:subscription-changed', update) }, [refresh])
  const mayReviewRequests = role === 'domian_admin' && administration?.capabilities?.includes('requests.review') === true
  const newRequestCount = mayReviewRequests && requestNotice !== null && requestNotice.epoch === sessionEpoch ? requestNotice.count : null
  useEffect(() => {
    let active = true
    let generation = 0
    setRequestNotice(null)
    if (!mayReviewRequests) return () => { active = false }
    const scope = sessionScope.capture()
    if (scope.epoch !== sessionEpoch) return () => { active = false }
    const update = async () => {
      const request = ++generation
      const current = () => active && request === generation && sessionScope.isCurrent(scope)
      if (!current()) return
      try {
        const result = await api.get('/subscriptions/admin/new-request-count')
        if (current()) setRequestNotice(Number.isSafeInteger(result?.count) && result.count >= 0 ? { epoch: sessionEpoch, count: result.count } : null)
      } catch (error) {
        if (!current()) return
        setRequestNotice(null)
        if ([401, 403].includes(error.status)) void refreshAdministration()
      }
    }
    update()
    const interval = window.setInterval(update, 60_000)
    window.addEventListener('focus', update)
    window.addEventListener('nexo:subscription-changed', update)
    return () => { active = false; window.clearInterval(interval); window.removeEventListener('focus', update); window.removeEventListener('nexo:subscription-changed', update) }
  }, [mayReviewRequests, sessionEpoch, refreshAdministration])
  return <SubscriptionContext.Provider value={{ summary, loading, error, refresh, administration, administrationLoading: administrationLoading || (canReadAdministration && !accessCurrent), administrationError, refreshAdministration, newRequestCount }}>{children}</SubscriptionContext.Provider>
}
export function useSubscription() { return useContext(SubscriptionContext) }
