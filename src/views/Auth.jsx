import { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useNavigate, Link, Navigate, useSearchParams } from 'react-router-dom';
import { Card, Button, Input, FormField, Checkbox, DatePicker } from '../components/ui';
import { TurnstileWidget } from '../components/ui/TurnstileWidget';
import { toast } from '../components/ui/Toaster';
import { LogIn, UserPlus, Mail, User, Eye, EyeOff, KeyRound, ArrowLeft, ShieldCheck, Building2, Fingerprint, MailCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { getRecoveryMode, clearRecoveryMode } from '../lib/recovery-signal';
import { registerSchema, passwordChangeSchema } from '../schemas';

function LegalFooterNote() {
  return (
    <p className="type-meta text-center mt-6 max-w-md">
      Al usar NovaProc Turnos aceptás nuestros{' '}
      <Link to="/legal/terminos" className="text-slate-500 font-semibold hover:text-slate-700 hover:underline transition-colors">
        términos y condiciones
      </Link>{' '}
      y nuestra{' '}
      <Link to="/legal/privacidad" className="text-slate-500 font-semibold hover:text-slate-700 hover:underline transition-colors">
        política de privacidad
      </Link>.
    </p>
  );
}

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const turnstileRef = useRef(null);
  const { login, user, loading } = useAuth();
  const navigate = useNavigate();

  if (loading) return <div className="min-h-screen flex items-center justify-center p-20 text-slate-500 font-bold">Cargando...</div>;
  if (user) return <Navigate to="/" replace />;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!captchaToken) {
      toast('Completá la verificación de seguridad', 'error');
      return;
    }
    setIsLoading(true);
    try {
      await login(email, password, captchaToken);
      toast('¡Bienvenido de nuevo!', 'success', { duration: 2000 });
      navigate('/');
    } catch (error) {
      // No exponer el .message crudo de GoTrue (inglés) al usuario. Mapear los
      // casos comunes a español y preservar el error de negocio ya localizado
      // (cuenta deshabilitada, que login() lanza en español).
      console.error(error);
      const raw = error?.message || '';
      let mensaje;
      if (raw.startsWith('Tu cuenta fue deshabilitada')) {
        mensaje = raw;
      } else if (/invalid login credentials/i.test(raw)) {
        mensaje = 'Email o contraseña incorrectos.';
      } else if (/email not confirmed/i.test(raw)) {
        mensaje = 'Tenés que confirmar tu email antes de ingresar. Revisá tu casilla (y el spam).';
      } else {
        mensaje = 'No pudimos iniciar sesión. Revisá los datos e intentá de nuevo.';
      }
      toast(mensaje, 'error');
    } finally {
      setIsLoading(false);
      // El token es de un solo uso: refrescarlo tras cada intento.
      turnstileRef.current?.reset();
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 p-6">
      <Card className="max-w-md w-full p-8 space-y-6 glass shadow-2xl">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 gradient-brand rounded-2xl flex items-center justify-center mx-auto shadow-lg">
            <LogIn className="text-white" size={24} />
          </div>
          <h2 className="text-2xl font-bold text-slate-800">NovaProc Turnos</h2>
          <p className="text-sm text-slate-500 font-medium">Accede a tu panel médico boutique</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <FormField label="Correo Electrónico">
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
              <Input
                className="pl-10"
                type="email"
                placeholder="admin@ejemplo.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          </FormField>
          <FormField label="Contraseña">
            <div className="relative">
              <Input
                className="pl-4 pr-10"
                type={showPassword ? "text" : "password"}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </FormField>

          {/* Forgot password link */}
          <div className="flex justify-end -mt-2">
            <Link
              to="/forgot-password"
              className="text-xs text-sky-500 font-semibold hover:text-sky-700 hover:underline transition-colors"
            >
              ¿Olvidaste tu contraseña?
            </Link>
          </div>

          <TurnstileWidget ref={turnstileRef} onToken={setCaptchaToken} className="flex justify-center" />

          <Button variant="primary" className="w-full" type="submit" disabled={isLoading || !captchaToken}>
            {isLoading ? 'Cargando...' : 'Iniciar Sesión'}
          </Button>
        </form>

        <div className="text-center">
          <p className="text-sm text-slate-500">
            ¿No tienes cuenta?{' '}
            <Link to="/register" className="text-sky-600 font-bold hover:underline">Regístrate</Link>
          </p>
        </div>
      </Card>
      <LegalFooterNote />
    </div>
  );
}

