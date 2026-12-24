import {createClient} from "npm:@supabase/supabase-js@2.119.0";
import {greeting,parseAnswers} from "../../../shared/onboarding.mjs";

const headers = {
  "Access-Control-Allow-Origin":"*",
  "Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info",
  "Access-Control-Allow-Methods":"POST,OPTIONS",
  "Cache-Control":"no-store",
};
const json = (body:unknown,status=200)=>Response.json(body,{status,headers});
const key = Deno.env.get("GEMINI_API_KEY");

Deno.serve(async request=>{
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(request.method!=="POST")return json({error:"Use POST."},405);
  const authorization=request.headers.get("Authorization");
  if(!authorization?.startsWith("Bearer "))return json({error:"Sign in first."},401);
  try{
    const url=Deno.env.get("SUPABASE_URL")!;
    const auth=createClient(url,Deno.env.get("SUPABASE_ANON_KEY")!,{auth:{persistSession:false},global:{headers:{Authorization:authorization}}});
    const {data,error}=await auth.auth.getUser();
    if(error || !data.user || data.user.is_anonymous)return json({error:"Sign in first."},401);
    const db=createClient(url,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
    const raw=await request.text();
    if(raw.length>2300)return json({error:"Answers are too long."},413);
    const body=JSON.parse(raw);
    const answers=parseAnswers(body.answers);
    if(!answers)return json({error:"Check your answers."},400);
    if(body.action==="complete"){
      if(typeof body.save!=="boolean")return json({error:"Choose whether to save your answers."},400);
      const result=await db.rpc("buddy_finish_onboarding",{p_user:data.user.id,p_answers:answers,p_save:body.save});
      if(result.error)return json({error:"Could not finish onboarding. Please retry."},503);
      return json({completed:true});
    }
    if(body.action!=="preview")return json({error:"Invalid onboarding action."},400);
    const caption=greeting(answers);
    if (!key) return json({error:"Seraphina’s voice is temporarily unavailable."}, 503);
    const limit = await db.rpc("buddy_reserve_intro", {p_user:data.user.id});
    if (limit.error) return json({error:"Seraphina’s voice is temporarily unavailable."}, 503);
    if (!limit.data) return json({error:"The introduction is unavailable right now."}, 429);
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method:"POST",
      headers:{"Content-Type":"application/json","x-goog-api-key":key},
      signal:AbortSignal.timeout(20000),
      body:JSON.stringify({
        model:"gemini-3.8-flash-tts",
        store:false,
        input:[{type:"user_input",content:[{
          type:"text",
          text:caption,
          annotations:[{type:"speech_metadata",style:"Warm, playful, lightly sarcastic and conversational."}],
        }]}],
        response_format:{type:"audio"},
        generation_config:{speech_config:[{voice:"Sulafat"}]},
      }),
    });
    if (!response.ok) return json({error:"Seraphina’s voice is temporarily unavailable."}, 503);
    const result = await response.json();
    type AudioBlock = {type:string; data?:string; mime_type?:string};
    type InteractionStep = {type:string; content?:AudioBlock[]};
    const clip = (result.steps as InteractionStep[] | undefined)
      ?.filter(step => step.type === "model_output")
      .flatMap(step => step.content ?? [])
      .findLast(part => part.type === "audio" && part.data);
    if (!clip?.data) return json({error:"Seraphina’s voice is temporarily unavailable."}, 503);
    return json({audio:clip.data,mime:clip.mime_type ?? "audio/wav"});
  }catch{
    return json({error:"The introduction service is unavailable."},503);
  }
});
