import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import type { AuthResult, AssertCallerOptions, StaffRole, AnyRole } from './types.ts';

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  try {
    const parts = jwt.split('.');
    if (parts.length !== 3) return null;
    // base64url → base64
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - b64.length % 4) % 4);
    const json = atob(padded);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export async function assertCaller(
  req: Request,
  options: AssertCallerOptions
): Promise<AuthResult> {
  if (options.mode === 'anonymous') {
    return { allowed: true, userId: null, role: null, clinicId: null };
  }

  if (options.mode === 'optional') {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return { allowed: true, userId: null, role: null, clinicId: null };
    }
    const jwt = authHeader.slice('Bearer '.length).trim();
    if (!jwt) {
      return { allowed: false, reason: 'Empty JWT', httpStatus: 401 };
    }
    // El SDK supabase.functions.invoke manda Authorization: Bearer <anon_key>
    // cuando no hay sesión activa. La anon key es un JWT con claim role='anon'.
    // Un user JWT tiene role='authenticated'. Decodificamos el payload (sin
    // verificar firma — Supabase ya la valida en el gateway) y si el role no
    // es 'authenticated', tratamos como anónimo.
    const payload = decodeJwtPayload(jwt);
    if (!payload || payload.role !== 'authenticated') {
      return { allowed: true, userId: null, role: null, clinicId: null };
    }
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) {
      console.error('[auth] Missing Supabase config');
      return { allowed: false, reason: 'Server misconfigured', httpStatus: 500 };
    }
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await supabase.auth.getUser(jwt);
    if (userError || !userData?.user) {
      console.error('[auth] Invalid JWT (optional mode):', userError?.message ?? 'no user');
      return { allowed: false, reason: 'Invalid token', httpStatus: 401 };
    }
    const userId = userData.user.id;
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, clinic_id, deactivated_at')
      .eq('id', userId)
      .maybeSingle();
    if (profileError) {
      console.error('[auth] Profile query error (optional mode):', profileError.message);
      return { allowed: false, reason: 'Authorization failed', httpStatus: 500 };
    }
    if (!profile) {
      return { allowed: true, userId, role: null, clinicId: null };
    }
    if (profile.deactivated_at) {
      console.error('[auth] Deactivated user (optional mode):', userId);
      return { allowed: false, reason: 'Authorization failed', httpStatus: 403 };
    }
    return {
      allowed: true,
      userId,
      role: profile.role as AnyRole,
      clinicId: profile.clinic_id ?? null,
    };
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      allowed: false,
      reason: 'Missing or malformed Authorization header',
      httpStatus: 401,
    };
  }

  const jwt = authHeader.slice('Bearer '.length).trim();
  if (!jwt) {
    return { allowed: false, reason: 'Empty JWT', httpStatus: 401 };
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !serviceRoleKey) {
    console.error('[auth] Missing Supabase config');
    return {
      allowed: false,
      reason: 'Server misconfigured',
      httpStatus: 500,
    };
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await supabase.auth.getUser(jwt);

  if (userError || !userData?.user) {
    console.error('[auth] Invalid JWT:', userError?.message ?? 'no user');
    return { allowed: false, reason: 'Invalid token', httpStatus: 401 };
  }

  const userId = userData.user.id;

  // profiles.id = auth.uid() para staff — convención §1.2 de auth.md
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('role, clinic_id, deactivated_at')
    .eq('id', userId)
    .maybeSingle();

  if (profileError) {
    console.error('[auth] Profile query error:', profileError.message);
    return { allowed: false, reason: 'Authorization failed', httpStatus: 500 };
  }

  if (!profile) {
    console.error('[auth] No profile found for userId:', userId);
    return { allowed: false, reason: 'Profile not found', httpStatus: 403 };
  }

  if (profile.deactivated_at) {
    console.error('[auth] Deactivated user:', userId);
    return { allowed: false, reason: 'Authorization failed', httpStatus: 403 };
  }

  const role = profile.role as AnyRole;

  if (!options.allowedRoles.includes(role as StaffRole)) {
    console.error('[auth] Role not allowed:', role);
    return { allowed: false, reason: 'Authorization failed', httpStatus: 403 };
  }

  return {
    allowed: true,
    userId,
    role,
    clinicId: profile.clinic_id ?? null,
  };
}
