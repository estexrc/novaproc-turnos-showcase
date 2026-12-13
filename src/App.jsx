import { useState, useEffect, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import ErrorBoundary from './components/ErrorBoundary';
import { ProtectedRoute, RoleRoute } from './components/RoleRoute';
import { Login, Register, ForgotPassword, ResetPassword } from './views/Auth';
import { Sidebar } from './components/layout/Sidebar';
import { Toaster } from './components/ui/Toaster';
import { Dashboard } from './views/Dashboard';
import { PatientLayout } from './components/layout/PatientLayout';
import { VerificationGate } from './components/VerificationGate';
import { PasswordUpdateGate } from './components/PasswordUpdateGate';
import { TermsModal } from './components/TermsModal';

// Vistas pesadas / por-ruta → code-split con React.lazy (se cargan al navegar, no en el bundle inicial).
// Login/Register/Auth y Dashboard quedan estáticas: son el first paint y no deben mostrar skeleton.
const Profesionales = lazy(() => import('./views/Profesionales').then(m => ({ default: m.Profesionales })));
const Usuarios = lazy(() => import('./views/Usuarios').then(m => ({ default: m.Usuarios })));
const Pacientes = lazy(() => import('./views/Pacientes').then(m => ({ default: m.Pacientes })));
const Calendario = lazy(() => import('./views/Calendario').then(m => ({ default: m.Calendario })));
const Turnos = lazy(() => import('./views/Turnos').then(m => ({ default: m.Turnos })));
const Ajustes = lazy(() => import('./views/Ajustes').then(m => ({ default: m.Ajustes })));
const Reservar = lazy(() => import('./views/Reservar').then(m => ({ default: m.Reservar })));
const PortalPacientes = lazy(() => import('./views/PortalPacientes').then(m => ({ default: m.PortalPacientes })));
const DashboardPaciente = lazy(() => import('./views/DashboardPaciente').then(m => ({ default: m.DashboardPaciente })));
const HistoriaClinica = lazy(() => import('./views/HistoriaClinica').then(m => ({ default: m.HistoriaClinica })));
const SuperAdmin = lazy(() => import('./views/SuperAdmin'));
const ImportPatientsWizard = lazy(() => import('./components/superadmin/ImportPatientsWizard.jsx'));
const LegalPage = lazy(() => import('./views/LegalPage'));

// Fallback de Suspense para rutas lazy (mismo spinner que HomeLoader, pantalla completa).
function RouteFallback() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 gap-4">
      <div className="w-12 h-12 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
      <p className="text-sm font-bold text-slate-500 tracking-tight">Cargando módulo...</p>
    </div>
  );
}
// Placeholder for Role Dashboards
function MedicoDashboardWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar businessName="NovaProc Turnos" />
      <main className="flex-1 p-8"><Dashboard /></main>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <ErrorBoundary>
        <Suspense fallback={<RouteFallback />}>
        <Routes>
          {/* Public Routes */}
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/legal/terminos" element={<LegalPage doc="terminos" />} />
          <Route path="/legal/privacidad" element={<LegalPage doc="privacidad" />} />
          <Route path="/legal/aviso-paciente" element={<LegalPage doc="aviso-paciente" />} />
          <Route path="/legal/cookies" element={<LegalPage doc="cookies" />} />
          <Route path="/unauthorized" element={<div className="p-20 text-center"><h1>403 - No autorizado</h1><Link to="/">Volver</Link></div>} />
          {/* Protected Area */}
          <Route element={<ProtectedRoute />}>

            {/* Redirect root based on role */}
            <Route path="/" element={<HomeLoader />} />

            {/* Common but role-restricted views */}
            <Route path="/admin/*" element={<RoleRoute allowedRoles={['ADMIN']} />}>
              <Route index element={<DashboardWrapper />} />
              <Route path="calendario" element={<CalendarioWrapper />} />
              <Route path="turnos" element={<TurnosWrapper />} />
              <Route path="profesionales" element={<ProfesionalesWrapper />} />
              <Route path="usuarios" element={<UsuariosWrapper />} />
              <Route path="pacientes" element={<PacientesWrapper />} />
              <Route path="ajustes" element={<AjustesWrapper />} />
            </Route>

            <Route path="/owner/*" element={<RoleRoute allowedRoles={['OWNER']} />}>
              <Route index element={<OwnerDashboardWrapper />} />
              <Route path="calendario" element={<CalendarioWrapper />} />
              <Route path="turnos" element={<TurnosWrapper />} />
              <Route path="usuarios" element={<UsuariosWrapper />} />
              <Route path="pacientes" element={<PacientesWrapper />} />
              <Route path="ajustes" element={<AjustesWrapper />} />
              <Route path="hcd/:patientId" element={<HistoriaClinica />} />
            </Route>

            <Route path="/medico/*" element={<RoleRoute allowedRoles={['MEDICO']} />}>
              <Route index element={<MedicoDashboardWrapper />} />
              <Route path="inicio" element={<Navigate to="/medico" replace />} />
              <Route path="hcd/:patientId" element={<HistoriaClinica />} />
              <Route path="calendario" element={<CalendarioWrapper />} />
              <Route path="turnos" element={<TurnosWrapper />} />
              <Route path="pacientes" element={<PacientesWrapper />} />
              <Route path="ajustes" element={<AjustesWrapper />} />
            </Route>

            <Route path="/recepcion/*" element={<RoleRoute allowedRoles={['RECEPCIONISTA']} />}>
              <Route index element={<RecepcionDashboardWrapper />} />
              <Route path="inicio" element={<Navigate to="/recepcion" replace />} />
              <Route path="calendario" element={<CalendarioWrapper />} />
              <Route path="turnos" element={<TurnosWrapper />} />
              <Route path="pacientes" element={<PacientesWrapper />} />
            </Route>

            <Route path="/paciente/*" element={<RoleRoute allowedRoles={['PACIENTE']} />}>
              <Route element={<PasswordUpdateGate><VerificationGate><PatientLayout /></VerificationGate></PasswordUpdateGate>}>
                <Route path="dashboard" element={<DashboardPaciente view="turnos" />} />
                <Route path="perfil" element={<DashboardPaciente view="perfil" />} />
                <Route path="seguridad" element={<DashboardPaciente view="seguridad" />} />
                <Route path="inicio" element={<PortalPacientes />} />
                <Route path="reservar/:doctor_id" element={<Reservar />} />
                <Route path="reservar" element={<Navigate to="/paciente/inicio" replace />} />
                <Route index element={<Navigate to="dashboard" replace />} />
              </Route>
            </Route>

            {/* F14.3b: sub-rutas de superadmin, mismo patrón de nested Route + Wrapper que
                /admin/*, /owner/*, etc. — index = Instituciones (SuperAdmin.jsx tal cual),
                "importar" = wizard de F14.3 (entry point movido del toggle interno al sidebar). */}
            <Route path="/superadmin/*" element={<RoleRoute allowedRoles={['superadmin']} />}>
              <Route index element={<SuperAdminWrapper />} />
              <Route path="importar" element={<SuperAdminImportWrapper />} />
            </Route>

          </Route>

          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
        </ErrorBoundary>
        <TermsModal />
        <Toaster />
      </BrowserRouter>
    </AuthProvider>
  );
}

