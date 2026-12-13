-- ========================================
-- BASELINE PRE-F01
-- Snapshot del schema de prod al 2026-05-26
-- Generado para habilitar `supabase db diff --linked`
-- NO modificar manualmente. NO aplicar en prod (ya está aplicado).
-- ========================================




SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE OR REPLACE FUNCTION "public"."get_my_clinic_id"() RETURNS "uuid"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT clinic_id FROM public.profiles WHERE id = auth.uid() OR user_id = auth.uid() LIMIT 1;
$$;


ALTER FUNCTION "public"."get_my_clinic_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_role"() RETURNS "text"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() OR user_id = auth.uid() LIMIT 1;
$$;


ALTER FUNCTION "public"."get_my_role"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_user_role"() RETURNS "text"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;


ALTER FUNCTION "public"."get_user_role"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_audit_log"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_target_id   UUID;
  v_clinic_id   UUID;
  v_metadata    JSONB := '{}'::jsonb;
BEGIN
  -- Resolver campos según operación
  IF (TG_OP = 'DELETE') THEN
    v_target_id := OLD.id;
    v_clinic_id := OLD.clinic_id;
    v_metadata  := jsonb_build_object('before', row_to_json(OLD));
  ELSIF (TG_OP = 'INSERT') THEN
    v_target_id := NEW.id;
    v_clinic_id := NEW.clinic_id;
    v_metadata  := jsonb_build_object('after', row_to_json(NEW));
  ELSE -- UPDATE
    v_target_id := NEW.id;
    v_clinic_id := NEW.clinic_id;
    v_metadata  := jsonb_build_object('before', row_to_json(OLD), 'after', row_to_json(NEW));
  END IF;

  -- Filtro para tabla profiles: auditar SOLO cambios en pacientes
  IF (TG_TABLE_NAME = 'profiles') THEN
    IF (TG_OP = 'DELETE' AND OLD.role != 'PACIENTE') THEN RETURN OLD; END IF;
    IF (TG_OP != 'DELETE' AND NEW.role != 'PACIENTE')  THEN RETURN NEW; END IF;
  END IF;

  INSERT INTO public.audit_logs (user_id, clinic_id, action, target_table, target_id, metadata)
  VALUES (
    auth.uid(),
    v_clinic_id,
    TG_OP,
    TG_TABLE_NAME,
    v_target_id,
    v_metadata
  );

  IF (TG_OP = 'DELETE') THEN RETURN OLD; ELSE RETURN NEW; END IF;

EXCEPTION WHEN OTHERS THEN
  -- El error de auditoría NUNCA debe bloquear la operación principal
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;


ALTER FUNCTION "public"."handle_audit_log"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
      BEGIN
        -- Solo crear perfil si NO es un paciente (los pacientes se vinculan via VerificationGate)
        -- O si no existe ya un perfil con ese ID
        IF (COALESCE(new.raw_user_meta_data->>'role', '') = 'PACIENTE') THEN
          RETURN new;
        END IF;

        INSERT INTO public.profiles (id, full_name, role, user_id)
        VALUES (new.id, new.raw_user_meta_data->>'full_name', COALESCE(new.raw_user_meta_data->>'role', 'PACIENTE'), new.id)
        ON CONFLICT (id) DO NOTHING;
        
        RETURN new;
      END;
      $$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."has_admin_role"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles
     WHERE id = auth.uid()
       AND role IN ('ADMIN', 'OWNER', 'superadmin')
  );
$$;


ALTER FUNCTION "public"."has_admin_role"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."has_admin_role"() IS 'Helper RLS: true si el usuario actual tiene rol administrativo (ADMIN, OWNER, superadmin). Usado en policies de gestión de clínica. NO da acceso a HCD per se.';



CREATE OR REPLACE FUNCTION "public"."has_clinical_role"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles
     WHERE id = auth.uid()
       AND role IN ('MEDICO', 'OWNER', 'superadmin')
  );
$$;


ALTER FUNCTION "public"."has_clinical_role"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."has_clinical_role"() IS 'Helper RLS: true si el usuario actual tiene rol clínico (MEDICO, OWNER, superadmin). Usado en policies que filtran acceso a HCD.';



