import { cn } from "../../lib/utils";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  LayoutDashboard, Calendar, CalendarDays, Users,
  Stethoscope, ShieldCheck, Settings, CalendarCheckIcon, LogOut,
  ChevronLeft, ChevronRight, Upload
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useState } from "react";

const NAV_ITEMS = [
  { id: "dashboard", path: "", label: "Dashboard", icon: LayoutDashboard },
  { id: "calendario", path: "calendario", label: "Calendario", icon: Calendar },
  { id: "turnos", path: "turnos", label: "Turnos", icon: CalendarDays },
  { id: "pacientes", path: "pacientes", label: "Pacientes", icon: Users },
  { id: "profesionales", path: "profesionales", label: "Cuerpo médico", icon: Stethoscope },
  { id: "usuarios", path: "usuarios", label: "Gestión Staff", icon: ShieldCheck },
  { id: "ajustes", path: "ajustes", label: "Ajustes", icon: Settings },
];

// Ítems del sidebar exclusivos de superadmin (F14.3b). Sub-rutas de /superadmin/*
// (mismo patrón de nested Route + Wrapper que /admin/*, /owner/*, etc. en App.jsx).
// path: "" → índice (/superadmin, Instituciones); "importar" → wizard de F14.3.
const SUPERADMIN_NAV_ITEMS = [
  { path: "", label: "Panel SuperAdmin", icon: Settings },
  { path: "importar", label: "Importar pacientes", icon: Upload },
];

