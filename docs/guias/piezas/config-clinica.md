# Configuración de la clínica

> config-clinica · v1.1 · Cubre hasta: F-SHIFT-DUR-CLEANUP · Actualizado: 2026-06-30

**Para quién**: owner y administración (con una parte para el médico). Recepción no accede a esta sección.
**Qué cubre**: la configuración del consultorio, la ficha y agenda de los profesionales, y la seguridad de la cuenta.
**Precondiciones**: tener rol owner o administración (o médico, para el cambio de contraseña).

Esta es la puesta a punto del consultorio. Lo que configures acá define todo lo demás: sin profesionales con agenda, no hay turnos posibles. Si recién arrancás, esta guía es por donde empezar.

> **Quién hace qué** — el **owner** (consultorio de un solo profesional) configura su propio consultorio, su ficha médica y sus horarios desde **Ajustes**. La **administración** configura los datos del negocio y carga a los profesionales desde la pantalla **Cuerpo médico** (exclusiva de ese rol). El **médico** solo encuentra acá el cambio de contraseña.

---

## Configurar los datos del consultorio / negocio <!-- ID: AJ1 -->

**Qué es y cuándo lo usás**: definir el nombre comercial, el rubro y los horarios de apertura — los datos de identidad del consultorio. Es de lo primero que se carga.

![configuración del consultorio / negocio](../_assets/config-clinica/AJ1.png)

**Cómo se hace**:
1. En **Ajustes**, abrí la configuración del consultorio (owner) o de negocio (administración).
2. Completá los datos y guardá.

---

## Obtener el link de registro para pacientes <!-- ID: AJ2 -->

**Qué es y cuándo lo usás**: conseguir el enlace que compartís para que tus pacientes se registren solos y queden vinculados a tu consultorio. Es tu herramienta de difusión.

![sección del link de registro de pacientes](../_assets/config-clinica/AJ2.png)

**Cómo se hace**:
1. En **Ajustes**, copiá el link de registro.
2. Compartilo por WhatsApp, Instagram, etc.

**Buenas prácticas**: pegá este link en tu bio de Instagram o en tu estado de WhatsApp — cada paciente que se registra solo es uno menos que cargar a mano. Disponible para el **owner**.

---

## Completar tu ficha médica <!-- ID: AJ3 -->

**Qué es y cuándo lo usás**: el owner carga su especialidad, matrícula, datos profesionales y bio. Esto es lo que **habilita su agenda**.

**Por qué importa**: hasta que la ficha no esté guardada, no podés configurar horarios ni recibir turnos. Es el paso que "enciende" tu consultorio.

![formulario de ficha médica del owner](../_assets/config-clinica/AJ3.png)

**Cómo se hace**:
1. En **Ajustes**, completá tu ficha profesional y guardá.

**Quién puede hacerlo**: el **owner**.

---

## Confirmar un cambio de especialidad <!-- ID: AJ4 -->

**Qué es y cuándo lo usás**: al cambiar tu especialidad, el sistema te pide confirmar, porque eso afecta cómo te ven los pacientes en la cartilla.

**Cómo se hace**:
1. Cambiá la especialidad en tu ficha.
2. Confirmá en el aviso.

**Quién puede hacerlo**: el **owner**.

---

## Configurar tus horarios de atención <!-- ID: AJ5 -->

**Qué es y cuándo lo usás**: definir tus días y horarios de atención, con uno o varios bloques por día y la duración de cada turno.

![configuración de horarios multi-bloque](../_assets/config-clinica/AJ5.png)

**Cómo se hace**:
1. En **Ajustes**, abrí la configuración de horarios.
2. Por cada día (lunes a viernes), agregá los bloques y la duración del turno. Guardá.

**Si algo no sale como esperás**:
- *Te avisa que el inicio debe ser menor que el fin, o que solapa con otro bloque*: revisá los horarios cargados.
- *Te pide completar la ficha primero*: guardá tu ficha profesional antes de configurar horarios.

**Bueno saber**: estos horarios son exactamente los que ven los pacientes al reservar. Lo que cargues acá es lo que se ofrece online.

**Quién puede hacerlo**: el **owner**.

---

## "Tus horarios los gestiona la clínica" (médico) <!-- ID: AJ6 -->

