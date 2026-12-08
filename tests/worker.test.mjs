import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import worker from '../dist/index.js';
const env={ASSETS:{fetch:async()=>new Response('asset')},INTAKE_LIMITER:{limit:async()=>({success:true})},EPILOGUE_BRIDGE_URL:'https://bridge.invalid',EPILOGUE_BRIDGE_SECRET:'test-only',ADMIN_EMAIL:'sam@trycompound.com',ENVIRONMENT:'test'};
const sample=()=>({id:crypto.randomUUID(),token:'a'.repeat(64),name:'QA test',email:'qa@example.com',issuer:'QA Company',holding:'shares',owner:'direct',issuerType:'yes',records:'yes',coordination:'async',usPerson:'yes',fullyPaid:'yes',encumbered:'no',relatedToBuyer:'no',priorLoss:'no',account:'taxable',companyStatus:'stalled',sellerRole:'investor',outsideFunding:'yes',sharesExist:'yes',transferPermission:'none',consent:true});
const post=(path,data,headers={})=>new Request('https://test.invalid'+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
test('public pages and restrictive security headers',async()=>{for(const p of ['/','/next-steps','/agent-guide','/styles.css','/health']){const r=await worker.fetch(new Request('https://test.invalid'+p),env);assert.equal(r.status,200);assert.equal(r.headers.get('X-Frame-Options'),'DENY');assert.equal(r.headers.get('Cache-Control'),'no-store')}});
test('admin rejects anonymous and forged platform headers',async()=>{for(const p of ['/admin','/api/submissions']){for(const headers of [{},{'oai-authenticated-user-id':'fake','oai-authenticated-user-email':'sam@trycompound.com'},{'Cf-Access-Jwt-Assertion':'forged'}])assert.equal((await worker.fetch(new Request('https://test.invalid'+p,{headers}),env)).status,403)}});
test('rejects cross origin, malformed input and large payload',async()=>{assert.equal((await worker.fetch(post('/api/applications',sample(),{Origin:'https://evil.invalid'}),env)).status,403);assert.equal((await worker.fetch(post('/api/applications',{}),env)).status,400);assert.equal((await worker.fetch(post('/api/applications',{...sample(),notes:'a'.repeat(17000)}),env)).status,413)});
test('rate limit blocks before saving',async()=>{assert.equal((await worker.fetch(post('/api/applications',sample()),{...env,INTAKE_LIMITER:{limit:async()=>({success:false})}})).status,429)});
test('all qualification branches saved; raw token never leaves Worker',async()=>{const original=globalThis.fetch;try{for(const [change,outcome] of [[{},'prequalified'],[{holding:'safe'},'unsupported'],[{issuerType:'unknown'},'needs_review']]){let saved;globalThis.fetch=async(_,options)=>{saved=JSON.parse(options.body);return Response.json({id:saved.row.id,outcome:saved.row.outcome,reason_codes:saved.row.reason_codes})};const x={...sample(),...change};const r=await worker.fetch(post('/api/applications',x),env);assert.equal(r.status,201);assert.equal((await r.json()).outcome,outcome);assert.equal(saved.row.details_token_hash.length,64);assert.notEqual(saved.row.details_token_hash,x.token);assert.equal(JSON.stringify(saved).includes(x.token),false)}}finally{globalThis.fetch=original}});
test('result is fetched from authoritative backend',async()=>{const original=globalThis.fetch;try{globalThis.fetch=async()=>Response.json({outcome:'unsupported',reason_codes:[{code:'instrument',reason:'Issued shares only'}]});const r=await worker.fetch(post('/api/result',sample()),env);assert.equal((await r.json()).outcome,'unsupported')}finally{globalThis.fetch=original}});
test('backend outage becomes retryable 503 without internal details',async()=>{const original=globalThis.fetch;try{globalThis.fetch=async()=>Response.json({error:'private database diagnostic'},{status:503});const r=await worker.fetch(post('/api/applications',sample()),env);assert.equal(r.status,503);assert.equal((await r.text()).includes('private database'),false)}finally{globalThis.fetch=original}});
test('preview uses server buyer and prices and preserves exact share count',async()=>{const original=globalThis.fetch;try{let saved;globalThis.fetch=async(_,options)=>{saved=JSON.parse(options.body);return Response.json({saved:true})};const x={...sample(),sellerName:'QA Seller',address:'QA address',issuerLegalName:'QA Issuer',shareClass:'Preferred',shareCount:'9007199254740993',acquisitionHistory:'QA only',ownershipReference:'QA-1',companyContact:'unknown',transferRequirements:'none reported',confirm:true,purchasePriceCents:99999,buyer:{legalName:'Forged buyer'}};const r=await worker.fetch(post('/api/details',x),env);assert.equal(r.status,200);const {preview}=await r.json();assert.equal(preview.buyer.legalName,'Compound Finance, Inc.');assert.equal(preview.buyer.signer,'Samuel Zintl');assert.equal(preview.purchasePriceCents,100);assert.equal(preview.completionFeeCents,9900);assert.equal(preview.shares.quantity,'9007199254740993');assert.equal(preview.status,'preview_only');assert.equal(saved.details.shareCount,'9007199254740993');assert.equal(saved.details.buyer,undefined);}finally{globalThis.fetch=original}});
test('failed details authorization does not expose buyer preview',async()=>{const original=globalThis.fetch;try{globalThis.fetch=async()=>Response.json({error:'Invalid details link'},{status:404});const x={...sample(),sellerName:'QA',address:'QA',issuerLegalName:'QA',shareClass:'Common',shareCount:'1',acquisitionHistory:'QA',ownershipReference:'QA',companyContact:'unknown',transferRequirements:'unknown',confirm:true};const r=await worker.fetch(post('/api/details',x),env);assert.equal(r.status,404);assert.equal((await r.text()).includes('250 E Houston'),false);}finally{globalThis.fetch=original}});
test('missing new screening answers never silently qualify',async()=>{const original=globalThis.fetch;try{let row;globalThis.fetch=async(_,options)=>{row=JSON.parse(options.body).row;return Response.json(row)};const x=sample();delete x.transferPermission;const r=await worker.fetch(post('/api/applications',x),env);assert.equal(r.status,201);assert.equal((await r.json()).outcome,'needs_review');assert.equal(row.rules_version,'2');}finally{globalThis.fetch=original}});

test('document routes validate input and forward only authorized metadata',async()=>{
 const original=globalThis.fetch;
 try{let payload;globalThis.fetch=async(_,options)=>{payload=JSON.parse(options.body);return Response.json({documents:[]});};
 const x={...sample(),documentId:crypto.randomUUID(),filename:'ownership.pdf',kind:'ownership',mediaType:'application/pdf',size:123};
 assert.equal((await worker.fetch(post('/api/documents/init',{...x,size:10485761}),env)).status,400);
 assert.equal((await worker.fetch(post('/api/documents/init',{...x,filename:'../unsafe.pdf'}),env)).status,400);
 assert.equal((await worker.fetch(post('/api/documents/init',{...x,bucket:'forged',path:'forged'}),env)).status,200);
 assert.equal(payload.action,'documents_init');assert.equal(payload.bucket,undefined);assert.equal(payload.path,undefined);assert.equal(payload.token,undefined);assert.notEqual(payload.hash,x.token);
 for(const op of ['list','complete'])assert.equal((await worker.fetch(post('/api/documents/'+op,x),env)).status,200);
 assert.equal((await worker.fetch(post('/api/documents/list',x,{Origin:'https://evil.invalid'}),env)).status,403);
 for(const operation of ['documents','download'])assert.equal((await worker.fetch(post('/api/submissions',{id:x.id,documentId:x.documentId,operation},{'Cf-Access-Jwt-Assertion':'forged'}),env)).status,403);
 }finally{globalThis.fetch=original;}
});

test('test billing and webhook routes remain closed without credentials',async()=>{
 for(const path of ['/api/billing/setup','/api/billing/status','/api/stripe/webhook'])assert.equal((await worker.fetch(post(path,{...sample(),consent:true}),env)).status,503);
 assert.equal((await worker.fetch(post('/api/billing/setup',sample(),{Origin:'https://evil.invalid'}),env)).status,403);
 const html=await (await worker.fetch(new Request('https://test.invalid/next-steps'),env)).text();assert.equal(html.includes('id="billing-test"'),false);
});
test('closing mutations cannot be requested through a public or forged owner session',async()=>{
 for(const operation of ['closing_status','closing_prepare','closing_test_event','completion_fee']){
  const response=await worker.fetch(post('/api/submissions',{id:crypto.randomUUID(),operation,kind:'transfer_completed',syntheticTest:true},{'Cf-Access-Jwt-Assertion':'forged'}),env);
  assert.equal(response.status,403);
 }
});
