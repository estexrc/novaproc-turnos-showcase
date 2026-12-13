# Agenda y turnos

> agenda-turnos · v1.1 · Cubre hasta: F09 (notificaciones por email) · Actualizado: 2026-06-30

**Para quién**: equipo de la clínica (recepción, médicos, owner, administración), según los permisos de cada rol.
**Qué cubre**: el calendario y la gestión diaria de los turnos — el centro neurálgico de la operación.
**Precondiciones**: que exista al menos un profesional con su agenda (horarios) configurada. Sin agenda cargada, el calendario aparece vacío y no se pueden tomar turnos.

Esta es probablemente la pantalla donde más tiempo vas a pasar. Acá se ve la jornada, se agenda, se marca quién vino y quién no, y se gestionan cancelaciones y bloqueos. Está pensada para moverse rápido una vez que le tomás la mano.

> **Quién puede hacer qué** — el **médico** ve su propia agenda y atiende, pero **no crea, cancela ni bloquea turnos**; de eso se encargan recepción, administración u owner. Donde una acción no aplica a un rol, lo aclaramos.

---

## Cambiar la vista del calendario (Mes / Semana / Día) <!-- ID: CA1 -->

**Qué es y cuándo lo usás**: para mirar la agenda con más o menos detalle. **Día** es lo más usado en la operación diaria; **Mes** te da el panorama general.

![selector de vista Mes/Semana/Día](../_assets/agenda-turnos/CA1.png)

**Cómo se hace**:
1. Arriba del calendario, elegí **Mes**, **Semana** o **Día**.

---

## Moverte entre fechas <!-- ID: CA2 -->

**Qué es y cuándo lo usás**: para ir a otro día, semana o mes.

**Cómo se hace**:
1. Usá las flechas **◀ / ▶** para avanzar o retroceder.
2. El botón **Hoy** te devuelve a la fecha actual.

---

## Elegir el profesional <!-- ID: CA3 -->

**Qué es y cuándo lo usás**: para ver la agenda de un profesional puntual. Es necesario tener uno seleccionado para poder agendar.

![selector de profesional](../_assets/agenda-turnos/CA3.png)

**Cómo se hace**:
1. En el selector de profesional, elegí a quién querés ver.

**Si algo no sale como esperás**:
- *No aparece nadie para seleccionar*: todavía no hay profesionales cargados con agenda. (En una clínica, eso lo carga administración, no recepción.)

**Bueno saber**: el **médico** no ve este selector — siempre mira su propia agenda. En un consultorio de un solo profesional (**owner**), el profesional ya viene fijado; si el owner aún no completó su ficha, el sistema se lo va a pedir antes de dejar agendar.

---

## Ver la agenda en grilla <!-- ID: CA4 -->

**Qué es y cuándo lo usás**: la grilla muestra los horarios de atención del profesional y los turnos ya tomados, ubicados en su franja.

![grilla de agenda en vista Día](../_assets/agenda-turnos/CA4.png)

**Cómo se hace**:
1. Con un profesional seleccionado, mirá la grilla según la vista elegida.

**Si algo no sale como esperás**:
- *Te dice que no hay atención esa semana o ese día (**Sin atención este día. El profesional no tiene horarios configurados para esta fecha.**)*: el profesional no tiene horarios configurados para esos días. Hay que cargarle la agenda (ver la guía *Configuración de la clínica*).

---

## Ver la agenda del día <!-- ID: TU1 -->

**Qué es y cuándo lo usás**: la pantalla operativa principal del día — la lista de turnos de la jornada, lista para gestionar.

![agenda del día con la lista de turnos](../_assets/agenda-turnos/TU1.png)

**Cómo se hace**:
1. Entrá a **Turnos** (para el médico aparece como **Agenda del Día**).
2. Cada fila/tarjeta muestra el paciente, el horario y el estado.

**Si algo no sale como esperás**:
- *No hay turnos (**No hay turnos registrados para hoy.**)*: no hay citas para la fecha seleccionada.

**Bueno saber**: el médico la ve enfocada en atender; recepción y administración, enfocada en gestionar la asistencia. Es la misma agenda con dos miradas.

---

## Filtrar la agenda del día por profesional <!-- ID: TU2 -->

