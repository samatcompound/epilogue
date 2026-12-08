const titles={submission_received:'New application',details_received:'Transaction details received',purchase_completed:'Synthetic purchase completed',completion_fee_paid:'Test completion fee paid'};
const email='sam@trycompound.com';
const UUID=/^[a-f0-9-]{36}$/;
const base64=value=>btoa(Array.from(new TextEncoder().encode(value),b=>String.fromCharCode(b)).join(''));

export function notificationConfigured(env){
 return env.ENVIRONMENT==='staging' && env.GMAIL_DELIVERY_ENABLED==='true' &&
  !!env.GMAIL_CLIENT_ID && !!env.GMAIL_CLIENT_SECRET && !!env.GMAIL_REFRESH_TOKEN &&
  Number.isFinite(Date.parse(env.GMAIL_START_AT));
}
export function notificationMime(row){
 if(row.recipient!==email||!UUID.test(row.id)||!UUID.test(row.submission_id)||!Object.hasOwn(titles,row.event_type))throw Error('Invalid notification record');
 const body=`Epilogue staging notification: ${titles[row.event_type]}\n\nSynthetic submission: ${row.submission_id}\nReview: https://epilogue-staging.sam-6f3.workers.dev/admin\n\nThis is a staging test. It does not confirm a real share purchase or real payment.\n`;
 const mime=[`From: Epilogue <${email}>`,`To: ${email}`,`Subject: [Epilogue staging] ${titles[row.event_type]}`,`Message-ID: <epilogue-staging-${row.id}@trycompound.com>`,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',base64(body).match(/.{1,76}/g).join('\r\n')].join('\r\n');
 return base64(mime).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export async function deliverNotifications(env,bridge,request=fetch){
 if(!notificationConfigured(env))return {status:'not_configured',sent:0};
 const refreshed=await request('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',client_id:env.GMAIL_CLIENT_ID,client_secret:env.GMAIL_CLIENT_SECRET,refresh_token:env.GMAIL_REFRESH_TOKEN}),signal:AbortSignal.timeout(15000)});
 if(!refreshed.ok)throw Error('Google Workspace authorization requires attention.');
 const token=await refreshed.json();if(typeof token.access_token!=='string')throw Error('Google Workspace authorization failed.');
 let sent=0;
 for(let i=0;i<5;i++){
  const {notification:row}=await bridge({action:'notification_claim',startAt:env.GMAIL_START_AT});
  if(!row)break;
  let result;
  try{
   const raw=notificationMime(row);
   result=await request('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'application/json'},body:JSON.stringify({raw}),signal:AbortSignal.timeout(15000)});
  }catch{
   await bridge({action:'notification_finish',id:row.id,attempt:row.attempts,status:'failed',error:'delivery_unknown'});continue;
  }
  if(!result.ok){
   // Only clear rejections are safe for automatic retries. Unknown outcomes and
   // crashes stay held for reconciliation, because Gmail has no send-idempotency key.
   const retry=[401,429].includes(result.status);
   await bridge({action:'notification_finish',id:row.id,attempt:row.attempts,status:retry?'pending':'failed',error:retry?'provider_rejected':'delivery_unknown'});continue;
  }
  const data=await result.json();
  if(typeof data.id!=='string'||!/^[a-zA-Z0-9_-]{1,200}$/.test(data.id)){
   await bridge({action:'notification_finish',id:row.id,attempt:row.attempts,status:'failed',error:'delivery_unknown'});continue;
  }
  await bridge({action:'notification_finish',id:row.id,attempt:row.attempts,status:'sent',providerId:data.id});sent++;
 }
 return {status:'processed',sent};
}
