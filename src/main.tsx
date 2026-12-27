import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import './marketIntelligence/marketIntelligence.css'
import App from './App.tsx'

// After a new release the old page files are gone; reload once to get the new ones.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'ri.reloaded-for-new-release'
  if (window.sessionStorage.getItem(key)) return
  window.sessionStorage.setItem(key, '1')
  event.preventDefault()
  window.location.reload()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
