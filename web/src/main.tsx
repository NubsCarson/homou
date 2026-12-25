import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app'
import { oneEach } from './lib/one-click'
import './index.css'

// Before React hears of it.
document.addEventListener('click', oneEach, true)
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
