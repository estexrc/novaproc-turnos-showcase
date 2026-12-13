import React from 'react'
import { Html, Head, Body, Container, Section, Heading, Text, Button, Link } from 'react-email'
import { Footer } from './_Footer.jsx'

export default function InvitePatient({ patientName, clinicName, inviteLink }) {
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
              Te invitaron al portal de {clinicName}
            </Heading>
            <Text style={{ color: '#475569', lineHeight: '1.6', marginTop: 0, marginBottom: 8 }}>
              Hola {patientName},
            </Text>
            <Text
              style={{
                color: '#475569',
                lineHeight: '1.6',
                marginTop: 0,
                marginBottom: 24,
              }}
            >
              Te creamos una cuenta para que puedas gestionar tus turnos médicos online.
              Desde el portal podés ver tus próximas consultas, revisar tu historial médico
              y comunicarte con tu médico de forma segura.
            </Text>
            <Button
              href={inviteLink}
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
              Activar mi cuenta
            </Button>
            <Text style={{ color: '#94a3b8', fontSize: 13, marginTop: 20, marginBottom: 0 }}>
              ¿El botón no funciona?{' '}
              <Link href={inviteLink} style={{ color: '#0ea5e9', textDecoration: 'underline' }}>
                Activá tu cuenta desde acá
              </Link>.
            </Text>
          </Section>

          <Footer />
        </Container>
      </Body>
    </Html>
  )
}

InvitePatient.PreviewProps = {
  patientName: 'María González',
  clinicName: 'Clínica San Martín',
  inviteLink: 'https://turnos.novaproc.com/invite/abc123',
}
