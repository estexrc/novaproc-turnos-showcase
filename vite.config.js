import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { sentryVitePlugin } from '@sentry/vite-plugin'

// NOTA: en vite.config.js leemos SIEMPRE de process.env (no import.meta.env).
// El plugin de Sentry sube source maps solo en build de producción y cuando
// SENTRY_AUTH_TOKEN está presente (token build-only, definido en Vercel).
// https://vite.dev/config/
export default defineConfig(({ command }) => {
  const uploadSourcemaps = command === 'build' && !!process.env.SENTRY_AUTH_TOKEN

  return {
    plugins: [
      react(),
      // Después del plugin react, solo en build de prod con auth token.
      ...(uploadSourcemaps
        ? [
            sentryVitePlugin({
              org: process.env.SENTRY_ORG,
              project: process.env.SENTRY_PROJECT,
              authToken: process.env.SENTRY_AUTH_TOKEN,
              sourcemaps: {
                assets: './dist/**',
                filesToDeleteAfterUpload: ['./dist/**/*.map'],
              },
              release: { name: process.env.VITE_APP_VERSION },
              disable: !process.env.SENTRY_AUTH_TOKEN,
            }),
          ]
        : []),
    ],
    build: {
      sourcemap: true,
    },
  }
})
