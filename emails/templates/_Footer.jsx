import React from 'react'
import { Section, Text, Hr, Link } from 'react-email'

export function Footer() {
  return (
    <Section style={{ paddingTop: 32, textAlign: 'center' }}>
      <Hr style={{ borderColor: '#e2e8f0', marginBottom: 16 }} />
      <Text style={{ fontSize: 12, color: '#94a3b8', margin: 0 }}>
        NovaProc Turnos — Sistema de gestión de turnos médicos.
      </Text>
      <Text style={{ fontSize: 12, color: '#94a3b8', marginTop: 4, marginBottom: 0 }}>
        Este es un email automático. Si no esperabas recibirlo, podés ignorarlo de forma segura.
      </Text>
      <Text style={{ fontSize: 12, color: '#94a3b8', marginTop: 4, marginBottom: 0 }}>
        <Link href="https://turnos.novaproc.com/legal/privacidad" style={{ color: '#0ea5e9', textDecoration: 'underline' }}>
          Política de privacidad
        </Link>
        {' · '}
        <Link href="https://turnos.novaproc.com/legal/terminos" style={{ color: '#0ea5e9', textDecoration: 'underline' }}>
          Términos y condiciones
        </Link>
      </Text>
    </Section>
  )
}
