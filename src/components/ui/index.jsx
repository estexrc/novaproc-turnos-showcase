import { X, Search, ShieldCheck, Check, ChevronLeft, ChevronRight, Menu, Calendar as CalendarIcon, Clock, AlertTriangle, Inbox } from "lucide-react";
import React, { useState, useMemo, useEffect, useId, useRef, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { cn, formatDateLocal } from "../../lib/utils";
import { cva } from "class-variance-authority";

export function Dialog({ open, onClose, title, children, footer, maxWidth = "max-w-2xl" }) {
 useEffect(() => {
 if (open) {
 document.body.style.overflow = "hidden";
 } else {
 document.body.style.overflow = "";
 }
 return () => { document.body.style.overflow = ""; };
 }, [open]);

 if (!open) return null;
 return (
 <div
 className="fixed inset-0 z-[100] flex items-center justify-center p-4 animate-fade-in"
 onClick={(e) => e.target === e.currentTarget && onClose()}
 >
 {/* Backdrop */}
 <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
 {/* Panel */}
 <div className={cn("relative z-10 w-full bg-white rounded-[2rem] shadow-2xl animate-slide-up overflow-hidden isolate transform translate-z-0 border border-slate-200/60", maxWidth)}>
 {/* Top accent */}
 <div className="h-1.5 w-full bg-gradient-to-r from-sky-500 to-sky-700" />
 <div className="p-8 pb-6">
 {title ? (
 <div className="flex items-center justify-between mb-8">
 <div>
 <h2 className="text-2xl font-bold text-slate-900 tracking-tight">{title}</h2>
 <div className="h-1 w-12 bg-sky-500 rounded-full mt-1" />
 </div>
 <button
 onClick={onClose}
 className="p-2.5 rounded-2xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-all border border-transparent hover:border-slate-200 shadow-sm hover:shadow"
 >
 <X size={20} />
 </button>
 </div>
 ) : (
 <button
 onClick={onClose}
 className="absolute top-6 right-6 z-50 p-2.5 rounded-2xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-all border border-transparent hover:border-slate-200 shadow-sm hover:shadow"
 >
 <X size={20} />
 </button>
 )}
 <div className="space-y-6 max-h-[70vh] overflow-y-auto pr-2 no-scrollbar scroll-smooth">{children}</div>
 </div>
 {footer && <div className="flex gap-4 justify-end bg-slate-50/80 px-8 py-6 border-t border-slate-100 backdrop-blur-sm z-20">{footer}</div>}
 </div>
 </div>
 );
}

export function Sheet({ open, onClose, children, title }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[100] animate-fade-in">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
      {/* Panel */}
      <div className="absolute top-0 right-0 h-full w-[85%] max-w-[320px] bg-white shadow-2xl animate-in slide-in-from-right duration-300 flex flex-col">
        <div className="p-6 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-lg font-black text-slate-900 tracking-tight">{title}</h2>
          <button onClick={onClose} className="p-2 -mr-2 text-slate-400 hover:text-slate-900">
            <X size={24} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-6 no-scrollbar">
          {children}
        </div>
      </div>
    </div>
  );
}

export function FormField({ label, children }) {
 return (
 <div className="space-y-2">
 <label className="block type-label ml-1">{label}</label>
 {children}
 </div>
 );
}

export function Input({ className, ...props }) {
  return (
    <input
      className={cn(
        "flex h-12 w-full rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm text-slate-950 font-medium ring-offset-white file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/20 focus-visible:border-sky-500/50 disabled:cursor-not-allowed disabled:opacity-50 transition-all shadow-sm",
        className
      )}
      {...props}
    />
  );
}

// --- POPOVER PRIMITIVES (Natural Physics System) ---
export function Popover({ children, open: controlledOpen, onOpenChange }) {
 const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
 const open = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;
 const setOpen = onOpenChange !== undefined ? onOpenChange : setUncontrolledOpen;
 const triggerId = useMemo(() => `popover-trigger-${Math.random().toString(36).substr(2, 9)}`, []);

 return (
 <div className="relative w-full" id={triggerId}>
 {React.Children.map(children, child => {
 if (!child) return null;
 if (child.type === PopoverTrigger) {
 return React.cloneElement(child, { setOpen });
 }
 if (child.type === PopoverContent) {
 return open ? React.cloneElement(child, {
 setOpen,
 triggerId,
 matchTriggerWidth: child.props.matchTriggerWidth ?? false
 }) : null;
 }
 return child;
 })}
 </div>
 );
}

