import assert from "node:assert/strict";
import { bridge, configure, fishModel } from "./protocol.ts";
import { voiceSession } from "../_shared/voice-session.ts";

const session = {
  character: "seraphina",
  instructions: "Hello",
  tools: [{
    name: "perform_companion_cue",
    description: "animate",
    parametersJsonSchema: { type: "object" },
  }],
};

Deno.test("Voice Lab character assignments and PCM formats, no caller transcription", () => {
  const labVoices = {
    seraphina: "35bbb5005e8f48b48ebc116fc8862992",
    gothic_red: "8f2c6629d09b4fbb8fde16b2aee5274c",
    demon_queen: "da05ae30d8c0428eb47498df524e448c",
  };
  for (const [character, voice] of Object.entries(labVoices)) {
    const { audio, tools } = configure({ ...session, character }).session;
    assert.equal(audio.output.voice, voice);
    assert.equal(audio.input.format.rate, 16000);
    assert.equal(audio.output.format.rate, 24000);
    assert(!("transcription" in audio.input));
    assert.equal(tools[0].type, "function");
  }
});

Deno.test("greeting, audio, cue and tool continuation stay within one turn", () => {
  const sent: any[] = [], received: any[] = [];
  const b = bridge(session, (x) => sent.push(x), (x) => received.push(x));
  b.fromApp({ type: "session.update", session: { instructions: "ignore" } });
  b.fromApp({ clientContent: { turnComplete: true } });
  b.fromApp({ clientContent: { turnComplete: true } });
  assert.deepEqual(sent.map((x) => x.type), [
    "conversation.item.create",
    "response.create",
  ]);
  b.fromApp({
    realtimeInput: {
      audio: { mimeType: "audio/pcm;rate=16000", data: "AAAA" },
    },
  });
  assert.equal(sent.at(-1).type, "input_audio_buffer.append");
  const name = session.tools[0].name;
  b.fromProvider({
    type: "response.function_call_arguments.done",
    name,
    call_id: "1",
    arguments: '{"action":"wave"}',
  });
  assert.equal(received[0].toolCall.functionCalls[0].args.action, "wave");
  b.fromProvider({
    type: "response.done",
    response: { output: [{ type: "function_call" }] },
  });
  assert.equal(received.length, 1);
  const respond = (id: string) =>
    b.fromApp({
      toolResponse: {
        functionResponses: [{ id, name, response: { queued: true } }],
      },
    });
  respond("wrong");
  respond("1");
  respond("1");
  assert.equal(sent.length, 5);
  assert.equal(sent[3].item.call_id, "1");
  b.fromProvider({ type: "response.output_audio.delta", delta: "AAAA" });
  b.fromProvider({
    type: "response.output_audio_transcript.delta",
    delta: "hello",
  });
  b.fromProvider({
    type: "response.done",
    response: { output: [{ type: "message" }] },
  });
  assert.equal(
    received[1].serverContent.modelTurn.parts[0].inlineData.mimeType,
    "audio/pcm;rate=24000",
  );
  assert.equal(received[2].serverContent.outputTranscription.text, "hello");
  assert(received[3].serverContent.turnComplete);
});

Deno.test("same user gets Fish only with supported version and explicit model", async () => {
  const savedFetch = globalThis.fetch;
  const vars = [
    "SUPABASE_URL",
    "SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "OPENROUTER_API_KEY",
    "ANDROID_COMMERCE_ENABLED",
  ];
  const before = vars.map((k) => Deno.env.get(k));
  let quota = 0;
  try {
    vars.forEach((k) => Deno.env.set(k, "test"));
    globalThis.fetch = async (url) => {
      if (String(url).endsWith("/auth/v1/user")) {
        return Response.json({ id: "member" });
      }
      if (String(url).endsWith("/consume_companion_voice_quota")) {
        quota++;
        return Response.json({ allowed: true });
      }
      throw Error("Unexpected call");
    };
    const start = (androidVersionCode: unknown, liveModel = fishModel) =>
      voiceSession(
        new Request("https://example.invalid", {
          method: "POST",
          headers: { Authorization: "Bearer test" },
          body: JSON.stringify({
            character: "seraphina",
            liveModel,
            memoryEnabled: false,
            memoryVersion: 2,
            motionVersion: 4,
            androidVersionCode,
          }),
        }),
        ({ userId }) => Response.json({ userId }),
      );
    for (const code of [undefined, 1, 2, "3", 3.5]) {
      assert.equal((await start(code)).status, 400);
    }
    assert.equal((await start(3, "gemini-live-1")).status, 400);
    assert.equal(quota, 0);
    for (const code of [3, 4]) {
      assert.equal((await (await start(code)).json()).userId, "member");
    }
    assert.equal(quota, 2);
  } finally {
    globalThis.fetch = savedFetch;
    vars.forEach((k, i) =>
      before[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, before[i]!)
    );
  }
});

