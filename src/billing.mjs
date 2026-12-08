import Stripe from 'stripe';

export const BILLING_CONSENT_VERSION = '2026-12-07.test';
export const STAGING_ORIGIN = 'https://epilogue-staging.sam-6f3.workers.dev';
export class BillingError extends Error { constructor(status,message){super(message);this.status=status;} }
export function stripeClient(env){
 if(env.ENVIRONMENT!=='staging'||!/^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY||''))throw new BillingError(503,'Test billing is not configured.');
 return new Stripe(env.STRIPE_SECRET_KEY,{apiVersion:'2026-11-18.endive',httpClient:Stripe.createFetchHttpClient(),timeout:12000,maxNetworkRetries:1,telemetry:false});
}
const stripeId = value => typeof value==='string'?value:value?.id;
function assertSession(session,billing){
 if(session.livemode!==false||session.mode!=='setup'||session.metadata?.application_id!==billing.submission_id||session.metadata?.request_id!==billing.request_id||stripeId(session.customer)!==billing.stripe_customer_id)throw new BillingError(409,'The billing session could not be matched to this submission.');
}
export async function ensureTestCheckout({stripe,billing,email,save}){
 if(email!=='qa@example.com')throw new BillingError(409,'This staging checkout accepts synthetic QA submissions only.');
 if(billing.status==='ready')return {status:'ready',testMode:true};
 if(billing.stripe_session_id){
  const session=await stripe.checkout.sessions.retrieve(billing.stripe_session_id);assertSession(session,billing);
  if(session.status==='expired')return {status:'expired',testMode:true};
  if(session.status==='complete')return {status:'processing',testMode:true};
  return {status:'pending',checkoutUrl:safeCheckoutUrl(session.url),testMode:true};
 }
 // Stripe expires idempotency records after at least 24 hours. Never blindly recreate an uncertain request after that window.
 if(!Number.isFinite(Date.parse(billing.started_at))||Date.now()-Date.parse(billing.started_at)>23*3600000)throw new BillingError(409,'This interrupted setup needs reconciliation before another checkout can be created.');
 if(!billing.stripe_customer_id){
  const customer=await stripe.customers.create({email,metadata:{application_id:billing.submission_id,environment:'epilogue_staging'}},{idempotencyKey:'epilogue-customer-'+billing.request_id});
  if(customer.livemode!==false)throw new BillingError(409,'Unexpected payment environment.');
  billing={...billing,...await save('customer',{customerId:customer.id})};
 }
 const metadata={application_id:billing.submission_id,request_id:billing.request_id,environment:'epilogue_staging',consent_version:BILLING_CONSENT_VERSION};
 const returnUrl=STAGING_ORIGIN+'/billing-return?application='+billing.submission_id;
 const session=await stripe.checkout.sessions.create({
  mode:'setup',customer:billing.stripe_customer_id,currency:'usd',allowed_payment_method_types:['card'],
  client_reference_id:billing.submission_id,metadata,
  setup_intent_data:{metadata,description:'Epilogue test card setup. No real payment or share purchase.'},
  success_url:returnUrl,cancel_url:returnUrl+'&canceled=1',
  custom_text:{submit:{message:'Test only. Save a test card for the $99 completion fee. Nothing is charged now. This does not complete a share purchase.'}},
 },{idempotencyKey:'epilogue-checkout-'+billing.request_id});
 assertSession(session,billing);
 await save('session',{sessionId:session.id});
 return {status:'pending',checkoutUrl:safeCheckoutUrl(session.url),testMode:true};
}
function safeCheckoutUrl(value){const url=new URL(value);if(url.origin!=='https://checkout.stripe.com')throw new BillingError(503,'Unexpected checkout destination.');return url.href;}
export async function confirmedSetup(stripe,billing){
 if(!billing.stripe_session_id)return {status:'pending',testMode:true};
 const session=await stripe.checkout.sessions.retrieve(billing.stripe_session_id,{expand:['setup_intent']});assertSession(session,billing);
 if(session.status==='expired')return {status:'expired',testMode:true};
 const intent=session.setup_intent;
 if(session.status!=='complete'||!intent||typeof intent!=='object'||intent.status!=='succeeded')return {status:'pending',testMode:true};
 if(intent.livemode!==false||stripeId(intent.customer)!==billing.stripe_customer_id||intent.metadata?.application_id!==billing.submission_id||intent.metadata?.request_id!==billing.request_id||typeof stripeId(intent.payment_method)!=='string')throw new BillingError(409,'Card setup could not be verified for this submission.');
 return {status:'ready',testMode:true,setupIntentId:intent.id,paymentMethodId:stripeId(intent.payment_method)};
}
export async function verifyStripeWebhook(stripe,raw,signature,secret){
 if(!secret?.startsWith('whsec_')||!signature)throw new BillingError(400,'Invalid webhook.');
 try{return await stripe.webhooks.constructEventAsync(raw,signature,secret,300,Stripe.createSubtleCryptoProvider());}
 catch{throw new BillingError(400,'Invalid webhook signature.');}
}
