import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { Turnos } from './Turnos';
import { useAuth } from '../context/AuthContext';
import { formatDateLocal } from '../lib/utils';

// FRS.1b (F-RESCHED-STAFF) — wiring del botón "ver detalle" en la tabla de
// Historial de Turnos.jsx. Sin esta acción, el modal de detalle (y por lo
// tanto el botón Reprogramar) era inalcanzable para turnos que no fueran de
// hoy. Espeja el gating ya cubierto en Calendario.test.jsx (FRS.2).

const DOCTOR_ID = '11111111-1111-1111-1111-111111111111';

function chainable(listResolver, singleResolver) {
  const obj = {};
  ['select', 'gte', 'lte', 'eq', 'in', 'order', 'limit', 'or', 'neq', 'range'].forEach((m) => {
    obj[m] = () => obj;
  });
  obj.maybeSingle = () => Promise.resolve((singleResolver || listResolver)());
  obj.then = (resolve, reject) => Promise.resolve(listResolver()).then(resolve, reject);
  return obj;
}

const testState = { appointments: [] };

vi.mock('../lib/supabase', () => {
  const from = vi.fn((table) => {
    if (table === 'appointments') {
      return chainable(() => ({ data: testState.appointments, count: testState.appointments.length, error: null }));
    }
    if (table === 'doctors') {
      return chainable(() => ({
        data: [{ id: DOCTOR_ID, specialty: 'Clínica Médica', shift_duration: 30, profile: { full_name: 'Dr. Test' }, schedules: [] }],
        error: null,
      }));
    }
    return chainable(() => ({ data: [], error: null }));
  });
  return { supabase: { from } };
});

vi.mock('../context/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../hooks/useClinicOwner', () => ({
  useClinicOwner: () => ({
    loading: false,
    isUnipersonalClinic: false,
    ownerDoctorId: null,
    ownerProfileId: null,
    ownerFullName: null,
    ownerSpecialty: null,
    hasOwnerDoctor: false,
  }),
}));

vi.mock('../lib/locations', () => ({
  listLocations: vi.fn().mockResolvedValue([]),
}));

vi.mock('../components/ui/Toaster.jsx', () => ({
  toast: vi.fn(),
  Toaster: () => null,
}));

vi.mock('../components/RescheduleDialog.jsx', () => ({
  RescheduleDialog: ({ open }) => (open ? <div data-testid="reschedule-dialog-mock" /> : null),
}));

function pad(n) {
  return String(n).padStart(2, '0');
}

function daysFromToday(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return formatDateLocal(d);
}

function makeHistorialAppt({ id, dateStr, time, status = 'CONFIRMADO', esSobreturno = false }) {
  return {
    id,
    patient_id: `p-${id}`,
    doctor_id: DOCTOR_ID,
    appointment_date: dateStr,
    start_time: time,
    duration_minutes: 30,
    status,
    cancellation_reason: null,
    es_sobreturno: esSobreturno,
    created_at: '2026-01-01T00:00:00Z',
    patient: { full_name: `Paciente ${id}`, dni: `DNI-${id}` },
    doctor: { specialty: 'Clínica Médica', profile: { full_name: 'Dr. Test' } },
  };
}

async function openHistorial() {
  render(<MemoryRouter><Turnos /></MemoryRouter>);
  fireEvent.click(await screen.findByText('Historial Turnos'));
}

describe('Turnos — historial: acción "ver detalle" (FRS.1b)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({ profile: { id: 'admin-1', role: 'ADMIN', clinic_id: 'clinic-1' } });
    testState.appointments = [];
  });

  it('una fila de Historial abre el modal de detalle', async () => {
    testState.appointments = [makeHistorialAppt({ id: 'h1', dateStr: daysFromToday(3), time: '10:00' })];

    await openHistorial();

    const row = await screen.findByText('Paciente h1');
    const eyeButton = row.closest('tr').querySelector('button');
    fireEvent.click(eyeButton);

    expect(await screen.findByText('Detalle del Turno')).toBeInTheDocument();
  });

  it('turno CONFIRMADO futuro, con antelación > 1h y sin sobreturno, muestra "Reprogramar"', async () => {
    testState.appointments = [makeHistorialAppt({ id: 'h2', dateStr: daysFromToday(3), time: '10:00' })];

    await openHistorial();

    const row = await screen.findByText('Paciente h2');
    fireEvent.click(row.closest('tr').querySelector('button'));

    expect(await screen.findByText('Reprogramar')).toBeInTheDocument();
  });

  it('turno pasado no muestra "Reprogramar"', async () => {
    testState.appointments = [makeHistorialAppt({ id: 'h3', dateStr: daysFromToday(-3), time: '10:00' })];

    await openHistorial();

    const row = await screen.findByText('Paciente h3');
    fireEvent.click(row.closest('tr').querySelector('button'));

    expect(await screen.findByText('Detalle del Turno')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Reprogramar')).not.toBeInTheDocument());
  });
});
