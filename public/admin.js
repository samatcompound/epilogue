const status=document.querySelector('#status');
async function documentRequest(data){const r=await fetch('/api/submissions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const result=await r.json();if(!r.ok)throw Error(result.error);return result;}
async function load(){try{
 const r=await fetch('/api/submissions');const d=await r.json();if(!r.ok)throw Error(d.error);
 const list=document.querySelector('#list');list.replaceChildren();
 for(const x of d.submissions){
  const card=document.createElement('details');card.className='case-card';
  const summary=document.createElement('summary');summary.textContent=x.answers.name+' | '+x.answers.issuer+' | '+x.outcome;
  const p=document.createElement('pre');p.textContent=JSON.stringify({reference:x.id,email:x.email,answers:x.answers,reasons:x.reason_codes,transactionDetails:x.details,received:x.created_at},null,2);
  const files=document.createElement('ul'),message=document.createElement('p');message.setAttribute('role','status');
  const show=document.createElement('button');show.type='button';show.className='text-button';show.textContent='Show investment records';
  show.onclick=async()=>{show.disabled=true;message.textContent='Loading records…';try{
   const {documents}=await documentRequest({id:x.id,operation:'documents'});files.replaceChildren();
   for(const doc of documents){const item=document.createElement('li');item.textContent=doc.filename+' ('+doc.kind+') '+doc.status;
    if(doc.status==='uploaded'){const download=document.createElement('button');download.type='button';download.className='text-button';download.textContent='Download';download.onclick=async()=>{download.disabled=true;try{
     const {downloadUrl}=await documentRequest({id:x.id,operation:'download',documentId:doc.id});const url=new URL(downloadUrl);
     if(url.origin!=='https://naytmpjcvbbqgkapxuou.supabase.co'||!url.pathname.startsWith('/storage/v1/object/sign/'))throw Error('Invalid download destination.');
     const link=document.createElement('a');link.href=url.href;link.rel='noreferrer';link.download=doc.filename;document.body.append(link);link.click();link.remove();
    }catch(error){message.textContent=error.message;}finally{download.disabled=false;}};item.append(' ',download);}files.append(item);}
   message.textContent=documents.length+' document uploads. Files are submitted records, not verified ownership evidence.';
  }catch(error){message.textContent=error.message;}finally{show.disabled=false;}};
  card.append(summary,p,show,message,files);list.append(card);
 }
 status.textContent=d.submissions.length+' submissions. Email notifications remain queued until Gmail is connected.';
 }catch(e){status.textContent=e.message;}}
document.querySelector('#refresh').onclick=load;load();
