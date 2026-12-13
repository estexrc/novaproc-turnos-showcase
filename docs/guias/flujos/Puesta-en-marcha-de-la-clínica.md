# Flujo: Puesta en marcha de la clínica

> flujo-puesta-en-marcha · v0.5 (borrador — pendiente de validación en local) · Cubre hasta: F-SHIFT-DUR-CLEANUP · Actualizado: 2026-06-30

**Para quién**: owner (consultorio unipersonal) y administración (clínica con varios profesionales).
**Qué resuelve**: llevar el consultorio de cero a poder agendar turnos y recibir pacientes.
**Antes de empezar**: tener tu cuenta de owner o administración ya creada.

Esta es la secuencia de arranque. El orden no es decorativo: cada paso habilita al siguiente, y saltearse uno suele ser la causa de "no me deja agendar". Hay **dos caminos** según tu caso: si sos un profesional solo, seguí **Owner**; si administrás una clínica con varios médicos, seguí **Administración**.

---

## Camino Owner (consultorio unipersonal)

1. **Iniciá sesión** y entrá a tu panel. *(acceso · AU1)*
2. **Cargá los datos de tu consultorio**: nombre comercial, rubro y horarios de apertura. *(config-clinica · AJ1)*
3. **Completá tu ficha médica**: especialidad, matrícula y datos profesionales. Este es el paso que enciende tu agenda. *(config-clinica · AJ3)*
4. **Configurá tus horarios de atención**: por cada día (lunes a viernes), los bloques y la duración de cada turno. *(config-clinica · AJ5)*
5. **Copiá el link de registro de pacientes** y compartilo por WhatsApp/Instagram para que se registren y queden vinculados a tu consultorio. *(config-clinica · AJ2)*
6. *(Opcional)* **Sumá una recepcionista** a tu equipo. *(staff · US3)*
7. **Listo**: ya podés agendar turnos y tus pacientes pueden reservar online.

> **Punto de control**: si al ir a agendar el sistema te pide completar tu ficha, volvé al paso 3 — la ficha guardada es la que habilita los horarios.

---

## Camino Administración (clínica con varios profesionales)

1. **Iniciá sesión** y entrá a tu panel. *(acceso · AU1)*
2. **Configurá los datos del negocio**: nombre y horarios. *(config-clinica · AJ1)*
3. **Cargá el primer profesional**: datos personales, matrícula y especialidad, con una contraseña temporal. Confirmá que verificaste la matrícula en el registro oficial. *(config-clinica · PR2)*
4. **Configurá la agenda semanal del profesional**: días, bloques y duración de turno. *(config-clinica · PR4)*
5. *(Repetí 3–4 por cada profesional de la clínica.)*
6. *(Opcional)* **Cargá el equipo de recepción/administración**. *(staff · US3)*
7. **Listo**: cada profesional con agenda ya aparece en el calendario y en la cartilla; se pueden tomar turnos.

> **Punto de control**: un profesional sin agenda configurada no muestra horarios disponibles. Si su calendario aparece vacío, revisá el paso 4.

---

> **Pendiente de validación (CC, en local)**: recorrer ambos caminos y completar los `[botón: ...]` / `[mensaje: ...]` de cada paso, capturar las pantallas clave (`📷` en las piezas referenciadas) y confirmar los estados de transición. Al validarse, esta guía pasa a v1.0.