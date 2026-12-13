import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { Calendario } from './Calendario';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { toast } from '../components/ui/Toaster.jsx';

// FRS.2 (F-RESCHED-STAFF) — integración del botón "Reprogramar" en el modal
// de detalle de Calendario.jsx. Espeja el gating de FRS.1 (Turnos.jsx):
// visible solo para status CONFIRMADO, rol !== MEDICO, !es_sobreturno y
// canModifyAppointment (antelación > 1h). RescheduleDialog se mockea acá
// porque sus casos internos (slots, payload, errores) ya están cubiertos en
// RescheduleDialog.test.jsx — esta suite solo verifica la integración.

const { testState, DOCTOR_ID } = vi.hoisted(() => ({
  DOCTOR_ID: '11111111-1111-1111-1111-111111111111',
  testState: { appointments: [], profiles: [] },
}));

function chainable(listResolver, singleResolver) {
  const obj = {};
  ['select', 'gte', 'lte', 'eq', 'in', 'order', 'limit', 'or', 'neq'].forEach((m) => {
    obj[m] = () => obj;
  });
  obj.maybeSingle = () => Promise.resolve((singleResolver || listResolver)());
  obj.then = (resolve, reject) => Promise.resolve(listResolver()).then(resolve, reject);
  return obj;
}