// Component to handle initial redirect based on profile role
function HomeLoader() {
  const { user, profile, loading, logout: authLogout, recoveryMode } = useAuth();
  const [timeoutTriggered, setTimeoutTriggered] = useState(false);

  useEffect(() => {
    let timer;
    if (user && !profile && !loading && user?.user_metadata?.role !== 'PACIENTE') {
      timer = setTimeout(() => setTimeoutTriggered(true), 7000);
    } else {
      setTimeoutTriggered(false);
    }
    return () => clearTimeout(timer);
  }, [user, profile, loading]);

  // Recovery en curso: el token aterrizó en la raíz (en vez de /reset-password).
  // Lo encauzamos a la pantalla de set-password ANTES de cualquier redirect por
  // rol, para no consumir el recovery en el panel.
  if (recoveryMode) return <Navigate to="/reset-password" replace />;

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 gap-4">
        <div className="w-12 h-12 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
        <div className="text-center animate-pulse">
          <p className="text-lg font-bold text-slate-800 tracking-tight">Cargando NovaProc Turnos</p>
          <p className="text-xs text-slate-400 font-medium tracking-widest uppercase mt-1">Sincronizando portal médico...</p>
        </div>
      </div>
    );
  }

  if (timeoutTriggered) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 p-8 text-center space-y-6">
        <div className="w-16 h-16 bg-rose-50 rounded-2xl flex items-center justify-center text-rose-500 shadow-sm border border-rose-100">
          <svg className="w-8 h-8 animate-pulse" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        </div>
        <div className="max-w-xs">
          <h3 className="text-lg font-bold text-slate-800 tracking-tight">Período de gracia excedido</h3>
          <p className="text-sm text-slate-500 mt-2">No pudimos sincronizar tu perfil médico. ¿Quizás es tu primer ingreso?</p>
        </div>
        <div className="flex flex-col gap-2 w-full max-w-[200px]">
          <button
            onClick={() => window.location.reload()}
            className="w-full py-2.5 bg-sky-500 text-white font-bold rounded-xl shadow-lg hover:bg-sky-600 transition-all text-sm"
          >
            Reintentar
          </button>
          <button
            onClick={() => authLogout()}
            className="w-full py-2.5 text-slate-500 font-semibold hover:bg-slate-100 rounded-xl transition-all text-xs"
          >
            Ir a Login
          </button>
        </div>
      </div>
    );
  }

  if (profile?.role === 'superadmin') return <Navigate to="/superadmin" replace />;
  if (profile?.role === 'ADMIN') return <Navigate to="/admin" replace />;
  if (profile?.role === 'OWNER') return <Navigate to="/owner" replace />;
  if (profile?.role === 'MEDICO') return <Navigate to="/medico" replace />;
  if (profile?.role === 'RECEPCIONISTA') return <Navigate to="/recepcion" replace />;

  if (profile?.role === 'PACIENTE' || user?.user_metadata?.role === 'PACIENTE') {
    return <Navigate to="/paciente/dashboard" replace />;
  }

  if (!loading && !user) return <Navigate to="/login" replace />;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 gap-4">
      <div className="w-12 h-12 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
      <p className="text-sm font-bold text-slate-500 tracking-tight">Últimos ajustes de sesión...</p>
    </div>
  );
}

