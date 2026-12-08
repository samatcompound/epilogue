import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {stripeClient,ensureTestCheckout,confirmedSetup,verifyStripeWebhook,STAGING_ORIGIN} from '../src/billing.mjs';
const billing=()=>({submission_id:crypto.randomUUID(),request_id:crypto.randomUUID(),status:'pending',started_at:new Date().toISOString(),stripe_customer_id:'cus_QA',stripe_session_id:null});
function fixture(b){
 const calls=[];
 const session={id:'cs_test_QA',livemode:false,mode:'setup',status:'open',customer:'cus_QA',metadata:{application_id:b.submission_id,request_id:b.request_id},url:'https://checkout.stripe.com/c/pay/cs_test_QA'};
 const stripe={customers:{create:async(data,options)=>{calls.push({type:'customer',data,options});return {id:'cus_QA',livemode:false};}},checkout:{sessions:{create:async(data,options)=>{calls.push({type:'session',data,options});return {...session};},retrieve:async()=>({...session})}}};
 const save=async(step,data)=>{calls.push({type:'save',step,data});if(step==='customer')b.stripe_customer_id=data.customerId;if(step==='session')b.stripe_session_id=data.sessionId;return {...b};};
 return {calls,session,stripe,save};
}
test('billing refuses production, missing keys, live keys, and non-QA data',async()=>{
 for(const env of [{ENVIRONMENT:'production',STRIPE_SECRET_KEY:'sk_test_synthetic'},{ENVIRONMENT:'staging',STRIPE_SECRET_KEY:'sk_live_synthetic'},{ENVIRONMENT:'staging'}])assert.throws(()=>stripeClient(env),/not configured/);
 const b=billing(),f=fixture(b);await assert.rejects(ensureTestCheckout({...f,billing:b,email:'customer@example.com'}),/synthetic/);assert.equal(f.calls.length,0);
});
test('checkout saves a card with no charge and does not send private capability links',async()=>{
 const b=billing();b.stripe_customer_id=null;const f=fixture(b);
 const result=await ensureTestCheckout({...f,billing:b,email:'qa@example.com'});assert.equal(result.status,'pending');
 const created=f.calls.find(c=>c.type==='session');assert.equal(created.data.mode,'setup');assert.equal(created.data.currency,'usd');assert.deepEqual(created.data.allowed_payment_method_types,['card']);assert.equal(created.data.payment_method_types,undefined);assert.equal(created.data.line_items,undefined);assert.equal(created.data.amount,undefined);
 assert.equal(created.data.success_url,STAGING_ORIGIN+'/billing-return?application='+b.submission_id);assert.equal(created.data.success_url.includes('#'),false);
 assert.equal(created.options.idempotencyKey,'epilogue-checkout-'+b.request_id);assert.equal(f.calls.find(c=>c.type==='customer').options.idempotencyKey,'epilogue-customer-'+b.request_id);
 assert.equal(b.stripe_session_id,'cs_test_QA');assert.equal(result.testMode,true);
});
test('a lost session response reuses the exact idempotency key',async()=>{
 const b=billing(),f=fixture(b);let attempts=0;const failingSave=async()=>{if(attempts++===0)throw Error('lost save');return {};};
 await assert.rejects(ensureTestCheckout({...f,save:failingSave,billing:b,email:'qa@example.com'}),/lost save/);
 await ensureTestCheckout({...f,save:failingSave,billing:b,email:'qa@example.com'});
 const created=f.calls.filter(c=>c.type==='session');assert.equal(created.length,2);assert.equal(created[0].options.idempotencyKey,created[1].options.idempotencyKey);assert.deepEqual(created[0].data,created[1].data);
});
test('uncertain stale requests stop before creating duplicate objects',async()=>{
 const b=billing();b.started_at=new Date(Date.now()-24*3600000).toISOString();const f=fixture(b);
 await assert.rejects(ensureTestCheckout({...f,billing:b,email:'qa@example.com'}),/reconciliation/);assert.equal(f.calls.length,0);
});
test('an existing expired session is reported and not silently recreated',async()=>{
 const b=billing();b.stripe_session_id='cs_test_QA';const f=fixture(b);f.session.status='expired';
 assert.equal((await ensureTestCheckout({...f,billing:b,email:'qa@example.com'})).status,'expired');assert.equal(f.calls.length,0);
});
test('setup completion verifies session, customer, metadata, intent status, and test mode',async()=>{
 const b=billing();b.stripe_session_id='cs_test_QA';const f=fixture(b);
 assert.equal((await confirmedSetup(f.stripe,b)).status,'pending');
 f.session.status='complete';f.session.setup_intent={id:'seti_QA',status:'succeeded',livemode:false,customer:'cus_QA',payment_method:'pm_QA',metadata:{application_id:b.submission_id,request_id:b.request_id}};
 const verified=await confirmedSetup(f.stripe,b);assert.equal(verified.status,'ready');assert.equal(verified.paymentMethodId,'pm_QA');
 f.session.setup_intent.customer='cus_SomeoneElse';await assert.rejects(confirmedSetup(f.stripe,b),/could not be verified/);
 f.session.livemode=true;await assert.rejects(confirmedSetup(f.stripe,b),/could not be matched/);
});
test('valid Stripe signatures accepted; forged, changed and expired messages rejected',async()=>{
 const stripe=stripeClient({ENVIRONMENT:'staging',STRIPE_SECRET_KEY:'sk_test_synthetic'}),secret='whsec_synthetic_test';
 const payload=JSON.stringify({id:'evt_QA',livemode:false,type:'checkout.session.completed',data:{object:{}}});
 const sign=(body,at)=>'t='+at+',v1='+createHmac('sha256',secret).update(at+'.'+body).digest('hex');
 const now=Math.floor(Date.now()/1000);assert.equal((await verifyStripeWebhook(stripe,payload,sign(payload,now),secret)).id,'evt_QA');
 for(const [body,header]of [[payload,sign(payload,now).replace('v1=','v0=')],[payload+' ',sign(payload,now)],[payload,sign(payload,now-301)],[payload,'t='+now+',v1='+'0'.repeat(64)]])await assert.rejects(verifyStripeWebhook(stripe,body,header,secret),/Invalid webhook/);
});