export function PopoverTrigger({ children, setOpen, asChild }) {
 const handleClick = (e) => {
 e.preventDefault();
 e.stopPropagation();
 setOpen(prev => !prev);
 };

 if (asChild) {
 return React.cloneElement(children, {
 onClick: (e) => {
 children.props.onClick?.(e);
 handleClick(e);
 }
 });
 }

 return (
 <div onClick={handleClick} className="w-full cursor-pointer">
 {children}
 </div>
 );
}

export function PopoverContent({ children, setOpen, className, align = "start", triggerId, matchTriggerWidth = false }) {
 const [coords, setCoords] = useState(null);
 const dropdownRef = useRef(null);

 const updateCoords = () => {
 const trigger = document.getElementById(triggerId);
 if (!trigger) return;
 const rect = trigger.getBoundingClientRect();
 const estimatedHeight = 364;
 const spaceBelow = window.innerHeight - rect.bottom;
 const spaceAbove = rect.top;
 const openUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
 setCoords({
 openUpward,
 top: rect.bottom + 8,
 bottom: window.innerHeight - rect.top + 8,
 left: rect.left,
 right: window.innerWidth - rect.right,
 width: rect.width
 });
 };

 useEffect(() => {
 updateCoords();
 window.addEventListener("scroll", updateCoords, true);
 window.addEventListener("resize", updateCoords);
 return () => {
 window.removeEventListener("scroll", updateCoords, true);
 window.removeEventListener("resize", updateCoords);
 };
 }, [triggerId]);

 useLayoutEffect(() => {
 const el = dropdownRef.current;
 if (!el || !coords) return;
 const w = el.getBoundingClientRect().width;
 // "end" align anchors to trigger right edge; "start" anchors to trigger left edge
 let left = align === "end"
   ? coords.left + coords.width - w
   : coords.left;
 // clamp: don't overflow right or left of viewport
 if (left + w > window.innerWidth - 8) {
   left = Math.max(8, window.innerWidth - w - 8);
 }
 left = Math.max(8, left);
 el.style.left = `${left}px`;
 }, [coords, align]);

 if (!coords) return createPortal(
 <div className="fixed inset-0 z-[190]" onClick={() => setOpen(false)} />,
 document.body
 );

 return createPortal(
 <>
 <div className="fixed inset-0 z-[190]" onClick={() => setOpen(false)} />
 <div
 ref={dropdownRef}
 className={cn(
 "fixed z-[200] bg-white rounded-2xl border border-slate-100 shadow-2xl animate-in fade-in zoom-in-95 flex flex-col overflow-hidden",
 className
 )}
 style={{
 top: coords.openUpward ? undefined : `${coords.top}px`,
 bottom: coords.openUpward ? `${coords.bottom}px` : undefined,
 left: `${coords.left}px`,
 width: matchTriggerWidth ? `${coords.width}px` : undefined,
 }}
 >
 {typeof children === 'function' ? children({ setOpen }) : children}
 </div>
 </>,
 document.body
 );
}