export function Register() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [dni, setDni] = useState('');
  const [fechaNac, setFechaNac] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [sent, setSent] = useState(false); // pantalla "confirmá tu email"
  const [captchaToken, setCaptchaToken] = useState('');
  const turnstileRef = useRef(null);
  // Reenvío de confirmación (#33): captcha propio (fresco) + cooldown anti-spam.
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendToken, setResendToken] = useState('');
  const resendTurnstileRef = useRef(null);
  const { register, user, loading } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Leer clinic_id del query param ?c= (link compartido por la clínica)
  const clinicId = searchParams.get('c');
  const hasClinic = clinicId && clinicId !== 'null';

  // Cooldown anti-spam del reenvío de confirmación (#33): tick de 1s hasta 0.
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const id = setTimeout(() => setResendCooldown((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [resendCooldown]);

  if (loading) return <div className="min-h-screen flex items-center justify-center p-20 text-slate-500 font-bold">Cargando...</div>;
  if (user) return <Navigate to="/" replace />;

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Validación estructural ANTES de cualquier llamada a signUp (patrón AJ3).
    // Si falta algo, se aborta acá: nunca se crea el auth user (evita usuarios
    // huérfanos sin profile cuando el RPC no podría completar el alta).
    const parsed = registerSchema.safeParse({
      full_name: fullName,
      dni,
      email,
      password,
      fecha_nac: fechaNac,
      accepted_terms: acceptedTerms,
    });
    if (!parsed.success) {
      toast(parsed.error.issues[0].message, 'error');
      return;
    }
    // captchaToken: guard imperativo aparte (token de Turnstile, no un campo
    // de negocio del schema).
    if (!captchaToken) {
      toast('Completá la verificación de seguridad', 'error');
      return;
    }

    setIsLoading(true);
    try {
      const res = await register(
        email, password, fullName,
        hasClinic ? clinicId : null,
        dni, fechaNac, acceptedTerms, captchaToken
      );

      if (res?.ok) {
        if (res.session) {
          // Confirmación OFF: ya quedó asociado y con sesión → ingresar.
          toast('¡Registro exitoso! Bienvenido', 'success', { duration: 2000 });
          navigate('/');
        } else {
          // Confirmación ON (o email ya registrado, anti-enumeración): pantalla neutra.
          setSent(true);
        }
        return;
      }

      // Errores reales (no "registro exitoso" mudo)
      if (res?.error === 'clinica_invalida') {
        toast('El link de la clínica no es válido o está inactivo. Pedí un link nuevo al consultorio.', 'error');
      } else {
        // rpc_failed | request_invalida | inesperado
        toast('No pudimos completar tu registro. Probá de nuevo en unos minutos.', 'error');
      }
    } catch (error) {
      // No exponer el .message crudo de GoTrue (inglés) al usuario.
      console.error(error);
      toast('No pudimos completar el registro. Revisá los datos e intentá de nuevo.', 'error');
    } finally {
      setIsLoading(false);
      // El token es de un solo uso: refrescarlo tras cada intento.
      turnstileRef.current?.reset();
    }
  };

  // Reenvío del email de confirmación (#33). auth.resend requiere captchaToken
  // porque el captcha de Auth está ON (global), igual que signUp/login. El token
  // del alta ya se consumió, así que se usa uno fresco del widget de esta pantalla.
  const handleResend = async () => {
    if (resending || resendCooldown > 0) return;
    if (!resendToken) {
      toast('Completá la verificación de seguridad', 'error');
      return;
    }
    setResending(true);
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email,
        options: { captchaToken: resendToken },
      });
      if (error) throw error;
      toast('Te reenviamos el email de confirmación.', 'success');
      setResendCooldown(45); // ventana anti-spam
    } catch (error) {
      // No exponer el .message crudo de GoTrue (inglés) al usuario (coherente con #39).
      console.error(error);
      toast('No pudimos reenviar el email de confirmación. Esperá un momento e intentá de nuevo.', 'error');
    } finally {
      setResending(false);
      // Token de un solo uso: refrescarlo para el próximo intento.
      resendTurnstileRef.current?.reset();
    }
  };

  // ── Pantalla "confirmá tu email" (espeja el estado `sent` de ForgotPassword) ──
  if (sent) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 p-6">
        <Card className="max-w-md w-full p-8 space-y-6 glass shadow-2xl">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 bg-emerald-500 rounded-2xl flex items-center justify-center mx-auto shadow-lg">
              <MailCheck className="text-white" size={24} />
            </div>
            <h2 className="text-2xl font-bold text-slate-800">Confirmá tu email</h2>
          </div>
          <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-5 text-center space-y-2">
            <p className="text-sm font-bold text-emerald-700">¡Casi listo!</p>
            <p className="text-xs text-emerald-600/80">
              Te enviamos un mail a <span className="font-semibold">{email}</span> para confirmar tu cuenta.
              Revisá tu casilla (y la carpeta de spam) y seguí el link.
            </p>
          </div>

          {/* Reenvío de confirmación (#33): captcha fresco + cooldown anti-spam */}
          <div className="space-y-3">
            <p className="type-meta text-center">
              ¿No te llegó? Revisá la carpeta de spam o reenvialo.
            </p>
            <TurnstileWidget ref={resendTurnstileRef} onToken={setResendToken} className="flex justify-center" />
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={handleResend}
              disabled={resending || resendCooldown > 0 || !resendToken}
            >
              {resending
                ? 'Reenviando...'
                : resendCooldown > 0
                  ? `Reenviá de nuevo en ${resendCooldown}s`
                  : 'Reenviar email de confirmación'}
            </Button>
          </div>

          <div className="text-center">
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 font-semibold hover:text-slate-600 transition-colors"
            >
              <ArrowLeft size={13} /> Volver al inicio de sesión
            </Link>
          </div>
        </Card>
        <LegalFooterNote />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 p-6">
      <Card className="max-w-md w-full p-8 space-y-6 glass shadow-2xl">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 bg-emerald-500 rounded-2xl flex items-center justify-center mx-auto shadow-lg">
            <UserPlus className="text-white" size={24} />
          </div>
          <h2 className="text-2xl font-bold text-slate-800">Crea tu Cuenta</h2>
          <p className="text-sm text-slate-500 font-medium">
            {hasClinic ? 'Te vas a registrar como paciente del consultorio' : 'Únete a la nueva era de gestión médica'}
          </p>
        </div>

        {/* Banner informativo cuando viene desde link de la clínica */}
        {hasClinic && (
          <div className="flex items-center gap-3 p-3 bg-emerald-50 rounded-xl border border-emerald-100">
            <Building2 size={16} className="text-emerald-600 shrink-0" />
            <p className="text-xs font-semibold text-emerald-700">
              Tu cuenta quedará vinculada automáticamente al consultorio que te compartió este link.
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <FormField label="Nombre Completo">
            <div className="relative">
              <User className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
              <Input
                className="pl-10"
                placeholder="Juan Pérez"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>
          </FormField>
          <FormField label="DNI">
            <div className="relative">
              <Fingerprint className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
              <Input
                className="pl-10"
                type="text"
                inputMode="numeric"
                placeholder="Sin puntos, ej: 30123456"
                value={dni}
                onChange={(e) => setDni(e.target.value.replace(/\D/g, ''))}
                maxLength={8}
                required
              />
            </div>
          </FormField>
          <FormField label="Fecha de Nacimiento">
            <DatePicker value={fechaNac} onChange={setFechaNac} blockFuture={true} />
          </FormField>
          <FormField label="Correo Electrónico">
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
              <Input
                className="pl-10"
                type="email"
                placeholder="paciente@ejemplo.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          </FormField>
          <FormField label="Contraseña">
            <div className="relative">
              <Input
                className="pl-4 pr-10"
                type={showPassword ? "text" : "password"}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </FormField>

          <div className="pt-1">
            <Checkbox
              id="accept-terms"
              checked={acceptedTerms}
              onChange={setAcceptedTerms}
              label={
                <>
                  Acepto los{' '}
                  <Link
                    to="/legal/terminos"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="text-sky-600 hover:underline"
                  >
                    términos y condiciones
                  </Link>{' '}
                  y el{' '}
                  <Link
                    to="/legal/aviso-paciente"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="text-sky-600 hover:underline"
                  >
                    tratamiento de mis datos de salud
                  </Link>
                </>
              }
            />
          </div>

          <TurnstileWidget ref={turnstileRef} onToken={setCaptchaToken} className="flex justify-center" />

          <Button variant="primary" className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 border-emerald-500" type="submit" disabled={isLoading}>
            {isLoading ? 'Cargando...' : 'Crear Cuenta'}
          </Button>
        </form>

        <div className="text-center">
          <p className="text-sm text-slate-500">
            ¿Ya tienes cuenta?{' '}
            <Link to="/login" className="text-emerald-600 font-bold hover:underline">Inicia sesión</Link>
          </p>
        </div>
      </Card>
      <LegalFooterNote />
    </div>
  );
}

