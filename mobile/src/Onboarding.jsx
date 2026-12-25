import React, {useLayoutEffect, useEffect, useRef, useState} from "react";
import {ArrowLeft, SpeakerHigh} from "@phosphor-icons/react";
import {greeting, parseAnswers, questions} from "../../shared/onboarding.mjs";
import {api} from "./platform";
import "./onboarding.css";

const room = "/worlds/seraphina.webp";
const sprite = "/assets/sprites/idle.webp";
const atlas = "/assets/reaction-motion/seraphina/reaction-greeting.webp";
const resumeKey = id => "buddy-quiz:" + id;
const empty = () => ({step:0,answers:questions.map(()=>"")});

function draft(id) {
  try {
    const value = JSON.parse(localStorage.getItem(resumeKey(id)));
    if(value && Number.isInteger(value.step) && value.step>=0 && value.step<questions.length && parseAnswers(value.answers)) return value;
  } catch {}
  return empty();
}

function wave(actor) {
  if (!actor || actor.destroyed) return;
  if (!actor.reactionPlayer.play("greeting", {duration:1.65, restart:true})) {
    actor.playVoiceAction("wave", {duration:1.65});
  }
}

function IntroActor({actor, onReady}) {
  const canvas = useRef(null);
  useEffect(()=>{
    const element = canvas.current;
    const stage = element.parentElement;
    const height = () => Math.min(390, window.innerHeight * .44, stage.clientWidth * .78 * 600 / 460);
    const reactions = new window.WAIFU_REACTIONS.ReactionPlayer("seraphina");
    const animator = new window.WaifuMeshAnimator(element, {
      modelKey:"seraphina", reactionPlayer:reactions, height:height(),
      stationaryIdle:true, stableMotion:true, depth25D:false, physicsEnabled:false,
    });
    actor.current = animator;
    const resize=()=>animator.resize(height());
    const visibility=()=>animator.setPaused(document.hidden);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", visibility);
    const poseLoads = ["idle","idle_blink","wave","wave_alt"].map(pose=>animator.loadSpriteDirect(pose));
    const greetingLoad = reactions.prepare().then(ready=>ready ? reactions.loadMotion("greeting") : null);
    Promise.allSettled([...poseLoads,greetingLoad]).then(()=>{
      if(animator.destroyed)return;
      if(animator.sprites.has("idle")){
        animator.renderFrame(performance.now());
        element.classList.add("has-wave-frame");
      }
      visibility();
      animator.start();
      onReady(true);
    });
    return ()=>{
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", visibility);
      animator.destroy();
      if(actor.current===animator)actor.current=null;
    };
  },[actor,onReady]);
  return <canvas ref={canvas} width={345} height={450} className="onboard-wave" aria-label="Seraphina" />;
}

