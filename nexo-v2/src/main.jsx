import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './styles/tokens.css'
import './styles/base.css'
import './styles/theme.css'
import './styles/components.css'
import './styles/component-standards.css'
import './styles/layout/shared-layout.css'
import './styles/page-header.css'
import './index.css'
import './styles/control-targets.css'
import './styles/private-table-readability.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