export function Select({ value, onChange, placeholder, options, children, className, disabled, centered = false }) {
 const [open, setOpen] = useState(false);
 const [search, setSearch] = useState("");
 const triggerId = React.useId().replace(/:/g, "-");

 const finalOptions = useMemo(() => {
 if (options) return options;
 if (!children) return [];
 const flattenChildren = kids => {
 return React.Children.toArray(kids).reduce((acc, child) => {
 if (child.type === React.Fragment) return acc.concat(flattenChildren(child.props.children));
 return acc.concat(child);
 }, []);
 };
 const nodes = flattenChildren(children);
 return nodes
 .filter(c => c && c.props && (c.type === "option" || c.props.value !== undefined))
 .map(c => ({ value: c.props.value, label: c.props.children }));
 }, [options, children]);

 const filteredOptions = finalOptions.filter(o =>
  !search || 
  String(o.label).toLowerCase().includes(search.toLowerCase()) ||
  (o.slug && String(o.slug).toLowerCase().includes(search.toLowerCase()))
 );

 const selected = finalOptions.find(o => String(o.value) === String(value));

 return (
 <div className="relative w-full">
 <button
 id={triggerId}
 type="button"
 disabled={disabled}
 onClick={() => setOpen(!open)}
 className={cn(
 "w-full flex items-center px-4 py-3 rounded-xl border border-slate-300/70 bg-white text-sm font-medium transition-all duration-200 hover:border-slate-400 shadow-sm disabled:opacity-100 disabled:text-slate-900 disabled:cursor-not-allowed",
 centered ? "justify-center gap-2" : "justify-between",
 className
 )}
 >
 <span className={selected ? "text-slate-900" : "text-slate-400"}>
 {selected ? selected.label : placeholder || "Seleccionar..."}
 </span>
 {!centered && <Search size={14} className={cn("text-slate-400 transition-transform", open ? "rotate-0" : "rotate-90")} />}
 </button>

 {open && (
 <PopoverContent
 setOpen={setOpen}
 triggerId={triggerId}
 matchTriggerWidth={true}
 className="max-h-80"
 >
 <div className="flex flex-col bg-white overflow-hidden">
 {!centered && (
 <div className="flex items-center px-3 py-2 border-b border-slate-100 sticky top-0 bg-white z-10">
 <Search size={14} className="text-slate-400 mr-2" />
 <input
 className="flex-1 text-sm bg-transparent border-none outline-none focus:ring-0 p-0"
 placeholder="Buscar..."
 value={search}
 onChange={(e) => setSearch(e.target.value)}
 autoFocus
 onClick={(e) => e.stopPropagation()}
 />
 </div>
 )}
 <div className="py-1 max-h-60 overflow-y-auto no-scrollbar">
 {filteredOptions.length === 0 ? (
 <div className="p-4 text-center text-xs text-slate-400 italic">No se encontraron resultados</div>
 ) : (
 filteredOptions.map((opt) => (
 <button
 key={String(opt.value)}
 type="button"
 className={cn(
 "w-full px-4 py-3 text-sm transition-colors hover:bg-slate-50 border-b border-slate-50 last:border-0",
 centered ? "text-center" : "text-left",
 String(value) === String(opt.value) ? "bg-sky-50 text-sky-700 font-bold" : "text-slate-600"
 )}
 onClick={() => {
 onChange({ target: { value: opt.value, option: opt } });
 setSearch("");
 setOpen(false);
 }}
 >
 {opt.label}
 </button>
 ))
 )}
 </div>
 </div>
 </PopoverContent>
 )}
 </div>
 );
}

export function Textarea({ className, ...props }) {
 return (
 <textarea
 className={cn(
 "w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-800 font-medium",
 "focus:outline-none focus:ring-2 focus:ring-sky-400/30 focus:border-sky-400 focus:bg-white transition-all resize-none",
 "placeholder:text-slate-400",
 className
 )}
 {...props}
 />
 );
}

export const buttonVariants = cva(
 "inline-flex items-center justify-center gap-2 whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
 {
 variants: {
 variant: {
 default: "bg-sky-500 text-white shadow-lg shadow-sky-500/20 hover:bg-sky-600 rounded-xl font-semibold active:scale-95",
 primary: "bg-sky-600 text-white shadow-lg shadow-sky-500/20 hover:bg-sky-700 rounded-xl font-semibold active:scale-95 hover:shadow-sky-500/40",
 secondary: "bg-slate-900 text-white shadow-lg shadow-slate-900/20 hover:bg-slate-800 rounded-xl font-semibold active:scale-95",
 outline: "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:border-slate-300 rounded-xl font-semibold active:scale-95 shadow-sm",
 ghost: "bg-transparent text-slate-500 hover:bg-slate-100 hover:text-slate-900 rounded-xl active:scale-95",
 danger: "bg-rose-500 text-white shadow-lg shadow-rose-500/20 hover:bg-rose-600 rounded-full font-semibold active:scale-95",
 success: "bg-emerald-500 text-white shadow-md shadow-emerald-500/20 hover:bg-emerald-600 rounded-full font-semibold active:scale-95",
 warning: "bg-amber-500 text-white shadow-md shadow-amber-500/20 hover:bg-amber-600 rounded-full font-semibold active:scale-95",
 link: "text-blue-500 underline-offset-4 hover:underline rounded-xl",
 },
 size: {
 default: "h-11 px-6 text-sm",
 sm: "h-8 px-4 text-xs",
 lg: "h-12 px-8 text-base",
 icon: "h-10 w-10",
 },
 },
 defaultVariants: {
 variant: "default",
 size: "default",
 },
 }
);

