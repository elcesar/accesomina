import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { useAuth } from './auth.jsx'
import { errorMessage } from './subscriptions.js'

const SubscriptionContext = createContext({ summary: null, loading: false, error: '', refresh: async () => {}, administration: null, administrationLoading: false, administrationError: '', refreshAdministration: async () => {}, newRequestCount: null })
export function SubscriptionProvider({ children }) {
  const { session, loading: authLoading } = useAuth()
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [administration, setAdministration] = useState(null)
  const [administrationLoading, setAdministrationLoading] = useState(true)
  const [administrationError, setAdministrationError] = useState('')
  const [newRequestCount, setNewRequestCount] = useState(null)
  const summaryGeneration = useRef(0)
  const accessGeneration = useRef(0)
  // Only probe global subscription access for server-identified platform
  // administrators and active delegated operators; never for company users.
  // The protected backend endpoint remains the authority for each request.
  const canReadAdministration = Boolean(session?.user?.id) && !authLoading && (session.user.role === 'domian_admin' || session.user.subscriptionAdminEligible === true)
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
      setAdministration(null)
      setAdministrationError('')
      setAdministrationLoading(false)
      return null
    }
    const generation = ++accessGeneration.current
    setAdministrationLoading(true)
    try { const data = await api.get('/subscriptions/admin/access'); if (generation !== accessGeneration.current) return null; setAdministration(data); setAdministrationError(''); return data }
    catch (failure) { if (generation === accessGeneration.current) { setAdministration(null); setAdministrationError([401, 403].includes(failure.status) ? '' : errorMessage(failure)) } return null }
    finally { if (generation === accessGeneration.current) setAdministrationLoading(false) }
  }, [session?.user?.id, session?.tenant?.id, canReadAdministration])
  useEffect(() => { setSummary(null); setError(''); refresh(); return () => { summaryGeneration.current++ } }, [refresh])
  useEffect(() => {
    setAdministration(null)
    setAdministrationError('')
    if (!canReadAdministration) {
      setAdministrationLoading(false)
      return () => { accessGeneration.current++ }
    }
    refreshAdministration()
    return () => { accessGeneration.current++ }
  }, [refreshAdministration, canReadAdministration])
  useEffect(() => { const update = () => { refresh() }; window.addEventListener('nexo:subscription-changed', update); return () => window.removeEventListener('nexo:subscription-changed', update) }, [refresh])
  const mayReviewRequests = administration?.capabilities?.includes('requests.review') === true
  useEffect(() => {
    let active = true
    let generation = 0
    setNewRequestCount(null)
    if (!mayReviewRequests) return () => { active = false }
    const update = async () => {
      const current = ++generation
      try {
        const result = await api.get('/subscriptions/admin/new-request-count')
        if (active && current === generation) setNewRequestCount(Number.isSafeInteger(result.count) && result.count >= 0 ? result.count : null)
      } catch { if (active && current === generation) setNewRequestCount(null) }
    }
    update()
    const interval = window.setInterval(update, 60_000)
    window.addEventListener('focus', update)
    window.addEventListener('nexo:subscription-changed', update)
    return () => { active = false; window.clearInterval(interval); window.removeEventListener('focus', update); window.removeEventListener('nexo:subscription-changed', update) }
  }, [mayReviewRequests, session?.user?.id, session?.tenant?.id])
  return <SubscriptionContext.Provider value={{ summary, loading, error, refresh, administration, administrationLoading, administrationError, refreshAdministration, newRequestCount }}>{children}</SubscriptionContext.Provider>
}
export function useSubscription() { return useContext(SubscriptionContext) }
