import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Run only after the owner completes a synthetic Stripe-hosted card setup.
// Uses a synthetic application capability, never a Stripe API or signing secret.
const {base,cases}=JSON.parse(await readFile('/tmp/epilogue-live-qa-links.json','utf8'));
assert.equal(base,'https://epilogue-staging.sam-6f3.workers.dev');
const {id,token}=cases[0];
async function post(path,data,headers={}){
 const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 return {status:response.status,body:await response.json()};
}
const ready={status:200,body:{status:'ready',testMode:true}};
assert.deepEqual(await post('/api/billing/status',{id,token}),ready,'Complete the hosted synthetic test card setup before running this check.');
const checks=['confirmed card setup is ready'];
const retries=await Promise.all(Array.from({length:6},(_,i)=>post(i%2?'/api/billing/status':'/api/billing/setup',{id,token,consent:true})));
for(const [i,result] of retries.entries()){
 assert.deepEqual(result,ready,'A completed setup must not create or return another Checkout Session.');
 checks.push('concurrent completed-setup retry '+(i+1));
}
assert.equal((await post('/api/billing/setup',{id,token})).status,400);
checks.push('missing card-storage consent rejected');
assert.equal((await post('/api/billing/setup',{id,token:'0'.repeat(64),consent:true})).status,404);
checks.push('wrong application capability rejected');
assert.equal((await post('/api/billing/setup',{id,token,consent:true},{Origin:'https://unrelated.example'})).status,403);
checks.push('cross-origin setup rejected');
assert.equal((await post('/api/stripe/webhook',{id:'evt_synthetic_forgery',livemode:false,type:'checkout.session.completed',data:{object:{}}},{'Stripe-Signature':'t='+Math.floor(Date.now()/1000)+',v1='+'0'.repeat(64)})).status,400);
checks.push('forged Stripe notification rejected');
console.log(JSON.stringify({passed:checks.length,checks},null,2));
