import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createHandler} from '../supabase/functions/epilogue-cloudflare/handler.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const identity=()=>({id:crypto.randomUUID(),hash:hash(crypto.randomUUID())});
function fixture(){
 const a=identity(),b=identity(),unsupported=identity(),stage=identity();
 const tables={epilogue_submissions:[{...a,details_token_hash:a.hash,outcome:'prequalified'},{...b,details_token_hash:b.hash,outcome:'needs_review'},{...unsupported,details_token_hash:unsupported.hash,outcome:'unsupported'}],epilogue_staging_submissions:[{...stage,details_token_hash:stage.hash,outcome:'prequalified'}],epilogue_documents:[],epilogue_staging_documents:[],epilogue_billing_setups:[],epilogue_staging_billing_setups:[]};
 const objects=new Map(),calls=[];
 async function request(input,options={}){
  const u=new URL(input);calls.push({path:u.pathname,options});const method=options.method||'GET';
  if(u.pathname.startsWith('/rest/v1/')){
   const name=u.pathname.split('/').pop(),rows=tables[name];assert.ok(rows,'Unexpected table');
   const matches=row=>[...u.searchParams].every(([key,value])=>!value.startsWith('eq.')||String(row[key])===value.slice(3));
   if(method==='GET')return Response.json(rows.filter(matches));
   const data=JSON.parse(options.body);
   if(method==='POST'){
    if(rows.some(row=>(data.id&&row.id===data.id)||(data.request_id&&row.submission_id===data.submission_id)||(row.submission_id===data.submission_id&&row.slot===data.slot&&data.slot)))return Response.json({error:'conflict'},{status:409});
    const row={status:'pending',...data};rows.push(row);return Response.json([row]);
   }
   if(method==='PATCH'){const selected=rows.filter(matches);selected.forEach(row=>Object.assign(row,data));return Response.json(selected);}
  }
  if(u.pathname.includes('/object/upload/sign/'))return Response.json({url:u.pathname.replace('/storage/v1','')+'?token=synthetic'});
  if(u.pathname.includes('/object/sign/'))return Response.json({signedURL:u.pathname.replace('/storage/v1','')+'?token=synthetic'});
  const path=u.pathname.replace(/^\/storage\/v1\/object\/(?:info\/)?/,'');
  const obj=objects.get(path);if(!obj)return Response.json({error:'missing'},{status:404});
  if(u.pathname.includes('/object/info/'))return Response.json({size:obj.bytes.length,content_type:obj.type});
  return new Response(obj.bytes.slice(0,8),{status:206});
 }
 const handler=createHandler({hashes:{[hash('prod')]: 'epilogue_submissions',[hash('stage')]:'epilogue_staging_submissions'},url:'https://storage.invalid',serviceKey:'synthetic-service-key',request});
 async function call(body,secret='prod'){const response=await handler(new Request('https://bridge.invalid',{method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:JSON.stringify(body)}));return {status:response.status,body:await response.json()};}
 const metadata=()=>({documentId:crypto.randomUUID(),filename:'ownership.pdf',kind:'ownership',mediaType:'application/pdf',size:18});
 const init=(data,who=a,secret='prod')=>call({action:'documents_init',...who,...data},secret);
 const complete=(documentId,who=a,secret='prod')=>call({action:'documents_complete',...who,documentId},secret);
 const put=(meta,who=a,bucket='epilogue-documents',bytes=Buffer.from('%PDF-1.7 QA file\n\n'))=>objects.set(`${bucket}/${who.id}/${meta.documentId}.pdf`,{bytes,type:meta.mediaType});
 return {a,b,unsupported,stage,tables,objects,calls,call,metadata,init,complete,put};
}
test('bridge and capability authorization happen before storage or document access',async()=>{
 const f=fixture(),meta=f.metadata();
 assert.equal((await f.init(meta,f.a,'wrong')).status,401);
 assert.equal(f.calls.length,0);
 assert.equal((await f.init(meta,{...f.a,hash:'0'.repeat(64)})).status,404);
 assert.equal((await f.init(meta,f.a,'stage')).status,404);
 assert.equal((await f.init(meta,f.unsupported)).status,409);
 assert.ok(f.calls.every(c=>c.path.endsWith('_submissions')));
});
test('upload retries reuse a single immutable object and never accept client paths',async()=>{
 const f=fixture(),meta=f.metadata();
 const first=await f.init({...meta,path:'other/customer/file',bucket:'epilogue-staging-documents'});
 assert.equal(first.status,200);assert.match(first.body.uploadUrl,new RegExp('/epilogue-documents/'+f.a.id+'/'+meta.documentId+'\\.pdf'));
 assert.equal((await f.init(meta)).status,200);assert.equal(f.tables.epilogue_documents.length,1);
 assert.equal((await f.init({...meta,size:19})).status,409);
 assert.equal((await f.init(meta,f.b)).status,409);
 assert.ok(f.calls.filter(c=>c.path.includes('/upload/sign/')).every(c=>c.options.headers['x-upsert']===undefined));
});
test('file validation rejects invalid types, paths, zero/oversize, and malformed identifiers',async()=>{
 const f=fixture();
 for(const change of [{mediaType:'text/html'},{mediaType:'toString'},{filename:'../private.pdf'},{filename:'bad\n.pdf'},{size:0},{size:10485761},{size:1.5},{kind:'unknown'},{documentId:'not-a-uuid'}])assert.equal((await f.init({...f.metadata(),...change})).status,400,JSON.stringify(change));
 assert.equal(f.tables.epilogue_documents.length,0);
});
test('completion requires matching stored bytes; repeated completion and init are safe',async()=>{
 const f=fixture(),meta=f.metadata();await f.init(meta);
 assert.equal((await f.complete(meta.documentId)).status,409);
 f.put(meta, f.a, 'epilogue-documents', Buffer.from('fake'));
 assert.equal((await f.complete(meta.documentId)).status,422);
 f.put(meta, f.a, 'epilogue-documents', Buffer.from('not-a-pdf-file!!!!!'));
 assert.equal((await f.complete(meta.documentId)).status,422);
 f.put(meta);
 const result=await f.complete(meta.documentId);assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.body.document.status,'uploaded');
 const again=await f.complete(meta.documentId);assert.deepEqual(again.body,result.body);
 const retry=await f.init(meta);assert.equal(retry.body.uploadUrl,undefined);assert.equal(retry.body.document.status,'uploaded');
 assert.equal((await f.complete(meta.documentId,f.b)).status,404);
});
test('document lists stay scoped and staging uses an independent bucket',async()=>{
 const f=fixture(),prod=f.metadata(),stage=f.metadata();await f.init(prod);await f.init(stage,f.stage,'stage');
 const own=await f.call({action:'documents_list',...f.a});assert.equal(own.body.documents.length,1);
 assert.equal((await f.call({action:'documents_list',...f.b})).body.documents.length,0);
 const list=await f.call({action:'documents_list',...f.stage},'stage');assert.equal(list.body.documents.length,1);
 assert.notEqual(own.body.documents[0].id,list.body.documents[0].id);
 assert.ok(f.calls.some(c=>c.path.includes('upload/sign/epilogue-staging-documents/')));
});
test('slot constraint holds under concurrent requests and caps only file uploads',async()=>{
 const f=fixture();const initial=await Promise.all(Array.from({length:8},()=>f.init(f.metadata())));assert.ok(initial.every(r=>[200,409].includes(r.status)));
 while(f.tables.epilogue_documents.length<20)assert.equal((await f.init(f.metadata())).status,200);
 assert.equal((await f.init(f.metadata())).status,409);assert.equal(f.tables.epilogue_documents.length,20);
});
test('operator downloads require a completed file and expire after 60 seconds',async()=>{
 const f=fixture(),meta=f.metadata();await f.init(meta);
 assert.equal((await f.call({action:'admin_document',id:f.a.id,documentId:meta.documentId})).status,409);
 f.put(meta);await f.complete(meta.documentId);
 const signed=await f.call({action:'admin_document',id:f.a.id,documentId:meta.documentId});assert.equal(signed.status,200);assert.equal(signed.body.expiresIn,60);assert.match(signed.body.downloadUrl,/&download=ownership.pdf$/);
 assert.equal(JSON.parse(f.calls.find(c=>c.path.includes('/object/sign/')).options.body).expiresIn,60);
 assert.equal((await f.call({action:'admin_document',id:f.b.id,documentId:meta.documentId})).status,404);
});

