import {supabase} from './supabase';
import {isCurrentManualRecipient} from './manualMpesaContact';
export {MANUAL_MPESA_PHONE, MANUAL_MPESA_WHATSAPP, manualMpesaWhatsAppUrl} from './manualMpesaContact';

export type ManualPaymentProduct = 'VIP_SIGNALS' | 'FOUNDING_AUTO_EXECUTION';
export type ManualPaymentPrice = {id: string; product_code: ManualPaymentProduct; amount_minor: number; currency: 'KES'; fixed_period_days: 7 | 30; version: number};
export type ManualPaymentOptions = {enabled: boolean; recipient_phone: string; prices: ManualPaymentPrice[]};
export type ManualPaymentRecord = {
  id: string; public_reference: string; customer_id: string; product_code: ManualPaymentProduct;
  execution_account_id: string | null; amount_minor: number; currency: string; term_days: number;
  recipient_phone: string; receipt_reference: string; payer_name: string; payer_phone: string;
  claimed_paid_at: string; customer_note: string; status: 'PENDING' | 'APPROVED' | 'REJECTED';
  submitted_at: string; reviewed_at: string | null; review_note: string | null;
  payment_id: string | null; entitlement_id: string | null;
  submission_channel?: 'CUSTOMER_PORTAL' | 'OWNER_WHATSAPP'; telegram_contact?: string;
};
export type ManualPaymentResult = {state: 'PENDING' | 'APPROVED' | 'REJECTED'; id?: string; public_reference: string; reused?: boolean; valid_until?: string};
export const manualPaymentColumns = 'id,public_reference,customer_id,product_code,execution_account_id,amount_minor,currency,term_days,recipient_phone,receipt_reference,payer_name,payer_phone,claimed_paid_at,customer_note,status,submitted_at,reviewed_at,review_note,payment_id,entitlement_id,submission_channel,telegram_contact';

const errors: Record<string, string> = {
  AUTHENTICATION_REQUIRED: 'Sign in to the account that should receive this subscription.',
  ADMIN_REQUIRED: 'An authenticated administrator must verify this payment.',
  VALID_MPESA_REFERENCE_REQUIRED: 'Enter the M-Pesa transaction code from your receipt (8–20 letters and numbers).',
  PAYER_DETAILS_REQUIRED: 'Enter the sender name and the Safaricom number used for this transfer.',
  VALID_PAYMENT_DATE_AND_NOTE_REQUIRED: 'Use a payment date within the last 30 days and a note of no more than 500 characters.',
  REFERENCE_ALREADY_SUBMITTED: 'This transaction reference is already awaiting review or has been used. Do not pay again; ask support to review it.',
  REFERENCE_ALREADY_RECORDED: 'This payment reference has already been recorded. Check your billing history before paying again.',
  REVIEW_PENDING_CONTACT_SUPPORT: 'You already have payments awaiting review. Contact support before submitting another transfer.',
  MANUAL_PAYMENTS_PAUSED: 'Manual collection is paused. Do not send another payment.',
  CURRENT_APPROVED_PRICE_REQUIRED: 'This payment option has changed or is unavailable. Refresh the prices before paying; contact support about an existing transfer.',
  PRODUCT_ACCOUNT_SCOPE_INVALID: 'Select the correct product and trading account before submitting this payment.',
  ACCOUNT_OWNERSHIP_REQUIRED: 'This trading account is not linked to the signed-in customer.',
  MATCHED_RECIPIENT_REFERENCE_AND_AMOUNT_REQUIRED: 'Confirm the recipient statement, then enter the matching receipt reference and exact amount received.',
  VERIFIED_PAYMENT_DATE_REQUIRED: 'Enter the actual receipt date from the recipient statement.',
  REVIEW_DECISION_AND_REASON_REQUIRED: 'Enter a review reason of 10–500 characters.',
  PAYMENT_ALREADY_REVIEWED: 'This payment has already been reviewed. Refresh the queue for its current state.',
  PAYMENT_REQUEST_NOT_FOUND: 'This payment request could not be found. Refresh before reviewing another request.',
  EXECUTION_CAPACITY_REVIEW_REQUIRED: 'No execution subscription slot is available. Keep this payment pending and contact the customer.',
  CUSTOMER_EMAIL_REQUIRED: 'Enter the customer’s signup email address.',
  CUSTOMER_ACCOUNT_NOT_FOUND: 'No customer account matches this email. Invite the customer first, then refresh the lookup.',
  CUSTOMER_CONFIRMATION_REQUIRED: 'The customer must confirm their account email before payment approval can grant paid access.',
  CUSTOMER_IDENTITY_CHANGED: 'The selected customer no longer matches this email. Look up the customer again.',
  TELEGRAM_CONTACT_INVALID: 'Use a Telegram username or contact of no more than 160 characters.',
  MANUAL_RECIPIENT_RECONCILIATION_REQUIRED: 'The saved payment destination needs updating. Do not transfer using older instructions; contact the owner on WhatsApp for help.',
};
export function manualPaymentError(error: unknown, fallback = 'Manual payments are not connected right now. Do not send a new transfer until the payment instructions can be verified.'): string {
  const message = error instanceof Error ? error.message : typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : '';
  const code = Object.keys(errors).find(value => message.includes(value));
  return code ? errors[code] : fallback;
}
export function normalizedManualReference(value: string): string {return value.trim().toUpperCase();}
export function manualPaymentLabel(status: ManualPaymentRecord['status']): string {
  return status === 'APPROVED' ? 'Payment approved' : status === 'REJECTED' ? 'Review declined' : 'Awaiting verification';
}

export async function loadManualPaymentOptions(executionAccountId?: string, signal?: AbortSignal): Promise<ManualPaymentOptions> {
  let request = supabase.rpc('manual_mpesa_options', {p_execution_account_id: executionAccountId ?? null});
  if (signal) request = request.abortSignal(signal);
  const {data, error} = await request;
  if (error || !data || !Array.isArray(data.prices) || typeof data.enabled !== 'boolean' || !/^0[17]\d{8}$/.test(data.recipient_phone)) throw error ?? Error('Invalid payment options');
  if (!isCurrentManualRecipient(data.recipient_phone)) throw Error('MANUAL_RECIPIENT_RECONCILIATION_REQUIRED');
  return data as ManualPaymentOptions;
}

export async function submitManualPayment(input: {priceId: string; reference: string; payerName: string; payerPhone: string; paidAt: string; note: string; executionAccountId?: string}): Promise<ManualPaymentResult> {
  const {data, error} = await supabase.rpc('submit_manual_mpesa_payment', {
    p_price_id: input.priceId, p_receipt_reference: normalizedManualReference(input.reference),
    p_payer_name: input.payerName.trim(), p_payer_phone: input.payerPhone,
    p_paid_at: input.paidAt, p_note: input.note.trim(), p_execution_account_id: input.executionAccountId ?? null,
  });
  if (error || !data?.public_reference || !['PENDING','APPROVED','REJECTED'].includes(data.state)) throw error ?? Error('Payment receipt was not confirmed');
  return data as ManualPaymentResult;
}
