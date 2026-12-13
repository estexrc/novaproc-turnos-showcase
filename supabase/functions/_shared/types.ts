export type StaffRole = 'superadmin' | 'ADMIN' | 'OWNER' | 'MEDICO' | 'RECEPCIONISTA';
export type AnyRole = StaffRole | 'PACIENTE' | 'PACIENTE_DESCONOCIDO';

export type SendEmailResult =
  | { success: true; messageId: string }
  | { success: false; error: string; code: SendEmailErrorCode };

export type SendEmailErrorCode =
  | 'INVALID_EMAIL'
  | 'MISSING_CONFIG'
  | 'RESEND_API_ERROR'
  | 'NETWORK_ERROR'
  | 'UNKNOWN_ERROR';

export type AuthResult =
  | { allowed: true; userId: string | null; role: AnyRole | null; clinicId: string | null }
  | { allowed: false; reason: string; httpStatus: number };

export interface SendEmailParams {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  tags?: Array<{ name: string; value: string }>;
  /**
   * Adjuntos opcionales (aditivo, retrocompatible). `content` es el archivo
   * codificado en base64 — es el formato que espera la API REST de Resend.
   * Caso de uso: el `.ics` de la confirmación de turno (F09.4).
   */
  attachments?: Array<{ filename: string; content: string }>;
}

export type AssertCallerOptions =
  | { mode: 'staff'; allowedRoles: StaffRole[] }
  | { mode: 'anonymous' }
  | { mode: 'optional' };
