# Flujo: Ciclo completo de un turno

> flujo-ciclo-turno · v0.5 (borrador — pendiente de validación en local) · Cubre hasta: F09 · Actualizado: 2026-06-30

**Para quién**: recepción y médico (en un consultorio unipersonal, el owner cumple ambos papeles).
**Qué resuelve**: el recorrido completo de un turno, desde que se agenda hasta que el médico cierra la consulta.
**Antes de empezar**: que el profesional tenga su agenda configurada (ver *Puesta en marcha de la clínica*).

Este es el flujo más importante del día a día, y cruza dos roles: recepción prepara y recibe, el médico atiende. Verlo completo ayuda a entender por qué cada parte importa — por ejemplo, por qué el médico no puede "atender" hasta que recepción marca la llegada.

---

## Parte de recepción

1. **¿El paciente es nuevo?** Si no está en el sistema, **dalo de alta** (datos personales, contacto, cobertura). Si ya existe, **buscalo**. *(pacientes · PAC3 / PAC2)*
2. **Agendá el turno** con el asistente de Nueva Cita: elegí el paciente, la especialidad/profesional, la fecha y el horario libre. Confirmá. *(agenda-turnos · TU4)*
   - Al confirmar, el paciente recibe un correo con la cita y un archivo de calendario.
3. **Cuando el paciente llega**, marcá su asistencia: **Asistió**. *(agenda-turnos · TU6)*
   - Si no se presenta, marcá **Faltó**; si avisa antes, **cancelá** con motivo (queda notificado y el horario se libera). *(agenda-turnos · TU6 / TU7)*

## Parte del médico

4. En tu **Agenda del Día**, el turno del paciente presente habilita **Atender**. Tocalo para abrir su historia clínica. *(agenda-turnos · TU9)*
   - Si el botón dice "esperando en recepción", todavía no fue marcado como presente — volvé al paso 3. (Por eso recepción y médico están encadenados.)
5. **Registrá la atención** en la historia clínica:
   - Cargá los **signos vitales**. *(historia-clinica · HC3)*
   - Completá el **motivo de consulta** y la **evolución**. *(historia-clinica · HC6)*
   - Si corresponde, **agregá medicación** y revisá **antecedentes**. *(historia-clinica · HC9 / HC7)*
6. **Guardá la consulta**: queda registrada y el turno pasa a atendido. Si querés, exportá el PDF. *(historia-clinica · HC5)*

---

> **Resultado**: el turno queda cerrado como atendido, con la consulta registrada en la historia del paciente. Más adelante, el paciente puede pedir una nueva consulta a partir de esta. *(portal-paciente · PA10)*

> **Pendiente de validación (CC, en local)**: recorrer el ciclo completo con datos de prueba, completar los `[botón: ...]` / `[mensaje: ...]` de cada paso, capturar las pantallas clave y confirmar los estados de transición del turno (confirmado → presente → atendido). Al validarse, esta guía pasa a v1.0.