// ─── Forgot Password ──────────────────────────────────────────────────────────
export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const turnstileRef = useRef(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!captchaToken) {
      toast('Completá la verificación de seguridad', 'error');
      return;
    }
    setIsLoading(true);
    try {
      // El token va en el payload; la Edge Function lo verifica con Cloudflare
      // (siteverify) antes de mandar el mail. Camino público (sin sesión).
      const { error } = await supabase.functions.invoke('send-recovery-email', {
        body: { email, captchaToken },
      });
      if (error) throw error;
      setSent(true);
    } catch {
      toast('No se pudo procesar el pedido, intentá de nuevo en unos minutos', 'error');
    } finally {
      setIsLoading(false);
      // El token es de un solo uso: refrescarlo tras cada intento.
      turnstileRef.current?.reset();
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 p-6">
      <Card className="max-w-md w-full p-8 space-y-6 glass shadow-2xl">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 gradient-brand rounded-2xl flex items-center justify-center mx-auto shadow-lg">
            <KeyRound className="text-white" size={24} />
          </div>
          <h2 className="text-2xl font-bold text-slate-800">Recuperar Contraseña</h2>
          <p className="text-sm text-slate-500 font-medium">
            {sent
              ? 'Revisá tu casilla de email'
              : 'Ingresá tu email y te enviamos un link de acceso'}
          </p>
        </div>

        {sent ? (
          <div className="space-y-4">
            <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-5 text-center space-y-2">
              <ShieldCheck size={28} className="text-emerald-500 mx-auto" />
              <p className="text-sm font-bold text-emerald-700">¡Email enviado!</p>
              <p className="text-xs text-emerald-600/80">
                Si el email está registrado, recibirás un link de recuperación en breve.
              </p>
            </div>
            <p className="type-meta text-center">
              ¿No llegó? Revisá la carpeta de spam o{' '}
              <button
                onClick={() => setSent(false)}
                className="text-sky-500 font-semibold hover:underline"
              >
                intentá de nuevo
              </button>
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField label="Correo Electrónico">
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <Input
                  className="pl-10"
                  type="email"
                  placeholder="tu@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
            </FormField>
            <TurnstileWidget ref={turnstileRef} onToken={setCaptchaToken} className="flex justify-center" />
            <Button variant="primary" className="w-full h-11" type="submit" disabled={isLoading || !captchaToken}>
              {isLoading ? 'Enviando...' : 'Enviar link de recuperación'}
            </Button>
          </form>
        )}

        <div className="text-center">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 font-semibold hover:text-slate-600 transition-colors"
          >
            <ArrowLeft size={13} /> Volver al inicio de sesión
          </Link>
        </div>
      </Card>
      <LegalFooterNote />
    </div>
  );
}

