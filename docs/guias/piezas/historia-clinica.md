# Historia clínica

> historia-clinica · v1.1 · Cubre hasta: F-RLS-PATIENT-SCOPING · Actualizado: 2026-06-30

**Para quién**: médicos y owner (los únicos con acceso a la historia clínica).
**Qué cubre**: la atención clínica del paciente — ficha, signos vitales, evolución, antecedentes, medicación y consultas previas.
**Precondiciones**: se abre desde la ficha del paciente (**Abrir Historia Clínica**) o desde la agenda del día (**Atender**). No tiene una entrada propia en el menú.

La historia clínica es el registro médico del paciente y el lugar donde transcurre la atención. Está pensada para acompañar la consulta: ves de un lado los datos del paciente y su historial, y del otro registrás lo de hoy.

> **El concepto que más conviene entender**: poder **editar o solo consultar** no depende de tu rol, sino del **estado de la atención**. Cuando atendés un turno en curso, la historia está en modo edición. Si entraste sin un turno activo, o la consulta ya fue cerrada, la ves en modo solo lectura. Si algo "no te deja escribir", casi siempre es esto — no un permiso faltante.

---

## Ver la ficha del paciente <!-- ID: HC1 -->

**Qué es y cuándo lo usás**: el panel fijo con los datos del paciente, siempre visible mientras lo atendés (documento, número de historia, nacimiento, cobertura, contacto de emergencia).

![panel de ficha del paciente dentro de la HCD](../_assets/historia-clinica/HC1.png)

**Cómo se hace**:
1. Al abrir la historia clínica, el panel del paciente aparece a un costado.

---

## Ver los signos vitales actuales <!-- ID: HC2 -->

**Qué es y cuándo lo usás**: el último registro de talla, peso, IMC, presión, frecuencia, temperatura y saturación.

![grilla de signos vitales](../_assets/historia-clinica/HC2.png)

**Cómo se hace**:
1. Mirá la grilla de signos vitales (los valores sin cargar aparecen con un guion).

---

## Ver la medicación <!-- ID: HC8 -->

**Qué es y cuándo lo usás**: consultar la medicación activa y la histórica del paciente.

**Cómo se hace**:
1. Abrí la sección de medicación.

**Si algo no sale como esperás**:
- *No hay medicación activa (**NO HAY MEDICACIÓN ACTIVA**)*: el paciente no tiene indicaciones vigentes registradas.

---

## Ver las consultas previas <!-- ID: HC11 -->

**Qué es y cuándo lo usás**: la línea de tiempo de atenciones anteriores del paciente.

![línea de tiempo de consultas previas](../_assets/historia-clinica/HC11.png)

**Cómo se hace**:
1. Recorré el historial de consultas.

**Si algo no sale como esperás**:
- *Una consulta aparece como restringida (**Consulta restringida - Contactá al profesional para más información sobre esta consulta.**)*: otro profesional limitó su visibilidad. Contactá al profesional para más información.

**Bueno saber**: que una consulta esté restringida no es un error ni una falla — es una decisión del profesional que la registró.

---

## Ver el detalle de una consulta <!-- ID: HC12 -->

**Qué es y cuándo lo usás**: abrir una atención previa para leer lo que se registró.

**Cómo se hace**:
1. En la línea de tiempo, abrí la consulta que te interese.

**Bueno saber**: el acceso a una consulta queda registrado en la auditoría del sistema — algo esperable en un registro médico.

---

## Registrar la evolución (consulta de hoy) <!-- ID: HC6 -->

**Qué es y cuándo lo usás**: el núcleo de la atención. Dejás asentado el motivo de consulta y el examen físico / evolución del día.

![campos de Motivo de Consulta y Evolución](../_assets/historia-clinica/HC6.png)

**Cómo se hace**:
1. Con una atención en curso, completá **Motivo de Consulta** y **Examen Físico y Evolución**.

**Si algo no sale como esperás**:
- *Te avisa que no hay una consulta activa (**No hay una consulta activa para este paciente. Inicie una atención desde la agenda para registrar una evolución.**)*: iniciá la atención desde la agenda (**Atender**) para poder registrar. Sin un turno activo, la historia está en solo lectura.

---

## Cargar o actualizar signos vitales <!-- ID: HC3 -->

**Qué es y cuándo lo usás**: registrar las mediciones de la consulta actual.

**Cómo se hace**:
1. Abrí **Cargar Valores**.
2. Completá los valores y guardá.

**Bueno saber**: disponible mientras la consulta está en curso (no en modo solo lectura).

---

## Agregar medicación <!-- ID: HC9 -->

**Qué es y cuándo lo usás**: indicar un nuevo medicamento al paciente.

**Cómo se hace**:
1. Abrí el formulario de medicación.
2. Completá los campos obligatorios y guardá.

**Bueno saber**: disponible con la consulta en curso.

---

## Ver y editar antecedentes <!-- ID: HC7 -->

**Qué es y cuándo lo usás**: registrar antecedentes personales, familiares y hábitos del paciente.

![secciones de antecedentes con la alerta de alergias](../_assets/historia-clinica/HC7.png)

**Cómo se hace**:
1. Abrí cada sección (Personales / Familiares / Hábitos) y completala.
2. Guardá.

**Bueno saber**: las **alergias importantes** se destacan en rojo para que salten a la vista de cualquier profesional que abra la historia. Editable con la consulta en curso.

---

## Guardar la consulta / exportar PDF <!-- ID: HC5 -->

**Qué es y cuándo lo usás**: cerrar la atención del día y, si querés, generar un PDF.

**Cómo se hace**:
1. Con la evolución cargada, tocá **Guardar Consulta**: la consulta queda registrada y el turno pasa a atendido.
2. En una consulta ya finalizada, podés apretar el boton **Exportar PDF** para descargar el PDF.

---

## Suspender una medicación <!-- ID: HC10 -->

**Qué es y cuándo lo usás**: dar de baja una indicación vigente, dejando registro del motivo.

**Cómo se hace**:
1. En la medicación activa, elegí suspender.
2. Indicá el motivo y confirmá.

**Bueno saber**: disponible con la consulta en curso.

---

## Ver el historial de signos vitales <!-- ID: HC4 -->

**Qué es y cuándo lo usás**: comparar la evolución de las mediciones en el tiempo.

**Cómo se hace**:
1. Abrí el historial de signos vitales (tabla por fecha).

**Si algo no sale como esperás**:
- *No hay registros (**No hay registros de signos vitales.**)*: todavía no se cargó ninguna medición.

---

## Restringir o liberar la visibilidad de una consulta <!-- ID: HC13 -->

**Qué es y cuándo lo usás**: limitar que otros profesionales de la clínica vean una consulta tuya (o volver a hacerla visible).

**Cómo se hace**:
1. En una consulta **propia**, elegí restringir o quitar la restricción.
2. Confirmá.

**Bueno saber**: solo podés restringir consultas que registraste vos mismo. Es una herramienta de criterio clínico, no un candado general.

---

> _Próximamente_: **Estudios y Resultados** — la sección para cargar y consultar estudios todavía está en desarrollo.