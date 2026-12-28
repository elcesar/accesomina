import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AuthProvider, useAuth } from '../../src/services/auth.jsx'
import { api } from '../../src/services/api.js'
import { sessionScope } from '../../src/services/session-scope.js'
import { useOperationalCalendar } from '../../src/services/use-operational-calendar.jsx'

function TenantView() {
  const { session, commitOperationalSettings } = useAuth()
  const calendar = useOperationalCalendar()
  const [draft, setDraft] = useState('')
  const [result, setResult] = useState('')
  const save = async () => {
    const scope = sessionScope.capture()
    try {
      const reply = await api.put('/settings', { catalogs: { operationalTimeZone: 'Asia/Tokyo' } }, { feedback: false })
      if (sessionScope.isSettingsCurrent(scope) && commitOperationalSettings(scope, reply)) setResult('Guardado')
    } catch (error) {
      if (sessionScope.isCurrent(scope)) setResult(error.code || 'Error')
    }
  }
  const read = async () => {
    try { const data = await api.get('/state'); setResult(data.tenantId) }
    catch (error) { setResult(error.code || 'Error') }
  }
  return <section><p data-testid="identity">{session.tenant.id}</p><p data-testid="calendar">{calendar}</p>
    <label>Borrador<input value={draft} onChange={e => setDraft(e.target.value)}/></label>
    <button onClick={save}>Guardar zona</button><button onClick={read}>Leer estado</button>
    <p data-testid="result">{result}</p></section>
}

function Harness() {
  const { session, sessionEpoch, loading, login, logout, reload } = useAuth()
  const [error, setError] = useState('')
  const [completed, setCompleted] = useState(0)
  const run = task => { setError(''); void task().catch(e => setError(e.code || e.message)).finally(() => setCompleted(n => n + 1)) }
  return <main>
    <button onClick={() => run(() => reload({ preserveSessionOnTransientError: true }))}>Revalidar sesión</button>
    <button onClick={() => run(() => login({ rut: 'B', email: 'qa@example.test', password: 'fictional' }))}>Ingresar B</button>
    <button onClick={() => run(() => logout())}>Cerrar sesión</button>
    <p data-testid="error">{error}</p><p data-testid="completed">{completed}</p>
    {loading ? <p>Cargando sesión</p> : session ? <TenantView key={sessionEpoch}/> : <p>Sin sesión</p>}
  </main>
}
createRoot(document.getElementById('root')).render(<AuthProvider><Harness/></AuthProvider>)