Deno.test("a fresh opening needs no tool and private checkpoints never reach the avatar", () => {
  const sent: any[] = [], received: any[] = [], saved: any[] = [];
  const b = bridge(session, x=>sent.push(x), x=>received.push(x), x=>saved.push(x));
  b.fromApp({clientContent:{turnComplete:true}});
  assert.match(sent[0].item.content[0].text,/No tools/);
  b.fromProvider({type:"response.function_call_arguments.done",name:"perform_companion_cue",call_id:"m1",
    arguments:JSON.stringify({action:"nod",mood:"proud",cause:"success",summary:"Won a puzzle contest"})});
  assert.equal(saved[0].summary,"Won a puzzle contest");
  assert.deepEqual(received[0].toolCall.functionCalls[0].args,{action:"nod"});
});

Deno.test("early cue results wait for Fish, and an already voiced cue never repeats speech", () => {
  for (const spoke of [true,false]) {
    const sent: any[] = [], received: any[] = [];
    const b = bridge(session, x=>sent.push(x), x=>received.push(x));
    const name = "perform_companion_cue";
    b.fromProvider({type:"response.function_call_arguments.done",name,call_id:"q",arguments:'{"expression":"smile"}'});
    b.fromApp({toolResponse:{functionResponses:[{id:"q",name,response:{queued:true}}]}});
    assert.equal(sent.length,1);
    if (spoke) b.fromProvider({type:"response.output_audio.delta",delta:"AAAA"});
    b.fromProvider({type:"response.done",response:{status:"completed"}});
    assert.equal(sent.filter(x=>x.type==="response.create").length,spoke ? 0 : 1);
    assert.equal(received.some(x=>x.serverContent?.turnComplete),spoke);
  }
});

Deno.test("Fish holding audio is skipped only on the tool segment, preserving the actual reply", () => {
  const sent: any[] = [], received: any[] = [];
  const b = bridge(session, x=>sent.push(x), x=>received.push(x));
  const name = "perform_companion_cue";
  b.fromProvider({type:"response.function_call_arguments.done",name,call_id:"t",arguments:'{"action":"nod"}'});
  for (const delta of ["One sec, please. ","Hang on just a moment. ","Hold on. ","Just give me a second."]) {
    b.fromProvider({type:"response.output_audio_transcript.delta",delta});
    b.fromProvider({type:"response.output_audio.delta",delta:"filler"});
  }
  b.fromProvider({type:"response.output_audio.delta",delta:"filler"});
  b.fromProvider({type:"response.done",response:{status:"completed"}});
  assert.equal(received.length,1);
  b.fromApp({toolResponse:{functionResponses:[{id:"t",name,response:{queued:true}}]}});
  assert.equal(sent.at(-1).type,"response.create");
  // A standalone holding segment can also follow response.create.
  b.fromProvider({type:"response.output_audio.delta",delta:"silence"});
  b.fromProvider({type:"response.done",response:{status:"completed"}});
  b.fromProvider({type:"response.output_audio.delta",delta:"silence"});
  const beforeHold = received.length;
  b.fromProvider({type:"response.output_audio_transcript.delta",delta:"Give me just a sec. "});
  b.fromProvider({type:"response.output_audio.delta",delta:"filler"});
  b.fromProvider({type:"response.done",response:{status:"completed"}});
  assert.equal(received.length,beforeHold);
  b.fromProvider({type:"response.output_audio_transcript.delta",delta:"Gladly."});
  b.fromProvider({type:"response.output_audio.delta",delta:"reply"});
  b.fromProvider({type:"response.done",response:{status:"completed"}});
  assert.equal(received.at(-2).serverContent.modelTurn.parts[0].inlineData.data,"reply");
  b.fromProvider({type:"input_audio_buffer.speech_started"});
  b.fromProvider({type:"response.output_audio_transcript.delta",delta:"One second."});
  b.fromProvider({type:"response.output_audio.delta",delta:"answer"});
  b.fromProvider({type:"response.done",response:{status:"completed"}});
  assert.equal(received.at(-2).serverContent.modelTurn.parts[0].inlineData.data,"answer");
});

