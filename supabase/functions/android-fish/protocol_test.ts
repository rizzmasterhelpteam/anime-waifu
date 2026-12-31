import assert from "node:assert/strict";
import { bridge, configure, fishModel, recapOnClose } from "./protocol.ts";
import { characterDirection } from "../_shared/character-dialogue.ts";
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
      if (String(url).endsWith("/buddy_memory")) {
        return Response.json({revision:"private-revision",opening:2,recap:[],recent:[{note:"Picked Kyoto"}],
          emotion:{mood:"annoyed",intensity:0.5,unresolved:true,reason:"The puzzle answer was spoiled"}});
      }
      throw Error("Unexpected call");
    };
    const start = (androidVersionCode: unknown, liveModel = fishModel, memory = false, character = "seraphina") =>
      voiceSession(
        new Request("https://example.invalid", {
          method: "POST",
          headers: { Authorization: "Bearer test" },
          body: JSON.stringify({
            character,
            liveModel,
            memoryEnabled: memory, memoryNotes:true, catalogVersion:1,
            memoryVersion: 2,
            motionVersion: 4,
            androidVersionCode,
          }),
        }),
        session => Response.json(session),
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
    const fresh = await (await start(4,fishModel,true)).json();
    assert.ok(configure(fresh).session.tools.some(t=>t.name==="lookup_title"));
    assert.match(fresh.instructions,/Anya/);
    assert.equal(fresh.unresolved,true);
    assert.equal(fresh.openingMood,"annoyed");
    assert.equal(fresh.memoryRevision,"private-revision");
    assert.match(fresh.instructions,/puzzle answer was spoiled/);
    assert.match(fresh.instructions,/Picked Kyoto/);
    assert.match(fresh.instructions,/guarded tone/);
    assert.doesNotMatch(JSON.stringify(configure(fresh)),/private-revision/);
    for (const character of ["gothic_red", "demon_queen"]) {
      const normal = await (await start(4,fishModel,false,character)).json();
      const { instructions } = configure(normal).session;
      assert.doesNotMatch(instructions, /understated warmth|relaxed welcome|practical help or a request to quiet down/);
      assert.equal(instructions.includes("wildly excited little sister"), character === "gothic_red");
      assert.equal(instructions.includes("audibly sarcastic"), character === "demon_queen");
      const guarded = await (await start(4,fishModel,true,character)).json();
      assert.match(guarded.instructions,/guarded tone/);
      assert.doesNotMatch(guarded.instructions,/Burst in as if|Open on the punchline/);
    }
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
  for (const delta of ["One sec, please. ","Hang on just a moment. ","Hold on. ","Just give me a second.", "Almost done here, thanks for waiting. ", "Almost done here, ", "thanks for waiting. "]) {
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
  const names=["SUPABASE_URL","SUPABASE_ANON_KEY","SUPABASE_SERVICE_ROLE_KEY","ANDROID_COMMERCE_ENABLED","GEMINI_API_KEY"];
  const before=names.map(k=>Deno.env.get(k));
  try{
    names.forEach(k=>Deno.env.set(k,"test"));
    globalThis.fetch=async url=>{
      if(String(url).endsWith("/auth/v1/user"))return Response.json({id:"test-user"});
      if(String(url).endsWith("/rpc/android_start_voice"))return Response.json({membershipRequired:true});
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

Deno.test("conflict reasons are private and repair works even without a summary or action", () => {
  const saved:any[]=[], ui:any[]=[];
  const b = bridge({...session,continuity:true},()=>{},x=>ui.push(x),data=>saved.push(data));
  const disagreement = {mood:"annoyed",cause:"disagreement",reason:"Spoiled the puzzle"};
  b.fromProvider({type:"response.function_call_arguments.done",name:"perform_companion_cue",call_id:"a",
    arguments:JSON.stringify({expression:"pout",...disagreement})});
  assert.deepEqual(saved,[disagreement]);
  assert.deepEqual(ui[0].toolCall.functionCalls[0].args,{expression:"pout"});
  const repaired = {mood:"neutral",cause:"reconciliation"};
  b.fromProvider({type:"response.function_call_arguments.done",name:"update_conversation",call_id:"b",
    arguments:JSON.stringify(repaired)});
  assert.deepEqual(saved,[disagreement,repaired]);
  b.fromProvider({type:"response.function_call_arguments.done",name:"perform_companion_cue",call_id:"c",
    arguments:JSON.stringify({cause:"reconciliation"})});
  assert.deepEqual(saved.at(-1),repaired);
  assert.equal(ui.length,1);
});

Deno.test("private backup on hangup waits for a running reply then accepts only recap fields",async()=>{
  const sent:any[]=[],saved:any[]=[];
  const c=recapOnClose(x=>sent.push(x),data=>!!saved.push(data));
  c.event({type:"input_audio_buffer.speech_started"});
  c.event({type:"response.created"});
  const end=c.close();
  assert.equal(sent.length,0);
  c.event({type:"response.done"});
  assert.deepEqual(sent.map(x=>x.type),["conversation.item.create","response.create"]);
  c.event({type:"response.output_audio.delta",delta:"no playback"});
  c.event({type:"response.function_call_arguments.done",name:"schedule_reminder",arguments:'{"summary":"bad"}'});
  c.event({type:"response.function_call_arguments.done",name:"update_conversation",arguments:"broken"});
  c.event({type:"response.done",response:{output:[{type:"function_call",name:"update_conversation",
    arguments:JSON.stringify({summary:"Picked the blue suitcase",user:"different",revision:"stale"})}]}});
  await end;
  assert.deepEqual(saved,[{summary:"Picked the blue suitcase"}]);
  assert.equal(sent.length,2);
});

Deno.test("skip backup for greetings, forgotten detail, and already saved turn; timeout and late reply are harmless",async()=>{
  for(const mode of ["greeting","forgotten","saved","timeout"]) {
    const sent:object[]=[];
    const c=recapOnClose(x=>sent.push(x),()=>{throw Error("unexpected save")},10);
    if(mode!=="greeting") c.event({type:"input_audio_buffer.committed"});
    if(mode==="forgotten") c.event({type:"response.function_call_arguments.done",name:"forget_memory"});
    if(mode==="saved") c.summarized();
    await c.close();
    c.event({type:"response.function_call_arguments.done",name:"update_conversation",arguments:'{"summary":"late"}'});
    assert.equal(sent.length,mode==="timeout"?2:0);
  }
});

Deno.test("only parse bounded private text output and never trust account fields",async()=>{
  const sent:any[]=[],saved:any[]=[];
  const c=recapOnClose(x=>sent.push(x),data=>!!saved.push(data));
  const reply={type:"response.output_text.done",text:JSON.stringify({userId:"other",character:"gothic_red",
      revision:"stale",summary:"Picked a blue suitcase",note:"Likes quiet seats",mood:"neutral",cause:"reconciliation"})};
  c.event(reply);
  assert.equal(saved.length,0);
  c.event({type:"input_audio_buffer.speech_started"});
  const end=c.close();
  assert.deepEqual(sent[1].response.output_modalities,["text"]);
  c.event(reply);
  c.event(reply);
  await end;
  assert.deepEqual(saved,[{summary:"Picked a blue suitcase",note:"Likes quiet seats",mood:"neutral",cause:"reconciliation"}]);
});

Deno.test("greeting pattern masks uncommon words, no private state in the animation",()=>{
  const saved:any[]=[],ui:any[]=[];
  const b=bridge({...session,continuity:true},()=>{},x=>ui.push(x),x=>saved.push(x));
  b.fromApp({clientContent:{turnComplete:true}});
  b.fromProvider({type:"response.output_audio_transcript.delta",delta:"[giggles]"});
  b.fromProvider({type:"response.output_audio.delta",delta:"stage-pcm"});
  b.fromProvider({type:"response.output_audio_transcript.delta",delta:"*quiet, dry chuckle*"});
  b.fromProvider({type:"response.output_audio.delta",delta:"second-stage-pcm"});
  b.fromProvider({type:"response.output_audio_transcript.delta",delta:"Welcome back Oolong, ready?"});
  b.fromProvider({type:"response.output_audio.delta",delta:"real-pcm"});
  b.fromProvider({type:"response.done",response:{status:"completed"}});
  assert.equal(saved.length,1);
  assert.match(saved[0].openingPattern,/welcome back/);
  assert.doesNotMatch(saved[0].openingPattern,/oolong/i);
  assert.doesNotMatch(JSON.stringify(ui),/giggles|chuckle|stage-pcm/);
  b.fromProvider({type:"response.function_call_arguments.done",name:"perform_companion_cue",call_id:"emotion",
    arguments:JSON.stringify({expression:"smile",mood:"warm",secondary:"shy",summary:"Picked a trip",takeaway:"Kyoto",importance:"high"})});
  assert.equal(saved[1].secondary,"shy");
  assert.deepEqual(ui.at(-1).toolCall.functionCalls[0].args,{expression:"smile"});
});

Deno.test("memory disabled on either a fresh or resumed private call",()=>{
  for (const greeting of [false,true]) {
    const writes:object[]=[];
    const b=bridge({...session,continuity:false},()=>{},()=>{},x=>writes.push(x));
    if(greeting)b.fromApp({clientContent:{turnComplete:true}});
    b.fromProvider({type:"response.output_audio_transcript.delta",delta:"Good morning"});
    b.fromProvider({type:"response.done",response:{status:"completed"}});
    b.fromProvider({type:"response.function_call_arguments.done",name:"perform_companion_cue",call_id:"x",
      arguments:JSON.stringify({action:"nod",summary:"Do not save"})});
    assert.equal(writes.length,0);
  }
});

Deno.test("each cast member has independent acting examples limited to supported cues", () => {
  const rows = (text: string) => text.split("\n").filter(line => line.startsWith('["'))
    .map(line => JSON.parse(line) as string[]);
  for (const character of ["seraphina", "gothic_red", "demon_queen"] as const) {
    const full = characterDirection(character, true, 0, ["blush"], ["fold_arms"]);
    const examples = rows(full);
    assert.equal(examples.length, character === "demon_queen" ? 32 : 30);
    assert.equal(full.includes("60%"), character === "demon_queen");
    assert.equal(full.includes("little sister"), character === "gothic_red");
    assert.equal(full.includes("mischievous, affectionate"), character === "seraphina");
    assert.ok(examples.every(([, , cue]) => !cue || /^(blush|fold_arms|blush \+ fold_arms)$/.test(cue)));
    if (character === "demon_queen") {
      assert.ok(examples.some(([, , cue]) => cue === "blush + fold_arms"));
      assert.match(full, /stop|protective/);
    }
    const covered = new Set<string>();
    for (let rotation = 0; rotation < 3; rotation++) {
      const subset = rows(characterDirection(character, false, rotation, [], []));
      assert.ok(subset.length >= 12 && subset.length <= 20);
      assert.ok(subset.every(row => row.length === 2));
      subset.forEach(([, line]) => covered.add(line));
    }
    assert.equal(covered.size, examples.length);
  }
});

Deno.test("speech interrupts a pending gesture without restarting the old reply", () => {
  assert.equal(configure(session).session.audio.input.turn_detection.interrupt_response, true);
  const sent: any[] = [], received: any[] = [];
  const b = bridge(session, x => sent.push(x), x => received.push(x));
  const name = session.tools[0].name;
  b.fromProvider({type:"response.function_call_arguments.done", name, call_id:"old", arguments:'{"action":"nod"}'});
  b.fromProvider({type:"response.done", response:{output:[{type:"function_call"}]}});
  b.fromProvider({type:"input_audio_buffer.speech_started"});
  b.fromApp({toolResponse:{functionResponses:[{id:"old", name, response:{played:true}}]}});
  assert.deepEqual(received[1].toolCallCancellation.ids, ["old"]);
  assert.equal(received[2].voiceActivity.type, "ACTIVITY_START");
  assert.ok(!sent.some(event => event.type === "response.create"));
  b.fromProvider({type:"response.output_audio.delta", delta:"next"});
  assert.equal(received.at(-1).serverContent.modelTurn.parts[0].inlineData.data, "next");
});

Deno.test("Fish repairs swapped face and gesture fields within the avatar's contextual capabilities", () => {
  const ui: any[] = [];
  const tool = { ...session.tools[0], parametersJsonSchema: {properties: {
    nextExpression:{enum:["blush"]}, expression: {enum:["smirk", "blush"]}, action: {enum:["tilt", "fold_arms"]},
  }}};
  const b = bridge({...session, character:"demon_queen", tools:[tool]}, () => {}, x => ui.push(x));
  const cue = (args: object) => {
    b.fromProvider({type:"response.function_call_arguments.done", name:tool.name,
      call_id:String(ui.length), arguments:JSON.stringify(args)});
    return ui.at(-1).toolCall.functionCalls[0].args;
  };
  assert.deepEqual(cue({expression:"smirk",nextExpression:"blush"}), {expression:"smirk",nextExpression:"blush"});
  assert.deepEqual(cue({expression:"smirk",nextExpression:"wink"}), {expression:"smirk"});
  assert.deepEqual(cue({action:"smirk"}), {expression:"smirk"});
  assert.deepEqual(cue({action:"blush", expression:"fold_arms"}), {expression:"blush", action:"fold_arms"});
  assert.deepEqual(cue({action:"staff_slam", expression:"smirk"}), {expression:"smirk"});
  assert.deepEqual(cue({action:"tilt", expression:"blush"}), {expression:"blush", action:"tilt"});
});

Deno.test("Fish first line has the right performance even with no memories and yields to unresolved issues", () => {
  for (const character of ["seraphina","gothic_red","demon_queen"]) {
    for (const unresolved of [true,false]) {
      const out:any[] = [];
      const b = bridge({...session,character,unresolved}, frame => out.push(frame), () => {});
      b.fromApp({clientContent:{turnComplete:true}});
      const message = out[0].item.content[0].text;
      assert.equal(message.includes("absolutely thrilled"), !unresolved && character === "gothic_red");
      assert.equal(message.includes("mockingly superior"), !unresolved && character === "demon_queen");
      assert.equal(message.includes("Stay guarded"),unresolved);
    }
  }
});
