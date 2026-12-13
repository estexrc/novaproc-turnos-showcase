// Contrato: una entry por especialidad (string EXACTO, con tilde donde
// corresponda), lazy import — una clínica sin el vertical no descarga el
// código del vertical. getVerticalTab(specialty) resuelve la especialidad de
// un doctor a su componente de pestaña vertical, o null si esa especialidad
// no tiene vertical registrado (o todavía no se cableó ninguno).
import { lazy } from 'react';

export const VERTICAL_REGISTRY = {
    'Nutrición': lazy(() => import('./nutricion/TabNutricion.jsx').then((m) => ({ default: m.TabNutricion }))),
};

export function getVerticalTab(specialty) {
    return VERTICAL_REGISTRY[specialty] ?? null;
}
