import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
const base=process.env.EPILOGUE_TEST_URL||'https://epilogue-staging.sam-6f3.workers.dev';
if(!base.includes('epilogue-staging.'))throw Error('Live write tests are staging only');
const sample=()=>({id:crypto.randomUUID(),token:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex'),name:'Cloudflare QA',email:'qa@example.com',issuer:'QA test company',holding:'shares',owner:'direct',issuerType:'yes',records:'yes',coordination:'async',usPerson:'yes',fullyPaid:'yes',encumbered:'no',relatedToBuyer:'no',priorLoss:'no',account:'taxable',companyStatus:'stalled',consent:true});
async function post(path,data,headers={}){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});return {status:r.status,body:await r.json()}}
const checks=[];const cases=[];
for(const [change,outcome] of [[{},'prequalified'],[{holding:'safe'},'unsupported'],[{issuerType:'unknown'},'needs_review']]){const x={...sample(),...change};let r=await post('/api/applications',x);assert.equal(r.status,201,JSON.stringify(r));assert.equal(r.body.outcome,outcome);cases.push({id:x.id,token:x.token,outcome,nextPath:r.body.nextPath});checks.push(outcome+' saved');r=await post('/api/applications',x);assert.equal(r.status,201);assert.equal(r.body.id,x.id);checks.push(outcome+' retry idempotent');r=await post('/api/result',{id:x.id,token:x.token});assert.equal(r.body.outcome,outcome);if(outcome==='unsupported')assert.ok(r.body.reason_codes.length);checks.push(outcome+' authoritative result');}
const details={sellerName:'QA Example',address:'Synthetic test address',issuerLegalName:'QA Example Inc.',shareClass:'Common',shareCount:'100',acquisitionHistory:'QA test only',ownershipReference:'Synthetic QA record',companyContact:'unknown',transferRequirements:'unknown',confirm:true};
assert.equal((await post('/api/details',{...details,...cases[0]})).status,200);checks.push('secondary details saved');
assert.equal((await post('/api/details',{...details,...cases[1]})).status,409);checks.push('unsupported details denied');
assert.equal((await post('/api/result',{...cases[0],token:'0'.repeat(64)})).status,404);checks.push('incorrect private token denied');
assert.equal((await post('/api/applications',sample(),{Origin:'https://evil.example'})).status,403);checks.push('cross-origin write denied');
for(const path of ['/admin','/api/submissions']){assert.ok([302,403].includes((await fetch(base+path,{redirect:'manual',headers:{'oai-authenticated-user-id':'forged','oai-authenticated-user-email':'sam@trycompound.com','Cf-Access-Jwt-Assertion':'forged'}})).status))}checks.push('anonymous and forged admin access denied');
await writeFile('/tmp/epilogue-live-qa-links.json',JSON.stringify({base,cases}),{mode:0o600});
console.log(JSON.stringify({passed:checks.length,checks,ids:cases.map(x=>x.id)},null,2));
