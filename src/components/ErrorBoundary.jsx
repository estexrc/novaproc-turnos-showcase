import { Component } from "react";
import { StateView } from "./ui/index.jsx";

// Boundary de render hecho a mano (componente de CLASE: los hooks no pueden atrapar
// errores de render). Objetivo: que un throw durante el render — incluido un import()
// de React.lazy que rechaza offline — no desmonte el árbol entero y deje la pantalla
// en blanco. En su lugar mostramos un fallback con acción de recarga.
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  // Deriva el estado de error para renderizar el fallback en el próximo render.
  // No recibimos `error` como argumento: no lo usamos y no-unused-vars lo marcaría.
  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    // Sin PHI (regla de datos de salud): solo console.error del error y del stack de
    // componentes (nombres de componentes, no datos clínicos). Nunca console.log.
    // El breadcrumb de consola de Sentry ya redacta cualquier PHI que se colara.
    console.error("[ErrorBoundary]", error, info?.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-8">
          <StateView
            variant="error"
            title="Algo salió mal"
            description="No se pudo cargar esta sección. Recargá la página o reintentá."
            action={{ label: "Recargar", onClick: () => window.location.reload() }}
          />
        </div>
      );
    }
    return this.props.children;
  }
}
