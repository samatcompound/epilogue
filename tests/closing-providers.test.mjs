import {test} from 'node:test';
import assert from 'node:assert/strict';
import {signatureDraftPayload,createSignatureDraft,readSignatureDocument,payoutRequest,sendTestPurchasePrice,readTestPayout} from '../src/closing-providers.mjs';
function fixture(){const closing={id:crypto.randomUUID(),test_mode:true,evidence:{reviewed:'qa',signatures_completed:'qa'},snapshot:{answers:{email:'qa@example.com'},details:{sellerName:'QA Seller',address:'QA address',issuerLegalName:'QA Company',shareClass:'Common',shareCount:'9007199254740993',ownershipReference:'QA-1'}}};return {closing,attempt:{id:crypto.randomUUID(),closingId:closing.id,accountId:crypto.randomUUID(),recipientId:crypto.randomUUID()},env:{ENVIRONMENT:'staging',SIGNWELL_API_KEY:'synthetic',SIGNWELL_TEMPLATE_ID:crypto.randomUUID(),MERCURY_SANDBOX_TOKEN:'synthetic'}};}
test('signature draft binds exact shares and frozen snapshot, creates no signature and sends no email',async()=>{
 const f=fixture(),p=await signatureDraftPayload(f.closing,f.env.SIGNWELL_TEMPLATE_ID);
 assert.equal(p.draft,true);assert.equal(p.test_mode,true);assert.equal(p.allow_reassign,false);assert.equal(p.embedded_signing,false);
 assert.equal(p.template_fields.find(x=>x.api_id==='share_count').value,'9007199254740993');assert.ok(!p.template_fields.some(x=>/signature/i.test(x.api_id)));
 const changed=structuredClone(f.closing);changed.snapshot.details.shareClass='Preferred';assert.notEqual((await signatureDraftPayload(changed,f.env.SIGNWELL_TEMPLATE_ID)).metadata.snapshot_sha256,p.metadata.snapshot_sha256);
 await assert.rejects(signatureDraftPayload({...f.closing,test_mode:false},f.env.SIGNWELL_TEMPLATE_ID));
});
test('signature transport stays in test draft mode and requires matching provider metadata',async()=>{
 const f=fixture();let calls=0;
 const request=async(url,options)=>{calls++;const p=JSON.parse(options.body);assert.equal(p.draft,true);assert.equal(options.headers['X-TestMode-Enabled'],'true');return Response.json({id:crypto.randomUUID(),test_mode:true,status:'Draft',metadata:p.metadata});};
 assert.equal((await createSignatureDraft(f.env,f.closing,request)).status,'Draft');assert.equal(calls,1);
 await assert.rejects(createSignatureDraft({...f.env,ENVIRONMENT:'production'},f.closing,request));assert.equal(calls,1);
 await assert.rejects(readSignatureDocument(f.env,crypto.randomUUID(),async()=>Response.json({id:crypto.randomUUID(),test_mode:false})));
});
test('payout requires signatures, fixes $1, keeps duplicate protections and reuses the attempt ID',()=>{
 const f=fixture(),body=payoutRequest(f.closing,f.attempt);assert.equal(body.amount,1);assert.equal(body.paymentMethod,'ach');assert.equal(body.duplicateCheckOverride,undefined);assert.equal(body.idempotencyKey,f.attempt.id);
 delete f.closing.evidence.signatures_completed;assert.throws(()=>payoutRequest(f.closing,f.attempt));
});
test('Mercury adapter accepts an idempotent replay and never contacts live banking',async()=>{
 const f=fixture(),transactionId=crypto.randomUUID(),saved=[];
 const request=async(url,options)=>{assert.ok(url.startsWith('https://api-sandbox.mercury.com/'));return Response.json({id:transactionId,accountId:f.attempt.accountId,status:'sent'},{status:409});};
 const result=await sendTestPurchasePrice(f.env,f.closing,f.attempt,async x=>saved.push(x),request);assert.equal(result.status,'sent');assert.equal(saved.length,1);assert.equal(result.purchaseCompleted,undefined);
 await assert.rejects(sendTestPurchasePrice({...f.env,ENVIRONMENT:'production'},f.closing,f.attempt,()=>{},request));
 const read=await readTestPayout(f.env,{...f.attempt,transactionId},async()=>Response.json({id:transactionId,accountId:f.attempt.accountId,status:'reversed'}));assert.equal(read.status,'reversed');
});
