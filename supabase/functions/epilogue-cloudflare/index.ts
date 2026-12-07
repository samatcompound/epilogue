import {createHandler} from './handler.mjs';
// Only digests of server-to-server credentials are stored here.
const hashes:Record<string,string>={'0b9dbccf75b52917ebc5549f118a8373c41d4f31fabe7869e89697b5988385b9':'epilogue_submissions','088c058a937d68a3c421f6918cc8b3aa1abc16398c4837e25625a12509e5ca0d':'epilogue_staging_submissions'};
Deno.serve(createHandler({hashes,url:Deno.env.get('SUPABASE_URL')!,serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!}));