CREATE OR REPLACE FUNCTION "public"."insert_audit_log"("p_clinic_id" "uuid", "p_action" "text", "p_target_table" "text", "p_target_id" "uuid", "p_metadata" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  -- Lista actualizada de acciones permitidas vía RPC desde el cliente.
  -- Las mutaciones (INSERT/UPDATE/DELETE) las capturan los triggers,
  -- no esta función.
  IF p_action NOT IN ('VIEW', 'EXPORT', 'PRINT', 'RESTRICTION_BLOCKED') THEN
    RAISE EXCEPTION 'Acción no permitida en insert_audit_log: %', p_action;
  END IF;

  INSERT INTO public.audit_logs (user_id, clinic_id, action, target_table, target_id, metadata)
  VALUES (auth.uid(), p_clinic_id, p_action, p_target_table, p_target_id, p_metadata);
END;
$$;


ALTER FUNCTION "public"."insert_audit_log"("p_clinic_id" "uuid", "p_action" "text", "p_target_table" "text", "p_target_id" "uuid", "p_metadata" "jsonb") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."insert_audit_log"("p_clinic_id" "uuid", "p_action" "text", "p_target_table" "text", "p_target_id" "uuid", "p_metadata" "jsonb") IS 'Inserta una fila en audit_logs desde el cliente. Acciones permitidas: VIEW, EXPORT, PRINT, RESTRICTION_BLOCKED. Las mutaciones de tablas auditadas (INSERT/UPDATE/DELETE) las capturan triggers automáticos. SECURITY DEFINER porque audit_logs no tiene policy INSERT para authenticated.';



CREATE OR REPLACE FUNCTION "public"."is_consultation_author"("p_consultation_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.consultations c
      JOIN public.doctors d ON d.id = c.doctor_id
     WHERE c.id = p_consultation_id
       AND d.user_id = auth.uid()
  );
$$;


ALTER FUNCTION "public"."is_consultation_author"("p_consultation_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."is_consultation_author"("p_consultation_id" "uuid") IS 'Helper RLS: true si el usuario actual es el médico autor de la consulta indicada (vía doctors.user_id = auth.uid()). Cubre tanto MEDICO como OWNER porque ambos tienen fila en doctors. Usado en policies de SELECT y UPDATE de consultations.';



CREATE OR REPLACE FUNCTION "public"."is_invitation_status_upgrade"("current_status" "text", "new_status" "text") RETURNS boolean
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  SELECT CASE
    WHEN current_status IN ('bounced','complained','failed') THEN false
    WHEN current_status = new_status THEN false
    WHEN current_status = 'pending' AND new_status IN ('sent','delivered','bounced','complained','failed') THEN true
    WHEN current_status = 'sent'    AND new_status IN ('delivered','bounced','complained','failed') THEN true
    WHEN current_status = 'delivered' AND new_status IN ('bounced','complained','failed') THEN true
    ELSE false
  END;
$$;


ALTER FUNCTION "public"."is_invitation_status_upgrade"("current_status" "text", "new_status" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."is_invitation_status_upgrade"("current_status" "text", "new_status" "text") IS 'Returns true if new_status is a valid forward transition from current_status. Used by resend-webhook Edge Function to prevent status downgrades and ensure idempotency.';



CREATE OR REPLACE FUNCTION "public"."is_superadmin"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'superadmin'
  );
$$;


ALTER FUNCTION "public"."is_superadmin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."verificar_identidad_paciente"("p_dni" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_email TEXT := (auth.jwt()->>'email');
    v_user_id UUID := auth.uid();
    v_updated_count INT;
BEGIN
    -- 1. Validar que el usuario de Auth no tenga ya un perfil vinculado
    IF EXISTS (SELECT 1 FROM public.profiles WHERE user_id = v_user_id) THEN
        RETURN jsonb_build_object(
            'success', false, 
            'message', 'Ya tienes un perfil vinculado a tu cuenta.'
        );
    END IF;

    -- 2. Buscar perfil huérfano (sin user_id) que coincida en Email y DNI exactos
    -- Nota: Eliminamos puntos/guiones del DNI enviado para mayor flexibilidad si fuera necesario, 
    -- pero aquí seguiremos la coincidencia exacta por seguridad según directiva.
    UPDATE public.profiles
    SET 
        user_id = v_user_id,
        updated_at = now()
    WHERE email = v_email 
      AND dni = p_dni
      AND user_id IS NULL;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    IF v_updated_count > 0 THEN
        RETURN jsonb_build_object(
            'success', true, 
            'message', 'Identidad verificada exitosamente. Tu cuenta ha sido vinculada.'
        );
    ELSE
        -- Mensaje genérico para evitar enumeración de datos por seguridad
        RETURN jsonb_build_object(
            'success', false, 
            'message', 'Los datos ingresados no coinciden con nuestros registros.'
        );
    END IF;
END;
$$;


ALTER FUNCTION "public"."verificar_identidad_paciente"("p_dni" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."verificar_identidad_paciente"("p_dni" "text") IS 'Vincula un usuario de Auth a un perfil preexistente validando coincidencia de DNI y Email (JWT).';


SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."active_medications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "patient_id" "uuid",
    "drug_name" "text" NOT NULL,
    "dose" "text",
    "frequency" "text",
    "instructions" "text",
    "status" "text" DEFAULT 'Activo'::"text",
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"())
);


ALTER TABLE "public"."active_medications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."appointments" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "doctor_id" "uuid",
    "patient_id" "uuid",
    "appointment_date" "date" NOT NULL,
    "start_time" time without time zone NOT NULL,
    "status" "text" DEFAULT 'PENDIENTE'::"text",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "price" numeric(10,2) DEFAULT 0.00,
    "cancellation_reason" "text",
    "patient_acknowledged" boolean DEFAULT false,
    "clinic_id" "uuid",
    "es_sobreturno" boolean DEFAULT false,
    "prioridad_orden" integer DEFAULT 0,
    "tipo" "text" DEFAULT 'PROGRAMADO'::"text",
    CONSTRAINT "appointments_status_check" CHECK (("status" = ANY (ARRAY['PENDIENTE'::"text", 'CONFIRMADO'::"text", 'CANCELADO'::"text", 'COMPLETADO'::"text", 'ATENDIDO'::"text", 'ASISTIÓ'::"text", 'FALTÓ'::"text", 'BLOCKED'::"text"])))
);


ALTER TABLE "public"."appointments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."audit_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "user_id" "uuid",
    "clinic_id" "uuid",
    "action" "text" NOT NULL,
    "target_table" "text" NOT NULL,
    "target_id" "uuid",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb"
);


ALTER TABLE "public"."audit_logs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."clinics" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "address" "text"
);


ALTER TABLE "public"."clinics" OWNER TO "postgres";


COMMENT ON COLUMN "public"."clinics"."address" IS 'Domicilio físico de la clínica (obligatorio en recetas)';



