import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';

// SMS provider is not chosen yet (MSG91 / Twilio / Firebase). India also needs DLT templates.
// Development prints the code to the console instead of sending it.
export async function sendOtpSms({ dialCode, phone, code }) {
  if (!env.isProd) {
    console.log(`[otp:dev] +${dialCode} ${phone} -> ${code}`);
    return;
  }
  throw new AppError(503, 'SMS_NOT_CONFIGURED', 'SMS service is not configured yet');
}