// Wrappers de layout (Sidebar + main)
function DashboardWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar currentView="dashboard" businessName="NovaProc Turnos" />
      <main className="flex-1 p-8"><Dashboard /></main>
    </div>
  );
}

function CalendarioWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar currentView="calendario" businessName="NovaProc Turnos" />
      <main className="flex-1 p-8"><Calendario /></main>
    </div>
  );
}

function TurnosWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar currentView="turnos" businessName="NovaProc Turnos" />
      <main className="flex-1 p-8"><Turnos /></main>
    </div>
  );
}

function ProfesionalesWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar businessName="NovaProc Turnos" />
      <main className="flex-1 p-8"><Profesionales /></main>
    </div>
  );
}

function UsuariosWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar businessName="NovaProc Turnos" />
      <main className="flex-1 p-8"><Usuarios /></main>
    </div>
  );
}

function PacientesWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar currentView="pacientes" businessName="NovaProc Turnos" />
      <main className="flex-1 p-8"><Pacientes /></main>
    </div>
  );
}

function AjustesWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar currentView="ajustes" businessName="NovaProc Turnos" />
      <main className="flex-1 p-8 overflow-y-auto"><Ajustes /></main>
    </div>
  );
}

function RecepcionDashboardWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar currentView="dashboard" businessName="NovaProc Turnos" />
      <main className="flex-1 p-8"><Dashboard /></main>
    </div>
  );
}

function OwnerDashboardWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar currentView="dashboard" businessName="NovaProc Turnos" />
      <main className="flex-1 p-8"><Dashboard /></main>
    </div>
  );
}

function SuperAdminWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar businessName="NovaProc Central" />
      <main className="flex-1 overflow-y-auto"><SuperAdmin /></main>
    </div>
  );
}

function SuperAdminImportWrapper() {
  return (
    <div className="flex min-h-screen bg-slate-100">
      <Sidebar businessName="NovaProc Central" />
      <main className="flex-1 overflow-y-auto"><ImportPatientsWizard /></main>
    </div>
  );
}