CREATE TABLE IF NOT EXISTS "public"."consultations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "appointment_id" "uuid",
    "patient_id" "uuid",
    "doctor_id" "uuid",
    "clinical_notes" "text",
    "is_private" boolean DEFAULT false,
    "height" "text",
    "weight" "text",
    "bmi" "text",
    "blood_pressure" "text",
    "heart_rate" "text",
    "temperature" "text",
    "oxygen_saturation" "text",
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()),
    "reason_for_visit" "text",
    "evolution_notes" "text",
    "clinic_id" "uuid",
    "restriction_reason" "text",
    "restricted_at" timestamp with time zone,
    "restricted_by" "uuid"
);


ALTER TABLE "public"."consultations" OWNER TO "postgres";


COMMENT ON COLUMN "public"."consultations"."is_private" IS 'Si true, la consulta es visible solo para: el médico autor, el paciente, y superadmin. Modelo A puro. El Modelo B (whitelist explícita de colegas) se implementará en una iteración futura con arquitectura distinta (RPCs SECURITY DEFINER en vez de tabla puente con policy recursiva).';



COMMENT ON COLUMN "public"."consultations"."restriction_reason" IS 'Motivo opcional ingresado por el médico al restringir la consulta. NUNCA loguear en audit_logs metadata (es PHI implícita).';



COMMENT ON COLUMN "public"."consultations"."restricted_at" IS 'Timestamp del último cambio de is_private a true.';



COMMENT ON COLUMN "public"."consultations"."restricted_by" IS 'Profile que ejecutó la última restricción. Para auditoría — debe coincidir con el médico autor (RLS lo garantiza vía policy de UPDATE).';



CREATE TABLE IF NOT EXISTS "public"."doctors" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "user_id" "uuid",
    "specialty" "text" NOT NULL,
    "license_number" "text",
    "bio" "text",
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()),
    "hourly_rate" numeric DEFAULT 0,
    "shift_duration" integer DEFAULT 30,
    "clinic_id" "uuid",
    "refeps_id" "text",
    "jurisdiction" "text",
    "matricula_emisor" "text",
    "matricula_provincia" "text",
    "matricula_estado" "text",
    "sisa_verified_at" timestamp with time zone,
    "sisa_verified_by" "uuid",
    CONSTRAINT "doctors_matricula_estado_check" CHECK (("matricula_estado" = ANY (ARRAY['HABILITADA'::"text", 'DESHABILITADA'::"text"])))
);


ALTER TABLE "public"."doctors" OWNER TO "postgres";


COMMENT ON COLUMN "public"."doctors"."refeps_id" IS 'ID del Registro Federal de Establecimientos de Salud (Profesionales)';



COMMENT ON COLUMN "public"."doctors"."jurisdiction" IS 'Jurisdicción del profesional (ej: Colegio de Médicos Sta Fe 2da)';



COMMENT ON COLUMN "public"."doctors"."matricula_emisor" IS 'Colegio o ministerio que emitió la matrícula (ej: "Colegio de Médicos - Segunda Circunscripción"). Origen: REFEPS/SISA.';



COMMENT ON COLUMN "public"."doctors"."matricula_provincia" IS 'Provincia argentina donde está habilitada la matrícula.';



COMMENT ON COLUMN "public"."doctors"."matricula_estado" IS 'Estado actual de la matrícula: HABILITADA o DESHABILITADA.';



COMMENT ON COLUMN "public"."doctors"."sisa_verified_at" IS 'Fecha en que un Admin verificó visualmente la matrícula contra REFEPS. NULL = no verificada.';



COMMENT ON COLUMN "public"."doctors"."sisa_verified_by" IS 'Admin (profiles.id) que marcó la verificación. Para auditoría.';



CREATE TABLE IF NOT EXISTS "public"."health_insurances" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "is_active" boolean DEFAULT true,
    "type" "text",
    "slug" "text",
    "rnos_code" integer,
    "region" "text",
    "notes" "text"
);


ALTER TABLE "public"."health_insurances" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."medical_records" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "patient_id" "uuid",
    "doctor_id" "uuid",
    "appointment_id" "uuid",
    "diagnosis" "text",
    "treatment_notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "clinic_id" "uuid"
);


ALTER TABLE "public"."medical_records" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."medications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "patient_id" "uuid",
    "doctor_id" "uuid",
    "medication_name" "text" NOT NULL,
    "dosage" "text" NOT NULL,
    "frequency" "text" NOT NULL,
    "route" "text",
    "status" "text" DEFAULT 'ACTIVA'::"text",
    "start_date" "date" DEFAULT CURRENT_DATE,
    "end_date" "date",
    "suspend_reason" "text",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()),
    "clinic_id" "uuid",
    CONSTRAINT "medications_status_check" CHECK (("status" = ANY (ARRAY['ACTIVA'::"text", 'SUSPENDIDA'::"text"])))
);


ALTER TABLE "public"."medications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."patient_backgrounds" (
    "patient_id" "uuid" NOT NULL,
    "personal_illnesses" "text",
    "surgeries" "text",
    "hospitalizations" "text",
    "allergies" "text",
    "chronic_meds" "text",
    "family_history" "text",
    "habits_smoking" "text",
    "habits_alcohol" "text",
    "habits_physical" "text",
    "habits_diet" "text",
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()),
    "updated_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"())
);


ALTER TABLE "public"."patient_backgrounds" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payments" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "appointment_id" "uuid",
    "amount" numeric(10,2) NOT NULL,
    "method" "text",
    "status" "text" DEFAULT 'PAGADO'::"text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "clinic_id" "uuid",
    CONSTRAINT "payments_method_check" CHECK (("method" = ANY (ARRAY['EFECTIVO'::"text", 'TRANSFERENCIA'::"text", 'OTRO'::"text"])))
);


