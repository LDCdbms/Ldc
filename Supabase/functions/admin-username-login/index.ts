// Resolve an administrator username without disclosing the matching email address.
// Deploy: supabase functions deploy admin-username-login
// Required Edge Function secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
// The service-role key is used only here on the server, never in browser code.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
const corsHeaders={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const genericFailure="Username/email or password is incorrect, or the administrator account is inactive.";
function response(status:number,body:Record<string,unknown>){return new Response(JSON.stringify(body),{status,headers:{...corsHeaders,"Content-Type":"application/json"}});}
Deno.serve(async(request:Request)=>{
  if(request.method==="OPTIONS")return new Response("ok",{headers:corsHeaders});
  if(request.method!=="POST")return response(405,{error:"Method not allowed."});
  const url=Deno.env.get("SUPABASE_URL"),anonKey=Deno.env.get("SUPABASE_ANON_KEY"),serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!anonKey||!serviceKey)return response(500,{error:"Administrator username sign-in is not configured on the server."});
  let body:Record<string,unknown>;try{body=await request.json();}catch{return response(400,{error:"Invalid sign-in request."});}
  const username=typeof body.username==="string"?body.username.trim():"",password=typeof body.password==="string"?body.password:"";
  if(!username||username.length>120||/[\\%_]/.test(username)||!password||password.length>256)return response(401,{error:genericFailure});
  const service=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const authClient=createClient(url,anonKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const normalized=username.toLowerCase().replace(/\s+/g," "),ownerAliases=new Set(["ldcgoadmin","ldc g.o","ldc g.o worldwide","general overseer"]);
  let userId:string|null=null;
  try{
    if(ownerAliases.has(normalized)){
      const {data:owner,error}=await service.from("admin_members").select("user_id").eq("is_owner",true).eq("is_active",true).maybeSingle();
      if(error)throw error;userId=owner?.user_id||null;
    }else{
      const {data:profile,error}=await service.from("workers").select("id").ilike("username",username).maybeSingle();
      if(error)throw error;
      if(profile?.id){const {data:membership,error:membershipError}=await service.from("admin_members").select("user_id").eq("user_id",profile.id).eq("is_active",true).maybeSingle();if(membershipError)throw membershipError;userId=membership?.user_id||null;}
    }
    if(!userId)return response(401,{error:genericFailure});
    const {data:authRecord,error:authRecordError}=await service.auth.admin.getUserById(userId);
    const accountEmail=authRecord?.user?.email;
    if(authRecordError||!accountEmail)return response(401,{error:genericFailure});
    const {data:signedIn,error:signInError}=await authClient.auth.signInWithPassword({email:accountEmail,password});
    if(signInError||!signedIn?.user||signedIn.user.id!==userId||!signedIn.session)return response(401,{error:genericFailure});
    return response(200,{session:{access_token:signedIn.session.access_token,refresh_token:signedIn.session.refresh_token}});
  }catch(error){console.error("Administrator username sign-in failed:",error instanceof Error?error.message:String(error));return response(401,{error:genericFailure});}
});
