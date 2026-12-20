import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import ComingSoon from './pages/ComingSoon'
import { AuthProvider } from './lib/AuthContext'
import { CityProvider } from './lib/CityContext'
import { LanguageProvider } from './lib/LanguageContext'
import { SignInProvider } from './lib/SignInContext'
import { initAnalytics } from './lib/analytics'
import { initErrorReporting } from './lib/errorReporting'
import { isComingSoonHost } from './lib/comingSoon'
import BetaGate, { pendingInvite } from './components/BetaGate'
import { rememberVisitSource } from './lib/betaApi'

initAnalytics()
initErrorReporting()
// Before any page tidies the link: where this visit came from (for the waitlist).
rememberVisitSource()

// Production shows only the holding page; ?coming-soon previews it anywhere else.
const showComingSoon =
  isComingSoonHost(window.location.hostname) || new URLSearchParams(window.location.search).has('coming-soon')

const fullApp = (
  <BrowserRouter>
    <LanguageProvider>
      <AuthProvider>
        <SignInProvider>
          <CityProvider>
            <App />
          </CityProvider>
        </SignInProvider>
      </AuthProvider>
    </LanguageProvider>
  </BrowserRouter>
)
const comingSoon = (inviteProblem: string | null = null) => (
  <LanguageProvider>
    <ComingSoon inviteProblem={inviteProblem} />
  </LanguageProvider>
)
// A beta invite (M7) lets an invited device past the holding page; see BetaGate.
const invite = showComingSoon ? pendingInvite() : null

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {!showComingSoon ? fullApp : invite ? <BetaGate code={invite} app={fullApp} comingSoon={comingSoon} /> : comingSoon()}
  </StrictMode>,
)
