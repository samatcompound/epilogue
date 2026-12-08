import {BillingError} from './billing.mjs';

export const COMPLETION_FEE_CENTS = 9900;
const objectId = value => typeof value === 'string' ? value : value?.id;
const UUID = /^[a-f0-9-]{36}$/;

export function assertCompletedPurchase(closing, fee) {
 if (!closing || closing.test_mode !== true || closing.state !== 'completed' ||
     !Number.isFinite(Date.parse(closing.completed_at)) ||
     !['reviewed','signatures_completed','purchase_price_settled','transfer_completed'].every(k => closing.evidence?.[k]) ||
     fee.closing_id !== closing.id || fee.submission_id !== closing.submission_id ||
     !UUID.test(fee.id) || fee.amount_cents !== COMPLETION_FEE_CENTS || fee.currency !== 'usd' ||
     !/^cus_[a-zA-Z0-9]+$/.test(fee.stripe_customer_id || '') || !/^pm_[a-zA-Z0-9]+$/.test(fee.stripe_payment_method_id || '')) {
  throw new BillingError(409,'The purchase must be complete before its $99 fee can be collected.');
 }
}

export function assertFeeIntent(intent, fee) {
 if (!/^pi_[a-zA-Z0-9]+$/.test(intent.id || '') || intent.livemode !== false ||
     intent.amount !== COMPLETION_FEE_CENTS || intent.currency !== 'usd' ||
     objectId(intent.customer) !== fee.stripe_customer_id ||
     objectId(intent.payment_method) !== fee.stripe_payment_method_id ||
     intent.metadata?.environment !== 'epilogue_staging' || intent.metadata?.purpose !== 'completion_fee' ||
     intent.metadata?.fee_id !== fee.id || intent.metadata?.closing_id !== fee.closing_id ||
     intent.metadata?.application_id !== fee.submission_id ||
     (fee.stripe_payment_intent_id && fee.stripe_payment_intent_id !== intent.id) ||
     (intent.status === 'succeeded' && intent.amount_received !== COMPLETION_FEE_CENTS)) {
  throw new BillingError(409,'The payment does not match this completed purchase.');
 }
}

const publicStatus = fee => ({status:fee.status,amountCents:COMPLETION_FEE_CENTS,currency:'usd',testMode:true});

// Persist a single unconfirmed PaymentIntent BEFORE attempting collection. A lost
// creation response can never conceal a charge. Never mint a new intent to retry.
export async function collectCompletionFee({stripe,closing,fee,save,confirm=true}) {
 assertCompletedPurchase(closing,fee);
 if (fee.status === 'succeeded') return publicStatus(fee);
 let intent;
 if (fee.stripe_payment_intent_id) intent = await stripe.paymentIntents.retrieve(fee.stripe_payment_intent_id);
 else {
  if (!confirm) return publicStatus(fee);
  if (!Number.isFinite(Date.parse(fee.created_at)) || Date.now()-Date.parse(fee.created_at)>23*3600000) {
   await save({status:'reconciliation_required'});
   throw new BillingError(409,'This interrupted fee needs reconciliation before collection can continue.');
  }
  intent = await stripe.paymentIntents.create({
   amount:COMPLETION_FEE_CENTS,currency:'usd',customer:fee.stripe_customer_id,
   payment_method:fee.stripe_payment_method_id,allowed_payment_method_types:['card'],
   capture_method:'automatic',confirm:false,
   description:'Epilogue $99 completion fee - synthetic staging purchase',
   metadata:{environment:'epilogue_staging',purpose:'completion_fee',fee_id:fee.id,closing_id:fee.closing_id,application_id:fee.submission_id},
  },{idempotencyKey:'epilogue-fee-create-'+fee.id});
  assertFeeIntent(intent,fee);
  await save({paymentIntentId:intent.id,status:'prepared'});
  fee={...fee,stripe_payment_intent_id:intent.id};
 }
 assertFeeIntent(intent,fee);
 if (confirm && intent.status === 'requires_confirmation') {
  try {
   intent = await stripe.paymentIntents.confirm(intent.id,{off_session:true},{idempotencyKey:'epilogue-fee-confirm-'+fee.id});
  } catch (error) {
   // An API error can accompany a declined or authentication-required intent.
   // Re-read the durable object; do not trust exception payloads or log secrets.
   if (error.type !== 'StripeCardError') throw error;
   intent = await stripe.paymentIntents.retrieve(intent.id);
  }
  assertFeeIntent(intent,fee);
 }
 const states={succeeded:'succeeded',processing:'processing',requires_action:'requires_action',requires_payment_method:'requires_payment_method',requires_confirmation:'prepared',canceled:'canceled'};
 const status=states[intent.status];
 if (!status) throw new BillingError(409,'Unexpected fee state; reconciliation is required.');
 await save({paymentIntentId:intent.id,status});
 return publicStatus({status});
}
