import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { HistoriaClinica } from './HistoriaClinica';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';

/**
 * NOVAPROC UI TESTING GUIDE:
 * 
 * This suite validates the integration between the HistoriaClinica view and its dependencies.
 * We use stable mocks for Supabase and AuthContext to avoid side effects.
 */

// Stable mocks for chainable supabase calls
const mockInsert = vi.fn().mockResolvedValue({ error: null });
const mockUpdate = vi.fn().mockReturnThis();
const mockSelect = vi.fn().mockReturnThis();
const mockEq = vi.fn().mockReturnThis();
const mockOrder = vi.fn().mockReturnThis();
const mockLimit = vi.fn().mockReturnThis();
const mockIn = vi.fn().mockReturnThis();
const mockMaybeSingle = vi.fn().mockResolvedValue({ 
  data: { full_name: 'Paciente de Prueba', dni: '12345678', id: 'patient-123' }, 
  error: null 
});

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: vi.fn(() => ({
      select: mockSelect,
      eq: mockEq,
      order: mockOrder,
      limit: mockLimit,
      in: mockIn,
      maybeSingle: mockMaybeSingle,
      insert: mockInsert,
      update: mockUpdate,
    })),
  },
}));

vi.mock('../context/AuthContext');

// Mock Sidebar to simplify DOM
vi.mock('../components/layout/Sidebar', () => ({
  Sidebar: () => <div data-testid="sidebar" />
}));

vi.mock('../lib/audit', () => ({
  logAuditEvent: vi.fn(),
}));

vi.mock('../components/ui/Toaster.jsx', () => ({
  toast: vi.fn(),
  Toaster: () => null
}));

// Stable router mocks
const mockNavigate = vi.fn();
const mockParams = { patientId: 'patient-123' };
const mockLocation = { 
  pathname: '/medico/historia/patient-123',
  state: { 
    currentTurno: { id: 'turno-456', status: 'PENDIENTE', doctor_id: 'doc-789' } 
  } 
};

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useParams: () => mockParams,
    useNavigate: () => mockNavigate,
    useLocation: () => mockLocation,
  };
});

describe('HistoriaClinica Component - Integration Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({
      profile: { id: 'user-789', role: 'MEDICO', clinic_id: 'clinic-abc' }
    });
  });

  it('Caso 1: Renderizado - Verifica que la vista carga y muestra el paciente', async () => {
    render(
      <BrowserRouter>
        <HistoriaClinica />
      </BrowserRouter>
    );

    // Esperar a que el mock de supabase resuelva y el componente oculte el loading
    expect(await screen.findByText(/Paciente de Prueba/i)).toBeInTheDocument();
    expect(screen.getByText(/Registro de Evolución/i)).toBeInTheDocument();
  });

  it('Caso 2: Interacción - El modal de Nueva Medicación se abre correctamente', async () => {
    render(
      <BrowserRouter>
        <HistoriaClinica />
      </BrowserRouter>
    );
    
    await screen.findByText(/Paciente de Prueba/i);

    // Cambiar a pestaña Medicación
    const tabMed = await screen.findByText(/Medicación/i);
    fireEvent.click(tabMed);

    // Click en Nueva medicación
    const btnNueva = await screen.findByText(/Nueva medicación/i);
    fireEvent.click(btnNueva);

    // Verificar que el modal se renderiza (título)
    expect(await screen.findByRole('heading', { name: /Nueva Medicación/i })).toBeInTheDocument();
  });

});
