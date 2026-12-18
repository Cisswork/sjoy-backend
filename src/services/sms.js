import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';

// SMS provider is not chosen yet (MSG91 / Twilio / Firebase). India also needs DLT templates.
// Development prints the code to the console instead of sending it.
// purpose: 'login' or 'delete' (the account deletion code; its text should say so).
export async function sendOtpSms({ dialCode, phone, code, purpose = 'login' }) {
  if (!env.isProd) {
    console.log(`[otp:dev] ${purpose} +${dialCode} ${phone} -> ${code}`);
    return;
  }
  throw new AppError(503, 'SMS_NOT_CONFIGURED', 'SMS service is not configured yet');
}
