import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useOperationalCalendar } from '../../src/services/use-operational-calendar.jsx'
import { setOperationalTimeZone } from '../../src/services/calendar-date.js'
function App() {
  const calendar = useOperationalCalendar()
  const [draft,setDraft] = useState('')
  return <main><p data-testid="calendar">{calendar}</p><label>Texto sin guardar <input value={draft} onChange={event=>setDraft(event.target.value)} /></label><button onClick={()=>setOperationalTimeZone('Asia/Tokyo')}>Cambiar zona</button></main>
}
createRoot(document.getElementById('root')).render(<App />)
