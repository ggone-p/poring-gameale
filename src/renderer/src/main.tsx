import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { SimulatorApp, installWebSimulatorBridge } from './SimulatorApp'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import './styles.css'
import './stitch-background.css'

const isBrowserSim = typeof window !== 'undefined' && !window.assetUploader
if (isBrowserSim) {
  installWebSimulatorBridge()
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isBrowserSim ? <SimulatorApp /> : <App />}
  </React.StrictMode>
)
