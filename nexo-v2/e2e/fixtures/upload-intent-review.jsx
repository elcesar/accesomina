import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import UploadIntentReview from '../../src/components/admin/UploadIntentReview.jsx'
import '../../src/styles/tokens.css'
import '../../src/styles/base.css'
import '../../src/styles/components.css'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

function Fixture() {
  const [tenantId, setTenantId] = useState(A)
  const [enabled, setEnabled] = useState(true)
  return <main>
    <button onClick={() => setTenantId(A)}>Empresa QA A</button>
    <button onClick={() => setTenantId(B)}>Empresa QA B</button>
    <button onClick={() => setEnabled(current => !current)}>Cambiar acceso</button>
    <UploadIntentReview tenantId={tenantId} enabled={enabled} />
  </main>
}

createRoot(document.getElementById('root')).render(<Fixture />)