ALTER TABLE "public"."payments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."prescriptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "patient_id" "uuid" NOT NULL,
    "doctor_id" "uuid" NOT NULL,
    "clinic_id" "uuid" NOT NULL,
    "items" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "diagnosis" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "recipe_id_long" "text",
    "renapdis_data" "jsonb" DEFAULT '{}'::"jsonb"
);


ALTER TABLE "public"."prescriptions" OWNER TO "postgres";


COMMENT ON COLUMN "public"."prescriptions"."recipe_id_long" IS 'Identificador numérico largo para cumplimiento ReNaPDiS';



COMMENT ON COLUMN "public"."prescriptions"."renapdis_data" IS 'Snapshot completo del Núcleo de Datos ReNaPDiS al momento de la emisión';



CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "full_name" "text",
    "role" "text" DEFAULT 'PACIENTE'::"text",
    "updated_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()),
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()),
    "phone" "text",
    "dni" "text",
    "address" "text",
    "birth_date" "date",
    "avatar_url" "text",
    "emergency_contact" "text",
    "medical_notes" "text",
    "coverage" "text",
    "email" "text",
    "nhc" "text",
    "obra_social" "text",
    "numero_afiliado" "text",
    "plan_obra_social" "text",
    "ocupacion" "text",
    "biological_sex" "text",
    "gender" "text",
    "clinic_id" "uuid",
    "user_id" "uuid",
    "invitation_sent_at" timestamp with time zone,
    "accepted_terms" boolean DEFAULT false,
    "health_insurance_id" "uuid",
    "invitation_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    CONSTRAINT "profiles_invitation_status_check" CHECK (("invitation_status" = ANY (ARRAY['pending'::"text", 'sent'::"text", 'delivered'::"text", 'bounced'::"text", 'complained'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


COMMENT ON TABLE "public"."profiles" IS 'Tabla de perfiles extendida con datos de contacto y legales.';



COMMENT ON COLUMN "public"."profiles"."role" IS 'Roles válidos: superadmin | ADMIN | OWNER | MEDICO | RECEPCIONISTA | PACIENTE | PACIENTE_DESCONOCIDO. OWNER = ADMIN + MEDICO en la misma persona (tiene fila en doctors). Accede a HCD como médico (vía su doctors.id), no como admin.';



COMMENT ON COLUMN "public"."profiles"."invitation_sent_at" IS 'Fecha y hora de la última invitación de acceso al portal enviada.';



CREATE TABLE IF NOT EXISTS "public"."resend_webhook_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "event_id" "text" NOT NULL,
    "event_type" "text" NOT NULL,
    "email" "text" NOT NULL,
    "flow" "text",
    "profile_id" "uuid",
    "raw_payload" "jsonb" NOT NULL,
    "received_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."resend_webhook_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."schedules" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "doctor_id" "uuid",
    "day_of_week" integer,
    "start_time" time without time zone NOT NULL,
    "end_time" time without time zone NOT NULL,
    "slot_duration" integer DEFAULT 30,
    "is_active" boolean DEFAULT true,
    CONSTRAINT "schedules_day_of_week_check" CHECK ((("day_of_week" >= 0) AND ("day_of_week" <= 6)))
);


ALTER TABLE "public"."schedules" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."studies_and_results" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "patient_id" "uuid",
    "consultation_id" "uuid",
    "study_type" "text",
    "study_date" "date",
    "results_notes" "text",
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"())
);


ALTER TABLE "public"."studies_and_results" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."system_settings" (
    "id" integer DEFAULT 1 NOT NULL,
    "commission_percentage" numeric DEFAULT 15,
    "currency_symbol" "text" DEFAULT '$'::"text",
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "business_name" "text" DEFAULT 'SistemTurnos'::"text",
    "business_type" "text" DEFAULT 'Salud'::"text",
    "opening_time" time without time zone DEFAULT '09:00:00'::time without time zone,
    "closing_time" time without time zone DEFAULT '18:00:00'::time without time zone,
    "currency" "text" DEFAULT 'ARS'::"text",
    CONSTRAINT "one_row_only" CHECK (("id" = 1))
);


ALTER TABLE "public"."system_settings" OWNER TO "postgres";


ALTER TABLE ONLY "public"."active_medications"
    ADD CONSTRAINT "active_medications_pkey" PRIMARY KEY ("id");



ALTER TABLE "public"."appointments"
    ADD CONSTRAINT "appointments_date_not_past" CHECK (("appointment_date" >= (("now"() AT TIME ZONE 'America/Argentina/Buenos_Aires'::"text"))::"date")) NOT VALID;



ALTER TABLE ONLY "public"."appointments"
    ADD CONSTRAINT "appointments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."audit_logs"
    ADD CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."clinics"
    ADD CONSTRAINT "clinics_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."consultations"
    ADD CONSTRAINT "consultations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."doctors"
    ADD CONSTRAINT "doctors_license_number_key" UNIQUE ("license_number");



ALTER TABLE ONLY "public"."doctors"
    ADD CONSTRAINT "doctors_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."health_insurances"
    ADD CONSTRAINT "health_insurances_name_key" UNIQUE ("name");



ALTER TABLE ONLY "public"."health_insurances"
    ADD CONSTRAINT "health_insurances_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."medical_records"
    ADD CONSTRAINT "medical_records_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."medications"
    ADD CONSTRAINT "medications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."patient_backgrounds"
    ADD CONSTRAINT "patient_backgrounds_pkey" PRIMARY KEY ("patient_id");



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."prescriptions"
    ADD CONSTRAINT "prescriptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."resend_webhook_events"
    ADD CONSTRAINT "resend_webhook_events_event_id_key" UNIQUE ("event_id");