**Qué es y cuándo lo usás**: si sos **médico** de una clínica, tus días y horarios los configura la administración, no vos.

**Cómo se hace**:
1. Para cambios en tu agenda, contactá al administrador de tu clínica.

**Bueno saber**: en **Ajustes**, el médico solo encuentra este aviso y el cambio de contraseña. No es una limitación de tu cuenta: es cómo está organizada la clínica.

---

## Cambiar tu contraseña <!-- ID: AJ7 -->

**Qué es y cuándo lo usás**: actualizar tu contraseña de acceso al sistema.

**Cómo se hace**:
1. En **Ajustes**, sección Seguridad, escribí la nueva contraseña (mínimo 8 caracteres) y repetila. Guardá.

**Si algo no sale como esperás**:
- *Las contraseñas no coinciden, o falta longitud (**Las contraseñas no coinciden**)*: corregí y reintentá.

**Quién puede hacerlo**: owner, administración y médico.

---

## Ver el cuerpo médico <!-- ID: PR1 -->

**Qué es y cuándo lo usás**: el listado de profesionales de la clínica, con su especialidad, matrícula y agenda.

![grilla del cuerpo médico](../_assets/config-clinica/PR1.png)

**Cómo se hace**:
1. Entrá a **Cuerpo médico**.

**Si algo no sale como esperás**:
- *No hay médicos registrados*: cargá el primer profesional con **Nuevo profesional**.

**Quién puede hacerlo**: pantalla exclusiva de **administración**.

---

## Dar de alta un profesional <!-- ID: PR2 -->

**Qué es y cuándo lo usás**: registrar un nuevo médico, con sus datos de matrícula. Es uno de los primeros pasos al montar una clínica.

![formulario de alta de profesional](../_assets/config-clinica/PR2.png)

**Cómo se hace**:
1. Tocá **Nuevo profesional**.
2. Completá datos personales, matrícula, especialidad y una contraseña temporal.
3. Confirmá que verificaste la matrícula y guardá.

**Si algo no sale como esperás**:
- *No se habilita la confirmación de verificación*: faltan completar los campos de matrícula (matrícula, entidad emisora, provincia y estado). La casilla se habilita recién cuando los cuatro están completos. El DNI, por su parte, es lo que habilita el botón **Verificar en SISA**.

**Bueno saber**: la verificación de la matrícula contra el registro oficial (REFEPS) se hace por fuera del sistema, en el sitio del gobierno; acá solo confirmás que la hiciste y que los datos coinciden.

**Quién puede hacerlo**: exclusivo de **administración**.

---

## Editar la ficha de un profesional <!-- ID: PR3 -->

**Qué es y cuándo lo usás**: actualizar los datos de un profesional ya cargado.

**Cómo se hace**:
1. Abrí la ficha del profesional y editá.
2. Guardá.

**Bueno saber**: el correo no se modifica desde acá. Si tocás datos de matrícula, la verificación previa queda anulada y vas a tener que verificarla de nuevo — el sistema te lo avisa antes de guardar.

**Quién puede hacerlo**: exclusivo de **administración**.

---

## Configurar la agenda semanal de un profesional <!-- ID: PR4 -->

**Qué es y cuándo lo usás**: definir los días, bloques horarios y duración de turno de cada médico. Sin esto, el profesional no puede recibir turnos.

![configuración de agenda semanal del profesional](../_assets/config-clinica/PR4.png)

**Cómo se hace**:
1. En la ficha del profesional, abrí la configuración de agenda.
2. Por cada día (lunes a viernes), cargá los bloques y la duración. Guardá.

**Si algo no sale como esperás**:
- *Inicio mayor que fin, o bloques que se solapan (**Solapa con otro bloque**)*: revisá los horarios.

**Bueno saber**: el profesional debe estar creado primero.

**Quién puede hacerlo**: exclusivo de **administración**.

---

## Deshabilitar o reactivar un profesional <!-- ID: PR5 -->

**Qué es y cuándo lo usás**: dar de baja el acceso de un profesional (sin borrar su información) y poder revertirlo.

**Cómo se hace**:
1. En la tarjeta del profesional, elegí deshabilitar (o reactivar).

**Bueno saber**: el profesional deshabilitado no puede iniciar sesión, pero sus consultas y registros se conservan. Es reversible.

**Quién puede hacerlo**: exclusivo de **administración**.