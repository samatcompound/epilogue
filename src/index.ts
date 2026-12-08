import {BillingError,BILLING_CONSENT_VERSION,stripeClient,ensureTestCheckout,confirmedSetup,verifyStripeWebhook} from './billing.mjs';
import {billingReturn} from './billing-return';
import {collectCompletionFee} from './completion-fee.mjs';
import {deliverNotifications} from './notifications.mjs';
import {transactionPreview} from './transaction-preview.mjs';
import {home} from './home';
import {GET as nextPage} from './next';
import {GET as guidePage} from './guide';
import {portal} from './portal';
import {qualify} from './qualification.mjs';
import {createRemoteJWKSet,jwtVerify} from 'jose';

type Env={ASSETS:Fetcher;INTAKE_LIMITER:RateLimit;EPILOGUE_BRIDGE_URL:string;EPILOGUE_BRIDGE_SECRET:string;ADMIN_EMAIL:string;ACCESS_ISSUER?:string;ACCESS_AUD?:string;ENVIRONMENT:string;STRIPE_SECRET_KEY?:string;STRIPE_WEBHOOK_SECRET?:string;GMAIL_CLIENT_ID?:string;GMAIL_CLIENT_SECRET?:string;GMAIL_REFRESH_TOKEN?:string;GMAIL_DELIVERY_ENABLED?:string;GMAIL_START_AT?:string};
class HttpError extends Error {constructor(public status:number,message:string){super(message)}}
const idOK=(x:any)=>typeof x.id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x.id)&&typeof x.token==='string'&&/^[a-f0-9]{64}$/.test(x.token);
const json=(x:any,status=200)=>Response.json(x,{status});
const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
function clean(v:any,n:number,required=true){if(typeof v!=='string'||v.length>n||(required&&!v.trim()))throw new HttpError(400,'Please complete the required fields within the stated limits.');return v.trim()}
async function body(r:Request){if(!r.headers.get('content-type')?.startsWith('application/json'))throw new HttpError(415,'Send JSON.');if(Number(r.headers.get('content-length'))>16000)throw new HttpError(413,'Request too large.');const reader=r.body?.getReader();if(!reader)throw new HttpError(400,'Request body required.');let bytes=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>16000){await reader.cancel();throw new HttpError(413,'Request too large.')}chunks.push(value)}let offset=0;const all=new Uint8Array(bytes);for(const c of chunks){all.set(c,offset);offset+=c.length}try{const x=JSON.parse(new TextDecoder().decode(all));if(!x||Array.isArray(x)||typeof x!=='object')throw Error();return x}catch{throw new HttpError(400,'Invalid JSON.')}}
async function bridge(env:Env,payload:any){if(!env.EPILOGUE_BRIDGE_SECRET)throw new HttpError(503,'Submission service is not configured yet.');const r=await fetch(env.EPILOGUE_BRIDGE_URL,{method:'POST',headers:{Authorization:'Bearer '+env.EPILOGUE_BRIDGE_SECRET,'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});if(!r.ok){if(r.status===404)throw new HttpError(404,'This private link is invalid.');if([400,409,422].includes(r.status)){const error=await r.json() as any;throw new HttpError(r.status,typeof error.error==='string'?error.error.slice(0,300):'This submission cannot be updated.');}throw new HttpError(503,'Unable to save right now. Please retry using the same submission.')}return r.json() as Promise<any>}
const jwks=new Map<string,ReturnType<typeof createRemoteJWKSet>>();
async function isAdmin(r:Request,env:Env){if(!env.ACCESS_ISSUER||!env.ACCESS_AUD)return false;const token=r.headers.get('Cf-Access-Jwt-Assertion');if(!token)return false;try{const issuer=env.ACCESS_ISSUER.replace(/\/$/,'');if(!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer))return false;let keys=jwks.get(issuer);if(!keys){keys=createRemoteJWKSet(new URL(issuer+'/cdn-cgi/access/certs'));jwks.set(issuer,keys)}const {payload}=await jwtVerify(token,keys,{issuer,audience:env.ACCESS_AUD,algorithms:['RS256']});return typeof payload.email==='string'&&payload.email.toLowerCase()===env.ADMIN_EMAIL.toLowerCase()}catch{return false}}
function answers(x:any){const a:any={name:clean(x.name,100),email:clean(x.email,254).toLowerCase(),issuer:clean(x.issuer,120),notes:clean(x.notes??'',1500,false)};if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email))throw new HttpError(400,'Enter a valid email address.');const choices:any={holding:['shares','safe','spv','other','unknown'],owner:['direct','entity','other'],issuerType:['yes','no','unknown'],records:['yes','some','no'],coordination:['async','meeting'],usPerson:['yes','no','unknown'],fullyPaid:['yes','no','unknown'],encumbered:['yes','no','unknown'],relatedToBuyer:['yes','no','unknown'],priorLoss:['yes','no','unknown'],account:['taxable','retirement','unknown'],companyStatus:['stalled','operating','dissolved','unknown']};for(const [k,v]of Object.entries(choices)){if(!(v as string[]).includes(x[k]))throw new HttpError(400,'Choose an option for every question.');a[k]=x[k]}const additional:any={sellerRole:['investor','compensation','unknown'],outsideFunding:['yes','no','unknown'],sharesExist:['yes','no','unknown'],transferPermission:['none','complete','missing','unknown']};for(const [k,v]of Object.entries(additional)){const value=x[k]??'unknown';if(!(v as string[]).includes(value))throw new HttpError(400,'Choose a valid screening answer.');a[k]=value}if(x.consent!==true)throw new HttpError(400,'Confirm permission to review your request.');a.consentVersion='2026-12-06';a.availabilityOptIn=x.availabilityOptIn===true;return a}
async function route(r:Request,env:Env){const path=new URL(r.url).pathname;if(r.method==='GET'){
 if(path==='/')return new Response(home,{headers:{'Content-Type':'text/html; charset=utf-8'}});
 if(path==='/next-steps')return nextPage(env.ENVIRONMENT==='staging'&&!!env.STRIPE_SECRET_KEY);if(path==='/billing-return')return billingReturn();if(path==='/agent-guide')return guidePage();
 if(path==='/health')return json({ok:true,environment:env.ENVIRONMENT});
 if(path==='/admin'||path==='/api/submissions'){if(!await isAdmin(r,env))return json({error:'Administrator sign-in is required.'},403);if(path==='/admin')return new Response(portal(true),{headers:{'Content-Type':'text/html; charset=utf-8'}});return json(await bridge(env,{action:'list'}))}
 if(['/styles.css','/app.js','/next-steps.js','/admin.js','/favicon.svg','/billing-return.js'].includes(path))return env.ASSETS.fetch(r);
 if(path==='/robots.txt')return new Response('User-agent: *\nDisallow: /\n');
 return json({error:'Not found'},404);
 }
 if(r.method==='POST'&&path==='/api/stripe/webhook')return stripeWebhook(r,env);
 if(r.method!=='POST'||!['/api/applications','/api/details','/api/result','/api/documents/init','/api/documents/complete','/api/documents/list','/api/submissions','/api/billing/setup','/api/billing/status'].includes(path))return json({error:'Not found'},404);
 const origin=r.headers.get('origin');if(origin&&origin!==new URL(r.url).origin)throw new HttpError(403,'Origin not allowed.');
 const key=await hash(path+':'+(r.headers.get('cf-connecting-ip')||'unknown'));if(!(await env.INTAKE_LIMITER.limit({key})).success)throw new HttpError(429,'Please try again in a minute.');
 const x=await body(r);if(path==='/api/submissions'){
  if(!await isAdmin(r,env))throw new HttpError(403,'Administrator sign-in is required.');
  if(x.operation==='deliver_notifications')return json(await deliverNotifications(env,(payload:any)=>bridge(env,payload)));
  if(typeof x.id!=='string'||!/^[a-f0-9-]{36}$/.test(x.id))throw new HttpError(400,'Invalid submission.');
  if(['closing_status','closing_prepare','closing_test_event','completion_fee'].includes(x.operation))return closingRoute(x,env);
  if(!['documents','download'].includes(x.operation))throw new HttpError(400,'Invalid document request.');
  return json(await bridge(env,{action:x.operation==='documents'?'admin_documents':'admin_document',id:x.id,documentId:x.documentId}));
 }if(!idOK(x))throw new HttpError(400,'Invalid submission link.');
 if(path==='/api/billing/setup'||path==='/api/billing/status')return billingRoute(path,x,env);
 if(path==='/api/applications'){const a=answers(x);const q=qualify({...a,instrument:a.holding,owner:a.owner==='direct'?'individual':a.owner==='other'?'unknown':'entity',issuer:a.issuerType==='yes'?'delaware_c_corp':a.issuerType==='no'?'other':'unknown',documents:a.records});const saved=await bridge(env,{action:'save',row:{id:x.id,email:a.email,answers:a,outcome:q.outcome,reason_codes:q.reasons,rules_version:q.rulesVersion,consent_version:a.consentVersion,availability_opt_in:a.availabilityOptIn,details_token_hash:await hash(x.token)}});return json({id:saved.id,outcome:saved.outcome,reasons:saved.reason_codes,nextPath:'/next-steps#'+saved.id+'.'+x.token},201)}
 if(path==='/api/result')return json(await bridge(env,{action:'result',id:x.id,hash:await hash(x.token)}));
 if(path.startsWith('/api/documents/')){const operation=path.split('/').pop();const payload:any={action:'documents_'+operation,id:x.id,hash:await hash(x.token)};if(operation!=='list'){if(typeof x.documentId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x.documentId))throw new HttpError(400,'Invalid document identifier.');payload.documentId=x.documentId;}if(operation==='init'){payload.filename=clean(x.filename,180);if(/[\x00-\x1f\x7f/\\]/.test(payload.filename)||!['ownership','investment','permission','other'].includes(x.kind)||!['application/pdf','image/png','image/jpeg'].includes(x.mediaType)||!Number.isInteger(x.size)||x.size<1||x.size>10485760)throw new HttpError(400,'Choose a PDF, PNG, or JPEG up to 10 MB with a valid filename and document type.');Object.assign(payload,{kind:x.kind,mediaType:x.mediaType,size:x.size});}return json(await bridge(env,payload));}
 const details:any={};for(const k of ['sellerName','address','issuerLegalName','shareClass','shareCount','acquisitionHistory','ownershipReference','companyContact','transferRequirements'])details[k]=clean(x[k],1500);if(!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(details.shareCount)||!/[1-9]/.test(details.shareCount))throw new HttpError(400,'Enter a positive share count.');if(x.confirm!==true)throw new HttpError(400,'Confirm the details are accurate to your knowledge.');const saved=await bridge(env,{action:'details',id:x.id,hash:await hash(x.token),details});return json({...saved,preview:transactionPreview(details)});
}

