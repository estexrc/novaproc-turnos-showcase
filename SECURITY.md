# Política de seguridad

NovaProc Turnos maneja datos de salud, por eso la seguridad es parte del diseño desde el inicio y no una capa que se agrega al final.

## Reportar una vulnerabilidad

Si encontrás una vulnerabilidad, contactá al autor en forma privada a través de su perfil de GitHub. No abras un issue público. Se confirma la recepción y se coordina la corrección antes de cualquier divulgación.

## Principios de diseño

**Aislamiento multi-tenant en la base de datos**
Cada clínica está aislada mediante políticas de Row-Level Security en PostgreSQL. El frontend no es la barrera de seguridad: aunque se consulte la API directamente, la base de datos solo devuelve los datos que corresponden a la clínica y al rol del usuario.

**Mínimo privilegio**
El acceso se define por rol: administración, médicos, recepción y pacientes. Los datos clínicos solo son accesibles para los roles que los necesitan. Las funciones privilegiadas de la base de datos tienen `search_path` fijo y no están expuestas a usuarios anónimos.

**Protección de datos de salud (Ley 25.326 / Ley 26.529)**
- Los datos clínicos nunca se escriben en logs.
- Los reportes de errores se limpian antes de enviarse al servicio de observabilidad.
- Los cambios sobre datos sensibles quedan registrados en una bitácora de auditoría.

**Secretos**
Las claves privilegiadas existen solo en el servidor (Edge Functions). El frontend usa únicamente claves públicas por diseño, cuyo alcance limita RLS.

**Superficie web**
- Headers HTTP de seguridad: HSTS, CSP, X-Frame-Options y Referrer-Policy.
- CORS restringido a los orígenes propios.
- Protección anti-bots en formularios públicos.

**Continuidad**
Hay backups diarios cifrados en más de un destino, y entornos separados de desarrollo, staging y producción.

## Prácticas de desarrollo

- Todo cambio de esquema y de políticas pasa por migraciones versionadas y revisables.
- Se hacen auditorías de seguridad periódicas sobre RLS, funciones privilegiadas, dependencias y secretos en el historial.
- Los cambios en áreas sensibles empiezan con una revisión read-only del subsistema afectado.
