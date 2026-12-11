import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import ComingSoon from './pages/ComingSoon'
import { AuthProvider } from './lib/AuthContext'
import { CityProvider } from './lib/CityContext'
import { LanguageProvider } from './lib/LanguageContext'
import { initAnalytics } from './lib/analytics'
import { isComingSoonHost } from './lib/comingSoon'

initAnalytics()

// Production shows only the holding page; ?coming-soon previews it anywhere else.
const showComingSoon =
  isComingSoonHost(window.location.hostname) || new URLSearchParams(window.location.search).has('coming-soon')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {showComingSoon ? (
      <LanguageProvider>
        <ComingSoon />
      </LanguageProvider>
    ) : (
      <BrowserRouter>
        <LanguageProvider>
          <AuthProvider>
            <CityProvider>
              <App />
            </CityProvider>
          </AuthProvider>
        </LanguageProvider>
      </BrowserRouter>
    )}
  </StrictMode>,
)
