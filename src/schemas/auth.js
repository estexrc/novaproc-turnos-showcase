/**
 * Schemas Zod de Auth/Onboarding (F-REMEDIATION P5.7, última sub-tarjeta de Zod).
 *
 * Cubre AU2 (auto-registro paciente, Auth.jsx) y el password compartido de
 * AU5 (reset password) + AU7 (PasswordUpdateGate). captchaToken y clinicId
 * quedan fuera de ambos schemas: el primero es un guard imperativo (token de
 * Turnstile, no un campo de negocio) y el segundo viene de la URL, no de un
 * input de usuario.
 */
import { z } from 'zod';
import { nombre, dni, email, password, fechaNacimiento } from './primitives.js';

// AU2 — auto-registro de paciente. El validador manual previo (7 campos/8
// checks en Auth.jsx) migra 1:1 a este shape.
export const registerSchema = z.object({
  full_name: nombre,
  dni,
  email,
  password,
  fecha_nac: fechaNacimiento,
  accepted_terms: z.literal(true, { message: 'Debés aceptar los términos' }),
});

// AU5 (reset password) + AU7 (PasswordUpdateGate) — mismo shape, misma regla
// (password de la primitiva + coincidencia de confirmación). Un solo schema
// para ambas pantallas porque no difieren.
export const passwordChangeSchema = z
  .object({
    password,
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Las contraseñas no coinciden',
    path: ['confirmPassword'],
  });
