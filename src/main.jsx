// PRIMER import (antes de App → lib/supabase.js): captura sincrónica del hash
// de recovery antes de que el cliente de Supabase lo parsee y lo limpie.
import './lib/recovery-signal'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/plus-jakarta-sans/300.css';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/plus-jakarta-sans/800.css';
import '@fontsource/geist-mono/400.css';
import '@fontsource/geist-mono/500.css';
import './index.css'
import App from './App.jsx'
import { initSentry } from './lib/sentry'

// Init de observabilidad ANTES de montar React, para capturar errores de arranque.
// Si falta el DSN, initSentry() no inicializa y la app sigue normal (no crashea).
// No envolvemos <App /> en Sentry.ErrorBoundary acá — eso se hace en App.jsx si hace falta.
initSentry()

createRoot(document.getElementById('root')).render(
    <App />
)