ALTER TABLE ONLY "public"."resend_webhook_events"
    ADD CONSTRAINT "resend_webhook_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."schedules"
    ADD CONSTRAINT "schedules_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."studies_and_results"
    ADD CONSTRAINT "studies_and_results_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."system_settings"
    ADD CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."appointments"
    ADD CONSTRAINT "unique_appointment_slot" UNIQUE ("doctor_id", "appointment_date", "start_time");



CREATE INDEX "idx_audit_logs_clinic_id" ON "public"."audit_logs" USING "btree" ("clinic_id");



CREATE INDEX "idx_audit_logs_created_at" ON "public"."audit_logs" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_audit_logs_target_table" ON "public"."audit_logs" USING "btree" ("target_table");



CREATE INDEX "idx_audit_logs_user_id" ON "public"."audit_logs" USING "btree" ("user_id");



CREATE INDEX "idx_profiles_invitation_status" ON "public"."profiles" USING "btree" ("invitation_status") WHERE ("invitation_status" = ANY (ARRAY['bounced'::"text", 'complained'::"text", 'failed'::"text"]));



CREATE UNIQUE INDEX "idx_profiles_user_id" ON "public"."profiles" USING "btree" ("user_id") WHERE ("user_id" IS NOT NULL);



CREATE INDEX "idx_resend_webhook_events_email" ON "public"."resend_webhook_events" USING "btree" ("email");



CREATE INDEX "idx_resend_webhook_events_received_at" ON "public"."resend_webhook_events" USING "btree" ("received_at" DESC);



CREATE OR REPLACE TRIGGER "trg_audit_appointments" AFTER INSERT OR DELETE OR UPDATE ON "public"."appointments" FOR EACH ROW EXECUTE FUNCTION "public"."handle_audit_log"();



CREATE OR REPLACE TRIGGER "trg_audit_consultations" AFTER INSERT OR DELETE OR UPDATE ON "public"."consultations" FOR EACH ROW EXECUTE FUNCTION "public"."handle_audit_log"();



CREATE OR REPLACE TRIGGER "trg_audit_profiles" AFTER INSERT OR DELETE OR UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."handle_audit_log"();



ALTER TABLE ONLY "public"."active_medications"
    ADD CONSTRAINT "active_medications_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."appointments"
    ADD CONSTRAINT "appointments_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id");



ALTER TABLE ONLY "public"."appointments"
    ADD CONSTRAINT "appointments_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "public"."doctors"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."appointments"
    ADD CONSTRAINT "appointments_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."audit_logs"
    ADD CONSTRAINT "audit_logs_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."audit_logs"
    ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."consultations"
    ADD CONSTRAINT "consultations_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."consultations"
    ADD CONSTRAINT "consultations_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id");



ALTER TABLE ONLY "public"."consultations"
    ADD CONSTRAINT "consultations_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "public"."doctors"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."consultations"
    ADD CONSTRAINT "consultations_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."consultations"
    ADD CONSTRAINT "consultations_restricted_by_fkey" FOREIGN KEY ("restricted_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."doctors"
    ADD CONSTRAINT "doctors_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id");



ALTER TABLE ONLY "public"."doctors"
    ADD CONSTRAINT "doctors_sisa_verified_by_fkey" FOREIGN KEY ("sisa_verified_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."doctors"
    ADD CONSTRAINT "doctors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."medical_records"
    ADD CONSTRAINT "medical_records_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id");



ALTER TABLE ONLY "public"."medical_records"
    ADD CONSTRAINT "medical_records_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id");



ALTER TABLE ONLY "public"."medical_records"
    ADD CONSTRAINT "medical_records_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "public"."doctors"("id");



ALTER TABLE ONLY "public"."medical_records"
    ADD CONSTRAINT "medical_records_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."medications"
    ADD CONSTRAINT "medications_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id");



ALTER TABLE ONLY "public"."medications"
    ADD CONSTRAINT "medications_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "public"."doctors"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."medications"
    ADD CONSTRAINT "medications_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."patient_backgrounds"
    ADD CONSTRAINT "patient_backgrounds_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prescriptions"
    ADD CONSTRAINT "prescriptions_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id");



ALTER TABLE ONLY "public"."prescriptions"
    ADD CONSTRAINT "prescriptions_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "public"."doctors"("id");



