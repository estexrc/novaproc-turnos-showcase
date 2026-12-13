import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { RescheduleDialog } from './RescheduleDialog';
import { generateAvailableSlots } from '../lib/slots';
import { listLocations } from '../lib/locations';
import { fetchDoctorSchedules } from '../lib/schedules';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';

vi.mock('../lib/slots', () => ({
  generateAvailableSlots: vi.fn(),
}));

vi.mock('../lib/locations', () => ({
  listLocations: vi.fn().mockResolvedValue([]),
}));

vi.mock('../lib/schedules', () => ({
  fetchDoctorSchedules: vi.fn(),
}));

vi.mock('../context/AuthContext');

const mockEq = vi.fn();
const mockUpdate = vi.fn(() => ({ eq: mockEq }));
vi.mock('../lib/supabase', () => ({
  supabase: {
    from: vi.fn(() => ({ update: mockUpdate })),
  },
}));

const DOCTOR_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const APPT_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const LOCATION_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

const appointment = {
  id: APPT_ID,
  doctor_id: DOCTOR_ID,
  fecha: '2026-08-10',
  hora: '10:00',
  duration_minutes: 30,
};

describe('RescheduleDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({ profile: { clinic_id: 'clinic-1' } });
    mockEq.mockResolvedValue({ data: [{ id: APPT_ID }], error: null });
    mockUpdate.mockReturnValue({ eq: mockEq });
    fetchDoctorSchedules.mockResolvedValue([]);
  });

  it('no renderiza nada si open=false', () => {
    generateAvailableSlots.mockResolvedValue([]);
    const { container } = render(
      <RescheduleDialog appointment={appointment} open={false} onClose={vi.fn()} onSuccess={vi.fn()} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('carga slots automáticamente para la fecha del turno al abrir', async () => {
    generateAvailableSlots.mockResolvedValue([{ time: '11:00', location_id: null }]);
    render(<RescheduleDialog appointment={appointment} open={true} onClose={vi.fn()} onSuccess={vi.fn()} />);

    await waitFor(() => expect(generateAvailableSlots).toHaveBeenCalledWith(
      DOCTOR_ID, '2026-08-10', 'clinic-1', 30, null
    ));
    expect(await screen.findByText('11:00')).toBeInTheDocument();
  });

  it('muestra error con Reintentar si falla la carga de slots', async () => {
    generateAvailableSlots.mockRejectedValue(new Error('network down'));
    render(<RescheduleDialog appointment={appointment} open={true} onClose={vi.fn()} onSuccess={vi.fn()} />);

    expect(await screen.findByText(/Reintentar/i)).toBeInTheDocument();
  });

  it('reintentar vuelve a pedir los slots', async () => {
    generateAvailableSlots.mockRejectedValueOnce(new Error('network down'));
    generateAvailableSlots.mockResolvedValueOnce([{ time: '12:00', location_id: null }]);
    render(<RescheduleDialog appointment={appointment} open={true} onClose={vi.fn()} onSuccess={vi.fn()} />);

    const retryBtn = await screen.findByText(/Reintentar/i);
    fireEvent.click(retryBtn);

    expect(await screen.findByText('12:00')).toBeInTheDocument();
    expect(generateAvailableSlots).toHaveBeenCalledTimes(2);
  });

  it('muestra estado vacío si no hay slots disponibles para la fecha', async () => {
    generateAvailableSlots.mockResolvedValue([]);
    render(<RescheduleDialog appointment={appointment} open={true} onClose={vi.fn()} onSuccess={vi.fn()} />);

    expect(await screen.findByText(/no hay horarios disponibles/i)).toBeInTheDocument();
  });

  it('seleccionar un slot muestra el resumen de confirmación', async () => {
    generateAvailableSlots.mockResolvedValue([{ time: '11:00', location_id: null }]);
    render(<RescheduleDialog appointment={appointment} open={true} onClose={vi.fn()} onSuccess={vi.fn()} />);

    fireEvent.click(await screen.findByText('11:00'));

    expect(await screen.findByRole('button', { name: /confirmar/i })).toBeInTheDocument();
  });

  it('confirmar hace el UPDATE con el payload correcto, sin patient_id ni doctor_id', async () => {
    generateAvailableSlots.mockResolvedValue([{ time: '11:00', location_id: LOCATION_ID }]);
    const onSuccess = vi.fn();
    render(<RescheduleDialog appointment={appointment} open={true} onClose={vi.fn()} onSuccess={onSuccess} />);

    fireEvent.click(await screen.findByText('11:00'));
    fireEvent.click(await screen.findByRole('button', { name: /confirmar/i }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({
      appointment_date: '2026-08-10',
      start_time: '11:00',
      status: 'CONFIRMADO',
      duration_minutes: 30,
      location_id: LOCATION_ID,
    }));
    expect(mockUpdate.mock.calls[0][0]).not.toHaveProperty('patient_id');
    expect(mockUpdate.mock.calls[0][0]).not.toHaveProperty('doctor_id');
    expect(mockEq).toHaveBeenCalledWith('id', APPT_ID);
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  });

  it('conflicto 23505 muestra mensaje de horario ocupado y no llama onSuccess', async () => {
    generateAvailableSlots.mockResolvedValue([{ time: '11:00', location_id: null }]);
    mockEq.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key' } });
    const onSuccess = vi.fn();
    render(<RescheduleDialog appointment={appointment} open={true} onClose={vi.fn()} onSuccess={onSuccess} />);

    fireEvent.click(await screen.findByText('11:00'));
    fireEvent.click(await screen.findByRole('button', { name: /confirmar/i }));

    expect(await screen.findByText(/acaba de ocuparse/i)).toBeInTheDocument();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('error genérico de UPDATE muestra mensaje de error sin crashear', async () => {
    generateAvailableSlots.mockResolvedValue([{ time: '11:00', location_id: null }]);
    mockEq.mockResolvedValue({ data: null, error: { code: '99999', message: 'boom' } });
    const onSuccess = vi.fn();
    render(<RescheduleDialog appointment={appointment} open={true} onClose={vi.fn()} onSuccess={onSuccess} />);

    fireEvent.click(await screen.findByText('11:00'));
    fireEvent.click(await screen.findByRole('button', { name: /confirmar/i }));

    expect(await screen.findByText(/error al reprogramar/i)).toBeInTheDocument();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

// FRS.2b — filtro de días de atención en el date-picker (mismo mecanismo que
// loadWorkingDays en Reservar.jsx, vía el helper compartido fetchDoctorSchedules).
describe('RescheduleDialog — filtro de días de atención', () => {
  const openDatePicker = async () => {
    const trigger = await screen.findByRole('button', { name: /2026/ });
    fireEvent.click(trigger);
  };

  const goToAugust2026 = () => {
    const [monthSelect, yearSelect] = screen.getAllByRole('combobox');
    fireEvent.change(monthSelect, { target: { value: '7' } });
    fireEvent.change(yearSelect, { target: { value: '2026' } });
  };

  beforeEach(() => {
    generateAvailableSlots.mockResolvedValue([]);
  });

  it('día sin agenda no es seleccionable', async () => {
    const workingDow = new Date(2026, 7, 15).getDay();
    fetchDoctorSchedules.mockResolvedValue([{ day_of_week: workingDow, location_id: null }]);

    render(<RescheduleDialog appointment={appointment} open={true} onClose={vi.fn()} onSuccess={vi.fn()} />);
    await openDatePicker();
    goToAugust2026();

    const day16 = await screen.findByRole('button', { name: '16' });
    expect(day16).toBeDisabled();
  });

  it('día con agenda es seleccionable', async () => {
    const workingDow = new Date(2026, 7, 15).getDay();
    fetchDoctorSchedules.mockResolvedValue([{ day_of_week: workingDow, location_id: null }]);

    render(<RescheduleDialog appointment={appointment} open={true} onClose={vi.fn()} onSuccess={vi.fn()} />);
    await openDatePicker();
    goToAugust2026();

    const day15 = await screen.findByRole('button', { name: '15' });
    expect(day15).not.toBeDisabled();
    fireEvent.click(day15);

    await waitFor(() => expect(generateAvailableSlots).toHaveBeenCalledWith(
      DOCTOR_ID, '2026-08-15', 'clinic-1', 30, null
    ));
  });

  it('error al cargar los días de atención muestra estado de error con Reintentar', async () => {
    fetchDoctorSchedules.mockRejectedValueOnce(new Error('network down'));

    render(<RescheduleDialog appointment={appointment} open={true} onClose={vi.fn()} onSuccess={vi.fn()} />);

    expect(await screen.findByText(/no se pudieron cargar los días de atención/i)).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: /reintentar/i });
    expect(retryBtn).toBeInTheDocument();

    fetchDoctorSchedules.mockResolvedValueOnce([]);
    fireEvent.click(retryBtn);

    await waitFor(() => expect(screen.queryByText(/no se pudieron cargar los días de atención/i)).not.toBeInTheDocument());
  });
});