export const Button = React.forwardRef(({ className, variant, size, loading, ...props }, ref) => {
 return (
 <button
 className={cn(buttonVariants({ variant, size, className }))}
 ref={ref}
 disabled={loading || props.disabled}
 {...props}
 />
 );
});
Button.displayName = "Button";

export function Checkbox({ id, label, checked, onChange, disabled }) {
  return (
    <div className="flex items-center gap-3 cursor-pointer group">
      <div 
        onClick={() => !disabled && onChange(!checked)}
        className={cn(
          "w-6 h-6 rounded-lg border-2 flex items-center justify-center transition-all duration-200 shrink-0",
          checked 
            ? "bg-sky-600 border-sky-600 shadow-lg shadow-sky-600/20" 
            : "border-slate-200 bg-white group-hover:border-slate-300",
          disabled && "opacity-50 cursor-not-allowed"
        )}
      >
        {checked && <Check size={14} className="text-white animate-in zoom-in duration-300" />}
      </div>
      {label && (
        <label 
          htmlFor={id} 
          onClick={() => !disabled && onChange(!checked)}
          className={cn(
            "text-sm font-medium cursor-pointer select-none transition-colors",
            checked ? "text-slate-900" : "text-slate-500",
            disabled && "cursor-not-allowed"
          )}
        >
          {label}
        </label>
      )}
    </div>
  );
}

export function Card({ className, children, ...props }) {
 return (
 <div
 className={cn(
 "bg-white rounded-[2rem] border border-slate-200 shadow-[0_2px_8px_-2px_rgba(0,0,0,0.05)] hover:shadow-[0_12px_24px_-8px_rgba(0,0,0,0.1)] transition-all duration-500",
 className
 )}
 {...props}
 >
 {children}
 </div>
 );
}

export function Badge({ className, children }) {
 return (
 <span className={cn("inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold", className)}>
 {children}
 </span>
 );
}

export function Skeleton({ className }) {
 return <div className={cn("skeleton h-4 w-full", className)} />;
}

// Estado visible y explícito para listas/vistas: distingue "error de carga"
// (variant="error", tono de alerta) de "vacío legítimo" (variant="empty", tono neutro).
// Nunca se gobierna por !data: el caller decide el variant según un estado explícito.
export function StateView({ variant = "empty", icon, title, description, action, className }) {
 const isError = variant === "error";
 const Icon = icon || (isError ? AlertTriangle : Inbox);
 return (
 <div
 className={cn(
 "flex flex-col items-center justify-center text-center px-6 py-12 min-h-[260px] animate-in fade-in zoom-in duration-500",
 className
 )}
 >
 <div
 className={cn(
 "w-20 h-20 rounded-full flex items-center justify-center mb-6",
 isError ? "bg-rose-50" : "bg-slate-50"
 )}
 >
 <Icon className={isError ? "text-rose-400" : "text-slate-300"} size={40} />
 </div>
 {title && <h2 className="text-xl font-bold text-slate-800 mb-2 tracking-tight">{title}</h2>}
 {description && (
 <p className={cn("text-slate-400 text-sm max-w-xs", action && "mb-8")}>{description}</p>
 )}
 {action && (
 <Button variant="outline" onClick={action.onClick}>
 {action.label}
 </Button>
 )}
 </div>
 );
}

export function PhoneInput({ value, onChange, className, ...props }) {
 return (
 <div className="flex items-center gap-0 w-full rounded-xl border border-slate-200 bg-slate-50 overflow-hidden focus-within:ring-2 focus-within:ring-sky-400/30 focus-within:border-sky-400 focus-within:bg-white transition-all">
 <div className="bg-slate-100 px-3 py-2.5 text-xs font-bold text-slate-500 border-r border-slate-200 select-none">
 +54 9
 </div>
 <input
 type="tel"
 className={cn("flex-1 px-4 py-2.5 bg-transparent text-sm text-slate-800 font-medium focus:outline-none", className)}
 value={value}
 onChange={(e) => onChange(e.target.value)}
 {...props}
 />
 </div>
 );
}

