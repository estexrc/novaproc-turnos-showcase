import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase.js";
import { Card, Button, Select, StateView } from "../components/ui/index.jsx";
import { Search, Calendar, ChevronRight } from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";

export function PortalPacientes() {
 const [doctors, setDoctors] = useState([]);
 const [loading, setLoading] = useState(true);
 const [error, setError] = useState(false);
 const [searchTerm, setSearchTerm] = useState("");
 const [selectedSpecialty, setSelectedSpecialty] = useState("");
 const { profile } = useAuth();

 useEffect(() => {
 fetchDoctors();
 }, []);

 const fetchDoctors = async () => {
 try {
 setLoading(true);
 setError(false);
 const { data, error } = await supabase
 .from('profiles')
 .select(`
 id,
 full_name,
 avatar_url,
 doctors!doctors_id_fkey(
 id,
 specialty,
 doctor_health_insurances(
 health_insurance:health_insurances(id, name)
 )
 )
 `)
 .in('role', ['MEDICO', 'OWNER'])
 .eq('clinic_id', profile.clinic_id);

 if (error) throw error;

 const doctorsList = (data || [])
 .filter(p => p.doctors != null)
 .map(p => ({
 ...p.doctors,
 profiles: {
 full_name: p.full_name,
 avatar_url: p.avatar_url,
 id: p.id
 },
 coberturas: (p.doctors.doctor_health_insurances || [])
 .map(dhi => dhi.health_insurance)
 .filter(Boolean)
 .sort((a, b) => a.name.localeCompare(b.name, 'es'))
 }));

 setDoctors(doctorsList);
 } catch (err) {
 console.error("Error al obtener cartilla médica:", err);
 setError(true);
 } finally {
 setLoading(false);
 }
 };

 const filteredDoctors = doctors.filter(doc => {
 const term = searchTerm.toLowerCase();
 const fullName = doc.profiles?.full_name?.toLowerCase() || "";
 const spec = doc.specialty?.toLowerCase() || "";
 
 const matchesName = fullName.includes(term) || spec.includes(term);
 const matchesSpec = !selectedSpecialty || selectedSpecialty === "all" || spec === selectedSpecialty.toLowerCase();

 return matchesName && matchesSpec;
 });

 const uniqueSpecialties = [...new Set(doctors.map(d => d.specialty).filter(Boolean))];

 return (
 <div className="space-y-12">
 {/* Hero Header */}
 <div className="max-w-4xl">
 <h2 className="text-xl font-bold text-slate-800 tracking-tight mb-2">¿Con quién te gustaría atenderte hoy?</h2>
 <p className="text-neutral-400 text-xs font-medium max-w-2xl mb-8 leading-relaxed italic">Reserva tu turno de manera rápida, elige al profesional y el horario que mejor se adapte a ti.</p>
 
 <div className="flex flex-col md:flex-row gap-3 items-stretch max-w-4xl">
 <div className="relative flex-1 bg-white border border-slate-200 rounded-xl shadow-sm focus-within:ring-2 focus-within:ring-slate-100 focus-within:border-slate-300 transition-all overflow-hidden group h-11">
 <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-400 transition-colors">
 <Search size={16} />
 </div>
 <input 
 type="text"
 placeholder="Buscar por nombre o especialidad..."
 value={searchTerm}
 onChange={(e) => setSearchTerm(e.target.value)}
 className="w-full h-full pl-11 pr-4 bg-transparent outline-none text-slate-700 font-semibold placeholder:text-neutral-400 placeholder:text-sm"
 />
 </div>
 <div className="md:w-64">
 <Select 
 placeholder="Todas las Especialidades"
 value={selectedSpecialty}
 onChange={(e) => setSelectedSpecialty(e.target.value)}
 options={[
 { value: "all", label: "Todas las Especialidades" },
 ...uniqueSpecialties.map(spec => ({ value: spec, label: spec }))
 ]}
 className="h-11 rounded-xl text-xs font-semibold bg-white border-slate-200 focus:ring-slate-100 focus:border-slate-300"
 />
 </div>
 </div>
 </div>

 {/* Doctor Grid */}
 {loading ? (
 <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
 {[...Array(4)].map((_, i) => (
 <Card key={i} className="p-6 h-[240px] animate-pulse flex flex-col justify-between">
 <div className="flex gap-4">
 <div className="w-16 h-16 rounded-2xl bg-slate-200"></div>
 <div className="flex-1 space-y-2 mt-2">
 <div className="h-5 bg-slate-200 rounded w-3/4"></div>
 <div className="h-4 bg-slate-200 rounded w-1/2"></div>
 </div>
 </div>
 <div className="h-10 bg-slate-200 rounded-xl w-full"></div>
 </Card>
 ))}
 </div>
 ) : error ? (
 <StateView
 variant="error"
 title="No pudimos cargar la cartilla"
 description="No pudimos cargar la cartilla médica. Reintentá."
 action={{ label: "Reintentar", onClick: fetchDoctors }}
 />
 ) : filteredDoctors.length === 0 ? (
 <div className="text-center py-20">
 <Calendar size={48} className="mx-auto text-slate-300 mb-4" />
 <h3 className="text-xl font-bold text-slate-700">No encontramos profesionales</h3>
 <p className="text-slate-500 mt-2">Prueba buscando otra especialidad o nombre.</p>
 </div>
 ) : (
 <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
 {filteredDoctors.map((doc) => {
 const fullName = doc.profiles?.full_name || "Desconocido";
 const initials = fullName.substring(0,2).toUpperCase();
 
 return (
 <Card key={doc.id} className="p-6 flex flex-col hover:shadow-xl hover:-translate-y-1 transition-all duration-300 border border-slate-100 group">
 <div className="flex items-start gap-4 mb-5">
 {doc.profiles?.avatar_url ? (
 <img src={doc.profiles.avatar_url} alt={fullName} className="w-16 h-16 rounded-2xl object-cover shadow-sm bg-white shrink-0" />
 ) : (
 <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-slate-100 to-slate-200 text-slate-600 flex items-center justify-center font-bold text-xl shadow-sm shrink-0">
 {initials}
 </div>
 )}
 <div className="flex-1 mt-1 min-w-0">
 <h3 className="font-bold text-slate-800 text-lg leading-tight group-hover:text-emerald-600 transition-colors truncate">{fullName}</h3>
 <p className="text-emerald-600 font-semibold text-sm mt-1 truncate">{doc.specialty}</p>
 {doc.coberturas.length > 0 && (
 <div className="flex flex-wrap gap-1.5 mt-2">
 {doc.coberturas.slice(0, 3).map((cobertura) => (
 <span key={cobertura.id} className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border bg-slate-50 text-slate-600 border-slate-200">
 {cobertura.name}
 </span>
 ))}
 {doc.coberturas.length > 3 && (
 <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border bg-slate-50 text-slate-400 border-slate-200">
 +{doc.coberturas.length - 3} más
 </span>
 )}
 </div>
 )}
 </div>
 </div>
 
 <div className="mt-auto pt-4 border-t border-slate-50">
 <Link to={`/paciente/reservar/${doc.id}`}>
 <Button variant="primary" className="w-full justify-between pl-4 pr-3 h-11 transition-all">
 <span>Agendar Turno</span>
 <div className="w-7 h-7 rounded-lg bg-white/20 flex items-center justify-center">
 <ChevronRight size={16} className="text-white" />
 </div>
 </Button>
 </Link>
 </div>
 </Card>
 );
 })}
 </div>
 )}
 </div>
 );
}