test('billing setup is limited to eligible staging QA and requires explicit consent',async()=>{
 const f=fixture();assert.equal((await f.call({action:'billing_context',...f.a})).status,409);
 assert.equal((await f.call({action:'billing_context',...f.stage},'stage')).status,409);
 Object.assign(f.tables.epilogue_staging_submissions[0],{email:'qa@example.com',details_submitted_at:new Date().toISOString()});
 assert.equal((await f.call({action:'billing_begin',...f.stage},'stage')).status,400);
 const begun=await f.call({action:'billing_begin',...f.stage,consentVersion:'2026-12-07.test'},'stage');assert.equal(begun.status,200);assert.ok(begun.body.billing.request_id);
 const retry=await f.call({action:'billing_begin',...f.stage,consentVersion:'2026-12-07.test'},'stage');assert.equal(retry.body.billing.request_id,begun.body.billing.request_id);
 assert.equal((await f.call({action:'billing_context',...f.stage,hash:'0'.repeat(64)},'stage')).status,404);
});
test('billing associations are immutable and duplicate confirmations do not repeat completion',async()=>{
 const f=fixture();Object.assign(f.tables.epilogue_staging_submissions[0],{email:'qa@example.com',details_submitted_at:new Date().toISOString()});
 const begun=await f.call({action:'billing_begin',...f.stage,consentVersion:'2026-12-07.test'},'stage');const requestId=begun.body.billing.request_id;
 const save={action:'billing_save',...f.stage,requestId};
 assert.equal((await f.call({...save,step:'customer',customerId:'cus_QA'},'stage')).status,200);
 assert.equal((await f.call({...save,step:'customer',customerId:'cus_other'},'stage')).status,409);
 assert.equal((await f.call({...save,step:'session',sessionId:'cs_test_QA'},'stage')).status,200);
 const completed={action:'billing_confirmed',id:f.stage.id,requestId,sessionId:'cs_test_QA',customerId:'cus_QA',setupIntentId:'seti_QA',paymentMethodId:'pm_QA'};
 assert.equal((await f.call({...completed,customerId:'cus_other'},'stage')).status,409);
 assert.equal((await f.call(completed,'stage')).status,200);const at=f.tables.epilogue_staging_billing_setups[0].confirmed_at;
 assert.equal((await f.call(completed,'stage')).status,200);assert.equal(f.tables.epilogue_staging_billing_setups[0].confirmed_at,at);
 assert.equal((await f.call({...save,step:'session',sessionId:'cs_test_another'},'stage')).body.billing.stripe_session_id,'cs_test_QA');
});