vi.mock('../lib/supabase', () => {
  const from = vi.fn((table) => {
    if (table === 'appointments') {
      return chainable(() => ({ data: testState.appointments, error: null }));
    }
    if (table === 'profiles') {
      return chainable(() => ({ data: testState.profiles, error: null }));
    }
    if (table === 'doctors') {
      return chainable(
        () => ({
          data: [{ id: DOCTOR_ID, specialty: 'Clínica Médica', hourly_rate: 0, shift_duration: 30, profile: { full_name: 'Dr. Test' } }],
          error: null,
        }),
        () => ({ data: { id: DOCTOR_ID }, error: null })
      );
    }
    if (table === 'clinics') {
      return chainable(() => ({ data: { address: 'Calle Falsa 123' }, error: null }));
    }
    if (table === 'schedules') {
      return chainable(() => ({ data: [], error: null }));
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
    isUnipersonalClinic: true,
    ownerDoctorId: DOCTOR_ID,
    ownerProfileId: DOCTOR_ID,
    ownerFullName: 'Dr. Test',
    ownerSpecialty: 'Clínica Médica',
    hasOwnerDoctor: true,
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
  RescheduleDialog: ({ appointment, open, onClose, onSuccess }) =>
    open ? (
      <div data-testid="reschedule-dialog-mock">
        <span data-testid="reschedule-target">{appointment?.id}</span>
        <button onClick={onSuccess}>MockConfirmarReprogramacion</button>
        <button onClick={onClose}>MockCerrarReprogramacion</button>
      </div>
    ) : null,
}));

function pad(n) {
  return String(n).padStart(2, '0');
}

function toDateStr(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Encuentra el próximo día hábil (Lun-Vie) a >= minDaysAhead días de hoy, e
// informa cuántos meses hay que navegar hacia adelante en la vista "Mes"
// para que ese día quede visible en la grilla (renderMonthView solo pinta
// el mes de `currentDate`).
function findFutureWeekday(minDaysAhead) {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const d = new Date(today);
  d.setDate(d.getDate() + minDaysAhead);
  while (d.getDay() === 0 || d.getDay() === 6) {
    d.setDate(d.getDate() + 1);
  }
  const monthsAhead = (d.getFullYear() - today.getFullYear()) * 12 + (d.getMonth() - today.getMonth());
  return { dateStr: toDateStr(d), monthsAhead };
}

function makeAppt({ id, patientId, dateStr, time, durationMinutes = 30, status = 'CONFIRMADO', esSobreturno = false }) {
  return {
    id,
    patient_id: patientId,
    doctor_id: DOCTOR_ID,
    appointment_date: dateStr,
    start_time: time,
    duration_minutes: durationMinutes,
    status,
    cancellation_reason: null,
    es_sobreturno: esSobreturno,
    location_id: null,
    doctors: { specialty: 'Clínica Médica', shift_duration: 30, profile: { full_name: 'Dr. Test' } },
  };
}

function switchToMonthView(monthsAhead) {
  fireEvent.click(screen.getByText('Mes'));
  if (monthsAhead > 0) {
    const nextBtn = screen.getByText('Hoy').nextElementSibling;
    for (let i = 0; i < monthsAhead; i++) fireEvent.click(nextBtn);
  }
}

describe('Calendario — integración RescheduleDialog (FRS.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    testState.appointments = [];
    testState.profiles = [];
  });

  it('muestra el botón Reprogramar para ADMIN en un turno confirmado, no sobreturno y con antelación suficiente', async () => {
    useAuth.mockReturnValue({ profile: { id: 'admin-1', role: 'ADMIN', clinic_id: 'clinic-1' } });
    const { dateStr, monthsAhead } = findFutureWeekday(3);
    testState.appointments = [makeAppt({ id: 'a1', patientId: 'p1', dateStr, time: '10:00' })];
    testState.profiles = [{ id: 'p1', full_name: 'Ana Visible', email: 'ana@test.com' }];

    render(<Calendario />);
    switchToMonthView(monthsAhead);

    fireEvent.click(await screen.findByText('Ana Visible'));

    expect(await screen.findByText('Reprogramar')).toBeInTheDocument();
  });

  it('oculta el botón Reprogramar si el turno es sobreturno', async () => {
    useAuth.mockReturnValue({ profile: { id: 'admin-1', role: 'ADMIN', clinic_id: 'clinic-1' } });
    const { dateStr, monthsAhead } = findFutureWeekday(3);
    testState.appointments = [makeAppt({ id: 'a2', patientId: 'p2', dateStr, time: '10:00', esSobreturno: true })];
    testState.profiles = [{ id: 'p2', full_name: 'Bea Sobreturno', email: 'bea@test.com' }];

    render(<Calendario />);
    switchToMonthView(monthsAhead);

    fireEvent.click(await screen.findByText('Bea Sobreturno'));

    expect(await screen.findByText('Cancelar')).toBeInTheDocument();
    expect(screen.queryByText('Reprogramar')).not.toBeInTheDocument();
  });

  it('oculta el botón Reprogramar si falta la antelación mínima de 1 hora', async () => {
    useAuth.mockReturnValue({ profile: { id: 'admin-1', role: 'ADMIN', clinic_id: 'clinic-1' } });
    const soon = new Date(Date.now() + 30 * 60 * 1000);
    const soonDateStr = toDateStr(soon);
    const soonTime = `${pad(soon.getHours())}:${pad(soon.getMinutes())}`;
    testState.appointments = [makeAppt({ id: 'a3', patientId: 'p3', dateStr: soonDateStr, time: soonTime })];
    testState.profiles = [{ id: 'p3', full_name: 'Dani Urgente', email: 'dani@test.com' }];

    render(<Calendario />);
    switchToMonthView(0);

    fireEvent.click(await screen.findByText('Dani Urgente'));

    expect(await screen.findByText('Cancelar')).toBeInTheDocument();
    expect(screen.queryByText('Reprogramar')).not.toBeInTheDocument();
  });

  it('oculta el botón Reprogramar para MEDICO aunque el turno sea reprogramable', async () => {
    useAuth.mockReturnValue({ profile: { id: DOCTOR_ID, role: 'MEDICO', clinic_id: 'clinic-1' } });
    const { dateStr, monthsAhead } = findFutureWeekday(3);
    testState.appointments = [makeAppt({ id: 'a4', patientId: 'p4', dateStr, time: '10:00' })];
    testState.profiles = [{ id: 'p4', full_name: 'Caro Medico', email: 'caro@test.com' }];

    render(<Calendario />);
    switchToMonthView(monthsAhead);

    fireEvent.click(await screen.findByText('Caro Medico'));

    expect(await screen.findByText('Detalle de Cita')).toBeInTheDocument();
    expect(screen.queryByText('Reprogramar')).not.toBeInTheDocument();
  });

  it('al reprogramar con éxito: cierra ambos modales, refresca la grilla y muestra un toast', async () => {
    useAuth.mockReturnValue({ profile: { id: 'admin-1', role: 'ADMIN', clinic_id: 'clinic-1' } });
    const { dateStr, monthsAhead } = findFutureWeekday(3);
    testState.appointments = [makeAppt({ id: 'a5', patientId: 'p5', dateStr, time: '10:00' })];
    testState.profiles = [{ id: 'p5', full_name: 'Edu Exito', email: 'edu@test.com' }];

    render(<Calendario />);
    switchToMonthView(monthsAhead);

    fireEvent.click(await screen.findByText('Edu Exito'));
    fireEvent.click(await screen.findByText('Reprogramar'));

    expect(screen.queryByText('Detalle de Cita')).not.toBeInTheDocument();
    expect(await screen.findByTestId('reschedule-target')).toHaveTextContent('a5');

    const appointmentsCallsBefore = supabase.from.mock.calls.filter((c) => c[0] === 'appointments').length;

    fireEvent.click(screen.getByText('MockConfirmarReprogramacion'));

    await waitFor(() => expect(screen.queryByTestId('reschedule-dialog-mock')).not.toBeInTheDocument());
    await waitFor(() => {
      const appointmentsCallsAfter = supabase.from.mock.calls.filter((c) => c[0] === 'appointments').length;
      expect(appointmentsCallsAfter).toBeGreaterThan(appointmentsCallsBefore);
    });
    expect(toast).toHaveBeenCalledWith('Turno reprogramado con éxito.', 'success');
  });
});