export function CommandSearch({ value, onChange, onSelect, placeholder, items, loading }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [coords, setCoords] = useState(null);
  const triggerId = useMemo(() => `command-trigger-${Math.random().toString(36).substr(2, 9)}`, []);

  useEffect(() => {
    if (!open) return;
    const update = () => {
      const trigger = document.getElementById(triggerId);
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      setCoords({ top: rect.bottom + 8, left: rect.left, width: rect.width });
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, triggerId]);

  const handleInputChange = (e) => {
    const val = e.target.value;
    setSearch(val);
    setOpen(true);
    if (onChange) onChange(val);
  };

  return (
    <div className="relative">
      <div className="relative" id={triggerId}>
        <Input
          placeholder={placeholder}
          value={search || (value ? items.find(i => i.id === value)?.label : "")}
          onChange={handleInputChange}
          onFocus={() => setOpen(true)}
        />
        <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
      </div>

      {open && (search || loading) && coords && createPortal(
        <>
          <div className="fixed inset-0 z-[190]" onClick={() => setOpen(false)} />
          <div
            className="fixed z-[200] bg-white rounded-2xl border border-slate-100 shadow-2xl overflow-hidden max-h-60 overflow-y-auto no-scrollbar animate-in fade-in slide-in-from-top-2"
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `${coords.width}px`
            }}
          >
            {loading ? (
              <div className="p-4 text-center text-xs text-slate-400 italic flex items-center justify-center gap-2">
                <div className="w-3 h-3 border-2 border-sky-500 border-t-transparent rounded-full animate-spin" />
                Buscando...
              </div>
            ) : items.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">No se encontraron resultados</div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="w-full text-left px-4 py-3 hover:bg-sky-50 transition-colors border-b border-slate-50 last:border-0 flex items-center justify-between"
                  onClick={() => {
                    onSelect(item);
                    setSearch("");
                    setOpen(false);
                  }}
                >
                  <div>
                    <p className="text-sm font-bold text-slate-800">{item.label}</p>
                    {item.sub && <p className="type-meta">{item.sub}</p>}
                  </div>
                  {item.id === value && <ShieldCheck size={14} className="text-sky-500" />}
                </button>
              ))
            )}
          </div>
        </>,
        document.body
      )}
    </div>
  );
}