**Qué es y cuándo lo usás**: cuando hay varios profesionales y querés ver solo uno, o la clínica completa.

**Cómo se hace**:
1. Usá el selector de profesional (**Ver clínica general** para ver la clínica general).

**Bueno saber**: disponible para **recepción** y **administración**.

---

## Buscar dentro de los turnos del día <!-- ID: TU3 -->

**Qué es y cuándo lo usás**: para encontrar rápido a un paciente en la jornada, sin recorrer toda la lista.

**Cómo se hace**:
1. Escribí el nombre del paciente o el DNI en el buscador (**Buscar por paciente o DNI...**).

---

## Ver el detalle de un turno <!-- ID: TU8 -->

**Qué es y cuándo lo usás**: para ver los datos completos de una cita.

**Cómo se hace**:
1. Tocá el turno para abrir su detalle (paciente, profesional, fecha, hora, estado).

---

## Marcar asistencia desde el calendario <!-- ID: CA8 -->

**Qué es y cuándo lo usás**: desde el detalle de un turno en el calendario, registrar si el paciente asistió o faltó.

![detalle de turno con los botones de asistencia](../_assets/agenda-turnos/CA8.png)

**Cómo se hace**:
1. Abrí el turno en el calendario.
2. Marcá **Asistió** o **Faltó** (también podés cancelar o, si es un bloqueo, liberarlo).

**Bueno saber**: el médico puede ver el detalle, pero los botones para cambiar el estado los usan recepción, administración u owner.

---

## Registrar asistencia desde la agenda del día <!-- ID: TU6 -->

**Qué es y cuándo lo usás**: el flujo típico de recepción a medida que llegan los pacientes — el "ticking" del mostrador.

**Cómo se hace**:
1. En la fila del turno, marcá **Asistió** o **Faltó**.

**Bueno saber**: lo usan recepción, administración y owner. No el médico. Marcar "Asistió" es además lo que le habilita al médico el botón de atender.

---

## Crear un turno desde el calendario <!-- ID: CA5 -->

**Qué es y cuándo lo usás**: agendar tocando directamente un horario libre en la grilla — práctico cuando ya estás mirando el calendario.

**Cómo se hace**:
1. Tocá un slot libre del profesional.
2. Completá los datos del paciente y confirmá. La hora queda fijada al horario que elegiste.

**Bueno saber**: lo usan recepción, administración y owner. El médico no agenda.

---

## Agendar con el asistente "Nueva Cita" (3 pasos) <!-- ID: TU4 -->

**Qué es y cuándo lo usás**: la forma guiada de tomar un turno desde la pantalla de Turnos. Es el camino recomendado cuando no estás mirando el calendario.

![asistente Nueva Cita, paso 1](../_assets/agenda-turnos/TU4.png)

**Cómo se hace**:
1. **Paso 1**: buscá y elegí el paciente (escribí al menos 2 letras).
2. **Paso 2**: elegí especialidad, profesional y fecha.
3. **Paso 3**: elegí el horario libre y confirmá con **Confirmar Cita**.

**Si algo no sale como esperás**:
- *No hay horarios disponibles. Probá otra fecha o profesional.*: proba otra fecha o profesional, ese día no hay mas turnos disponibles. 
- *(Owner sin ficha)* *Te pide completar la ficha (**No hay horarios disponibles. Probá otra fecha o profesional.**)*.
- *Error al agendar*: el horario pudo ocuparse justo antes; reintentá con otro.

**Bueno saber**: requiere que el paciente ya esté registrado. Al confirmar, el paciente recibe un correo con la cita y un archivo de calendario.

---

## Atención espontánea / sobreturno <!-- ID: TU5 -->

**Qué es y cuándo lo usás**: para registrar a un paciente que llega sin turno — una urgencia o un walk-in.

**Cómo se hace**:
1. Tocá **Atención Espontánea**.
2. El sistema usa el primer horario libre o crea un sobreturno, ya marcado como atendido.

**Bueno saber**: lo usan recepción, administración y owner. Por su naturaleza, este registro no dispara correos al paciente.

---

## Atender un turno (abrir la historia clínica) <!-- ID: TU9 -->

**Qué es y cuándo lo usás**: el médico (u owner) inicia la atención de un paciente que ya está presente.

