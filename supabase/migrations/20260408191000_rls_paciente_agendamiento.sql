-- RLS para que Pacientes puedan ver Médicos y Agendas
-- Este parche habilita la carga de datos en la vista de Reservar Turno

-- 1. Doctores: Todos los usuarios autenticados pueden ver la lista de profesionales
DROP POLICY IF EXISTS "Todos pueden ver doctores" ON public.doctors;
CREATE POLICY "Todos pueden ver doctores" 
ON public.doctors FOR SELECT 
TO authenticated
USING (true);

-- 2. Perfiles: Los pacientes necesitan ver el Nombre y Avatar del médico
-- Actualizamos la política existente para incluir la visibilidad de Médicos
DROP POLICY IF EXISTS "Los usuarios pueden ver su propio perfil" ON public.profiles;
CREATE POLICY "Los usuarios pueden ver su propio perfil y pacientes ver medicos" 
ON public.profiles FOR SELECT 
TO authenticated
USING (
  id = auth.uid() 
  OR user_id = auth.uid() 
  OR role = 'MEDICO'
);

-- 3. Agendas: Los pacientes necesitan ver los horarios de atención para generar slots
DROP POLICY IF EXISTS "Todos pueden ver agendas" ON public.schedules;
CREATE POLICY "Todos pueden ver agendas" 
ON public.schedules FOR SELECT 
TO authenticated
USING (true);
