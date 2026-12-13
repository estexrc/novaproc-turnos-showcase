import React from 'react'
import { Html, Head, Body, Container, Section, Heading, Text, Button, Link } from 'react-email'
import { Footer } from './_Footer.jsx'

export default function RecoverPassword({ userName, recoveryLink }) {
  return (
    <Html lang="es">
      <Head />
      <Body
        style={{
          backgroundColor: '#f8fafc',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          margin: 0,
          padding: 0,
        }}
      >
        <Container style={{ maxWidth: 600, margin: '0 auto', padding: '32px 16px' }}>
          <Section style={{ textAlign: 'center', paddingBottom: 24 }}>
            <Text style={{ color: '#0284c7', fontSize: 24, fontWeight: 700, margin: 0 }}>
              NovaProc Turnos
            </Text>
          </Section>

          <Section style={{ backgroundColor: '#ffffff', borderRadius: 8, padding: 32 }}>
            <Heading
              as="h1"
              style={{
                fontSize: 22,
                fontWeight: 600,
                color: '#0f172a',
                marginTop: 0,
                marginBottom: 16,
                lineHeight: '1.3',
              }}
            >
              Recuperá tu contraseña
            </Heading>
            <Text
              style={{
                color: '#475569',
                lineHeight: '1.6',
                marginTop: 0,
                marginBottom: 24,
              }}
            >
              Hola {userName}, recibimos un pedido para resetear tu contraseña en NovaProc Turnos.
              Hacé clic en el botón para elegir una nueva contraseña.
            </Text>
            <Button
              href={recoveryLink}
              style={{
                backgroundColor: '#0ea5e9',
                color: '#ffffff',
                borderRadius: 8,
                padding: '14px 28px',
                fontWeight: 600,
                fontSize: 16,
                textDecoration: 'none',
                display: 'inline-block',
              }}
            >
              Cambiar contraseña
            </Button>

            <Section
              style={{
                backgroundColor: '#fffbeb',
                border: '1px solid #fde68a',
                borderRadius: 6,
                padding: '12px 16px',
                marginTop: 24,
              }}
            >
              <Text style={{ color: '#92400e', fontSize: 14, margin: 0, lineHeight: '1.5' }}>
                Si no pediste esto, ignorá este email. Tu contraseña actual sigue siendo válida.
              </Text>
            </Section>

            <Text style={{ color: '#94a3b8', fontSize: 13, marginTop: 20, marginBottom: 0 }}>
              ¿El botón no funciona?{' '}
              <Link href={recoveryLink} style={{ color: '#0ea5e9', textDecoration: 'underline' }}>
                Cambiá tu contraseña desde acá
              </Link>.
            </Text>
          </Section>

          <Footer />
        </Container>
      </Body>
    </Html>
  )
}

RecoverPassword.PreviewProps = {
  userName: 'María González',
  recoveryLink: 'https://turnos.novaproc.com/recover/xyz789',
}
