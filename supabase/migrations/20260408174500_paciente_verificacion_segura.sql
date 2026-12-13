-- Agregar columna user_id a la tabla profiles
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_user_id ON public.profiles(user_id) WHERE user_id IS NOT NULL;

-- Función de Verificación de Identidad por DNI y Email
CREATE OR REPLACE FUNCTION public.verificar_identidad_paciente(p_dni TEXT)
RETURNS JSONB AS $$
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
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- PARCHE DE RLS (Row Level Security)
-- Permitir acceso a perfiles por ID o user_id
DROP POLICY IF EXISTS "Los usuarios pueden ver su propio perfil" ON public.profiles;
CREATE POLICY "Los usuarios pueden ver su propio perfil" 
ON public.profiles FOR SELECT 
USING (id = auth.uid() OR user_id = auth.uid());

DROP POLICY IF EXISTS "Los usuarios pueden editar su propio perfil" ON public.profiles;
CREATE POLICY "Los usuarios pueden editar su propio perfil" 
ON public.profiles FOR UPDATE
USING (id = auth.uid() OR user_id = auth.uid());

-- Permitir acceso a turnos (appointments) por vinculación de perfil
DROP POLICY IF EXISTS "Pacientes pueden ver sus propios turnos" ON public.appointments;
CREATE POLICY "Pacientes pueden ver sus propios turnos" 
ON public.appointments FOR SELECT
USING (
  patient_id IN (
    SELECT id FROM public.profiles WHERE user_id = auth.uid()
  ) OR patient_id = auth.uid()
);

-- Comentario de seguridad
COMMENT ON FUNCTION public.verificar_identidad_paciente(TEXT) IS 'Vincula un usuario de Auth a un perfil preexistente validando coincidencia de DNI y Email (JWT).';
