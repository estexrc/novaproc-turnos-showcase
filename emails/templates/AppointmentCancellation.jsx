import React from 'react'
import { Html, Head, Body, Container, Section, Heading, Text } from 'react-email'
import { Footer } from './_Footer.jsx'

// F09.3 — Notificación al paciente: CANCELACIÓN de turno.
// Subject que debe usar el dispatcher (F09.5), NO se setea acá:
//   "Su turno en {{clinicName}} fue cancelado"
// Variables (todas {{var}} string): patientName, clinicName, doctorName,
//   specialty, appointmentDate, appointmentTime, clinicPhone.
// clinicPhone es nullable → el dispatcher pasa '' y la fila degrada a etiqueta
// vacía. Tono neutro, sin atribuir culpa.
export default function AppointmentCancellation({
  patientName,
  clinicName,
  doctorName,
  specialty,
  appointmentDate,
  appointmentTime,
  clinicPhone,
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
              Su turno fue cancelado
            </Heading>
            <Text style={{ color: '#475569', lineHeight: '1.6', marginTop: 0, marginBottom: 8 }}>
              Estimado/a {patientName}:
            </Text>
            <Text style={{ color: '#475569', lineHeight: '1.6', marginTop: 0, marginBottom: 20 }}>
              Le informamos que el siguiente turno en {clinicName} fue cancelado:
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
            </Section>

            <Text style={{ color: '#475569', lineHeight: '1.6', marginTop: 0, marginBottom: 0 }}>
              Si desea reagendar, comuníquese con la clínica y con gusto le asignaremos un
              nuevo turno.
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

AppointmentCancellation.PreviewProps = {
  patientName: 'María González',
  clinicName: 'Clínica San Martín',
  doctorName: 'Dra. Laura Fernández',
  specialty: 'Cardiología',
  appointmentDate: 'Miércoles 01/07/2026',
  appointmentTime: '15:45',
  clinicPhone: '+54 341 555-0001',
}
