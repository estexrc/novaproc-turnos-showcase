// ─────────────────────────────────────────────────────────────────────────────
// recovery-signal — captura SINCRÓNICA y TEMPRANA de la señal de recovery.
//
// POR QUÉ EXISTE: el link de recovery trae el token en el hash de la URL
// (`#...&type=recovery&...`). El cliente de Supabase, al construirse con
// `detectSessionInUrl: true`, parsea y LIMPIA el hash (history.replaceState) y
// emite `PASSWORD_RECOVERY` una sola vez (no se replaya a suscriptores tardíos).
// Por eso leer el hash "tarde" (al montar el componente) o escuchar el evento
// "tarde" (race de montaje) es poco confiable. Solución: leer el hash UNA vez
// en el top-level de este módulo —ANTES de que se construya el cliente supabase—
// y guardar el booleano en memoria.
//
// CONTRATO DE ORDEN: este módulo NO debe importar `supabase` (ni nada que lo
// importe). Debe importarse en `main.jsx` como PRIMER import, antes de `App`
// (que arrastra `lib/supabase.js`), para que esta lectura ocurra antes del
// scrubbing del hash que hace el SDK.
// ─────────────────────────────────────────────────────────────────────────────

let recoveryMode = false;
const listeners = new Set();

const notify = () => listeners.forEach((fn) => fn());

// Lectura sincrónica del hash al momento del import (antes del scrubbing del SDK).
try {
  const hash = typeof window !== 'undefined' ? window.location.hash : '';
  if (hash && hash.includes('type=recovery')) {
    recoveryMode = true;
  }
} catch {
  // Entornos sin `window` (SSR/tests): recoveryMode queda en false.
}

export const getRecoveryMode = () => recoveryMode;

// Refuerzo: lo llama el listener global ante el evento PASSWORD_RECOVERY (si llega).
export const setRecoveryMode = () => {
  if (recoveryMode) return;
  recoveryMode = true;
  notify();
};

// Limpieza: tras set-password exitoso y en signOut, para que no quede pegado.
export const clearRecoveryMode = () => {
  if (!recoveryMode) return;
  recoveryMode = false;
  notify();
};

// Permite que React (AuthContext) refleje en estado los cambios de la señal en
// memoria (necesario para que el clear propague y no quede el guard pegado).
export const subscribeRecoveryMode = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
