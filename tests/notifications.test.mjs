import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deliverNotifications,notificationMime} from '../src/notifications.mjs';
const config={ENVIRONMENT:'staging',GMAIL_DELIVERY_ENABLED:'true',GMAIL_START_AT:new Date().toISOString(),GMAIL_CLIENT_ID:'synthetic',GMAIL_CLIENT_SECRET:'synthetic',GMAIL_REFRESH_TOKEN:'synthetic'};
function fixture(status=200){
 const row={id:crypto.randomUUID(),submission_id:crypto.randomUUID(),recipient:'sam@trycompound.com',event_type:'purchase_completed',attempts:1};
 const calls=[],finished=[];let claimed=false;
 const bridge=async x=>{if(x.action==='notification_claim'){if(claimed)return {notification:null};claimed=true;return {notification:row};}finished.push(x);return {saved:true};};
 const request=async(url,options)=>{calls.push({url,options});if(url.includes('oauth2.googleapis.com'))return Response.json({access_token:'synthetic_access_token'});return Response.json(status===200?{id:'gmail_QA'}:{error:'synthetic'}, {status});};
 return {row,calls,finished,bridge,request};
}
test('mail stays disabled without explicit activation, complete credentials and a cutoff',async()=>{
 for(const patch of [{ENVIRONMENT:'production'},{GMAIL_DELIVERY_ENABLED:undefined},{GMAIL_REFRESH_TOKEN:undefined},{GMAIL_START_AT:undefined}]){const f=fixture();assert.equal((await deliverNotifications({...config,...patch},f.bridge,f.request)).status,'not_configured');assert.equal(f.calls.length,0);}
});
test('Gmail notification records a provider message ID and keeps private records out of mail',async()=>{
 const f=fixture();assert.equal((await deliverNotifications(config,f.bridge,f.request)).sent,1);assert.equal(f.finished[0].providerId,'gmail_QA');
 const decoded=Buffer.from(JSON.parse(f.calls[1].options.body).raw,'base64url').toString();
 assert.ok(decoded.includes('To: sam@trycompound.com'));assert.ok(decoded.includes('Message-ID: <epilogue-staging-'));assert.equal(decoded.includes('synthetic_access_token'),false);
 for(const patch of [{recipient:'attacker@example.com'},{event_type:'bad\r\nBcc: attacker@example.com'},{id:'bad\r\n'}])assert.throws(()=>notificationMime({...f.row,...patch}));
});
test('known Gmail rejections retry; uncertain server outcomes are held for reconciliation',async()=>{
 for(const status of [401,429,500]){const f=fixture(status);await deliverNotifications(config,f.bridge,f.request);assert.equal(f.finished[0].status,status===500?'failed':'pending');}
 const f=fixture(),request=async(url,options)=>{if(url.includes('gmail.googleapis.com'))throw Error('timeout');return f.request(url,options);};
 await deliverNotifications(config,f.bridge,request);assert.equal(f.finished[0].error,'delivery_unknown');assert.equal(f.finished[0].status,'failed');
});
