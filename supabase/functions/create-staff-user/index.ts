import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders, handleCorsPreflightRequest } from "../_shared/cors.ts";
import { assertCaller } from "../_shared/auth.ts";
import { initSentry, wrapHandler } from "../_shared/sentry.ts";

initSentry("create-staff-user");

Deno.serve(wrapHandler("create-staff-user", async (req) => {
    const corsResp = handleCorsPreflightRequest(req);
    if (corsResp) return corsResp;
    const cors = getCorsHeaders(req);

    try {
        const auth = await assertCaller(req, {
            mode: 'staff',
            allowedRoles: ['superadmin', 'ADMIN', 'OWNER'],
        });

        if (!auth.allowed) {
            return new Response(JSON.stringify({ error: auth.reason }), {
                status: auth.httpStatus, headers: { ...cors, "Content-Type": "application/json" },
            });
        }

        const { email, password, fullName, role, clinicId } = await req.json();

        if (!email || !password || !fullName || !role) {
            return new Response(JSON.stringify({ error: "Faltan campos requeridos" }), {
                status: 400, headers: { ...cors, "Content-Type": "application/json" },
            });
        }

        // CRIT-1: la clínica destino se deriva SIEMPRE del JWT verificado.
        // El clinicId del body no puede redirigir la creación a otra clínica.
        //
        // EXCEPCIÓN F05.3a (alta cross-clínica desde el panel superadmin): el
        // superadmin NO pertenece a ninguna clínica, así que es el ÚNICO rol que
        // puede pasar una clínica destino explícita en el body. Ese caso no es un
        // agujero: se valida server-side más abajo (existe + active) con el client
        // service-role, y el override se decide por el rol del JWT verificado por
        // assertCaller, nunca por un flag del body. Para CUALQUIER otro rol este
        // gate de F-HOTFIX-AUTHZ queda EXACTAMENTE igual de estricto.
        if (auth.role !== 'superadmin' && clinicId && clinicId !== auth.clinicId) {
            return new Response(
                JSON.stringify({ error: "No podés crear usuarios en otra clínica" }),
                { status: 403, headers: { ...cors, "Content-Type": "application/json" } }
            );
        }

        // Permisos por rol del invocador:
        //   superadmin → puede crear ADMIN, OWNER y MEDICO
        //   ADMIN      → puede crear ADMIN, RECEPCIONISTA y MEDICO
        //   OWNER      → solo RECEPCIONISTA
        const rolePermissions: Record<string, string[]> = {
            superadmin: ["ADMIN", "OWNER", "MEDICO"],
            ADMIN: ["ADMIN", "RECEPCIONISTA", "MEDICO"],
            OWNER: ["RECEPCIONISTA"],
        };

        if (!rolePermissions[auth.role!]?.includes(role)) {
            return new Response(
                JSON.stringify({ error: `El rol ${auth.role} no puede crear usuarios con rol ${role}` }),
                { status: 403, headers: { ...cors, "Content-Type": "application/json" } }
            );
        }

        const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
        const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
        const adminClient = createClient(supabaseUrl, serviceRoleKey);

        // Decisión de la clínica destino (punto de la bifurcación F05.3a):
        //   - Roles no-superadmin: SIEMPRE del JWT, sin cambios respecto a hoy.
        //   - superadmin: clínica destino EXPLÍCITA del body, validada server-side
        //     (existe + active) con el client service-role, porque el SA no tiene
        //     clínica propia de la que derivarla. Solo se confía del body el id;
        //     la existencia y el estado se verifican contra la tabla clinics.
        let targetClinicId = auth.clinicId;
        if (auth.role === 'superadmin') {
            // El SA DEBE especificar destino. Sin clinicId no hay derivación posible
            // (su clinic_id es null) → rechazamos limpio ANTES de crear nada, en vez
            // de dejar un auth user huérfano que recién fallaría en el upsert a staff.
            if (!clinicId) {
                return new Response(
                    JSON.stringify({ error: "El superadmin debe especificar la clínica destino (clinicId)." }),
                    { status: 400, headers: { ...cors, "Content-Type": "application/json" } }
                );
            }

            const { data: targetClinic, error: targetClinicError } = await adminClient
                .from('clinics')
                .select('id, active')
                .eq('id', clinicId)
                .maybeSingle();

            if (targetClinicError) {
                return new Response(
                    JSON.stringify({ error: "No se pudo verificar la clínica destino." }),
                    { status: 500, headers: { ...cors, "Content-Type": "application/json" } }
                );
            }
            if (!targetClinic) {
                return new Response(
                    JSON.stringify({ error: "La clínica destino no existe." }),
                    { status: 404, headers: { ...cors, "Content-Type": "application/json" } }
                );
            }
            if (!targetClinic.active) {
                return new Response(
                    JSON.stringify({ error: "La clínica destino está inactiva." }),
                    { status: 400, headers: { ...cors, "Content-Type": "application/json" } }
                );
            }

            targetClinicId = clinicId;
        }

        // Cuota: solo OWNER tiene límite de recepcionistas; superadmin y ADMIN no
        if (auth.role === 'OWNER' && role === 'RECEPCIONISTA') {
            const { data: clinic, error: clinicError } = await adminClient
                .from('clinics')
                .select('max_receptionistas')
                .eq('id', targetClinicId)
                .maybeSingle();

            if (clinicError || !clinic) {
                return new Response(
                    JSON.stringify({ error: "No se pudo verificar la clínica." }),
                    { status: 500, headers: { ...cors, "Content-Type": "application/json" } }
                );
            }

            const { data: staffRows, error: countError } = await adminClient
                .from('staff')
                .select('id')
                .eq('clinic_id', targetClinicId)
                .eq('role', 'RECEPCIONISTA');

            if (countError) {
                return new Response(
                    JSON.stringify({ error: "No se pudo verificar cuota de recepcionistas." }),
                    { status: 500, headers: { ...cors, "Content-Type": "application/json" } }
                );
            }

            if ((staffRows?.length ?? 0) >= clinic.max_receptionistas) {
                return new Response(
                    JSON.stringify({ error: "Cuota de recepcionistas alcanzada para esta clínica." }),
                    { status: 403, headers: { ...cors, "Content-Type": "application/json" } }
                );
            }
        }

        const { data: newUser, error: createError } = await adminClient.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: { full_name: fullName, role, password_updated: true },
        });

        if (createError) {
            if (createError.message?.includes("already been registered") || createError.status === 422) {
                const { data: existingUsers } = await adminClient.auth.admin.listUsers();
                const existingUser = existingUsers?.users?.find(u => u.email === email);
                if (existingUser) {
                    await adminClient.from("profiles").update({
                        full_name: fullName, role, email, clinic_id: targetClinicId,
                        updated_at: new Date().toISOString(),
                    }).eq("id", existingUser.id);

                    if (['ADMIN', 'OWNER', 'RECEPCIONISTA'].includes(role)) {
                        const { error: staffError } = await adminClient.from("staff").upsert({
                            id: existingUser.id,
                            role,
                            clinic_id: targetClinicId,
                        }, { onConflict: 'id' });
                        if (staffError) {
                            return new Response(
                                JSON.stringify({ error: `Error al registrar en staff: ${staffError.message}` }),
                                { status: 500, headers: { ...cors, "Content-Type": "application/json" } }
                            );
                        }
                    }

                    return new Response(
                        JSON.stringify({ message: "Usuario existente actualizado", userId: existingUser.id }),
                        { status: 200, headers: { ...cors, "Content-Type": "application/json" } }
                    );
                }
            }
            throw createError;
        }

        let updated = false;
        for (let attempt = 1; attempt <= 5; attempt++) {
            await new Promise(r => setTimeout(r, 400));
            const { error: updateError, data: updatedRows } = await adminClient
                .from("profiles")
                .update({ full_name: fullName, role, email, clinic_id: targetClinicId, updated_at: new Date().toISOString() })
                .eq("id", newUser.user.id)
                .select("id");
            if (!updateError && updatedRows && updatedRows.length > 0) { updated = true; break; }
            console.warn(`[create-staff-user] UPDATE intento ${attempt} fallido:`, updateError?.message ?? "count=0");
        }

        if (!updated) {
            await adminClient.from("profiles").upsert({
                id: newUser.user.id, user_id: newUser.user.id, full_name: fullName,
                role, email, clinic_id: targetClinicId,
                created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
            }, { onConflict: "id" });
        }

        if (['ADMIN', 'OWNER', 'RECEPCIONISTA'].includes(role)) {
            const { error: staffError } = await adminClient.from("staff").upsert({
                id: newUser.user.id,
                role,
                clinic_id: targetClinicId,
            }, { onConflict: 'id' });
            if (staffError) {
                return new Response(
                    JSON.stringify({ error: `Error al registrar en staff: ${staffError.message}` }),
                    { status: 500, headers: { ...cors, "Content-Type": "application/json" } }
                );
            }
        }

        return new Response(
            JSON.stringify({ message: "Usuario creado correctamente", userId: newUser.user.id }),
            { status: 200, headers: { ...cors, "Content-Type": "application/json" } }
        );

    } catch (err) {
        console.error("[create-staff-user] Error:", err);
        return new Response(
            JSON.stringify({ error: (err instanceof Error ? err.message : String(err)) || "Error interno del servidor" }),
            { status: 500, headers: { ...cors, "Content-Type": "application/json" } }
        );
    }
}));