// F-AGENDA-CONTROL D7/FAC.5 — maxDate (ISO "YYYY-MM-DD", opcional): tope de
// fecha futura, a diferencia de blockFuture (binario, "hoy"-only). disabledDates
// (array de ISO, opcional): fechas puntuales inhabilitadas (feriados de
// clínica). Ambos son defensa de UX — la barrera real vive server-side
// (trg_appointment_patient_window).
export function DatePicker({ value, onChange, placeholder = "Seleccionar fecha", blockPast = false, blockFuture = false, blockWeekends = false, workingDays = [], maxDate = null, disabledDates = [], disabled, className }) {
 const [viewDate, setViewDate] = useState(value ? new Date(value + "T00:00:00") : new Date());
 const maxDateObj = maxDate ? new Date(maxDate + "T00:00:00") : null;

 const days = useMemo(() => {
 const year = viewDate.getFullYear();
 const month = viewDate.getMonth();
 const firstDay = new Date(year, month, 1).getDay();
 const daysInMonth = new Date(year, month + 1, 0).getDate();
 const offset = firstDay === 0 ? 6 : firstDay - 1;
 const arr = [];
 for (let i = 0; i < offset; i++) arr.push(null);
 for (let i = 1; i <= daysInMonth; i++) arr.push(new Date(year, month, i));
 return arr;
 }, [viewDate]);

 const monthNames = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
 const currentYear = new Date().getFullYear();
 const years = Array.from({ length: 120 }, (_, i) => currentYear - i);

 return (
 <Popover>
 <PopoverTrigger asChild>
 <button
 type="button"
 disabled={disabled}
 className="flex items-center justify-between w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-700 font-medium hover:bg-white hover:border-sky-300 transition-all shadow-sm disabled:opacity-100 disabled:text-slate-900 disabled:cursor-not-allowed disabled:hover:border-slate-200 disabled:hover:bg-slate-50"
 >
 <span className={value ? "text-slate-800" : "text-slate-400"}>
 {value ? new Date(value + "T00:00:00").toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' }) : placeholder}
 </span>
 <CalendarIcon size={16} className="text-slate-400" />
 </button>
 </PopoverTrigger>
 <PopoverContent className="p-5 w-[320px] rounded-[2rem]">
 {({ setOpen }) => (
 <>
 <div className="flex flex-col gap-4 mb-5">
 <div className="flex items-center justify-between px-1">
 <button type="button" onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1))} className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 transition-colors"><ChevronLeft size={18} /></button>
 <div className="flex gap-2 items-center">
 <select
 className={cn(
 "text-sm font-bold text-slate-900 bg-transparent focus:outline-none cursor-pointer hover:text-sky-600 appearance-none text-center",
 disabled && "disabled:text-slate-900 disabled:opacity-100 disabled:cursor-not-allowed"
 )}
 value={viewDate.getMonth()}
 onChange={(e) => setViewDate(new Date(viewDate.getFullYear(), parseInt(e.target.value), 1))}
 disabled={disabled}
 >
 {monthNames.map((m, i) => <option key={m} value={i}>{m}</option>)}
 </select>
 <select
 className={cn(
 "text-sm font-bold text-slate-900 bg-transparent focus:outline-none cursor-pointer hover:text-sky-600 appearance-none text-center",
 disabled && "disabled:text-slate-900 disabled:opacity-100 disabled:cursor-not-allowed"
 )}
 value={viewDate.getFullYear()}
 onChange={(e) => setViewDate(new Date(parseInt(e.target.value), viewDate.getMonth(), 1))}
 disabled={disabled}
 >
 {years.filter(y => !maxDateObj || y <= maxDateObj.getFullYear()).map(y => <option key={y} value={y}>{y}</option>)}
 {!blockFuture && [1, 2, 3, 4, 5]
 .map(v => currentYear + v)
 .filter(y => !maxDateObj || y <= maxDateObj.getFullYear())
 .map(y => <option key={y} value={y}>{y}</option>)}
 </select>
 </div>
 <button type="button" onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1))} className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 transition-colors"><ChevronRight size={18} /></button>
 </div>
 </div>
 <div className="grid grid-cols-7 gap-1 text-center mb-3">
 {["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((d, idx) => (
 <span key={`${d}-${idx}`} className="text-[10px] font-bold text-slate-300 uppercase tracking-widest">{d}</span>
 ))}
 </div>
 <div className="grid grid-cols-7 gap-1.5">
 {days.map((d, i) => {
 if (!d) return <div key={`e-${i}`} />;
 const dayNum = d.getDay();
 const isWeekend = dayNum === 0 || dayNum === 6;
 const isSelected = value === formatDateLocal(d);
 const today = new Date(new Date().setHours(0, 0, 0, 0));
 const disabled = (blockPast && d < today) || (blockFuture && d > today) || (blockWeekends && isWeekend) || (workingDays.length > 0 && !workingDays.includes(dayNum)) || (maxDateObj && d > maxDateObj) || disabledDates.includes(formatDateLocal(d));

 return (
 <button
 key={i}
 type="button"
 disabled={disabled}
 onClick={() => {
 onChange(formatDateLocal(d));
 setOpen(false);
 }}
 className={cn(
 "h-9 w-9 rounded-2xl flex items-center justify-center text-sm font-bold transition-all relative group",
 isSelected ? "bg-sky-600 text-white shadow-lg shadow-sky-600/30 ring-2 ring-sky-600 ring-offset-2" :
 disabled ? "text-slate-200 cursor-not-allowed" : "text-slate-600 hover:bg-sky-50 hover:text-sky-600 active:scale-90"
 )}
 >
 {d.getDate()}
 {d.getTime() === today.getTime() && !isSelected && (
 <div className="absolute bottom-1 w-1 h-1 rounded-full bg-sky-500" />
 )}
 </button>
 );
 })}
 </div>
 </>
 )}
 </PopoverContent>
 </Popover>
 );
}

