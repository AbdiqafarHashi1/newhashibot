export const MANUAL_MPESA_PHONE = '0748895235';
export const MANUAL_MPESA_WHATSAPP = '254748895235';
export const isCurrentManualRecipient = (value: unknown) => value === MANUAL_MPESA_PHONE;

export type ManualPaymentHandoff = {plan?: string; reference?: string; signupEmail?: string; name?: string; telegramContact?: string; publicReference?: string};
const line = (value: string | undefined, limit = 160) => Array.from(value ?? '').map(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? ' ' : char).join('').trim().slice(0, limit);

// Creates an editable handoff only. Opening this link never submits a receipt,
// verifies a transaction, establishes Telegram identity, or grants access.
export function manualMpesaWhatsAppUrl(input: ManualPaymentHandoff = {}): string {
  const text = [
    'Hello HashiBot, please help me with payment verification and onboarding.',
    `Selected plan: ${line(input.plan) || '[choose plan / ask for help]'}`,
    `M-Pesa confirmation code: ${line(input.reference, 20).toUpperCase() || '[enter transaction code]'}`,
    `Signup email: ${line(input.signupEmail, 254) || '[enter email or request signup assistance]'}`,
    `Name: ${line(input.name, 100) || '[your name]'}`,
    `Telegram username or contact: ${line(input.telegramContact) || '[enter @username or contact]'}`,
    ...(input.publicReference ? [`HashiBot receipt: ${line(input.publicReference, 40)}`] : []),
    'Please verify the received transfer. I understand access follows account confirmation and payment approval; Telegram linking is completed securely through the bot.',
  ].join('\n');
  return `https://wa.me/${MANUAL_MPESA_WHATSAPP}?text=${encodeURIComponent(text)}`;
}