async function recordSetup(env:Env,billing:any,result:any){
 if(result.status==='ready')await bridge(env,{action:'billing_confirmed',id:billing.submission_id,requestId:billing.request_id,sessionId:billing.stripe_session_id,customerId:billing.stripe_customer_id,setupIntentId:result.setupIntentId,paymentMethodId:result.paymentMethodId});
 return {status:result.status,testMode:true};
}
async function feeForCompletedPurchase(env:Env,id:string,confirm=true){
 const stripe=stripeClient(env);
 const {closing,fee}=await bridge(env,{action:'closing_command',command:confirm?'fee_begin':'context',id});
 if(!fee)return {status:'not_started',testMode:true};
 return collectCompletionFee({stripe,closing,fee,confirm,save:async(update:any)=>bridge(env,{action:'closing_command',command:'fee_save',id,feeId:fee.id,...update})});
}
async function closingRoute(x:any,env:Env){
 if(env.ENVIRONMENT!=='staging')throw new HttpError(409,'Closing tests are staging only.');
 if(x.operation==='completion_fee')return json(await feeForCompletedPurchase(env,x.id));
 const command=x.operation==='closing_status'?'context':x.operation==='closing_prepare'?'prepare':'test_event';
 if(command==='test_event'&&x.syntheticTest!==true)throw new HttpError(400,'Confirm this is a synthetic closing test.');
 const result=await bridge(env,{action:'closing_command',command,id:x.id,kind:x.kind});
 if(result.closing?.state==='completed'){
  const fee=await feeForCompletedPurchase(env,x.id,command==='test_event');
  return json({...result,feeResult:fee});
 }
 return json(result);
}
async function billingRoute(path:string,x:any,env:Env){
 const stripe=stripeClient(env);const identity={id:x.id,hash:await hash(x.token)};
 if(path==='/api/billing/setup'&&x.consent!==true)throw new HttpError(400,'Confirm test card storage before continuing.');
 let {billing,email}=await bridge(env,{action:path==='/api/billing/setup'?'billing_begin':'billing_context',...identity,consentVersion:BILLING_CONSENT_VERSION});
 if(!billing)return json({status:'not_started',testMode:true});
 if(billing.status==='ready')return json({status:'ready',testMode:true});
 if(path==='/api/billing/status')return json(await recordSetup(env,billing,await confirmedSetup(stripe,billing)));
 const save=async(step:string,data:any)=>{const saved=await bridge(env,{action:'billing_save',...identity,requestId:billing.request_id,step,...data});billing=saved.billing;return billing;};
 let result=await ensureTestCheckout({stripe,billing,email,save});
 if(result.status==='expired'){
  const reset=await bridge(env,{action:'billing_restart',...identity,requestId:billing.request_id,sessionId:billing.stripe_session_id});billing=reset.billing;
  result=await ensureTestCheckout({stripe,billing,email,save});
 }
 if(result.status==='processing')return json(await recordSetup(env,billing,await confirmedSetup(stripe,billing)));
 return json(result);
}
async function stripeWebhook(r:Request,env:Env){
 const stripe=stripeClient(env);if(!env.STRIPE_WEBHOOK_SECRET)throw new HttpError(503,'Webhook is not configured.');
 const reader=r.body?.getReader();if(!reader)throw new HttpError(400,'Request body required.');const chunks:Uint8Array[]=[];let size=0;
 while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>128000){await reader.cancel();throw new HttpError(413,'Request too large.');}chunks.push(part.value);}
 const raw=new Uint8Array(size);let offset=0;for(const part of chunks){raw.set(part,offset);offset+=part.length;}
 const event=await verifyStripeWebhook(stripe,new TextDecoder().decode(raw),r.headers.get('Stripe-Signature'),env.STRIPE_WEBHOOK_SECRET);
 if(event.livemode!==false)throw new HttpError(400,'Unexpected payment environment.');
 if(['payment_intent.succeeded','payment_intent.payment_failed','payment_intent.processing','payment_intent.requires_action','payment_intent.canceled'].includes(event.type)){
  const intent=event.data.object;
  if(intent.metadata?.environment!=='epilogue_staging'||intent.metadata?.purpose!=='completion_fee')return json({received:true});
  const id=intent.metadata.application_id;
  const {closing,fee}=await bridge(env,{action:'closing_command',command:'context',id});
  if(!fee||fee.id!==intent.metadata.fee_id||fee.stripe_payment_intent_id!==intent.id)throw new HttpError(409,'Fee notification does not match a saved payment.');
  await collectCompletionFee({stripe,closing,fee,confirm:false,save:async(update:any)=>bridge(env,{action:'closing_command',command:'fee_save',id,feeId:fee.id,...update})});
  return json({received:true});
 }
 if(event.type!=='checkout.session.completed')return json({received:true});
 const session=event.data.object;
 if(session.metadata?.environment!=='epilogue_staging'||session.mode!=='setup')return json({received:true});
 const {billing}=await bridge(env,{action:'billing_lookup',id:session.metadata.application_id,requestId:session.metadata.request_id,sessionId:session.id});
 await recordSetup(env,billing,await confirmedSetup(stripe,billing));
 return json({received:true});
}

export default {async scheduled(_controller:unknown,env:Env){try{await deliverNotifications(env,(payload:any)=>bridge(env,payload));}catch{console.error('notification_delivery_failed');}},async fetch(r:Request,env:Env){let response:Response;try{response=await route(r,env)}catch(e){const status=e instanceof HttpError||e instanceof BillingError?e.status:503;if(status>=500)console.error('request_failed',{path:new URL(r.url).pathname,status});response=json({error:e instanceof HttpError||e instanceof BillingError?e.message:'Service temporarily unavailable. Please retry.'},status)}const out=new Response(response.body,response);out.headers.set('Cache-Control','no-store');out.headers.set('X-Content-Type-Options','nosniff');out.headers.set('Referrer-Policy','no-referrer');out.headers.set('X-Frame-Options','DENY');out.headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://naytmpjcvbbqgkapxuou.supabase.co; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");out.headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');return out}};
