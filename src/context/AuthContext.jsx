import { createContext, useContext, useEffect, useState, useRef } from 'react';
import { createClient } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { debugLog } from '../lib/utils';
import { getRecoveryMode, setRecoveryMode, clearRecoveryMode, subscribeRecoveryMode } from '../lib/recovery-signal';
import { setSentryUser, clearSentryUser, captureBusinessEvent } from '../lib/sentry';

const SUB_EXCLUDE = ['id', 'clinic_id', 'created_at', 'updated_at', 'role'];

const flattenProfile = (raw) => {
  if (!raw) return null;
  const { patients, staff, doctors, ...core } = raw;
  const pick = (obj) => {
    if (!obj) return {};
    const clean = { ...obj };
    SUB_EXCLUDE.forEach(k => delete clean[k]);
    return clean;
  };
  return { ...core, ...pick(patients), ...pick(staff), ...pick(doctors) };
};

const AuthContext = createContext({});

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isFetchingProfile, setIsFetchingProfile] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  // Señal de recovery: la fuente primaria es la captura temprana del hash
  // (recovery-signal). Acá la reflejamos en estado para que el contexto re-renderice
  // a sus consumidores (HomeLoader) cuando se marca o se limpia.
  const [recoveryMode, setRecoveryModeState] = useState(getRecoveryMode());

  const lastUserIdRef = useRef(null);
  const isFetchingRef = useRef(false);
  const fetchPromiseRef = useRef(null);
  const profileRef = useRef(null);
  const adminClientRef = useRef(null);

  // Setter sincronizado: actualiza ref Y estado juntos (evita stale closure)
  const setProfileSynced = (data) => {
    profileRef.current = data;
    setProfile(data);
  };

  // ---------------------------------------------------------------------------
  // EFECTO PRINCIPAL — arquitectura imperativa
  //
  // PROBLEMA RESUELTO: El diseño anterior dependía enteramente de onAuthStateChange,
  // que emite INITIAL_SESSION + SIGNED_IN en rápida sucesión al hacer F5.
  // Esto causaba race conditions y fetchProfile se colgaba dentro del callback.
  //
  // SOLUCIÓN: getSession() imperativo al mount para el estado inicial (una sola
  // llamada, fuera del callback). onAuthStateChange solo maneja cambios FUTUROS
  // (login, logout, token refresh) — ignora INITIAL_SESSION completamente.
  // ---------------------------------------------------------------------------
  useEffect(() => {
    let mounted = true;

    const initializeAuth = async () => {
      try {
        // Paso 1: leer la sesión actual de forma imperativa.
        // Esto es seguro porque corre FUERA del callback de onAuthStateChange,
        // eliminando el riesgo de deadlock con el cliente de Supabase.
        const { data: { session } } = await supabase.auth.getSession();

        if (!mounted) return;

        if (session?.user) {
          setUser(session.user);
          setIsInitialized(true);
          lastUserIdRef.current = session.user.id;
          await fetchProfile(session.user.id, true, session);
        } else {
          setUser(null);
          setProfileSynced(null);
          setIsInitialized(true);
        }
      } catch (err) {
        console.error('[AUTH] Error en initializeAuth:', err);
        if (mounted) {
          setProfileSynced({ role: 'PACIENTE_DESCONOCIDO', user_id: null });
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    debugLog('[AUTH] Inicializando sesión...');
    initializeAuth();

    // Paso 2: suscribirse a cambios FUTUROS únicamente.
    // INITIAL_SESSION se ignora — ya fue manejado por initializeAuth() arriba.
    debugLog('[AUTH] Configurando suscripción de eventos...');
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (!mounted) return;
        debugLog('[AUTH] Evento detectado:', event);

        // Ignorar INITIAL_SESSION — ya manejado imperativamnte al mount
        if (event === 'INITIAL_SESSION') return;

        // PASSWORD_RECOVERY: REFUERZO de la señal en memoria. La fuente primaria
        // es la captura temprana del hash (recovery-signal); este evento puede
        // perderse por race de montaje, así que NO dependemos de que llegue.
        // No corremos el flujo de SIGNED_IN (no fetch/redirect): el guard de
        // HomeLoader lleva a /reset-password.
        if (event === 'PASSWORD_RECOVERY') {
          setRecoveryMode();
          return;
        }

        if (event === 'SIGNED_IN') {
          const currentUserId = session?.user?.id;

          // Evitar re-fetch si ya tenemos este usuario procesado
          if (currentUserId && lastUserIdRef.current === currentUserId && profileRef.current) {
            debugLog('[AUTH] Usuario ya procesado, omitiendo re-fetch.');
            return;
          }

          if (session?.user) {
            setUser(session.user);
            setIsInitialized(true);
            lastUserIdRef.current = currentUserId;

            // DEADLOCK FIX: el SDK de Supabase JS v2 mantiene un lock interno
            // mientras procesa onAuthStateChange. Cualquier query autenticada
            // (supabase.from(...).select()) que corra DENTRO de este callback
            // intenta adjuntar el JWT al request, lo cual espera ese mismo lock → deadlock.
            // setTimeout(0) exitúa el fetch en el próximo tick, FUERA del lock.
            const capturedSession = session;
            setTimeout(async () => {
              if (!mounted) return;
              await fetchProfile(currentUserId, true, capturedSession);
            }, 0);
          }

        } else if (event === 'SIGNED_OUT') {
          clearRecoveryMode();
          clearSentryUser();
          lastUserIdRef.current = null;
          setUser(null);
          setProfileSynced(null);
          setLoading(false);

        } else if (event === 'TOKEN_REFRESHED') {
          debugLog('[AUTH] Token refrescado.');
        }
      }
    );

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []); // sin dependencias — intencional y correcto

  // Mantener el flag de recovery del contexto en sync con la señal en memoria
  // (captura temprana del hash + refuerzo por evento + limpieza en signOut/success).
  useEffect(() => subscribeRecoveryMode(() => setRecoveryModeState(getRecoveryMode())), []);

  // ---------------------------------------------------------------------------
  // fetchProfile — semáforo tipo promise-cache + retry inline
  // ---------------------------------------------------------------------------
  const fetchProfile = async (userId, retry = true, providedSession = null) => {
    if (!userId) return null;

    if (fetchPromiseRef.current) {
      debugLog('[AUTH] fetchProfile ya en progreso, esperando a que termine la llamada original...');
      return fetchPromiseRef.current;
    }

    fetchPromiseRef.current = (async () => {
      let safetyTimeout = null;
      try {
        isFetchingRef.current = true;
        setIsFetchingProfile(true);

      // Safety timeout interno al fetch: si la query no resuelve en 5s,
      // asignamos el fallback sin colgar el resto de la app.
      safetyTimeout = setTimeout(() => {
        console.warn('[AUTH] Safety timeout alcanzado en fetchProfile (5s).');
        isFetchingRef.current = false;
        if (!profileRef.current) {
          setProfileSynced({ role: 'PACIENTE_DESCONOCIDO', user_id: null, _authUid: userId });
        }
        // CRÍTICO: setLoading(false) aquí también, o la UI queda bloqueada
        // en 'PROTEGIENDO SESIÓN...' para siempre si la query no resuelve.
        setLoading(false);
      }, 5000);

      const session = providedSession || (await supabase.auth.getSession()).data.session;

      if (!session) {
        console.warn('[AUTH] No se detectó sesión activa.');
        return null;
      }

      debugLog(`[AUTH] Cargando perfil: ${userId.substring(0, 8)}...`);

      // Búsqueda secuencial por prioridad.
      // 1º: por id (staff — el trigger pone id = auth.uid(), es lookup por PK directo)
      // 2º: por user_id (pacientes — su profiles.id es un UUID propio, diferente a auth.uid())
      // El orden evita el problema de 2 filas si hay un estado corrupto donde
      // un paciente tiene user_id = auth.uid() de un staff (Bug #5 histórico).
      let { data, error, count } = await supabase
        .from('profiles')
        .select('*, patients(*), staff(*), doctors!doctors_id_fkey(*)', { count: 'exact' })
        .eq('id', userId)
        .maybeSingle();

      if (error) {
        console.error('[AUTH] Error de Postgres en fetchProfile (búsqueda por id):', error);
        throw error;
      }

      // Si no encontró por id, buscar por user_id (flujo de paciente)
      if (!data) {
        debugLog('[AUTH] No encontrado por id, buscando por user_id (paciente)...');
        await new Promise(r => setTimeout(r, 400)); // dar tiempo a propagación de RLS

        ({ data, error } = await supabase
          .from('profiles')
          .select('*, patients(*), staff(*), doctors!doctors_id_fkey(*)', { count: 'exact' })
          .eq('user_id', userId)
          .maybeSingle());

        if (error) {
          console.error('[AUTH] Error de Postgres en fetchProfile (búsqueda por user_id):', error);
          throw error;
        }

        // Segundo intento si el primer user_id también volvió vacío
        if (!data && retry) {
          console.warn('[AUTH] Resultado vacío en ambas búsquedas. 2º intento por user_id...', {
            postgresCount: count,
            possibleRLSBlock: 'SI',
          });
          await new Promise(r => setTimeout(r, 400));

          ({ data, error } = await supabase
            .from('profiles')
            .select('*, patients(*), staff(*), doctors!doctors_id_fkey(*)')
            .eq('user_id', userId)
            .maybeSingle());

          if (error) throw error;
        }
      }

      if (!data) {
        console.warn('[AUTH] Sin perfil tras retry. Posible bloqueo RLS o perfil inexistente.');
        // F07.4 P1 — señal de negocio (no excepción): perfil null con sesión activa.
        // Solo IDs/flags, nunca PHI. session ya está garantizada no-null arriba.
        captureBusinessEvent(
          'Profile fetch returned null with active session',
          'warning',
          { userId: session.user.id, possibleRLS: true }
        );
      }

      clearTimeout(safetyTimeout);

      // Gate de deshabilitación (BUG11.6): expulsa al usuario deshabilitado en los 3 caminos.
      if (data?.deactivated_at) {
        await supabase.auth.signOut();
        setProfileSynced(null);
        return { __deactivated: true };
      }

      const flatProfile = flattenProfile(data);
      setProfileSynced(flatProfile);
      // Observabilidad: fijar identidad mínima (sin PHI) en Sentry. Solo id/clinic_id/role.
      setSentryUser({ id: flatProfile?.id, clinic_id: flatProfile?.clinic_id, role: flatProfile?.role });
      debugLog('[FETCH] setProfileSynced llamado con:', data?.role ?? 'null');
      return flatProfile;

    } catch (err) {
      console.error('[AUTH] Error recuperando perfil:', err);
      // safetyTimeout was not defined inside the promise, we defined it outside, wait let's just make it work
      // ah I see, I moved let safetyTimeout = null; inside the Promise.
      // So this is correct.
      return null;
    } finally {
      isFetchingRef.current = false;
      setIsFetchingProfile(false);
      fetchPromiseRef.current = null;
    }
  })();

  return fetchPromiseRef.current;
};

  // ---------------------------------------------------------------------------
  // Acciones de auth
  // ---------------------------------------------------------------------------
  const login = async (email, password, captchaToken) => {
    // captchaToken: requerido por GoTrue cuando el captcha de Auth está ON (global).
    // Mientras esté OFF, Supabase lo ignora (inofensivo).
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
      options: { captchaToken },
    });
    if (error) throw error;
    if (data.user) {
      const result = await fetchProfile(data.user.id);
      if (result?.__deactivated) {
        throw new Error('Tu cuenta fue deshabilitada. Contactá a un administrador.');
      }
    }
    return data;
  };

  // Auto-registro de pacientes (un solo paso, /register?c=). La asociación/creación
  // del perfil ocurre EN EL ALTA vía RPC registrar_paciente_autoservicio — única vía.
  // Retorna una forma estructurada para que Auth.jsx ramifique (no lanza salvo errores
  // de signUp): { ok, session?, user?, error? } con error ∈ {clinica_invalida,
  // request_invalida, rpc_failed}.
  const register = async (email, password, fullName, clinicId = null, dni = null, fechaNac = null, acceptedTerms = false, captchaToken = undefined) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          password_updated: true,
          // role:'PACIENTE' ⇒ handle_new_user early-returna y NO crea el híbrido
          // staff (R4). El perfil lo crea/vincula la RPC de abajo.
          role: 'PACIENTE',
        },
        // captchaToken: requerido por GoTrue cuando el captcha de Auth está ON.
        // Mientras esté OFF, Supabase lo ignora (inofensivo).
        captchaToken,
      },
    });
    if (error) throw error;

    // Email ya registrado: con confirmación ON, signUp devuelve un user con
    // identities vacío y SIN error (anti-enumeración). No hay alta real → no se
    // corre la RPC; Auth.jsx muestra la pantalla neutra "confirmá tu email".
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return { ok: true, session: data.session, user: data.user };
    }

    // Asociación/creación en el alta. La RPC es anon-callable y lee la identidad de
    // los params (no de auth.uid()), así que corre con o sin sesión post-signUp.
    // Reintentos SOLO ante error de transporte/red (one-shot idempotente por diseño).
    // Los status lógicos (clinica_invalida/request_invalida) son deterministas → NO
    // se reintentan. Si se agotan los reintentos → error real (NO se traga en warn).
    const MAX_INTENTOS = 3;
    let rpcData = null;
    let lastErr = null;
    for (let attempt = 1; attempt <= MAX_INTENTOS; attempt++) {
      const { data: d, error: rpcErr } = await supabase.rpc('registrar_paciente_autoservicio', {
        p_user_id: data.user?.id,
        p_clinic_id: clinicId,
        p_dni: dni,
        p_fecha_nac: fechaNac,
        p_accepted_terms: acceptedTerms,
      });
      if (!rpcErr) { rpcData = d; break; }
      lastErr = rpcErr;
      if (attempt < MAX_INTENTOS) await new Promise(r => setTimeout(r, 300 * attempt));
    }

    if (rpcData == null) {
      console.error('[REGISTER] RPC registrar_paciente_autoservicio falló tras reintentos:', lastErr?.message);
      return { ok: false, error: 'rpc_failed' };
    }

    if (rpcData.status === 'ok') {
      return { ok: true, session: data.session, user: data.user };
    }
    // clinica_invalida | request_invalida (determinista) — o cualquier status inesperado
    return { ok: false, error: rpcData.status || 'rpc_failed' };
  };

  const logout = async () => {
    await supabase.auth.signOut();
    lastUserIdRef.current = null;
    setUser(null);
    setProfileSynced(null);
  };

  const updatePassword = async (newPassword) => {
    const { data, error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw error;
    return data;
  };

  // ---------------------------------------------------------------------------
  // Admin — cliente memoizado con useRef (evita session hijack)
  // ---------------------------------------------------------------------------
  const getAdminClient = () => {
    if (!adminClientRef.current) {
      const memoryStorage = {
        _data: {},
        getItem: (key) => memoryStorage._data[key] ?? null,
        setItem: (key, value) => { memoryStorage._data[key] = value; },
        removeItem: (key) => { delete memoryStorage._data[key]; },
      };
      adminClientRef.current = createClient(
        import.meta.env.VITE_SUPABASE_URL,
        import.meta.env.VITE_SUPABASE_ANON_KEY,
        {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
            storageKey: 'sb-admin-aux-token',
            storage: memoryStorage,
          },
        }
      );
    }
    return adminClientRef.current;
  };

  const adminInvitePatient = async (email, fullName, patientId) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Debes estar logueado para invitar pacientes.');

    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

    const response = await fetch(`${supabaseUrl}/functions/v1/invite-patient`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ email, fullName, patientId }),
    });

    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
    return data;
  };

  const adminRegisterUser = async (email, password, fullName, role, clinicId = null) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Debés estar logueado para crear usuarios.');

    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

    const response = await fetch(`${supabaseUrl}/functions/v1/create-staff-user`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        email,
        password,
        fullName,
        role,
        clinicId: clinicId || null,
      }),
    });

    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
    return data;
  };

  const adminUpdateUser = async (uid, dataToUpdate) => {
    // role/clinic_id están bloqueados por el trigger trg_enforce_profile_identity_channel
    // para canal cliente (F-HOTFIX-AUTHZ .2a). El cambio de role viaja EXCLUSIVAMENTE por
    // la RPC SECURITY DEFINER actualizar_rol_staff; el resto de columnas por update directo.
    // Orden: primero la RPC de role (op privilegiada). Si falla, propagamos y NO seguimos
    // con el update directo → nada queda a medias y el usuario sabe que el rol no se aplicó.
    if (dataToUpdate.role !== undefined) {
      const { error: roleError } = await supabase.rpc('actualizar_rol_staff', {
        p_target_id: uid,
        p_nuevo_rol: dataToUpdate.role,
      });
      if (roleError) throw roleError;
    }

    const profileUpdates = { updated_at: new Date().toISOString() };
    if (dataToUpdate.fullName !== undefined) profileUpdates.full_name = dataToUpdate.fullName;
    if (dataToUpdate.phone !== undefined) profileUpdates.phone = dataToUpdate.phone;
    if (dataToUpdate.dni !== undefined) profileUpdates.dni = dataToUpdate.dni;
    if (dataToUpdate.address !== undefined) profileUpdates.address = dataToUpdate.address;
    if (dataToUpdate.birthDate !== undefined) profileUpdates.birth_date = dataToUpdate.birthDate || null;
    if (dataToUpdate.avatarUrl !== undefined) profileUpdates.avatar_url = dataToUpdate.avatarUrl;

    if (Object.keys(profileUpdates).length > 1) {
      const { error } = await supabase.from('profiles').update(profileUpdates).eq('id', uid);
      if (error) throw error;
    }
  };

  const adminDeleteUser = async (uid) => {
    const adminClient = getAdminClient();
    const { error } = await adminClient.auth.admin.deleteUser(uid);
    if (error) throw error;
  };

  const adminResetPassword = async (email) => {
    const { error } = await supabase.functions.invoke('send-recovery-email', {
      body: { email },
    });
    if (error) throw error;
  };

  // Deshabilitar / reactivar perfil — usan el client `supabase` NORMAL (sesión del
  // caller). La RPC valida permisos por auth.uid(); NO usar getAdminClient acá.
  const adminDisableUser = async (profileId) => {
    const { error } = await supabase.rpc('desactivar_perfil', { p_profile_id: profileId });
    if (error) throw error;
  };

  const adminEnableUser = async (profileId) => {
    const { error } = await supabase.rpc('reactivar_perfil', { p_profile_id: profileId });
    if (error) throw error;
  };

  // ---------------------------------------------------------------------------
  // Provider
  // ---------------------------------------------------------------------------
  const canResetOtherUsersPassword = ['superadmin', 'ADMIN', 'OWNER'].includes(profile?.role);
  const canDisableUsers = ['superadmin', 'ADMIN', 'OWNER'].includes(profile?.role);

  return (
    <AuthContext.Provider value={{
      user,
      profile,
      loading,
      isFetchingProfile,
      isInitialized,
      recoveryMode,
      login, register, logout, updatePassword, fetchProfile,
      adminInvitePatient, adminRegisterUser, adminUpdateUser,
      adminDeleteUser, adminResetPassword,
      adminDisableUser, adminEnableUser,
      canResetOtherUsersPassword, canDisableUsers,
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