export function Sidebar({ businessName, collapsed: initialCollapsed = false }) {
  const { profile, logout } = useAuth();
  const navigate = useNavigate();
  const words = (businessName || "NovaProc Turnos").split(" ");
  const first = words[0];
  const rest = words.slice(1).join(" ");
  const location = useLocation();
  const [isCollapsed, setIsCollapsed] = useState(initialCollapsed);

  const handleLogout = async () => {
    try {
      await logout();
      navigate("/login", { replace: true });
    } catch (error) {
      console.error("Logout error:", error);
    }
  };

  const filteredNavItems = NAV_ITEMS.filter(item => {
    if (profile?.role === 'MEDICO') {
      return ["dashboard", "calendario", "turnos", "pacientes", "ajustes"].includes(item.id);
    }
    if (profile?.role === 'RECEPCIONISTA') {
      return ["dashboard", "calendario", "turnos", "pacientes"].includes(item.id);
    }
    if (profile?.role === 'superadmin') {
      return false;
    }
    if (profile?.role === 'OWNER') {
      return ["dashboard", "calendario", "turnos", "pacientes", "usuarios", "ajustes"].includes(item.id);
    }
    if (profile?.role === 'ADMIN') {
      return true;
    }
    return false;
  });

  return (
    <aside className={cn(
      "min-h-screen bg-white border-r border-slate-200 flex flex-col py-6 px-3 sticky top-0 h-screen shrink-0 group/sidebar",
      isCollapsed ? "w-20 items-center" : "w-[220px]"
    )}>
      {/* Toggle Button */}
      <button
        onClick={() => setIsCollapsed(!isCollapsed)}
        className="absolute -right-3 top-8 w-6 h-6 bg-white border border-slate-200 rounded-full flex items-center justify-center text-slate-400 hover:text-sky-500 hover:border-sky-200 shadow-sm z-50 transition-all opacity-0 group-hover/sidebar:opacity-100"
      >
        {isCollapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
      </button>

      {/* Logo */}
      <div className={cn("flex items-center gap-3 px-3 mb-8 w-full", isCollapsed && "px-0 justify-center")}>
        <div className="w-9 h-9 rounded-xl gradient-brand flex items-center justify-center shadow-lg shadow-sky-500/30 shrink-0">
          <CalendarCheckIcon size={18} className="text-white" />
        </div>
        {!isCollapsed && (
          <h1 className="font-bold text-slate-800 text-sm leading-tight break-words whitespace-normal px-2">
            {first}
            {rest && <span className="text-sky-500"> {rest}</span>}
          </h1>
        )}
      </div>

      <nav className="flex flex-col gap-1 flex-1 w-full overflow-y-auto no-scrollbar">
        {profile?.role === 'superadmin' && SUPERADMIN_NAV_ITEMS.map(({ path, label, icon: Icon }) => {
          const href = path === "" ? "/superadmin" : `/superadmin/${path}`;
          const active = location.pathname === href;

          return (
            <Link
              key={href}
              to={href}
              className={cn(
                "flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 text-left w-full",
                isCollapsed && "justify-center px-0",
                active
                  ? "bg-rose-50 text-rose-600 shadow-sm border border-rose-100"
                  : "text-slate-500 hover:bg-rose-50/60 hover:text-rose-600"
              )}
              title={isCollapsed ? label : ""}
            >
              <Icon size={17} className={active ? "text-rose-500" : "text-slate-400"} />
              {!isCollapsed && label}
            </Link>
          );
        })}

        {['ADMIN', 'OWNER', 'MEDICO', 'RECEPCIONISTA'].includes(profile?.role) && filteredNavItems.map(({ id, path, label, icon: Icon }) => {
          const prefix = profile?.role === 'MEDICO' ? '/medico' : profile?.role === 'RECEPCIONISTA' ? '/recepcion' : profile?.role === 'OWNER' ? '/owner' : '/admin';
          const href = path === "" ? prefix : `${prefix}/${path}`;
          const active = location.pathname === href || (path !== "" && location.pathname.startsWith(href));
          const displayLabel = id === "turnos" ? (profile?.role === 'MEDICO' ? "Agenda del Día" : "Turnos") : label;

          return (
            <Link
              key={id}
              to={href}
              className={cn(
                "flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 text-left w-full",
                isCollapsed && "justify-center px-0",
                active
                  ? "bg-sky-600 text-white font-bold shadow-lg shadow-sky-600/20 scale-[1.02]"
                  : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"
              )}
              title={isCollapsed ? displayLabel : ""}
            >
              <Icon size={18} className={cn(active ? "text-white" : "text-slate-400 group-hover:text-slate-600 transition-colors")} />
              {!isCollapsed && displayLabel}
              {!isCollapsed && active && (
                <div className="ml-auto w-1.5 h-1.5 rounded-full bg-white/40 animate-pulse" />
              )}
            </Link>
          );
        })}
      </nav>



      {/* Bottom user & Logout */}
      <div className={cn("mt-auto px-1 flex flex-col gap-2 w-full", isCollapsed && "items-center")}>
        <div className={cn(
          "border border-slate-200 rounded-2xl p-3 flex items-center gap-3 bg-white shadow-sm",
          isCollapsed && "p-1 justify-center"
        )}>
          <div className="w-9 h-9 rounded-xl gradient-brand flex items-center justify-center shadow-md shadow-sky-500/20 shrink-0">
            <span className="text-white text-xs font-bold">
              {profile?.full_name?.substring(0, 2).toUpperCase() || "AD"}
            </span>
          </div>
          {!isCollapsed && (
            <div className="flex-1 min-w-0">
              <p className="text-[12px] font-bold text-slate-950 truncate">{profile?.full_name || "Usuario"}</p>
              <p className="type-meta text-slate-500 truncate">
                {profile?.role === 'MEDICO' ? 'Médico' : profile?.role === 'OWNER' ? 'Propietario/a' : (profile?.role || "Personal")}
              </p>
            </div>
          )}
        </div>

        <button
          onClick={handleLogout}
          className={cn(
            "flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 text-slate-500 hover:bg-rose-50 hover:text-rose-600 group w-full border border-transparent hover:border-rose-100 ring-rose-500/10 active:scale-95 shadow-sm hover:shadow-md",
            isCollapsed && "justify-center px-0"
          )}
          title={isCollapsed ? "Cerrar Sesión" : ""}
        >
          <div className="w-5 h-5 flex items-center justify-center">
            <LogOut size={16} className="text-slate-400 group-hover:text-rose-500 transition-colors" />
          </div>
          {!isCollapsed && <span className="font-semibold">Cerrar Sesión</span>}
        </button>
      </div>
    </aside>
  );
}


