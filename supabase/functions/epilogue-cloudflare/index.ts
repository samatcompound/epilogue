// Only digests of the two server-to-server credentials are stored here.
const hashes:Record<string,string>={'0b9dbccf75b52917ebc5549f118a8373c41d4f31fabe7869e89697b5988385b9':'epilogue_submissions','088c058a937d68a3c421f6918cc8b3aa1abc16398c4837e25625a12509e5ca0d':'epilogue_staging_submissions'};
const digest=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
Deno.serve(async r=>{
 const respond=(x:unknown,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}});
 const table=hashes[await digest(r.headers.get('Authorization')?.replace(/^Bearer /,'')||'')];if(!table)return respond({error:'Unauthorized'},401);
 const headers={'apikey':Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,'Authorization':'Bearer '+Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,'Content-Type':'application/json'};
 async function db(query:string,method='GET',value?:unknown){const res=await fetch(Deno.env.get('SUPABASE_URL')+'/rest/v1/'+table+query,{method,headers:{...headers,Prefer:'return=representation'},body:value?JSON.stringify(value):undefined});if(!res.ok)throw Error('database');return res.json()}
 try{const x=await r.json();
 if(x.action==='list'){const rows=await db('?select=id,email,answers,outcome,reason_codes,created_at,details,status&order=created_at.desc&limit=200');return respond({submissions:rows})}
 const id=x.action==='save'?x.row?.id:x.id;const tokenHash=x.action==='save'?x.row?.details_token_hash:x.hash;
 if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||typeof tokenHash!=='string'||!/^[a-f0-9]{64}$/.test(tokenHash))return respond({error:'Invalid identity'},400);
 const query='?id=eq.'+id+'&details_token_hash=eq.'+tokenHash;
 const rows=await db(query+'&select=id,outcome,reason_codes,availability_opt_in,details_submitted_at');const old=rows[0];
 if(x.action==='save'){if(old)return respond(old);try{const data=await db('','POST',x.row);return respond(data[0])}catch{const retry=await db(query+'&select=id,outcome,reason_codes');if(retry[0])return respond(retry[0]);throw Error('save')}}
 if(!old)return respond({error:'Invalid details link'},404);
 if(x.action==='result')return respond(old);
 if(x.action==='details'){if(old.outcome==='unsupported')return respond({error:'Unsupported'},409);await db(query,'PATCH',{details:x.details,details_submitted_at:new Date().toISOString()});return respond({saved:true})}
 return respond({error:'Unknown action'},400);
 }catch{return respond({error:'Database operation failed'},503)}
});
