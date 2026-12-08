// Provider adapters are test-only until real contracts, credentials, verified
// provider callbacks and the production closing policy have been connected.
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
function staging(env,key){if(env.ENVIRONMENT!=='staging'||!env[key])throw Error('Provider test credentials are not configured.');}

export async function signatureDraftPayload(closing,templateId){
 if(!UUID.test(closing?.id)||closing.test_mode!==true||!UUID.test(templateId)||!closing.evidence?.reviewed||closing.snapshot?.answers?.email!=='qa@example.com')throw Error('A reviewed synthetic closing and configured template are required.');
 const d=closing.snapshot.details;
 if(!d||!['sellerName','address','issuerLegalName','shareClass','shareCount','ownershipReference'].every(k=>typeof d[k]==='string'&&d[k].trim()))throw Error('Transaction details are incomplete.');
 const values={seller_name:d.sellerName,seller_address:d.address,issuer_name:d.issuerLegalName,share_class:d.shareClass,share_count:d.shareCount,ownership_reference:d.ownershipReference,buyer_name:'Compound Finance, Inc.',buyer_address:'250 E Houston Apt. 3C, New York, NY 10002',purchase_price:'$1.00',completion_fee:'$99.00',closing_reference:closing.id};
 return {test_mode:true,draft:true,template_id:templateId,name:'Epilogue synthetic closing '+closing.id,
  embedded_signing:false,allow_reassign:false,reminders:false,apply_signing_order:false,
  recipients:[{id:'seller',placeholder_name:'Seller',name:d.sellerName,email:'qa@example.com',delivery_method:'email'},{id:'buyer',placeholder_name:'Buyer',name:'Samuel Zintl',email:'sam@trycompound.com',delivery_method:'email'}],
  template_fields:Object.entries(values).map(([api_id,value])=>({api_id,value})),
  metadata:{environment:'epilogue_staging',closing_id:closing.id,snapshot_sha256:await hash(JSON.stringify(closing.snapshot))},
 };
}
export async function createSignatureDraft(env,closing,request=fetch){
 staging(env,'SIGNWELL_API_KEY');
 const payload=await signatureDraftPayload(closing,env.SIGNWELL_TEMPLATE_ID);
 const response=await request('https://www.signwell.com/api/v1/document_templates/documents',{method:'POST',headers:{'X-Api-Key':env.SIGNWELL_API_KEY,'Content-Type':'application/json','X-TestMode-Enabled':'true'},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
 // Do not retry an uncertain creation automatically. SignWell's documented
 // creation endpoint does not promise a Stripe-style idempotency key.
 if(!response.ok)throw Error('Signature draft was not confirmed. Reconcile before retrying.');
 const document=await response.json();
 if(!UUID.test(document.id)||document.test_mode!==true||document.metadata?.closing_id!==closing.id||document.metadata?.snapshot_sha256!==payload.metadata.snapshot_sha256)throw Error('Signature draft did not match this closing.');
 return {documentId:document.id,metadata:payload.metadata,status:document.status,testMode:true};
}
export async function readSignatureDocument(env,documentId,request=fetch){
 staging(env,'SIGNWELL_API_KEY');if(!UUID.test(documentId))throw Error('Invalid signature document.');
 const response=await request('https://www.signwell.com/api/v1/documents/'+documentId,{headers:{'X-Api-Key':env.SIGNWELL_API_KEY},signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('Signature status could not be retrieved.');
 const document=await response.json();if(document.id!==documentId||document.test_mode!==true)throw Error('Signature environment did not match.');
 return document;
}

export function payoutRequest(closing,attempt){
 if(closing?.test_mode!==true||!closing.evidence?.reviewed||!closing.evidence?.signatures_completed||attempt.closingId!==closing.id||![attempt.id,attempt.accountId,attempt.recipientId].every(x=>UUID.test(x)))throw Error('Reviewed, signed closing and a persisted payout attempt are required.');
 return {amount:1,paymentMethod:'ach',recipientId:attempt.recipientId,idempotencyKey:attempt.id,externalMemo:'Epilogue purchase '+closing.id};
}
export async function sendTestPurchasePrice(env,closing,attempt,save,request=fetch){
 staging(env,'MERCURY_SANDBOX_TOKEN');const body=payoutRequest(closing,attempt);
 if(attempt.transactionId)return readTestPayout(env,attempt,request);
 const response=await request('https://api-sandbox.mercury.com/api/v1/account/'+attempt.accountId+'/transactions',{method:'POST',headers:{Authorization:'Bearer '+env.MERCURY_SANDBOX_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 // Mercury returns the original transaction with 409 for an idempotent replay.
 if(!response.ok&&response.status!==409)throw Error('Test payout was not confirmed. Retry only the same persisted attempt.');
 const transaction=await response.json();
 if(!UUID.test(transaction.id)||transaction.accountId!==attempt.accountId)throw Error('Payout response did not match its account.');
 await save({transactionId:transaction.id,status:transaction.status});
 return {transactionId:transaction.id,status:transaction.status,testMode:true};
}
export async function readTestPayout(env,attempt,request=fetch){
 staging(env,'MERCURY_SANDBOX_TOKEN');
 if(!UUID.test(attempt.accountId)||!UUID.test(attempt.transactionId))throw Error('Invalid payout reference.');
 const response=await request('https://api-sandbox.mercury.com/api/v1/account/'+attempt.accountId+'/transaction/'+attempt.transactionId,{headers:{Authorization:'Bearer '+env.MERCURY_SANDBOX_TOKEN},signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('Payout status could not be verified.');
 const transaction=await response.json();
 if(transaction.id!==attempt.transactionId||transaction.accountId!==attempt.accountId)throw Error('Payout status did not match.');
 // A bank's 'sent' state alone does not prove legally effective share delivery.
 // This adapter deliberately cannot emit purchase_completed or trigger a fee.
 return {transactionId:transaction.id,status:transaction.status,testMode:true};
}
