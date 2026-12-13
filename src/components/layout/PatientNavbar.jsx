import { useState, useRef, useEffect } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../../context/AuthContext.jsx";
import { Button, Sheet } from "../ui/index.jsx";
import { LogOut, CalendarPlus, User, LayoutDashboard, KeyRound, ChevronDown, ShieldCheck, Menu } from "lucide-react";
import { LegalDialog } from "../LegalDialog";

export function PatientNavbar() {
  const { profile, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const dropdownRef = useRef(null);

  // Cerrar dropdown al hacer click afuera
  useEffect(() => {
    function handleClickOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleLogout = async () => {
    setDropdownOpen(false);
    await logout();
    navigate("/login");
  };

  const navItems = [
    { label: "Mis Turnos", href: "/paciente/dashboard", icon: LayoutDashboard },
    { label: "Mi Ficha", href: "/paciente/perfil", icon: User },
    { label: "Reservar Turno", href: "/paciente/inicio", icon: CalendarPlus },
  ];

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-50 shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        {/* Left: Logo */}
        <Link to="/paciente/dashboard" className="flex items-center gap-2.5 group">
          <div className="w-9 h-9 rounded-xl gradient-brand flex items-center justify-center shadow-lg shadow-sky-500/20 group-hover:scale-105 transition-transform">
            <span className="text-white font-bold text-lg">P</span>
          </div>
          <div className="hidden sm:block">
            <h1 className="font-bold text-slate-800 leading-tight tracking-tighter text-sm uppercase">Portal Salud</h1>
            <p className="type-meta">Centro Premium</p>
          </div>
        </Link>

        {/* Center: Navigation (Desktop) */}
        <nav className="hidden md:flex items-center gap-1 bg-slate-50 p-1 rounded-2xl border border-slate-100">
          {navItems.map((item) => {
            const active = location.pathname === item.href;
            return (
              <Link key={item.href} to={item.href}>
                <Button
                  variant={active ? "primary" : "ghost"}
                  className={`h-9 px-4 text-xs font-bold gap-2 transition-all rounded-xl ${active ? 'shadow-md' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  <item.icon size={16} />
                  {item.label}
                </Button>
              </Link>
            );
          })}
        </nav>

        {/* Mobile: Toggle */}
        <div className="flex md:hidden">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setLegalOpen(false) || setDropdownOpen(false) || setMobileMenuOpen(true)}
            className="text-slate-500"
          >
            <Menu size={24} />
          </Button>
        </div>

        {/* Right: Profile dropdown */}
        <div className="relative flex items-center pl-4 border-l border-slate-100 ml-4" ref={dropdownRef}>
          {/* Nombre + NHC */}
          <div className="hidden lg:block text-right mr-3">
            <p className="text-xs font-bold text-slate-700 leading-none">{profile?.full_name?.split(" ")[0] || "Paciente"}</p>
            <p className="type-meta mt-1">{profile?.nhc || "H.C. —"}</p>
          </div>

          {/* Avatar button — abre dropdown */}
          <button
            onClick={() => setDropdownOpen((prev) => !prev)}
            className="flex items-center gap-1.5 group focus:outline-none"
            aria-label="Menú de perfil"
          >
            <div className="w-9 h-9 rounded-full bg-slate-100 border-2 border-slate-200 group-hover:border-sky-300 flex items-center justify-center overflow-hidden shrink-0 transition-all">
              {profile?.avatar_url ? (
                <img src={profile.avatar_url} alt="Profile" className="w-full h-full object-cover" />
              ) : (
                <User size={18} className="text-slate-400" />
              )}
            </div>
            <ChevronDown
              size={14}
              className={`text-slate-400 transition-transform duration-200 ${dropdownOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {/* Dropdown */}
          {dropdownOpen && (
            <div className="absolute right-0 top-full mt-2 w-52 bg-white rounded-2xl shadow-xl border border-slate-100 py-2 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
              {/* Header del dropdown */}
              <div className="px-4 py-3 border-b border-slate-50">
                <p className="text-xs font-bold text-slate-800 truncate">{profile?.full_name || "Paciente"}</p>
                <p className="type-meta truncate mt-0.5">{profile?.email || ""}</p>
              </div>

              {/* Opciones */}
              <div className="py-1">
                <Link
                  to="/paciente/seguridad"
                  onClick={() => setDropdownOpen(false)}
                  className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 hover:text-sky-600 transition-colors"
                >
                  <KeyRound size={15} className="text-slate-400" />
                  Cambiar contraseña
                </Link>
                <button
                  onClick={() => {
                    setDropdownOpen(false);
                    setLegalOpen(true);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 hover:text-sky-600 transition-colors"
                >
                  <ShieldCheck size={15} className="text-slate-400" />
                  Términos y Privacidad
                </button>
              </div>

              {/* Cerrar sesión */}
              <div className="border-t border-slate-50 pt-1 mt-1">
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-rose-500 hover:bg-rose-50 transition-colors"
                >
                  <LogOut size={15} />
                  Cerrar sesión
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      
      {/* Mobile Menu Sheet */}
      <Sheet 
        open={mobileMenuOpen} 
        onClose={() => setMobileMenuOpen(false)} 
        title="Menú Principal"
      >
        <div className="space-y-6">
          <div className="bg-slate-50 rounded-[24px] p-4 border border-slate-100 mb-2">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-sky-500 shadow-sm overflow-hidden font-bold">
                {profile?.avatar_url ? <img src={profile.avatar_url} className="w-full h-full object-cover" /> : profile?.full_name?.charAt(0)}
              </div>
              <div>
                <p className="text-sm font-bold text-slate-800">{profile?.full_name || "Paciente"}</p>
                <p className="type-meta">{profile?.nhc || "H.C. —"}</p>
              </div>
            </div>
          </div>

          <div className="space-y-1">
            {navItems.map((item) => {
              const active = location.pathname === item.href;
              return (
                <Link 
                  key={item.href} 
                  to={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`flex items-center gap-3 p-4 rounded-2xl font-bold text-sm transition-all ${
                    active ? 'bg-sky-600 text-white shadow-xl shadow-sky-500/20' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <item.icon size={20} />
                  {item.label}
                </Link>
              );
            })}
          </div>

          <div className="pt-6 border-t border-slate-100 flex flex-col gap-2">
             <button
              onClick={() => {
                setMobileMenuOpen(false);
                setLegalOpen(true);
              }}
              className="flex items-center gap-3 p-4 rounded-2xl font-bold text-sm text-slate-600 hover:bg-slate-50"
            >
              <ShieldCheck size={20} className="text-slate-400" />
              Términos y Privacidad
            </button>
            <button
              onClick={handleLogout}
              className="flex items-center gap-3 p-4 rounded-2xl font-bold text-sm text-rose-500 hover:bg-rose-50"
            >
              <LogOut size={20} />
              Cerrar sesión
            </button>
          </div>
        </div>
      </Sheet>

      <LegalDialog open={legalOpen} onClose={() => setLegalOpen(false)} />
    </header>
  );
}
