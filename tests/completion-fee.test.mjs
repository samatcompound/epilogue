import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectCompletionFee,assertFeeIntent} from '../src/completion-fee.mjs';

function fixture(){
 const closing={id:crypto.randomUUID(),submission_id:crypto.randomUUID(),test_mode:true,state:'completed',completed_at:new Date().toISOString(),evidence:{reviewed:'qa',signatures_completed:'qa',purchase_price_settled:'qa',transfer_completed:'qa'}};
 const fee={id:crypto.randomUUID(),closing_id:closing.id,submission_id:closing.submission_id,amount_cents:9900,currency:'usd',status:'pending',created_at:new Date().toISOString(),stripe_customer_id:'cus_QA',stripe_payment_method_id:'pm_QA'};
 const calls=[],saved=[];let intent;
 const stripe={paymentIntents:{
  create:async(data,options)=>{calls.push({action:'create',data,options});intent={id:'pi_QA',livemode:false,amount:data.amount,amount_received:0,currency:data.currency,customer:data.customer,payment_method:data.payment_method,metadata:data.metadata,status:'requires_confirmation'};return structuredClone(intent);},
  retrieve:async()=>{calls.push({action:'retrieve'});return structuredClone(intent);},
  confirm:async(id,data,options)=>{calls.push({action:'confirm',id,data,options});assert.equal(fee.stripe_payment_intent_id,id,'ID must be durable before confirmation');intent.status='succeeded';intent.amount_received=9900;return structuredClone(intent);},
 }};
 const save=async update=>{saved.push(update);if(update.paymentIntentId)fee.stripe_payment_intent_id=update.paymentIntentId;fee.status=update.status;};
 const run=(extra={})=>collectCompletionFee({stripe,closing,fee,save,...extra});
 return {closing,fee,calls,saved,stripe,save,run,getIntent:()=>intent};
}
test('incomplete purchase and each missing evidence item prevent every Stripe call',async()=>{
 for(const change of ['state','completed_at','reviewed','signatures_completed','purchase_price_settled','transfer_completed','test_mode']){
  const f=fixture();if(change==='state')f.closing.state='awaiting_evidence';else if(change==='completed_at')f.closing.completed_at=null;else if(change==='test_mode')f.closing.test_mode=false;else delete f.closing.evidence[change];
  await assert.rejects(f.run(),/purchase must be complete/);assert.equal(f.calls.length,0);
 }
});
test('exactly $99 is collected only after persisting an unconfirmed intent',async()=>{
 const f=fixture();assert.equal((await f.run()).status,'succeeded');
 assert.equal(f.calls[0].data.amount,9900);assert.equal(f.calls[0].data.confirm,false);assert.deepEqual(f.calls[0].data.allowed_payment_method_types,['card']);
 assert.equal(f.calls[1].data.off_session,true);assert.equal(f.saved[0].status,'prepared');assert.equal(f.saved[1].status,'succeeded');
 for(const key of ['amount_cents','currency','closing_id','submission_id']){const invalid=fixture();invalid.fee[key]='forged';await assert.rejects(invalid.run());assert.equal(invalid.calls.length,0);}
});
test('confirmed retry and notification replay cannot create or confirm another charge',async()=>{
 const f=fixture();await f.run();const count=f.calls.length;
 for(let i=0;i<5;i++)assert.equal((await f.run()).status,'succeeded');
 assert.equal(f.calls.length,count);
});
test('lost pre-confirmation database save makes no charge and reuses creation key',async()=>{
 const f=fixture();await assert.rejects(f.run({save:async()=>{throw Error('lost save');}}),/lost save/);
 assert.deepEqual(f.calls.map(c=>c.action),['create']);
 await f.run();const creates=f.calls.filter(c=>c.action==='create');assert.deepEqual(creates[0].options,creates[1].options);assert.deepEqual(creates[0].data,creates[1].data);
});
test('lost confirmation response reconciles the existing intent without charging again',async()=>{
 const f=fixture(),confirm=f.stripe.paymentIntents.confirm;
 f.stripe.paymentIntents.confirm=async(...args)=>{await confirm(...args);throw Error('response lost');};
 await assert.rejects(f.run(),/response lost/);assert.equal((await f.run()).status,'succeeded');
 assert.equal(f.calls.filter(c=>c.action==='create').length,1);assert.equal(f.calls.filter(c=>c.action==='confirm').length,1);
});
test('stale uncertain creation stops for reconciliation',async()=>{
 const f=fixture();f.fee.created_at=new Date(Date.now()-24*3600000).toISOString();await assert.rejects(f.run(),/reconciliation/);assert.equal(f.calls.length,0);assert.equal(f.fee.status,'reconciliation_required');
});
test('declines, authentication and processing remain unpaid and do not create replacement intents',async()=>{
 for(const state of ['requires_payment_method','requires_action','processing','canceled']){
  const f=fixture();f.stripe.paymentIntents.confirm=async()=>{const intent=f.getIntent();intent.status=state;const error=Error('test');error.type='StripeCardError';throw error;};
  assert.equal((await f.run()).status,state);assert.equal((await f.run()).status,state);
  assert.equal(f.calls.filter(c=>c.action==='create').length,1);assert.ok(f.saved.every(x=>x.status!=='succeeded'));
 }
});
test('notification reconciliation never initiates collection',async()=>{
 const f=fixture();assert.equal((await f.run({confirm:false})).status,'pending');assert.equal(f.calls.length,0);
 await f.run({save:async update=>{await f.save(update);if(update.status==='prepared')throw Error('pause');}}).catch(()=>{});
 assert.equal((await f.run({confirm:false})).status,'prepared');assert.equal(f.calls.filter(c=>c.action==='confirm').length,0);
});
test('provider payment must match all stored identifiers, amount, currency and environment',async()=>{
 const f=fixture();await f.run();const intent=f.getIntent();
 for(const patch of [{livemode:true},{amount:1},{amount_received:0},{currency:'eur'},{customer:'cus_wrong'},{payment_method:'pm_wrong'},{id:'pi_wrong'},{metadata:{...intent.metadata,fee_id:'wrong'}},{metadata:{...intent.metadata,closing_id:'wrong'}},{metadata:{...intent.metadata,application_id:'wrong'}},{metadata:{...intent.metadata,environment:'production'}}])assert.throws(()=>assertFeeIntent({...intent,...patch},f.fee),/does not match/);
});