export function MonthPicker({ value, onChange, placeholder = "Seleccionar mes" }) {
 const [year, setYear] = useState(value ? parseInt(value.split('-')[0]) : new Date().getFullYear());
 const monthNames = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
 const fullMonthNames = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

 const selectedMonth = value ? parseInt(value.split('-')[1]) - 1 : null;
 const selectedYear = value ? parseInt(value.split('-')[0]) : null;

 return (
 <Popover>
 <PopoverTrigger asChild>
 <button
 type="button"
 className="flex items-center justify-between w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-700 font-medium hover:bg-white hover:border-sky-300 transition-all shadow-sm group"
 >
 <span className={value ? "text-slate-800" : "text-slate-400"}>
 {value ? `${fullMonthNames[selectedMonth]} de ${selectedYear}` : placeholder}
 </span>
 <CalendarIcon size={16} className="text-slate-400 group-hover:text-sky-500 transition-colors" />
 </button>
 </PopoverTrigger>
 <PopoverContent className="p-5 w-[300px] rounded-[2rem]">
 {({ setOpen }) => (
 <div className="space-y-5">
 <div className="flex items-center justify-between border-b border-slate-50 pb-4">
 <button
 type="button"
 onClick={(e) => { e.stopPropagation(); setYear(year - 1); }}
 className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 transition-colors"
 >
 <ChevronLeft size={18} />
 </button>
 <span className="text-sm font-bold text-slate-900 tracking-tight">{year}</span>
 <button
 type="button"
 onClick={(e) => { e.stopPropagation(); setYear(year + 1); }}
 className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 transition-colors"
 >
 <ChevronRight size={18} />
 </button>
 </div>
 <div className="grid grid-cols-3 gap-2.5">
 {monthNames.map((m, i) => {
 const isSelected = selectedYear === year && selectedMonth === i;
 return (
 <button
 key={m}
 type="button"
 onClick={() => {
 const mStr = (i + 1).toString().padStart(2, '0');
 onChange({ target: { value: `${year}-${mStr}` } });
 setOpen(false);
 }}
 className={cn(
 "h-11 rounded-2xl flex items-center justify-center text-sm font-bold transition-all",
 isSelected
 ? "bg-sky-600 text-white shadow-lg shadow-sky-600/30 scale-105"
 : "text-slate-600 hover:bg-sky-50 hover:text-sky-600 active:scale-95"
 )}
 >
 {m}
 </button>
 );
 })}
 </div>
 <div className="flex justify-center border-t border-slate-50 pt-4">
 <button
  type="button"
  onClick={() => {
    const now = new Date();
    const mStr = (now.getMonth() + 1).toString().padStart(2, '0');
    setYear(now.getFullYear());
    onChange({ target: { value: `${now.getFullYear()}-${mStr}` } });
    setOpen(false);
  }}
  className="text-xs font-bold text-sky-500 tracking-tight hover:text-sky-600 transition-colors"
 >
 Mes actual
 </button>
 </div>
 </div>
 )}
 </PopoverContent>
 </Popover>
 );
}

export function TimePicker({ value, onChange, placeholder = "00:00", disabled }) {
  const [open, setOpen] = useState(false);
  
  const hours = Array.from({ length: 24 }, (_, i) => i.toString().padStart(2, '0'));
  const minutes = ["00", "05", "10", "15", "20", "25", "30", "35", "40", "45", "50", "55"];
  
  const [currentHour, currentMinute] = value ? value.split(':') : ["09", "00"];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(
            "flex h-12 w-full rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm text-slate-950 font-medium items-center justify-between hover:border-sky-300 transition-all shadow-sm",
            disabled && "opacity-50 cursor-not-allowed"
          )}
        >
          <span className={!value ? "text-slate-400" : ""}>{value || placeholder}</span>
          <Clock size={16} className="text-slate-400" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="p-0 w-[200px] rounded-[2rem] overflow-hidden shadow-2xl border-slate-100">
        {({ setOpen }) => (
          <div className="flex h-[280px]">
            {/* Hours */}
            <div className="flex-1 overflow-y-auto no-scrollbar py-2 border-r border-slate-50">
              <div className="px-3 py-2 text-[10px] font-bold text-slate-300 tracking-widest text-center sticky top-0 bg-white z-10">Hora</div>
              {hours.map(h => (
                <button
                  key={h}
                  type="button"
                  className={cn(
                    "w-full py-2 text-sm font-bold transition-all",
                    currentHour === h ? "bg-sky-600 text-white" : "text-slate-600 hover:bg-sky-50 hover:text-sky-600"
                  )}
                  onClick={() => onChange(`${h}:${currentMinute}`)}
                >
                  {h}
                </button>
              ))}
            </div>
            {/* Minutes */}
            <div className="flex-1 overflow-y-auto no-scrollbar py-2">
              <div className="px-3 py-2 text-[10px] font-bold text-slate-300 tracking-widest text-center sticky top-0 bg-white z-10">Min</div>
              {minutes.map(m => (
                <button
                  key={m}
                  type="button"
                  className={cn(
                    "w-full py-2 text-sm font-bold transition-all",
                    currentMinute === m ? "bg-sky-600 text-white" : "text-slate-600 hover:bg-sky-50 hover:text-sky-600"
                  )}
                  onClick={() => {
                    onChange(`${currentHour}:${m}`);
                    setOpen(false);
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