![tarjeta de turno con el botón Atender habilitado](../_assets/agenda-turnos/TU9.png)

**Cómo se hace**:
1. En la agenda del día, tocá **Atender** en el turno.
2. Se abre la historia clínica del paciente (ver *Historia clínica*).

**Si algo no sale como esperás**:
- *El botón dice "esperando en recepción"*: el turno todavía no fue marcado como presente. Recepción tiene que marcar "Asistió" primero.

**Bueno saber**: disponible para médico y owner.

---

## Confirmar la cancelación de un turno <!-- ID: CA9 -->

**Qué es y cuándo lo usás**: el paso de confirmación al cancelar desde el calendario.

**Cómo se hace**:
1. Al cancelar, confirmá en el aviso. Podés dejar un motivo (opcional).

**Bueno saber**: no aplica al médico.

---

## Cancelar un turno (con motivo) <!-- ID: TU7 -->

**Qué es y cuándo lo usás**: anular una cita desde la pantalla de Turnos. Libera el horario para otros pacientes de inmediato.

**Cómo se hace**:
1. En el turno, elegí cancelar.
2. Opcionalmente, indicá el motivo y confirmá con **Eliminar turno**.

**Bueno saber**: lo usan recepción, administración y owner. Al cancelar, el paciente queda notificado por correo automáticamente.

---

## Bloquear un horario puntual <!-- ID: CA6 -->

**Qué es y cuándo lo usás**: reservar un hueco de la agenda para que no se pueda agendar ahí (un almuerzo, una reunión, un trámite).

**Cómo se hace**:
1. Tocá el horario y elegí **Bloqueo** en el rincon inferior izquierdo.
2. Opcionalmente, escribí un motivo y confirmá.

**Si algo no sale como esperás**:
- *Hay turnos ya agendados en ese horario*: el sistema te avisa; gestioná esos turnos antes de bloquear.

**Bueno saber**: lo usan recepción, administración y owner. La fecha y la hora ya vienen seleccionadas desde el calendario, no se pueden modificar. 

---

## Bloquear un rango de la agenda <!-- ID: CA7 -->

**Qué es y cuándo lo usás**: bloquear varios días u horarios de una sola vez — vacaciones, un congreso, una licencia.

![formulario de bloqueo por rango](../_assets/agenda-turnos/CA7.png)

**Cómo se hace**:
1. Abrí **Bloquear Rango**.
2. Completá profesional, fechas, horas, días y motivo. Confirmá.

**Si algo no sale como esperás**:
- *El rango no contiene horarios aplicables*: revisá que las fechas y horas caigan dentro de la agenda del profesional.
- *Hay turnos en el rango*: gestionalos antes de bloquear.

**Bueno saber**: pensado para quienes gestionan la agenda (administración, owner, recepción).

---

## Liberar un horario bloqueado <!-- ID: TU11 -->

**Qué es y cuándo lo usás**: deshacer un bloqueo para que el horario vuelva a estar disponible.

**Cómo se hace**:
1. Abrí el bloqueo y elegí liberarlo (**Desbloquear y liberar horario**).

---

## Ver turnos "fuera de horario" <!-- ID: CA10 -->

**Qué es y cuándo lo usás**: una sección que muestra turnos cuya hora no cae exactamente en la grilla del profesional, para que no queden ocultos.

**Cómo se hace**:
1. En las vistas Día y Semana, anda hasta el final de la pantalla y abrí la sección **Fuera de horario**. Solo aparecera si se otorgaron turnos fuera del horario de atención.

**Bueno saber**: suele tratarse de sobreturnos o atenciones espontáneas. Que aparezcan acá es a propósito: evita que un turno "raro" se pierda de vista.

---

## Consultar el archivo histórico de turnos <!-- ID: TU10 -->

**Qué es y cuándo lo usás**: para trazabilidad — ver turnos pasados con filtros.

![archivo de turnos con filtros](../_assets/agenda-turnos/TU10.png)

**Cómo se hace**:
1. Entrá al **Historial Turnos**.
2. Filtrá por período (mes), profesional o estado. Usá **Limpiar Filtros** para reiniciar.

**Si algo no sale como esperás**:
- *Sin resultados (**Sin resultados encontrados**)*: ajustá los filtros.