ALTER TABLE ONLY "public"."prescriptions"
    ADD CONSTRAINT "prescriptions_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_health_insurance_id_fkey" FOREIGN KEY ("health_insurance_id") REFERENCES "public"."health_insurances"("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."schedules"
    ADD CONSTRAINT "schedules_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "public"."doctors"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."studies_and_results"
    ADD CONSTRAINT "studies_and_results_consultation_id_fkey" FOREIGN KEY ("consultation_id") REFERENCES "public"."consultations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."studies_and_results"
    ADD CONSTRAINT "studies_and_results_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



CREATE POLICY "Admin puede editar perfiles de su clinica" ON "public"."profiles" FOR UPDATE USING ((("public"."get_my_role"() = ANY (ARRAY['ADMIN'::"text", 'OWNER'::"text", 'RECEPCIONISTA'::"text", 'superadmin'::"text"])) AND ("clinic_id" = "public"."get_my_clinic_id"()))) WITH CHECK ((("public"."get_my_role"() = ANY (ARRAY['ADMIN'::"text", 'OWNER'::"text", 'RECEPCIONISTA'::"text", 'superadmin'::"text"])) AND ("clinic_id" = "public"."get_my_clinic_id"())));



CREATE POLICY "Admin puede eliminar perfiles de su clinica" ON "public"."profiles" FOR DELETE USING ((("public"."get_my_role"() = ANY (ARRAY['ADMIN'::"text", 'OWNER'::"text", 'superadmin'::"text"])) AND ("clinic_id" = "public"."get_my_clinic_id"())));



CREATE POLICY "Admins gestionan ajustes" ON "public"."system_settings" TO "authenticated" USING (("public"."get_my_role"() = 'ADMIN'::"text"));



CREATE POLICY "Admins gestionan schedules" ON "public"."schedules" USING (("public"."get_my_role"() = ANY (ARRAY['ADMIN'::"text", 'OWNER'::"text"])));



CREATE POLICY "Admins pueden gestionar doctors" ON "public"."doctors" USING (("public"."get_my_role"() = ANY (ARRAY['ADMIN'::"text", 'OWNER'::"text"])));



CREATE POLICY "Admins pueden gestionar la tabla doctors" ON "public"."doctors" USING (("public"."get_my_role"() = ANY (ARRAY['ADMIN'::"text", 'OWNER'::"text"]))) WITH CHECK (("public"."get_my_role"() = ANY (ARRAY['ADMIN'::"text", 'OWNER'::"text"])));



CREATE POLICY "Admins ven sus propios doctores" ON "public"."doctors" FOR SELECT TO "authenticated" USING (("clinic_id" = ( SELECT "profiles"."clinic_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))));



CREATE POLICY "Admins ven todos los turnos" ON "public"."appointments" USING (("public"."get_my_role"() = ANY (ARRAY['ADMIN'::"text", 'OWNER'::"text"])));



CREATE POLICY "Aislamiento multi-tenant para payments" ON "public"."payments" USING (("clinic_id" = ( SELECT "profiles"."clinic_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))));



CREATE POLICY "Allow authenticated read health_insurances" ON "public"."health_insurances" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Allow authenticated read schedules" ON "public"."schedules" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Authenticated users can read all appointments for slot filterin" ON "public"."appointments" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Clinic isolation for prescriptions" ON "public"."prescriptions" USING (("clinic_id" = ( SELECT "profiles"."clinic_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))));



CREATE POLICY "DELETE profiles" ON "public"."profiles" FOR DELETE USING ("public"."is_superadmin"());



CREATE POLICY "Edicion de perfil propio" ON "public"."profiles" FOR UPDATE TO "authenticated" USING (("auth"."uid"() = "id")) WITH CHECK (("auth"."uid"() = "id"));



CREATE POLICY "Enable insert for authenticated users" ON "public"."medications" FOR INSERT WITH CHECK (("auth"."role"() = 'authenticated'::"text"));



CREATE POLICY "Enable read access for authenticated users" ON "public"."medications" FOR SELECT USING (("auth"."role"() = 'authenticated'::"text"));



CREATE POLICY "Enable update for authenticated users" ON "public"."medications" FOR UPDATE USING (("auth"."role"() = 'authenticated'::"text"));



CREATE POLICY "INSERT profiles" ON "public"."profiles" FOR INSERT WITH CHECK (("public"."is_superadmin"() OR ("clinic_id" = "public"."get_my_clinic_id"())));



CREATE POLICY "Los médicos ven todos sus turnos asignados" ON "public"."appointments" USING (("auth"."uid"() IN ( SELECT "doctors"."user_id"
   FROM "public"."doctors"
  WHERE ("doctors"."id" = "appointments"."doctor_id"))));



CREATE POLICY "Los usuarios pueden editar su propio perfil" ON "public"."profiles" FOR UPDATE USING ((("id" = "auth"."uid"()) OR ("user_id" = "auth"."uid"())));



CREATE POLICY "Pacientes pueden actualizar sus turnos" ON "public"."appointments" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "appointments"."patient_id") AND ("profiles"."user_id" = "auth"."uid"())))));



CREATE POLICY "Pacientes pueden insertar sus turnos" ON "public"."appointments" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "appointments"."patient_id") AND ("profiles"."user_id" = "auth"."uid"())))));



CREATE POLICY "Pacientes pueden ver sus propios turnos" ON "public"."appointments" FOR SELECT USING ((("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."user_id" = "auth"."uid"()))) OR ("patient_id" = "auth"."uid"())));



CREATE POLICY "SELECT profiles" ON "public"."profiles" FOR SELECT USING ((("user_id" = "auth"."uid"()) OR ("id" = "auth"."uid"()) OR "public"."is_superadmin"() OR (("clinic_id" = "public"."get_my_clinic_id"()) AND (("public"."get_my_role"() = ANY (ARRAY['ADMIN'::"text", 'OWNER'::"text", 'RECEPCIONISTA'::"text", 'MEDICO'::"text"])) OR ("role" = ANY (ARRAY['MEDICO'::"text", 'OWNER'::"text"]))))));



CREATE POLICY "Staff can update profiles in their clinic" ON "public"."profiles" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "actor"
  WHERE ((("actor"."id" = "auth"."uid"()) OR ("actor"."user_id" = "auth"."uid"())) AND ("actor"."role" = ANY (ARRAY['ADMIN'::"text", 'OWNER'::"text", 'RECEPCIONISTA'::"text"])) AND ("actor"."clinic_id" = "profiles"."clinic_id"))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles" "actor"
  WHERE ((("actor"."id" = "auth"."uid"()) OR ("actor"."user_id" = "auth"."uid"())) AND ("actor"."role" = ANY (ARRAY['ADMIN'::"text", 'OWNER'::"text", 'RECEPCIONISTA'::"text"])) AND ("actor"."clinic_id" = "profiles"."clinic_id")))));