export default function Onboarding({userId, demo, onPlans, onExit, backSignal=0}) {
  const [initial]=useState(()=>demo ? empty() : draft(userId));
  const [step,setStep]=useState(initial.step);
  const [answers,setAnswers]=useState(initial.answers);
  const [custom,setCustom]=useState(Boolean(initial.step && initial.answers[initial.step] &&
    !questions[initial.step].choices.includes(initial.answers[initial.step])));
  const [met,setMet]=useState(false);
  const [save,setSave]=useState(false);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [audioState,setAudioState]=useState("idle");
  const [actorReady,setActorReady]=useState(false);
  const showRoom = met && ["ready","manual","text"].includes(audioState);
  const sound=useRef(null), buffer=useRef(null), context=useRef(null), generation=useRef(0);
  const actor=useRef(null), analyser=useRef(null), mouthFrame=useRef(null);
  const typed=useRef(initial.answers.map((answer,i)=>i && !questions[i].choices.includes(answer) ? answer : ""));
  const field=useRef(null);
  useLayoutEffect(()=>{window.scrollTo(0,0);},[step,met,showRoom]);

  function stopAudio(){
    cancelAnimationFrame(mouthFrame.current);
    mouthFrame.current=null;
    actor.current?.setMouthOpen(0);
    const node=sound.current;
    sound.current=null;
    if(node){
      node.onended=null;
      try{node.stop();}catch{}
      node.disconnect();
    }
  }

  useEffect(()=>{
    for(const src of [room,sprite,atlas,"/assets/sprites/wave.webp","/assets/sprites/idle_blink.webp"]){const image=new Image();image.src=src;}
    return ()=>{
      generation.current++;
      stopAudio();
      context.current?.close().catch(()=>{});
    };
  },[]);

  useEffect(()=>{
    if(demo)return;
    try{localStorage.setItem(resumeKey(userId),JSON.stringify({step,answers}));}catch{}
  },[userId,step,answers,demo]);

  const backSeen=useRef(backSignal);
  useEffect(()=>{
    if(backSeen.current!==backSignal){backSeen.current=backSignal;back();}
  },[backSignal]);

  function setAnswer(value){
    setAnswers(previous=>previous.map((entry,index)=>index===step?value:entry));
  }

  function goToQuestion(index){
    setStep(index);
    setCustom(Boolean(index && answers[index]&&!questions[index].choices.includes(answers[index])));
  }

  function back(){
    if(pending)return;
    if(met){
      generation.current++;
      stopAudio();
      buffer.current=null;
      setAudioState("idle");
      setActorReady(false);
      setMet(false);
      return;
    }
    if(step>0)goToQuestion(step-1);
    else onExit();
  }

  function play(){
    const audio=context.current;
    if(!buffer.current || !audio || !actorReady)return;
    stopAudio();
    if(!analyser.current){
      analyser.current=audio.createAnalyser();
      analyser.current.fftSize=512;
      analyser.current.connect(audio.destination);
    }
    const monitor=analyser.current;
    const samples=new Float32Array(monitor.fftSize);
    const node=audio.createBufferSource();
    node.buffer=buffer.current;
    node.connect(monitor);
    sound.current=node;

    function animateMouth(){
      if(sound.current!==node)return;
      monitor.getFloatTimeDomainData(samples);
      let energy=0;
      for(const sample of samples)energy+=sample*sample;
      const rms=Math.sqrt(energy/samples.length);
      // Same playback levels as the live voice renderer.
      actor.current?.setMouthOpen(Math.min(1,Math.max(0,(rms-.012)*8)));
      mouthFrame.current=requestAnimationFrame(animateMouth);
    }
    node.onended=()=>{
      if(sound.current===node)stopAudio();
    };
    audio.resume().then(()=>{
      if(sound.current!==node)return;
      node.start();
      wave(actor.current);
      animateMouth();
    }).catch(()=>{
      if(sound.current===node){
        stopAudio();
        setAudioState("manual");
      }
    });
  }

  // Wait until the authored face and wave are loaded before starting audio.
  useEffect(()=>{
    if(!met || !actorReady)return;
    if(audioState==="ready")play();
    if(audioState==="text")wave(actor.current);
  },[met,actorReady,audioState]);

  async function loadIntroduction(next){
    if(!userId){
      setAudioState("unavailable");
      return;
    }
    const request=++generation.current;
    buffer.current=null;
    setAudioState("loading");
    try{
      context.current ??= new AudioContext();
      context.current.resume().catch(()=>{});
      const result=await api("buddy-onboarding",{action:"preview",answers:next});
      if(generation.current!==request)return;
      if(!result.audio){setAudioState("unavailable");return;}
      const bytes=Uint8Array.from(atob(result.audio),character=>character.charCodeAt(0));
      let decoded;
      if(result.mime?.includes("wav")){
        decoded=await context.current.decodeAudioData(bytes.buffer);
      }else{
        const rate=Number(result.mime?.match(/rate=(\d+)/)?.[1])||24000;
        const samples=new Int16Array(bytes.buffer,0,Math.floor(bytes.length/2));
        decoded=context.current.createBuffer(1,samples.length,rate);
        const pcm=decoded.getChannelData(0);
        for(let i=0;i<samples.length;i++)pcm[i]=samples[i]/32768;
      }
      if(generation.current!==request)return;
      buffer.current=decoded;
      setAudioState("ready");
    }catch{
      if(generation.current===request)setAudioState("unavailable");
    }
  }

  function advance(skip=false){
    const next=answers.slice();
    next[step]=skip?"":next[step].trim();
    setAnswers(next);
    if(step<questions.length-1){goToQuestion(step+1);return;}
    setMet(true);
    setError("");
    loadIntroduction(next);
  }

  async function finish(){
    if(pending)return;
    setPending(true);
    setError("");
    generation.current++;
    stopAudio();
    try{
      if(!demo){
        await api("buddy-onboarding",{action:"complete",answers,save});
        try{localStorage.removeItem(resumeKey(userId));}catch{}
      }
      actor.current?.setPaused(true);
      onPlans();
    } catch(error){setError(error.message);}
    finally{setPending(false);}
  }

  if(met && !showRoom)return <section className="onboard onboard-intro-wait" aria-busy={audioState==="loading"}>
    <header><button type="button" className="icon" aria-label="Go back" onClick={back}><ArrowLeft/></button>
      <strong>Meet your buddy</strong></header>
    <div className="onboard-wait-content">
      {audioState==="loading" ? <>
        <span className="onboard-voice-spinner" aria-hidden="true"/>
        <p role="status">Loading Seraphina’s introduction…</p>
      </> : <>
        <p role="status">{userId ? "Seraphina’s voice is temporarily unavailable." : "Sign in to hear Seraphina’s introduction."}</p>
        {userId && <button type="button" className="primary" onClick={()=>loadIntroduction(answers)}>Retry introduction</button>}
        <button type="button" className="text-button" onClick={()=>setAudioState("text")}>Read introduction instead</button>
      </>}
    </div>
  </section>;

  if(showRoom)return <section className="onboard onboard-room">
    <header><button type="button" className="icon" aria-label="Go back" onClick={back}><ArrowLeft/></button>
      <img src={sprite} alt=""/><strong>Meet your buddy</strong></header>
    <div className="onboard-caption"><p>{greeting(answers)}</p></div>
    <div className="onboard-stage"><IntroActor actor={actor} onReady={setActorReady}/></div>
    <div className="onboard-actions">
      {(audioState==="ready" || audioState==="manual") && <button type="button" className="text-button onboard-replay"
        disabled={!actorReady} onClick={play}>
        <SpeakerHigh size={19} aria-hidden="true"/> {audioState==="manual" ? "Play introduction" : "Replay introduction"}
      </button>}
      {error && <small role="alert">{error}</small>}
      <label><input disabled={pending} type="checkbox" checked={save} onChange={event=>setSave(event.target.checked)}/> Save to memory</label>
      <button type="button" className="primary" disabled={pending} onClick={finish}>{pending?"Saving…":"Continue to plans"}</button>
    </div>
  </section>;

  const question=questions[step];
  return <section className="onboard onboard-quiz">
    <header><button type="button" className="icon" aria-label="Go back" onClick={back}><ArrowLeft/></button>
      <div className="onboard-progress"><span>{step+1} / {questions.length}</span>
        <div aria-hidden="true">{questions.map((_,index)=><i className={index<=step?"active":""} key={index}/>)}</div></div>
    </header>
    <div className="onboard-inner" key={step}>
      <h1 aria-live="polite"><span className="quiz-avatar"><img src={sprite} alt=""/></span>{question.title}</h1>
      {step===0 ? <>
        <input className="onboard-input" aria-label="Nickname" placeholder="Your nickname" autoComplete="nickname"
          enterKeyHint="next" onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing&&answers[step].trim()) advance();}}
          maxLength={32} value={answers[step]} onChange={event=>setAnswer(event.target.value)}/>
        <img className="onboard-portrait" src={sprite} alt="Seraphina"/>
      </> : <div className="onboard-options" role="radiogroup" aria-label={question.title}>
        {question.choices.map(choice=><button type="button" key={choice} role="radio"
          aria-checked={!custom&&answers[step]===choice} onClick={()=>{setCustom(false);setAnswer(choice);}}>{choice}</button>)}
        <button type="button" role="radio" aria-checked={custom} onClick={()=>{
          if(!custom)setAnswer(typed.current[step]);
          setCustom(true);
          requestAnimationFrame(()=>field.current?.focus());
        }}>Write my own</button>
        {custom && <textarea ref={field} className="onboard-input" aria-label="Your own answer" placeholder="Write a short answer"
          maxLength={80} rows={2} value={answers[step]} onChange={event=>{typed.current[step]=event.target.value;setAnswer(event.target.value);}}/>}
      </div>}
    </div>
    <div className="onboard-actions onboard-choices">
      <button type="button" className="outline" onClick={()=>advance(true)}>Skip</button>
      <button type="button" className="primary" disabled={!answers[step].trim()} onClick={()=>advance()}>{step===questions.length-1?"Meet your buddy":"Continue"}</button>
    </div>
  </section>;
}
