# novaproc-emails

Templates de email para NovaProc Turnos, compilados con react-email en Node.

## Por qué están separados del frontend

Las Edge Functions corren en Deno, que no puede importar react-email en runtime
(fallos 500 con esm.sh confirmados en tres configuraciones distintas). La solución
es un build step en Node que produce HTML estático con placeholders `{{variable}}`,
que las Edge Functions reemplazan en runtime con `renderTemplate()`.

## Flujo de trabajo

**Preview en desarrollo** — muestra los templates renderizados en el browser con hot reload:
```bash
# Desde la raíz del repo:
npm run dev:emails
# Abre http://localhost:3001
```

**Regenerar HTMLs compilados** — necesario después de modificar cualquier template:
```bash
# Desde la raíz del repo:
npm run build:emails
```
El script genera los HTMLs en `emails/dist/` y los copia a las carpetas de cada
Edge Function en `supabase/functions/*/email-template.html`.

## Por qué los HTMLs se commitean

Los archivos en `emails/dist/` y las copias en `supabase/functions/` van
commiteados al repo por dos razones:

1. **Visibility en PRs** — los diffs de HTML son revisables en GitHub.
2. **Verify en CI** — el workflow `.github/workflows/verify-emails.yml` corre
   `build:emails` y verifica que los HTMLs commiteados estén en sync con los
   templates JSX. Si alguien modifica un template sin regenerar, el CI falla.

## Husky pre-commit hook

El hook en `.husky/pre-commit` regenera y agrega los HTMLs automáticamente
antes de cada commit.

**Si el hook no se ejecuta en Windows (Git Bash):**
1. Verificá que husky esté instalado: `npm install` desde la raíz.
2. Si sigue sin ejecutarse, podés desactivarlo temporalmente:
   ```bash
   npx husky uninstall
   ```
   Pero recordá regenerar manualmente con `npm run build:emails` antes de
   commitear cambios en templates.

## Estructura

```
emails/
├── templates/
│   ├── _Footer.jsx          # Footer compartido (prefijo _ para excluirlo del preview)
│   ├── InvitePatient.jsx    # Invitación al portal para pacientes
│   └── RecoverPassword.jsx  # Recuperación de contraseña
├── dist/                    # HTMLs compilados — COMMITEADOS al repo
├── build.mjs                # Script de build (Node ESM)
└── package.json
```