CREATE POLICY "Superadmin gestiona todos los doctores" ON "public"."doctors" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'superadmin'::"text"))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'superadmin'::"text")))));



CREATE POLICY "Superadmin todo clinicas" ON "public"."clinics" TO "authenticated" USING ("public"."is_superadmin"()) WITH CHECK ("public"."is_superadmin"());



CREATE POLICY "Todos pueden ver agendas" ON "public"."schedules" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Todos pueden ver doctores" ON "public"."doctors" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Todos pueden ver info clinica de medicos" ON "public"."doctors" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Users can update their own profile" ON "public"."profiles" FOR UPDATE USING ((("id" = "auth"."uid"()) OR ("user_id" = "auth"."uid"()))) WITH CHECK ((("id" = "auth"."uid"()) OR ("user_id" = "auth"."uid"())));



CREATE POLICY "Usuarios ven su propia clinica" ON "public"."clinics" FOR SELECT TO "authenticated" USING (("id" = "public"."get_my_clinic_id"()));



CREATE POLICY "Vision multidisciplinaria de medicacion" ON "public"."medications" TO "authenticated" USING (("clinic_id" = ( SELECT "profiles"."clinic_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"())))) WITH CHECK (("clinic_id" = ( SELECT "profiles"."clinic_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))));



CREATE POLICY "Vision multidisciplinaria de registros" ON "public"."medical_records" TO "authenticated" USING (("clinic_id" = ( SELECT "profiles"."clinic_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"())))) WITH CHECK (("clinic_id" = ( SELECT "profiles"."clinic_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))));



CREATE POLICY "Vision multidisciplinaria de turnos" ON "public"."appointments" USING (("clinic_id" = "public"."get_my_clinic_id"()));



ALTER TABLE "public"."active_medications" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "active_medications_delete" ON "public"."active_medications" FOR DELETE TO "authenticated" USING (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



CREATE POLICY "active_medications_insert" ON "public"."active_medications" FOR INSERT TO "authenticated" WITH CHECK (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



CREATE POLICY "active_medications_select" ON "public"."active_medications" FOR SELECT TO "authenticated" USING (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



CREATE POLICY "active_medications_update" ON "public"."active_medications" FOR UPDATE TO "authenticated" USING (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"())))) WITH CHECK (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



ALTER TABLE "public"."appointments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."audit_logs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "audit_logs_no_delete" ON "public"."audit_logs" FOR DELETE TO "authenticated" USING (false);



CREATE POLICY "audit_logs_no_update" ON "public"."audit_logs" FOR UPDATE TO "authenticated" USING (false);



CREATE POLICY "audit_logs_select_admin" ON "public"."audit_logs" FOR SELECT TO "authenticated" USING ((("clinic_id" = ( SELECT "profiles"."clinic_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"())
 LIMIT 1)) AND (( SELECT "profiles"."role"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"())
 LIMIT 1) = 'ADMIN'::"text")));



ALTER TABLE "public"."clinics" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."consultations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "consultations_insert_by_author" ON "public"."consultations" FOR INSERT TO "authenticated" WITH CHECK ((("clinic_id" = "public"."get_my_clinic_id"()) AND ("doctor_id" IN ( SELECT "doctors"."id"
   FROM "public"."doctors"
  WHERE ("doctors"."user_id" = "auth"."uid"())))));



CREATE POLICY "consultations_select_with_restriction" ON "public"."consultations" FOR SELECT TO "authenticated" USING ((("clinic_id" = "public"."get_my_clinic_id"()) AND (("is_private" = false) OR ("doctor_id" IN ( SELECT "doctors"."id"
   FROM "public"."doctors"
  WHERE ("doctors"."user_id" = "auth"."uid"()))) OR ("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."user_id" = "auth"."uid"()))) OR ("patient_id" = "auth"."uid"()) OR "public"."is_superadmin"())));



CREATE POLICY "consultations_update_by_author" ON "public"."consultations" FOR UPDATE TO "authenticated" USING ((("clinic_id" = "public"."get_my_clinic_id"()) AND ("doctor_id" IN ( SELECT "doctors"."id"
   FROM "public"."doctors"
  WHERE ("doctors"."user_id" = "auth"."uid"()))))) WITH CHECK ((("clinic_id" = "public"."get_my_clinic_id"()) AND ("doctor_id" IN ( SELECT "doctors"."id"
   FROM "public"."doctors"
  WHERE ("doctors"."user_id" = "auth"."uid"())))));



ALTER TABLE "public"."doctors" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."health_insurances" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."medical_records" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."medications" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."patient_backgrounds" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "patient_backgrounds_delete" ON "public"."patient_backgrounds" FOR DELETE TO "authenticated" USING (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



CREATE POLICY "patient_backgrounds_insert" ON "public"."patient_backgrounds" FOR INSERT TO "authenticated" WITH CHECK (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



CREATE POLICY "patient_backgrounds_select" ON "public"."patient_backgrounds" FOR SELECT TO "authenticated" USING (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



CREATE POLICY "patient_backgrounds_update" ON "public"."patient_backgrounds" FOR UPDATE TO "authenticated" USING (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"())))) WITH CHECK (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



ALTER TABLE "public"."payments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."prescriptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."resend_webhook_events" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "resend_webhook_events_block_writes" ON "public"."resend_webhook_events" TO "authenticated" USING (false) WITH CHECK (false);



CREATE POLICY "resend_webhook_events_select_superadmin" ON "public"."resend_webhook_events" FOR SELECT TO "authenticated" USING ("public"."is_superadmin"());



ALTER TABLE "public"."schedules" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."studies_and_results" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "studies_and_results_delete" ON "public"."studies_and_results" FOR DELETE TO "authenticated" USING (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



CREATE POLICY "studies_and_results_insert" ON "public"."studies_and_results" FOR INSERT TO "authenticated" WITH CHECK (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



CREATE POLICY "studies_and_results_select" ON "public"."studies_and_results" FOR SELECT TO "authenticated" USING (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



CREATE POLICY "studies_and_results_update" ON "public"."studies_and_results" FOR UPDATE TO "authenticated" USING (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"())))) WITH CHECK (("patient_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."clinic_id" = "public"."get_my_clinic_id"()))));



ALTER TABLE "public"."system_settings" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_my_clinic_id"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_clinic_id"() TO "anon";
GRANT ALL ON FUNCTION "public"."get_my_clinic_id"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_my_clinic_id"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_my_role"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_role"() TO "anon";
GRANT ALL ON FUNCTION "public"."get_my_role"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_my_role"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_user_role"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_user_role"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_user_role"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."handle_audit_log"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."handle_audit_log"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."handle_new_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."has_admin_role"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."has_admin_role"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_admin_role"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."has_clinical_role"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."has_clinical_role"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_clinical_role"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."insert_audit_log"("p_clinic_id" "uuid", "p_action" "text", "p_target_table" "text", "p_target_id" "uuid", "p_metadata" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."insert_audit_log"("p_clinic_id" "uuid", "p_action" "text", "p_target_table" "text", "p_target_id" "uuid", "p_metadata" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."insert_audit_log"("p_clinic_id" "uuid", "p_action" "text", "p_target_table" "text", "p_target_id" "uuid", "p_metadata" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_consultation_author"("p_consultation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_consultation_author"("p_consultation_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_consultation_author"("p_consultation_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."is_invitation_status_upgrade"("current_status" "text", "new_status" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."is_invitation_status_upgrade"("current_status" "text", "new_status" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_invitation_status_upgrade"("current_status" "text", "new_status" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_superadmin"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_superadmin"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_superadmin"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_superadmin"() TO "service_role";



GRANT ALL ON FUNCTION "public"."verificar_identidad_paciente"("p_dni" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."verificar_identidad_paciente"("p_dni" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."verificar_identidad_paciente"("p_dni" "text") TO "service_role";



GRANT ALL ON TABLE "public"."active_medications" TO "anon";
GRANT ALL ON TABLE "public"."active_medications" TO "authenticated";
GRANT ALL ON TABLE "public"."active_medications" TO "service_role";



GRANT ALL ON TABLE "public"."appointments" TO "anon";
GRANT ALL ON TABLE "public"."appointments" TO "authenticated";
GRANT ALL ON TABLE "public"."appointments" TO "service_role";



GRANT ALL ON TABLE "public"."audit_logs" TO "anon";
GRANT ALL ON TABLE "public"."audit_logs" TO "authenticated";
GRANT ALL ON TABLE "public"."audit_logs" TO "service_role";



GRANT ALL ON TABLE "public"."clinics" TO "anon";
GRANT ALL ON TABLE "public"."clinics" TO "authenticated";
GRANT ALL ON TABLE "public"."clinics" TO "service_role";



GRANT ALL ON TABLE "public"."consultations" TO "anon";
GRANT ALL ON TABLE "public"."consultations" TO "authenticated";
GRANT ALL ON TABLE "public"."consultations" TO "service_role";



GRANT ALL ON TABLE "public"."doctors" TO "anon";
GRANT ALL ON TABLE "public"."doctors" TO "authenticated";
GRANT ALL ON TABLE "public"."doctors" TO "service_role";



GRANT ALL ON TABLE "public"."health_insurances" TO "anon";
GRANT ALL ON TABLE "public"."health_insurances" TO "authenticated";
GRANT ALL ON TABLE "public"."health_insurances" TO "service_role";



GRANT ALL ON TABLE "public"."medical_records" TO "anon";
GRANT ALL ON TABLE "public"."medical_records" TO "authenticated";
GRANT ALL ON TABLE "public"."medical_records" TO "service_role";



GRANT ALL ON TABLE "public"."medications" TO "anon";
GRANT ALL ON TABLE "public"."medications" TO "authenticated";
GRANT ALL ON TABLE "public"."medications" TO "service_role";



GRANT ALL ON TABLE "public"."patient_backgrounds" TO "anon";
GRANT ALL ON TABLE "public"."patient_backgrounds" TO "authenticated";
GRANT ALL ON TABLE "public"."patient_backgrounds" TO "service_role";



GRANT ALL ON TABLE "public"."payments" TO "anon";
GRANT ALL ON TABLE "public"."payments" TO "authenticated";
GRANT ALL ON TABLE "public"."payments" TO "service_role";



GRANT ALL ON TABLE "public"."prescriptions" TO "anon";
GRANT ALL ON TABLE "public"."prescriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."prescriptions" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."resend_webhook_events" TO "anon";
GRANT ALL ON TABLE "public"."resend_webhook_events" TO "authenticated";
GRANT ALL ON TABLE "public"."resend_webhook_events" TO "service_role";



GRANT ALL ON TABLE "public"."schedules" TO "anon";
GRANT ALL ON TABLE "public"."schedules" TO "authenticated";
GRANT ALL ON TABLE "public"."schedules" TO "service_role";



GRANT ALL ON TABLE "public"."studies_and_results" TO "anon";
GRANT ALL ON TABLE "public"."studies_and_results" TO "authenticated";
GRANT ALL ON TABLE "public"."studies_and_results" TO "service_role";



GRANT ALL ON TABLE "public"."system_settings" TO "anon";
GRANT ALL ON TABLE "public"."system_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."system_settings" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