// ─── Reset Password ───────────────────────────────────────────────────────────
export function ResetPassword() {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [linkInvalid, setLinkInvalid] = useState(false);
  const sessionReadyRef = useRef(false);
  const navigate = useNavigate();

  // sessionReady ya NO depende EXCLUSIVAMENTE del evento PASSWORD_RECOVERY
  // (se pierde por race de montaje y el SDK limpia el hash). Tres caminos:
  // (a) el evento, si llega; (b) fallback por getSession() cuando la captura
  // temprana del hash detectó recovery; (c) timeout anti-cuelgue → error.
  useEffect(() => {
    let cancelled = false;

    const markReady = () => {
      if (cancelled) return;
      sessionReadyRef.current = true;
      setSessionReady(true);
    };

    // (a) Camino feliz: el evento PASSWORD_RECOVERY (si no se perdió por race).
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') markReady();
    });

    // (b) Fallback sin depender del evento: si la captura temprana marcó recovery,
    // el SDK ya creó la sesión al procesar el token → la confirmamos con getSession().
    (async () => {
      if (!getRecoveryMode()) return;
      const { data: { session } } = await supabase.auth.getSession();
      if (session) markReady();
    })();

    // (c) Anti-cuelgue: pasados 5s sin sesión de recovery, mostrar error en vez
    // de spinner infinito (cubre la entrada manual a /reset-password sin link).
    const timeout = setTimeout(() => {
      if (!cancelled && !sessionReadyRef.current) setLinkInvalid(true);
    }, 5000);

    return () => {
      cancelled = true;
      clearTimeout(timeout);
      subscription.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const parsed = passwordChangeSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) {
      toast(parsed.error.issues[0].message, 'error');
      return;
    }
    setIsLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      clearRecoveryMode(); // recovery completado: limpiar el flag para no dejarlo pegado
      setDone(true);
      toast('¡Contraseña actualizada exitosamente!', 'success');
      setTimeout(() => navigate('/'), 2500);
    } catch (error) {
      // No exponer el .message crudo de GoTrue (inglés) al usuario.
      console.error(error);
      toast('No pudimos actualizar la contraseña. Probá de nuevo en unos minutos.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  // Enlace inválido/expirado o timeout: nunca spinner infinito.
  if (linkInvalid && !sessionReady) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 p-6">
        <Card className="max-w-md w-full p-8 space-y-6 glass shadow-2xl text-center">
          <div className="w-12 h-12 bg-rose-50 rounded-2xl flex items-center justify-center text-rose-500 mx-auto border border-rose-100">
            <ShieldCheck size={24} />
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-bold text-slate-800">Enlace inválido o expirado</h2>
            <p className="text-sm text-slate-500 font-medium">
              El enlace de recuperación no es válido o ya expiró. Solicitá uno nuevo.
            </p>
          </div>
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 font-semibold hover:text-slate-600 transition-colors"
          >
            <ArrowLeft size={13} /> Volver al inicio de sesión
          </Link>
        </Card>
        <LegalFooterNote />
      </div>
    );
  }

  // Mientras esperamos que Supabase procese el token del hash
  if (!sessionReady) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 gap-4">
        <div className="w-10 h-10 border-4 border-sky-500/20 border-t-sky-500 rounded-full animate-spin" />
        <p className="text-sm font-bold text-slate-400 tracking-tight">Verificando enlace...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 p-6">
      <Card className="max-w-md w-full p-8 space-y-6 glass shadow-2xl">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 gradient-brand rounded-2xl flex items-center justify-center mx-auto shadow-lg">
            <ShieldCheck className="text-white" size={24} />
          </div>
          <h2 className="text-2xl font-bold text-slate-800">Nueva Contraseña</h2>
          <p className="text-sm text-slate-500 font-medium">
            {done ? 'Contraseña actualizada. Redirigiendo...' : 'Elegí una contraseña segura para tu cuenta'}
          </p>
        </div>

        {done ? (
          <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-6 text-center space-y-2">
            <ShieldCheck size={32} className="text-emerald-500 mx-auto" />
            <p className="text-sm font-bold text-emerald-700">¡Todo listo!</p>
            <p className="text-xs text-emerald-600/80">Serás redirigido automáticamente.</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField label="Nueva Contraseña">
              <div className="relative">
                <Input
                  className="pl-4 pr-10"
                  type={showPassword ? "text" : "password"}
                  placeholder="Mínimo 8 caracteres"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </FormField>
            <FormField label="Confirmar Contraseña">
              <div className="relative">
                <Input
                  className="pl-4 pr-10"
                  type={showConfirm ? "text" : "password"}
                  placeholder="Repetí la contraseña"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm(!showConfirm)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                >
                  {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {confirmPassword && password !== confirmPassword && (
                <p className="type-meta text-rose-500 font-semibold mt-1.5 ml-1">Las contraseñas no coinciden</p>
              )}
            </FormField>
            <Button variant="primary" className="w-full h-11" type="submit" disabled={isLoading}>
              {isLoading ? 'Guardando...' : 'Establecer nueva contraseña'}
            </Button>
          </form>
        )}
      </Card>
      <LegalFooterNote />
    </div>
  );
}