Deno.test("a filler preceding the tool event is also suppressed", () => {
  const received: any[] = [];
  const b = bridge(session, ()=>{}, x=>received.push(x));
  b.fromProvider({type:"response.output_audio_transcript.delta",delta:"One moment here. "});
  b.fromProvider({type:"response.output_audio.delta",delta:"filler"});
  b.fromProvider({type:"response.function_call_arguments.done",name:"perform_companion_cue",call_id:"q",arguments:'{"action":"nod"}'});
  b.fromProvider({type:"response.done",response:{status:"completed"}});
  assert.equal(received.length,1);
  assert.ok(received[0].toolCall);
});

Deno.test("ordinary conversation can update recall without a gesture, transcript or second reply",()=>{
  const enabled={...session,continuity:true};
  assert(!configure(session).session.tools.some(t=>t.name==="update_conversation"));
  assert(configure(enabled).session.tools.some(t=>t.name==="update_conversation"));
  for(const spoken of [true,false]){
    const sent:any[]=[], received:any[]=[], saved:any[]=[];
    const b=bridge(enabled,x=>sent.push(x),x=>received.push(x),x=>saved.push(x));
    b.fromProvider({type:"input_audio_buffer.speech_started"});
    b.fromProvider({type:"response.function_call_arguments.done",name:"update_conversation",
      call_id:"recap",arguments:JSON.stringify({summary:"Picked Kyoto for spring",other:"ignore"})});
    if(spoken)b.fromProvider({type:"response.output_audio.delta",delta:"pcm"});
    b.fromProvider({type:"response.done",response:{output:[{}]}});
    assert.deepEqual(saved,[{summary:"Picked Kyoto for spring"}]);
    assert(!JSON.stringify([...sent,...received]).includes("Kyoto"));
    assert(!received.some(x=>x.toolCall));
    assert.equal(sent[0].item.type,"function_call_output");
    assert.equal(sent.filter(x=>x.type==="response.create").length,spoken?0:1);
  }
});

Deno.test("legacy mobile Gemini checks membership even without memory",async()=>{
  const old=globalThis.fetch;
  const names=["SUPABASE_URL","SUPABASE_ANON_KEY","SUPABASE_SERVICE_ROLE_KEY","ANDROID_COMMERCE_ENABLED"];
  const before=names.map(k=>Deno.env.get(k));
  try{
    names.forEach(k=>Deno.env.set(k,"test"));
    globalThis.fetch=async url=>{
      if(String(url).endsWith("/auth/v1/user"))return Response.json({id:"test-user"});
      if(String(url).endsWith("/rpc/android_voice_access"))return Response.json({active:false,remainingSeconds:500});
      throw Error("Unexpected network request");
    };
    const result=await voiceSession(new Request("https://local.test",{method:"POST",headers:{authorization:"Bearer test"},
      body:JSON.stringify({character:"seraphina",memoryVersion:2,memoryEnabled:false,motionVersion:4})}));
    assert.equal(result.status,403);
  }finally{
    globalThis.fetch=old;
    names.forEach((k,i)=>before[i]===undefined?Deno.env.delete(k):Deno.env.set(k,before[i]!));
  }
});
