const [id,token]=location.hash.slice(1).split('.');
const title=document.querySelector('#title'),explanation=document.querySelector('#explanation');
async function load(){try{const r=await fetch('/api/result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,token})});const x=await r.json();if(!r.ok)throw Error(x.error);if(x.outcome==='unsupported'){title.textContent='Thank you for sharing your position.';explanation.textContent='We cannot currently support this submission for the reasons below.'+(x.availability_opt_in?' We’ll contact you when support for your category becomes available.':'');for(const reason of x.reason_codes){const li=document.createElement('li');li.textContent=reason.reason;document.querySelector('#reasons').append(li)}}else{title.textContent=x.outcome==='prequalified'?'You meet our initial pilot criteria.':'A few details need review.';explanation.textContent='Your submission is saved. Complete the details below so we can review your position and prepare the appropriate forms. Final acceptance depends on ownership records and transfer requirements.';document.querySelector('#details').hidden=false;loadDocuments();if(document.querySelector('#billing-test'))document.querySelector('#billing-test').hidden=x.outcome!=='prequalified';for(const reason of x.reason_codes||[]){const li=document.createElement('li');li.textContent=reason.reason;document.querySelector('#reasons').append(li)}if(x.details_submitted_at)document.querySelector('#status').textContent='Transaction details were previously received. You can submit updated information below.'}}catch(e){title.textContent='Unable to open your submission';explanation.textContent=e.message}}
load();
document.querySelector('#details-form').onsubmit=async e=>{e.preventDefault();const f=e.target;if(!f.reportValidity())return;const b=document.querySelector('#save'),s=document.querySelector('#status');b.disabled=true;s.textContent='Saving…';try{const d=Object.fromEntries(new FormData(f));const r=await fetch('/api/details',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...d,id,token,confirm:d.confirm==='on'})});const v=await r.json();if(!r.ok)throw Error(v.error);s.textContent='Your details are saved. Review your transaction preview below. No agreement has been signed and no fee is due.';if(v.preview)showPreview(v.preview);}catch(e){s.textContent=e.message}finally{b.disabled=false}};

function showPreview(preview){
 const fields=document.querySelector('#preview-fields');fields.replaceChildren();
 const rows=[['Buyer',preview.buyer.legalName+' ('+preview.buyer.entityType+')'],['Buyer address',preview.buyer.address],['Buyer signatory',preview.buyer.signer+', '+preview.buyer.signerTitle],['Seller',preview.seller.legalName],['Seller address',preview.seller.address],['Company',preview.shares.issuer],['Share class',preview.shares.shareClass],['Shares',preview.shares.quantity],['Ownership reference',preview.shares.ownershipReference],['Acquisition history',preview.acquisitionHistory],['Transfer requirements',preview.transferRequirements],['Purchase price paid to you','$'+(preview.purchasePriceCents/100).toFixed(2)],['Service fee upon completion','$'+(preview.completionFeeCents/100).toFixed(2)],['Position',preview.feeUnit]];
 for(const [name,value]of rows){const term=document.createElement('dt'),description=document.createElement('dd');term.textContent=name;description.textContent=value;fields.append(term,description);}
 document.querySelector('#preview-notice').textContent=preview.notice;
 document.querySelector('#transaction-preview').hidden=false;
}

async function documentRequest(operation,data={}){
 const r=await fetch('/api/documents/'+operation,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,id,token})});
 const result=await r.json();if(!r.ok)throw Error(result.error);return result;
}
async function loadDocuments(){
 try{const {documents}=await documentRequest('list');const list=document.querySelector('#document-list');list.replaceChildren();
  for(const doc of documents){const li=document.createElement('li');li.textContent=doc.filename+' ('+doc.kind+') '+(doc.status==='uploaded'?'Received':'Upload not finished');
   if(doc.status!=='uploaded'){const retry=document.createElement('button');retry.type='button';retry.className='text-button';retry.textContent='Check upload';retry.onclick=async()=>{retry.disabled=true;try{await documentRequest('complete',{documentId:doc.id});document.querySelector('#upload-status').textContent='Document received.';await loadDocuments();}catch(error){document.querySelector('#upload-status').textContent=error.message;}finally{retry.disabled=false;}};li.append(' ',retry);}list.append(li);}
 }catch(error){document.querySelector('#upload-status').textContent=error.message;}
}
let pendingUpload;
document.querySelector('#document-file').onchange=()=>{pendingUpload=undefined;};
document.querySelector('#document-kind').onchange=()=>{pendingUpload=undefined;};
document.querySelector('#upload-form').onsubmit=async event=>{
 event.preventDefault();const file=document.querySelector('#document-file').files[0];if(!file)return;
 const status=document.querySelector('#upload-status'),button=document.querySelector('#upload-button');
 const mediaType=file.type||({'pdf':'application/pdf','png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg'}[file.name.split('.').pop().toLowerCase()]);
 if(!['application/pdf','image/png','image/jpeg'].includes(mediaType)||file.size<1||file.size>10485760){status.textContent='Choose a PDF, PNG, or JPEG up to 10 MB.';return;}
 pendingUpload ||= {documentId:crypto.randomUUID(),filename:file.name,kind:document.querySelector('#document-kind').value,mediaType,size:file.size};
 button.disabled=true;document.querySelector('#document-file').disabled=true;document.querySelector('#document-kind').disabled=true;status.textContent='Uploading your document…';
 try{
  const start=await documentRequest('init',pendingUpload);
  if(start.uploadUrl){const target=new URL(start.uploadUrl);if(target.origin!=='https://naytmpjcvbbqgkapxuou.supabase.co'||!target.pathname.startsWith('/storage/v1/object/upload/sign/'))throw Error('The upload destination could not be verified.');
   const upload=await fetch(target,{method:'PUT',headers:{'Content-Type':mediaType,'x-upsert':'false','Cache-Control':'max-age=0'},body:file});
   // A lost response can leave an already-uploaded object. Completion verifies it before acknowledging success.
   if(!upload.ok && ![400,409].includes(upload.status))throw Error('Upload did not complete. Please retry with the same file.');
  }
  await documentRequest('complete',{documentId:pendingUpload.documentId});
  status.textContent='Document received. You can add another file below.';pendingUpload=undefined;event.target.reset();
 }catch(error){status.textContent=error.message;}finally{button.disabled=false;document.querySelector('#document-file').disabled=false;document.querySelector('#document-kind').disabled=false;await loadDocuments();}
};

const billingButton=document.querySelector('#billing-start');
if(billingButton)billingButton.onclick=async()=>{
 const status=document.querySelector('#billing-status');
 if(!document.querySelector('#billing-consent').checked){status.textContent='Confirm test card storage before continuing.';return;}
 billingButton.disabled=true;status.textContent='Opening Stripe test checkout…';
 try{
  sessionStorage.setItem('epilogue-billing-'+id,token);
  const response=await fetch('/api/billing/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,token,consent:true})});
  const result=await response.json();if(!response.ok)throw Error(result.error);
  if(result.checkoutUrl){const target=new URL(result.checkoutUrl);if(target.origin!=='https://checkout.stripe.com')throw Error('Unexpected checkout destination.');location.assign(target.href);return;}
  status.textContent=result.status==='ready'?'Your test card is already saved. No fee has been charged.':'Card setup is still being confirmed. Please try again.';
 }catch(error){status.textContent=error.message;}finally{billingButton.disabled=false;}
};
