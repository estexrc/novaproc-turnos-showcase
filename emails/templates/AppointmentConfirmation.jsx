import React from 'react'
import { Html, Head, Body, Container, Section, Heading, Text } from 'react-email'
import { Footer } from './_Footer.jsx'

// F09.3 — Notificación al paciente: CONFIRMACIÓN de turno.
// Subject que debe usar el dispatcher (F09.5), NO se setea acá:
//   "Confirmación de su turno en {{clinicName}}"
// Variables (todas {{var}} string, inyectadas por build.mjs / renderTemplate):
//   patientName, clinicName, clinicAddress, clinicPhone,
//   doctorName, specialty, appointmentDate, appointmentTime.
// clinicAddress / clinicPhone son nullable → el dispatcher pasa '' y la fila
// degrada a una etiqueta vacía (renderTemplate es reemplazo de string puro).
// El .ics NO se referencia con detalle: lo adjunta el dispatcher (F09.4/F09.5);
// acá solo el texto genérico de "archivo adjunto".
export default function AppointmentConfirmation({
  patientName,
  clinicName,
  clinicAddress,
  clinicPhone,
  doctorName,
  specialty,
  appointmentDate,
  appointmentTime,
}) {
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
              {clinicName}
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
              Confirmación de su turno
            </Heading>
            <Text style={{ color: '#475569', lineHeight: '1.6', marginTop: 0, marginBottom: 8 }}>
              Estimado/a {patientName}:
            </Text>
            <Text style={{ color: '#475569', lineHeight: '1.6', marginTop: 0, marginBottom: 20 }}>
              Le confirmamos que su turno en {clinicName} quedó registrado. A continuación,
              los detalles:
            </Text>

            <Section
              style={{
                backgroundColor: '#f1f5f9',
                borderRadius: 8,
                padding: 20,
                marginBottom: 20,
              }}
            >
              <Text style={{ color: '#0f172a', fontSize: 15, lineHeight: '1.7', margin: 0 }}>
                <strong>Profesional:</strong> {doctorName} — {specialty}
              </Text>
              <Text style={{ color: '#0f172a', fontSize: 15, lineHeight: '1.7', margin: 0 }}>
                <strong>Fecha:</strong> {appointmentDate}
              </Text>
              <Text style={{ color: '#0f172a', fontSize: 15, lineHeight: '1.7', margin: 0 }}>
                <strong>Hora:</strong> {appointmentTime}
              </Text>
              <Text style={{ color: '#0f172a', fontSize: 15, lineHeight: '1.7', margin: 0 }}>
                <strong>Lugar:</strong> {clinicAddress}
              </Text>
            </Section>

            <Text style={{ color: '#475569', lineHeight: '1.6', marginTop: 0, marginBottom: 16 }}>
              Puede agregar este turno a su calendario desde el archivo adjunto a este correo.
            </Text>
            <Text style={{ color: '#475569', lineHeight: '1.6', marginTop: 0, marginBottom: 0 }}>
              Ante cualquier consulta o cambio, comuníquese con la clínica.
            </Text>
            <Text style={{ color: '#475569', lineHeight: '1.6', marginTop: 4, marginBottom: 0 }}>
              <strong>Teléfono de contacto:</strong> {clinicPhone}
            </Text>
          </Section>

          <Footer />
        </Container>
      </Body>
    </Html>
  )
}

AppointmentConfirmation.PreviewProps = {
  patientName: 'María González',
  clinicName: 'Clínica San Martín',
  clinicAddress: 'Av. Pellegrini 1234, Rosario',
  clinicPhone: '+54 341 555-0001',
  doctorName: 'Dra. Laura Fernández',
  specialty: 'Cardiología',
  appointmentDate: 'Miércoles 01/07/2026',
  appointmentTime: '15:45',
}
