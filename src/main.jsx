import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { AppProvider } from './contexts'
import App from './App.jsx'
import './index.css'
import './styles/assistant.css'
import './styles/profile.css'
import './styles/tokens.css'
import './styles/titanium-theme.css'
import './styles/matches.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="*" element={
          <AppProvider>
            <App />
          </AppProvider>
        } />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>
)
