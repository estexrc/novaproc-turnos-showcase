import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export const ProtectedRoute = () => {
  const { user, loading, isFetchingProfile } = useAuth();

  if (loading || isFetchingProfile) return (
  <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 gap-4">
    <div className="w-10 h-10 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
    <p className="type-meta animate-pulse">Protegiendo sesión...</p>
  </div>
 );

 if (!user) return <Navigate to="/login" replace />;

 return <Outlet />;
};

export const RoleRoute = ({ allowedRoles, children }) => {
  const { user, profile, loading, isFetchingProfile } = useAuth();

  if (loading || isFetchingProfile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
          <p className="type-meta animate-pulse">Verificando Permisos...</p>
        </div>
      </div>
    );
  }
  
  // Lógica de validación flexible para evitar bucles infinitos en pacientes nuevos:

  // 1. Si el perfil existe y tiene el rol permitido → pasa.
  const hasProfileRole = profile && allowedRoles.includes(profile.role);
  
  // 2. Paciente invitado sin perfil vinculado aún: el metadata de Auth dice PACIENTE
  // pero public.profiles todavía no tiene user_id. Lo dejamos pasar para que
  // VerificationGate haga su trabajo.
  const isTargetingPatientRoute = allowedRoles.includes('PACIENTE');
  const isPatientInMetadata = user?.user_metadata?.role === 'PACIENTE';
  const isNewPatientLegit = isTargetingPatientRoute && isPatientInMetadata;

  // 3. Safety timeout fallback: AuthContext asignó PACIENTE_DESCONOCIDO porque
  // fetchProfile no terminó a tiempo (red lenta, RLS delay, etc).
  // En lugar de redirigir a "/" y causar un loop, lo dejamos pasar hacia rutas
  // de paciente — VerificationGate mostrará el formulario de DNI o reintentará.
  const isUnknownPatientFallback = isTargetingPatientRoute && profile?.role === 'PACIENTE_DESCONOCIDO';

  if (!hasProfileRole && !isNewPatientLegit && !isUnknownPatientFallback) {
    return <Navigate to="/" replace />;
  }

  return children || <Outlet />;
};
