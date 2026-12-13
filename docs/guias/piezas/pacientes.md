# Pacientes

> pacientes · v1.1 · Cubre hasta: F-PSVC (capa de pacientes) · Actualizado: 2026-06-30

**Para quién**: equipo de la clínica (recepción, médicos, owner, administración), según permisos.
**Qué cubre**: el directorio de pacientes — donde nace y se mantiene la relación administrativa con cada persona que atiende el consultorio.
**Precondiciones**: tener acceso al panel de la clínica.

El directorio es el corazón administrativo del sistema: casi todo lo demás (agendar un turno, abrir una historia clínica, invitar a alguien al portal) arranca con un paciente que existe acá. Vale la pena tenerlo prolijo desde el primer día.

> **Quién puede hacer qué** — el **médico** consulta y abre historias, pero no da de alta, edita ni invita. **Resetear contraseñas** y **dar de baja** quedan reservados a administración y owner. Lo aclaramos en cada acción.

---

## Ver el listado de pacientes <!-- ID: PAC1 -->

**Qué es y cuándo lo usás**: tu punto de partida para encontrar a alguien o tener una foto rápida del consultorio. Apenas entrás a **Pacientes** ves la lista completa y, arriba, tres números que orientan de un vistazo: total de pacientes, visitas acumuladas y altas de hoy.

![pantalla de Pacientes con la lista y las tres estadísticas](../_assets/pacientes/PAC1.png)

**Cómo se hace**:
1. Entrá a **Pacientes**.
2. La lista viene paginada; desplazate o pasá de página para recorrerla.

**Si algo no sale como esperás**:
- *Aparece vacío*: el directorio todavía no tiene pacientes. Es normal en una clínica recién configurada: empezá dando de alta al primero.

**En la práctica**: para encontrar a alguien casi siempre vas a usar el buscador, no a recorrer la lista a ojo. La lista sirve más para el panorama y para ver las altas del día.

---

## Buscar un paciente <!-- ID: PAC2 -->

**Qué es y cuándo lo usás**: para encontrar a alguien por nombre o documento, al instante.

**Cómo se hace**:
1. Escribí el nombre o el DNI en el buscador (**Buscar por nombre o DNI...**).

**Bueno saber**: la búsqueda filtra a medida que escribís; con las primeras letras del apellido o los primeros dígitos del DNI suele alcanzar.

---

## Ver la ficha de un paciente <!-- ID: PAC5 -->

**Qué es y cuándo lo usás**: para consultar los datos de contacto, cobertura y administrativos de un paciente.

![ficha de paciente en modo consulta](../_assets/pacientes/PAC5.png)

**Cómo se hace**:
1. En la lista, abrí la ficha del paciente.

**Bueno saber**: el médico ve la ficha en modo consulta — el botón de edición no le aparece, y es lo esperado.

---

## Dar de alta un paciente <!-- ID: PAC3 -->

**Qué es y cuándo lo usás**: el momento en que una persona nueva entra al sistema. Es la tarea más frecuente del mostrador.

**Por qué importa hacerlo bien**: estos datos viajan a todos lados — al turno, a la historia clínica, al correo de confirmación. Un DNI o un email mal cargados se arrastran después. Vale el minuto extra de chequear.

![formulario de alta con las tres secciones de datos](../_assets/pacientes/PAC3.png)

**Cómo se hace**:
1. Tocá **Nuevo paciente** para abrir el formulario.
2. Completá las tres secciones: **datos personales**, **contacto** y **cobertura / administrativo**.
3. Guardá. El número de historia clínica se genera solo.

**Si algo no sale como esperás**:
- *Rechaza el alta (**Error al registrar paciente: Datos inválidos: full_name es obligatorio.**)*: revisá los datos clave (sobre todo DNI y email) y reintentá.

