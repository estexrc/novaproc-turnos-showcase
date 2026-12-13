import { cn, SPECIALTY_COLORS, SPECIALTY_AVATAR_COLORS } from "../../lib/utils";
import { Pencil, Ban, UserCheck, Clock, Calendar } from "lucide-react";

const DAY_LABELS = {
 Lun: "L", Mar: "M", Mie: "X", Jue: "J", Vie: "V", Sab: "S", Dom: "D",
};

export function ProfessionalCard({ profesional, index, onEdit, onDisable, onEnable, canDisableUsers, onSchedule }) {
 const { id, nombre, apellido, especialidad, dias = [], horarioInicio, horarioFin, sisaVerifiedAt, matriculaEmisor, matriculaProvincia, matriculaEstado } = profesional;
 const fullName = `${nombre} ${apellido}`;
 const initials = `${nombre?.[0] || ""}${apellido?.[0] || ""}`.toUpperCase();
 const avatarGradient = SPECIALTY_AVATAR_COLORS[especialidad] || "from-sky-400 to-sky-600";
 const specialtyBadge = SPECIALTY_COLORS[especialidad] || "bg-slate-50 text-slate-600 border-slate-200";

 return (
 <div className="group relative bg-white rounded-2xl border border-slate-100 shadow-sm hover:shadow-xl transition-all duration-500 overflow-hidden flex flex-col">
 {/* Top gradient bar */}
 <div className={`h-1.5 w-full bg-gradient-to-r ${avatarGradient}`} />

 {/* Card body */}
 <div className="p-6 flex flex-col gap-5 flex-1">
 {/* Header */}
 <div className="flex items-start justify-between">
 <div className="flex items-center gap-4">
 {/* Avatar with pulsing ring */}
 <div className="relative">
 {profesional.avatar_url ? (
 <img src={profesional.avatar_url} alt={fullName} className={`w-14 h-14 rounded-2xl object-cover bg-white shadow-lg border border-slate-100 z-10 relative`} onError={(e) => { e.target.onerror = null; e.target.style.display = 'none'; }} />
 ) : (
 <div className={`w-14 h-14 rounded-2xl bg-gradient-to-br ${avatarGradient} flex items-center justify-center shadow-lg relative z-10`}>
 <span className="text-white font-bold text-lg tracking-wide">{initials}</span>
 </div>
 )}
 {/* Availability ping */}
 <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 z-20">
 <span className="animate-ping2 absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
 <span className="relative inline-flex rounded-full h-4 w-4 bg-emerald-500 border-2 border-white"></span>
 </span>
 </div>
 {/* Name + Specialty + SISA */}
 <div className="space-y-1.5">
 <h3 className="font-bold text-slate-800 text-base leading-tight">{fullName}</h3>
 <span className={cn("inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border", specialtyBadge)}>
 {especialidad}
 </span>
 {sisaVerifiedAt ? (
   <span className="flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full w-fit whitespace-nowrap">
     ✔ Verificado en REFEPS
   </span>
 ) : (matriculaEmisor || matriculaProvincia || matriculaEstado) ? (
   <span className="flex items-center gap-1 text-xs font-medium text-slate-500 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded-full w-fit whitespace-nowrap">
     Sin verificar
   </span>
 ) : (
   <span className="flex items-center gap-1 text-xs font-medium text-amber-600 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full w-fit whitespace-nowrap">
     Datos de matrícula incompletos
   </span>
 )}
 {profesional.deactivated_at && (
   <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-slate-100 text-slate-500 border border-slate-200">
     Deshabilitado
   </span>
 )}
 </div>
 </div>
 {/* Actions */}
 <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
 {onSchedule && (
 <button
 onClick={() => onSchedule(index)}
 className="p-2 rounded-xl text-slate-400 hover:text-emerald-500 hover:bg-emerald-50 transition-colors"
 title="Configurar Agenda"
 >
 <Calendar size={14} />
 </button>
 )}
 <button
 onClick={() => onEdit(index)}
 className="p-2 rounded-xl text-slate-400 hover:text-sky-500 hover:bg-sky-50 transition-colors"
 title="Editar"
 >
 <Pencil size={14} />
 </button>
 {canDisableUsers && (
 profesional.deactivated_at ? (
 <button onClick={() => onEnable(index)}
 className="p-2 rounded-xl text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
 title="Reactivar profesional">
 <UserCheck size={14} />
 </button>
 ) : (
 <button onClick={() => onDisable(index)}
 className="p-2 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors"
 title="Deshabilitar profesional">
 <Ban size={14} />
 </button>
 )
 )}
 </div>
 </div>

 {/* Info rows */}
 <div className="space-y-3 text-sm">
 <div className="flex items-center justify-between">
 <div className="flex items-center gap-2 text-slate-400">
 <Clock size={13} />
 <span>Horario</span>
 </div>
 <span className="font-semibold text-slate-700 bg-slate-50 px-2.5 py-1 rounded-lg text-xs">
 {horarioInicio} - {horarioFin}
 </span>
 </div>
 </div>

 {/* Days */}
 <div className="pt-4 border-t border-slate-50">
 <div className="flex items-center gap-1.5 mb-2">
 <Calendar size={11} className="text-slate-400" />
 <span className="text-xs text-slate-400 font-medium uppercase tracking-wider">Días de atención</span>
 </div>
 <div className="flex gap-1.5 flex-wrap">
 {["Lun", "Mar", "Mie", "Jue", "Vie"].map((d) => {
 const active = dias.includes(d);
 return (
 <span
 key={d}
 className={cn(
 "w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center transition-all",
 active
 ? `bg-gradient-to-br ${avatarGradient} text-white shadow-sm`
 : "bg-slate-50 text-slate-300"
 )}
 >
 {DAY_LABELS[d]}
 </span>
 );
 })}
 </div>
 </div>
 </div>
 </div>
 );
}
