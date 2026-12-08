const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const extensions = {'application/pdf':'pdf', 'image/png':'png', 'image/jpeg':'jpg'};
const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), x => x.toString(16).padStart(2,'0')).join('');
class RequestError extends Error { constructor(status, message) { super(message); this.status = status; } }
const objectPath = doc => `${doc.submission_id}/${doc.id}.${extensions[doc.media_type]}`;
const publicDocument = ({id, filename, kind, media_type, declared_size, status, uploaded_at}) => ({id, filename, kind, mediaType:media_type, size:declared_size, status, uploadedAt:uploaded_at});

// Dependencies are injectable so authorization and storage failures can be tested without live investor data.
export function createHandler({hashes, url, serviceKey, request = fetch}) {
 return async r => {
  const respond = (value, status=200) => Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
  if(r.method !== 'POST') return respond({error:'POST required'},405);
  const table = hashes[await digest(r.headers.get('Authorization')?.replace(/^Bearer /,'') || '')];
  if(!table) return respond({error:'Unauthorized'},401);
  const documentsTable = table.replace(/_submissions$/, '_documents');
  const billingTable = table.replace(/_submissions$/, '_billing_setups');
  const bucket = documentsTable.replaceAll('_','-');
  const headers = {apikey:serviceKey, Authorization:'Bearer '+serviceKey, 'Content-Type':'application/json'};
  async function db(tableName, query, method='GET', value) {
   const res = await request(url+'/rest/v1/'+tableName+query,{method,headers:{...headers,Prefer:'return=representation'},body:value ? JSON.stringify(value) : undefined, signal:AbortSignal.timeout(10000)});
   if(!res.ok) { const error = new Error('database'); error.conflict=res.status===409; throw error; }
   return res.json();
  }
  async function storage(path, method='GET', value) {
   const res = await request(url+'/storage/v1/'+path,{method,headers,body:value ? JSON.stringify(value) : undefined,signal:AbortSignal.timeout(10000)});
   if(!res.ok) throw new RequestError(res.status===404 || res.status===400 ? 409 : 503,'The file is not available yet. Please retry the upload.');
   return res.json();
  }
  async function document(id, documentId) {
   if(!uuid(documentId)) throw new RequestError(400,'Invalid document identifier.');
   const rows = await db(documentsTable,`?submission_id=eq.${id}&id=eq.${documentId}&select=*`);
   if(!rows[0]) throw new RequestError(404,'Document not found.');
   return rows[0];
  }
  try {
   const x = await r.json();
   if(['notification_claim','notification_finish'].includes(x.action)){
    if(table!=='epilogue_staging_submissions')throw new RequestError(409,'Notification delivery is staging only.');
    const claim=x.action==='notification_claim';
    const args=claim?{p_start_at:x.startAt}:{p_id:x.id,p_attempt:x.attempt,p_status:x.status,p_provider_id:x.providerId??null,p_error:x.error??null};
    const response=await request(url+'/rest/v1/rpc/'+(claim?'epilogue_staging_claim_notification':'epilogue_staging_finish_notification'),{method:'POST',headers,body:JSON.stringify(args),signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw new RequestError(503,'Notification queue update failed.');
    return respond(await response.json());
   }
   if(x.action==='closing_command') {
    if(table!=='epilogue_staging_submissions')throw new RequestError(409,'Closing tests are staging only.');
    if(!uuid(x.id)||!['context','prepare','test_event','fee_begin','fee_save'].includes(x.command))throw new RequestError(400,'Invalid closing command.');
    const result=await request(url+'/rest/v1/rpc/epilogue_staging_closing_command',{method:'POST',headers,body:JSON.stringify({p_action:x.command,p_submission_id:x.id,p_kind:x.kind??null,p_fee_id:x.feeId??null,p_intent_id:x.paymentIntentId??null,p_status:x.status??null}),signal:AbortSignal.timeout(10000)});
    if(!result.ok){const error=await result.json();if(error.code==='P0001')throw new RequestError(409,error.message);throw new RequestError(503,'Unable to update closing state.');}
    return respond(await result.json());
   }
   if(x.action?.startsWith('billing_') && table !== 'epilogue_staging_submissions') throw new RequestError(409,'Billing is currently available for staging tests only.');
   if(x.action === 'billing_lookup' || x.action === 'billing_confirmed') {
    if(!uuid(x.id)||!uuid(x.requestId)||!/^cs_test_[a-zA-Z0-9]+$/.test(x.sessionId||''))throw new RequestError(400,'Invalid billing reference.');
    const selector=`?submission_id=eq.${x.id}&request_id=eq.${x.requestId}&stripe_session_id=eq.${x.sessionId}`;
    const record=(await db(billingTable,selector+'&select=*'))[0];
    if(!record)throw new RequestError(404,'Billing setup not found.');
    if(x.action==='billing_lookup')return respond({billing:record});
    if(x.customerId!==record.stripe_customer_id||!/^seti_[a-zA-Z0-9]+$/.test(x.setupIntentId||'')||!/^pm_[a-zA-Z0-9]+$/.test(x.paymentMethodId||''))throw new RequestError(409,'Billing confirmation did not match.');
    if(record.status==='ready')return respond({saved:true});
    await db(billingTable,selector+'&status=eq.pending','PATCH',{status:'ready',stripe_setup_intent_id:x.setupIntentId,stripe_payment_method_id:x.paymentMethodId,confirmed_at:new Date().toISOString()});
    return respond({saved:true});
   }
   if(x.action === 'list') {
    const submissions = await db(table,'?select=id,email,answers,outcome,reason_codes,created_at,details,status&order=created_at.desc&limit=200');
    return respond({submissions});
   }
   // Only the authenticated Worker can call these actions, after verifying its operator JWT.
   if(x.action === 'admin_documents' || x.action === 'admin_document') {
    if(!uuid(x.id)) throw new RequestError(400,'Invalid submission.');
    if(x.action === 'admin_documents') return respond({documents:(await db(documentsTable,`?submission_id=eq.${x.id}&select=*&order=slot.asc`)).map(publicDocument)});
    const doc = await document(x.id,x.documentId);
    if(doc.status !== 'uploaded') throw new RequestError(409,'This file has not finished uploading.');
    const signed = await storage(`object/sign/${bucket}/${objectPath(doc)}`,'POST',{expiresIn:60});
    return respond({downloadUrl:url+'/storage/v1'+signed.signedURL+'&download='+encodeURIComponent(doc.filename),expiresIn:60});
   }
   const id = x.action === 'save' ? x.row?.id : x.id;
   const tokenHash = x.action === 'save' ? x.row?.details_token_hash : x.hash;
   if(!uuid(id) || typeof tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(tokenHash)) throw new RequestError(400,'Invalid identity.');
   const query = '?id=eq.'+id+'&details_token_hash=eq.'+tokenHash;
   const old = (await db(table,query+'&select=id,outcome,reason_codes,availability_opt_in,details_submitted_at'))[0];
   if(x.action === 'save') {
    if(old) return respond(old);
    try { return respond((await db(table,'','POST',x.row))[0]); }
    catch { const retry = await db(table,query+'&select=id,outcome,reason_codes'); if(retry[0]) return respond(retry[0]); throw Error('save'); }
   }
   if(!old) throw new RequestError(404,'Invalid details link.');
   if(x.action === 'result') return respond(old);
   if(old.outcome === 'unsupported') throw new RequestError(409,'This submission is not currently supported.');
   if(['billing_context','billing_begin','billing_save','billing_restart'].includes(x.action)) {
    const application=(await db(table,query+'&select=email,details_submitted_at,outcome'))[0];
    if(application.email!=='qa@example.com'||!application.details_submitted_at||application.outcome!=='prequalified')throw new RequestError(409,'Test checkout requires a prequalified synthetic QA submission with transaction details.');
    const selector=`?submission_id=eq.${id}`;
    let record=(await db(billingTable,selector+'&select=*'))[0];
    if(x.action==='billing_begin' && !record){
     if(x.consentVersion!=='2026-12-07.test')throw new RequestError(400,'Confirm test card storage before continuing.');
     try{record=(await db(billingTable,'','POST',{submission_id:id,request_id:crypto.randomUUID(),consent_version:x.consentVersion}))[0];}
     catch(error){if(!error.conflict)throw error;record=(await db(billingTable,selector+'&select=*'))[0];}
    }
    if(x.action==='billing_save'||x.action==='billing_restart'){
     if(!record||record.request_id!==x.requestId)throw new RequestError(409,'Billing setup changed. Refresh and try again.');
     if(record.status==='ready')return respond({billing:record});
     let patch;
     if(x.action==='billing_restart'){
      if(record.stripe_session_id!==x.sessionId||!record.stripe_session_id)throw new RequestError(409,'Billing setup could not be restarted.');
      patch={request_id:crypto.randomUUID(),started_at:new Date().toISOString(),stripe_session_id:null};
     }else if(x.step==='customer'&&/^cus_[a-zA-Z0-9]+$/.test(x.customerId||'')){
      if(record.stripe_customer_id&&record.stripe_customer_id!==x.customerId)throw new RequestError(409,'Customer already assigned.');
      patch={stripe_customer_id:x.customerId};
     }else if(x.step==='session'&&/^cs_test_[a-zA-Z0-9]+$/.test(x.sessionId||'')){
      if(record.stripe_session_id&&record.stripe_session_id!==x.sessionId)throw new RequestError(409,'Checkout already assigned.');
      patch={stripe_session_id:x.sessionId};
     }else throw new RequestError(400,'Invalid billing update.');
     const updated=await db(billingTable,selector+'&request_id=eq.'+record.request_id+'&status=eq.pending','PATCH',patch);
     record=updated[0]||(await db(billingTable,selector+'&select=*'))[0];
    }
    return respond({email:application.email,billing:record||null});
   }
   if(x.action === 'details') {
    await db(table,query,'PATCH',{details:x.details,details_submitted_at:new Date().toISOString()});
    return respond({saved:true});
   }
   if(x.action === 'documents_list') return respond({documents:(await db(documentsTable,`?submission_id=eq.${id}&select=*&order=slot.asc`)).map(publicDocument)});
   if(x.action === 'documents_init') {
    if(!uuid(x.documentId) || typeof x.filename !== 'string' || !x.filename.trim() || x.filename.length > 180 || /[\x00-\x1f\x7f/\\]/.test(x.filename) || !['ownership','investment','permission','other'].includes(x.kind) || !Object.hasOwn(extensions,x.mediaType) || !Number.isInteger(x.size) || x.size < 1 || x.size > 10485760) throw new RequestError(400,'Upload a PDF, PNG, or JPEG up to 10 MB with a valid filename and document type.');
    let doc;
    // The database slot constraint prevents parallel requests from exceeding 20 files per submission.
    for(let attempt=0;attempt<3;attempt++) {
     const rows = await db(documentsTable,`?submission_id=eq.${id}&select=*`);
     doc = rows.find(row => row.id === x.documentId);
     if(doc) break;
     const slot = Array.from({length:20},(_,i)=>i+1).find(n => !rows.some(row => row.slot === n));
     if(!slot) throw new RequestError(409,'This submission already has 20 document uploads.');
     try { doc = (await db(documentsTable,'','POST',{id:x.documentId,submission_id:id,slot,filename:x.filename.trim(),kind:x.kind,media_type:x.mediaType,declared_size:x.size}))[0]; break; }
     catch(error) { if(!error.conflict) throw error; }
    }
    if(!doc) throw new RequestError(409,'Another upload is being saved. Retry using the same document identifier.');
    if(doc.filename !== x.filename.trim() || doc.kind !== x.kind || doc.media_type !== x.mediaType || doc.declared_size !== x.size) throw new RequestError(409,'This document identifier was already used for a different file.');
    if(doc.status === 'uploaded') return respond({document:publicDocument(doc)});
    const signed = await storage(`object/upload/sign/${bucket}/${objectPath(doc)}`,'POST',{});
    return respond({document:publicDocument(doc),uploadUrl:url+'/storage/v1'+signed.url});
   }
   if(x.action === 'documents_complete') {
    const doc = await document(id,x.documentId);
    if(doc.status === 'uploaded') return respond({document:publicDocument(doc)});
    const path = `${bucket}/${objectPath(doc)}`;
    const info = await storage('object/info/'+path);
    if(Number(info.size) !== doc.declared_size || info.content_type !== doc.media_type) throw new RequestError(422,'The uploaded file does not match its declared size or type. Select the correct file and start a new upload.');
    const bytes = await request(url+'/storage/v1/object/'+path,{headers:{...headers,Range:'bytes=0-7'},signal:AbortSignal.timeout(10000)});
    if(!bytes.ok) throw new RequestError(503,'Unable to verify the uploaded file. Please retry.');
    const reader = bytes.body.getReader();
    const start = [];
    try { while(start.length < 8) { const part = await reader.read(); if(part.done) break; start.push(...part.value.slice(0,8-start.length)); } } finally { await reader.cancel(); }
    const valid = doc.media_type === 'application/pdf' ? String.fromCharCode(...start.slice(0,5)) === '%PDF-' : doc.media_type === 'image/png' ? start.join(',') === '137,80,78,71,13,10,26,10' : start[0] === 255 && start[1] === 216 && start[2] === 255;
    if(!valid) throw new RequestError(422,'This file is not a recognized PDF, PNG, or JPEG. Select the original document and start a new upload.');
    const updated = await db(documentsTable,`?submission_id=eq.${id}&id=eq.${doc.id}`,'PATCH',{status:'uploaded',uploaded_at:new Date().toISOString()});
    return respond({document:publicDocument(updated[0])});
   }
   throw new RequestError(400,'Unknown action.');
  } catch(error) { return respond({error:error instanceof RequestError ? error.message : 'Database operation failed'}, error instanceof RequestError ? error.status : 503); }
 };
}