**Buenas prácticas**:
- Cargá el **email** siempre que puedas, aunque el paciente no use el portal todavía: es lo que después te permite invitarlo con un clic, sin volver a pedirle nada.
- El email es además su futura identidad de acceso; conviene que sea uno que la persona use de verdad.

**Quién puede hacerlo**: recepción, administración y owner. El médico no.

---

## Editar un paciente <!-- ID: PAC6 -->

**Qué es y cuándo lo usás**: corregir o completar los datos de un paciente existente.

**Cómo se hace**:
1. Abrí la ficha y entrá a editar.
2. Actualizá y guardá.

**Bueno saber**: el correo electrónico no se modifica desde acá (es la identidad de acceso del paciente).

**Quién puede hacerlo**: recepción, administración y owner.

---

## Abrir la historia clínica <!-- ID: PAC4 -->

**Qué es y cuándo lo usás**: ir a la historia clínica del paciente desde su ficha.

**Cómo se hace**:
1. En la ficha del paciente, tocá **Abrir Historia Clínica**.

**Quién puede hacerlo**: solo **médico** y **owner** (ver *Historia clínica*). A recepción y administración no les aparece, porque no acceden a la historia.

---

## Invitar al paciente al portal <!-- ID: PAC7 -->

**Qué es y cuándo lo usás**: cuando querés que el paciente deje de depender del mostrador y empiece a reservar, ver y cancelar sus turnos solo. Le enviás un correo y, al aceptarlo, activa su cuenta.

![acción de invitar y la etiqueta de estado de la invitación](../_assets/pacientes/PAC7.png)

**Cómo se hace**:
1. Ubicá al paciente. La invitación está disponible cuando tiene **email cargado** y todavía no usa el portal.
2. Tocá **Invitar al Portal (Autogestión)**. Se le envía el correo.

**Si algo no sale como esperás**:
- *No te deja invitar*: probablemente falte el email. Cargáselo (editando la ficha) y reintentá.
- *Formato de correo inválido*: corregilo en la ficha.

**Cómo leer el estado de la invitación**: una vez enviada, una etiqueta te dice en qué anda — enviada, entregada, o si rebotó o cayó como spam. Si rebotó, casi siempre es un email mal escrito: corregí y reenviá.

**Buenas prácticas**: invitar al portal es de las acciones de más impacto del piloto — cada paciente que se autogestiona es una llamada menos al mostrador. Conviene hacerlo de forma proactiva, no solo cuando lo piden.

**Quién puede hacerlo**: recepción, administración y owner.

---

## Enviarle al paciente un link para recuperar contraseña <!-- ID: PAC8 -->

**Qué es y cuándo lo usás**: cuando un paciente no puede entrar y necesita restablecer su contraseña.

**Cómo se hace**:
1. En el paciente (que ya tenga cuenta activa), elegí **Resetear contraseña**.
2. Confirmá el envío del link a su correo.

**Bueno saber**: disponible para **administración** y **owner** (no recepción). Por seguridad, el sistema confirma el envío de forma genérica; pedile al paciente que revise también el spam.

**Quién puede hacerlo**: administración y owner.

---

## Deshabilitar o reactivar un paciente <!-- ID: PAC9 -->

**Qué es y cuándo lo usás**: cortarle el acceso al portal a un paciente — sin perder su información — y poder devolvérselo cuando quieras. Es una baja reversible, no un borrado.

**Tranquilidad ante todo**: deshabilitar **no elimina** la historia clínica ni ningún registro. La persona simplemente no puede iniciar sesión hasta que la reactives.

![confirmación de deshabilitar paciente](../_assets/pacientes/PAC9.png)

**Cómo se hace**:
1. En el paciente, elegí deshabilitar (o reactivar).
2. Confirmá en el aviso.

**En la práctica**: lo usás poco — cuentas duplicadas, personas que dejaron de atenderse, casos puntuales. Como es reversible, no hay riesgo en usarlo.

**Quién puede hacerlo**: administración y owner.