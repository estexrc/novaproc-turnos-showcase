import { useEffect, useRef, useImperativeHandle, forwardRef } from 'react';

// Widget reutilizable de Cloudflare Turnstile (render explícito).
// - Carga el script una sola vez (memoizado a nivel módulo).
// - StrictMode-safe: guard contra doble-render + cleanup en unmount.
// - Token de UN SOLO USO: el padre llama ref.current.reset() tras cada submit.
// - Site key desde import.meta.env.VITE_TURNSTILE_SITE_KEY.
//
// Mientras el captcha esté OFF en Supabase Auth, el token que emite es inofensivo
// (Supabase lo ignora). La test site key '1x00000000000000000000AA' siempre pasa.

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptPromise = null;

function loadTurnstileScript() {
  if (typeof window !== 'undefined' && window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => { scriptPromise = null; reject(new Error('No se pudo cargar Turnstile')); };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export const TurnstileWidget = forwardRef(function TurnstileWidget({ onToken, className }, ref) {
  const containerRef = useRef(null);
  const widgetIdRef = useRef(null);
  // onToken en ref: evita re-render del widget y stale closures en los callbacks.
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY;

  // reset(): refresca el token (que es de un solo uso) tras cada intento.
  useImperativeHandle(ref, () => ({
    reset: () => {
      if (widgetIdRef.current !== null && window.turnstile) {
        try { window.turnstile.reset(widgetIdRef.current); } catch { /* noop */ }
      }
      onTokenRef.current?.('');
    },
  }), []);

  useEffect(() => {
    let cancelled = false;

    if (!siteKey) {
      console.warn('[Turnstile] VITE_TURNSTILE_SITE_KEY no está seteada; el widget no se renderiza.');
      return;
    }

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        // Guard StrictMode / doble invocación: no renderizar dos veces.
        if (widgetIdRef.current !== null) return;
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          callback: (token) => onTokenRef.current?.(token),
          'expired-callback': () => onTokenRef.current?.(''),
          'error-callback': () => onTokenRef.current?.(''),
        });
      })
      .catch((e) => console.error('[Turnstile]', e?.message));

    return () => {
      cancelled = true;
      if (widgetIdRef.current !== null && window.turnstile) {
        try { window.turnstile.remove(widgetIdRef.current); } catch { /* noop */ }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  return <div ref={containerRef} className={className} />;
});
