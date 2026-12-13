# Flujo: El paciente se autogestiona

> flujo-autogestion-paciente · v0.5 (borrador — pendiente de validación en local) · Cubre hasta: F09 · Actualizado: 2026-06-30

**Para quién**: pacientes.
**Qué resuelve**: el recorrido completo del paciente, desde que crea su cuenta hasta que tiene un turno reservado.
**Antes de empezar**: tener el link de registro que comparte el consultorio (o haber recibido una invitación por correo).

Este es el camino que recorre un paciente nuevo la primera vez. Tiene unos pasos extra al inicio (confirmar email, verificar DNI) que son por seguridad y suceden una sola vez; después, reservar es cuestión de segundos.

---

## Crear tu cuenta y entrar por primera vez

1. **Abrí el link de registro** del consultorio y completá tus datos: nombre, DNI, fecha de nacimiento, correo y una contraseña. Aceptá los términos. *(acceso · AU2)*
   - *Variante*: si el consultorio te **invitó por correo** en lugar de darte el link, abrí ese correo y, en el primer ingreso, **creá tu contraseña**. *(acceso · AU7)*
2. **Confirmá tu email**: abrí el correo que te llega y seguí el link. *(acceso · AU3)*
3. **Verificá tu identidad** ingresando tu DNI (una sola vez). Con esto tu cuenta queda vinculada a tu ficha. *(acceso · AU6)*

## Reservar tu turno

4. Ya en el portal, entrá a **Reservar Turno** y mirá la **cartilla de profesionales**. *(portal-paciente · PA15)*
5. **Buscá** al profesional o filtrá por especialidad, y tocá **Agendar Turno**. *(portal-paciente · PA16 / PA17)*
6. **Elegí la fecha** (el sistema te propone el próximo día con lugar) y el **horario** libre. *(portal-paciente · PA18 / PA19)*
7. **Confirmá**: vas a ver "¡Turno Agendado!" y recibís un correo con los datos y un archivo de calendario. *(portal-paciente · PA20)*

## Después

8. Desde **Mis Turnos** podés ver tus próximas citas y, si hace falta, **cancelar** o **reprogramar** (en general, hasta 1 hora antes). *(portal-paciente · PA5 / PA6 / PA7)*

---

> **Pendiente de validación (CC, en local)**: recorrer el alta completa con un paciente de prueba, completar los `[botón: ...]` / `[mensaje: ...]` de cada pantalla, capturar las pantallas del primer ingreso y la reserva, y **confirmar el orden real de los pasos iniciales** (contraseña → DNI → términos). Al validarse, esta guía pasa a v1.0.