import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Microphone,
  PhoneDisconnect,
  SquaresFour, Footprints, MusicNotes, Plant, Coffee,
  GearSix,
  ArrowsLeftRight,
  ArrowLeft, ChatCircle, PaperPlaneRight,
  X,
} from "@phosphor-icons/react";
import { roomWalk } from "./roomWalk.mjs";
import { CallHoursSheet } from "./Commerce";
import { setVoiceHandlers, voiceCommand, setVoiceSettings, isAndroid, Native, api, scheduleConversationReminder } from "./platform";

export default function World({
  character,
  settings,
  onBack,
  onRoomReady,
  roomBack,
  onSettings,
  onVoiceStatus,
  access,
  voiceAllowed,
  onBalance,
  onBuyHours,
  onOpenHours,
  offers,
  checkoutBusy,
  floatingVoiceRequest,
  onFloatingVoiceRequestHandled,
  onError,
}) {
  const canvas = useRef(null),
    actor = useRef(null),
    wrapper = useRef(null),
    bubbleElement = useRef(null);
  const timers = useRef(new Set()),
    walkingFrame = useRef(0),
    activityGeneration = useRef(0),
    call = useRef(null),
    checkout = useRef(false),
    backgroundVoice = useRef(false),
    controller = useRef(null);
  const touchController = useRef(null), touchHandler = useRef(null), dialoguePicker = useRef(null),
    bubbleController = useRef(null), position = useRef({x:0,y:0}), roomBounds = useRef(null),
    dragOrigin = useRef(null), dragPause = useRef(null), touchPressed = useRef(false),
    touchUntil = useRef(0), voicePriorityUntil = useRef(0), voiceCaption = useRef("");
  const [ready, setReady] = useState(false),
    [reactionReady, setReactionReady] = useState(false),
    [activity, setActivity] = useState(""),
    [sheet, setSheet] = useState(false);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [chatOpen,setChatOpen]=useState(false),[chatMessages,setChatMessages]=useState([]),[chatDraft,setChatDraft]=useState(""),[chatBusy,setChatBusy]=useState(false),[chatError,setChatError]=useState("");
  const chatCue=useRef(null),chatGeneration=useRef(0), chatEnd=useRef(null);
  const [bubble, setBubble] = useState(character.greeting),
    [voice, setVoice] = useState({ state: "off" });
  useEffect(() => {
    if (!ready || !onRoomReady) return;
    let mounted = true;
    const backdrop = new Image();
    backdrop.src = "/worlds/" + character.id + ".webp";
    backdrop.decode().catch(() => {}).then(() => {
      if (mounted) onRoomReady(true);
    });
    return () => { mounted = false; onRoomReady(false); };
  }, [ready, character.id, onRoomReady]);
  const voiceActive = !["off", "blocked", "permission"].includes(voice.state);
  const voiceLimitReached = voice.code === "VOICE_LIMIT" ||
    (access.active && !access.checkoutEnabled && access.remainingSeconds <= 0);
  const warnTime = voiceActive && access.remainingSeconds > 0 && access.remainingSeconds <= 300;

  useLayoutEffect(() => {
    roomBack.current = () => {
      if (checkout.current) return true;
      if (hoursOpen) { setHoursOpen(false); return true; }
      if (chatOpen) { setChatOpen(false); return true; }
      if (sheet) { setSheet(false); return true; }
      return false;
    };
    return () => { roomBack.current = null; };
  }, [roomBack, sheet, hoursOpen, chatOpen]);

  async function buyDuringCall(sku) {
    const id = call.current;
    if (!id || checkout.current) return;
    checkout.current = true;
    voiceCommand("checkoutPause", character.id, id);
    stopBackgroundVoice();
    try {
      await onBuyHours(sku);
    } finally {
      checkout.current = false;
      setHoursOpen(false);
      if (call.current === id) voiceCommand("checkoutResume", character.id, id);
    }
  }

  useEffect(() => {
    if (voiceLimitReached && call.current) {
      voiceCommand("stop", character.id, call.current);
      call.current = null;
      setVoice({ state: "off" });
      onVoiceStatus(false);
      stopBackgroundVoice();
    }
  }, [voiceLimitReached, character.id, onVoiceStatus]);

  function stopBackgroundVoice() {
    backgroundVoice.current = false;
    if (isAndroid) {
      Native.floatingReaction({ character: character.id, command: "stop" }).catch(() => {});
      Native.backgroundVoice({ enabled: false }).catch(() => {});
    }
  }

  useEffect(() => {
    if (!ready || !floatingVoiceRequest) return;
    onFloatingVoiceRequestHandled();
    if (!call.current && !voiceLimitReached && voiceAllowed) {
      backgroundVoice.current = true;
      toggleVoice();
    } else if (!call.current) Native.floatingVoiceUnavailable().catch(() => {});
  }, [ready, floatingVoiceRequest, voiceLimitReached]);

  useEffect(() => {
    const stop = () => {
      if (call.current) {
        voiceCommand("stop", character.id, call.current);
        call.current = null;
        setVoice({ state: "off" });
        onVoiceStatus(false);
      }
      stopBackgroundVoice();
    };
    window.addEventListener("assistant-voice-stop", stop);
    return () => window.removeEventListener("assistant-voice-stop", stop);
  }, [character.id, onVoiceStatus]);
  const later = (fn, delay) => {
    const id = setTimeout(() => {
      timers.current.delete(id);
      fn();
    }, delay);
    timers.current.add(id);
    return id;
  };

  function measureRoom() {
    const c=canvas.current,w=wrapper.current?.closest('.world');
    if(!c||!w)return null;
    const r=c.getBoundingClientRect(),wr=w.getBoundingClientRect();
    const top=w.querySelector('.world-header')?.getBoundingClientRect().bottom??wr.top;
    const bottom=w.querySelector('.world-controls')?.getBoundingClientRect().top??wr.bottom;
    const base={left:r.left-position.current.x,top:r.top-position.current.y,width:r.width,height:r.height};
    // Queen's extra transparent canvas width is for wing movement, not her
    // standing silhouette. Keep a little horizontal room even on narrow phones.
    const half=Math.min(character.id==="demon_queen"?r.height*.5:r.width*.465,Math.max(0,(wr.width-8)/2));
    const cx=base.left+r.width/2, artTop=base.top+r.height*.04,artBottom=base.top+r.height*.97;
    const bounds={base,top,bottom,left:wr.left,right:wr.right,
      minX:wr.left+half+4-cx,maxX:wr.right-half-4-cx,
      minY:top+4-artTop,maxY:bottom-4-artBottom};
    roomBounds.current=bounds;return bounds;
  }

  const bubbleSize = useRef(null);
  function positionBubble() {
    const b=bubbleElement.current,r=roomBounds.current;
    if(!b||!r||!b.textContent)return;
    const {base}=r,cx=base.left+base.width/2+position.current.x;
    const actorTop=base.top+position.current.y,actorBottom=actorTop+base.height;
    const {width:bw,height:bh} = bubbleSize.current ??= {width:b.offsetWidth,height:b.offsetHeight};
    const left=Math.min(r.right-bw/2-7,Math.max(r.left+bw/2+7,cx));
    let y=actorTop-bh+10;
    if(y<r.top+5)y=actorBottom+4+bh<=r.bottom?actorBottom+4:r.top+5;
    b.style.setProperty('--bubble-x',`${left-cx}px`);
    b.style.setProperty('--bubble-y',`${y-actorTop}px`);
  }

  function moveActor(x,y) {
    const r=roomBounds.current||measureRoom();
    if(!r)return position.current;
    const clamp=(n,min,max)=>min>max?(min+max)/2:Math.max(min,Math.min(max,n));
    const next={x:clamp(x,r.minX,r.maxX),y:clamp(y,r.minY,r.maxY)};
    position.current=next;
    if(wrapper.current)wrapper.current.style.transform=`translate3d(${next.x}px,${next.y}px,0)`;
    positionBubble();return next;
  }

  function showBubble(text,source="context",duration=4000){
    return bubbleController.current?.show(text,source,duration);
  }

  function showContext(id,source="context"){
    const line=window.WAIFU_TOUCH?.contextual[character.id]?.[id];
    if(line)showBubble(line,source);
  }

  useLayoutEffect(()=>{bubbleSize.current=null;positionBubble();},[bubble]);

  function stopActivity({keepTouch=false,keepReaction=false}={}) {
    activityGeneration.current++;
    cancelAnimationFrame(walkingFrame.current);
    for (const id of timers.current) clearTimeout(id);
    timers.current.clear();
    const a = actor.current;
    if (!a) return;
    a.behavior = null;
    a.setWalking(false);
    a.cancelDance();
    a.cancelVoiceAction({keepReaction});
    if(!keepTouch){a.touchPlayer?.cancel();touchUntil.current=0;}
    if (!keepReaction && isAndroid && settings.floating) Native.floatingReaction({ character: character.id, command: "cancel" }).catch(() => {});
    // The current location is the room anchor, including an interrupted walk.
    // Stopping an activity must not reset the character to the center.
    setActivity("");
  }

  function playTouch(id,options={}) {
    const a=actor.current;
    if(!a||!ready)return false;
    showBubble(dialoguePicker.current?.pick(id),"touch");
    if(id!=="drag"&&id!=="release"&&performance.now()<voicePriorityUntil.current)return true;
    stopActivity({keepTouch:!!a.touchPlayer?.active?.motion});
    const duration=window.WAIFU_TOUCH.durationFor(character.id,id)||1.8;
    touchUntil.current=options.held?Infinity:performance.now()+duration*1000;
    const played=a.touchPlayer?.play(id,{...options,duration});
    if(!played){
      const fallback={tap:"greeting",head_pat:"shy",hand_tap:"greeting",double_tap:"surprised",hold:"listen",repeated_taps:"upset",swipe:"confused",drag:"listen",release:"greeting"};
      a.reactionPlayer?.play(fallback[id],{duration});
    }
    setActivity(`touch:${id}`);
    if(!options.held){
      touchUntil.current=Math.max(touchUntil.current,a.touchPlayer?.endAt||0);
      const finish=()=>{if(a.touchPlayer?.active){touchUntil.current=Math.max(touchUntil.current,performance.now()+160,a.touchPlayer.endAt);later(finish,90);return;}touchUntil.current=0;setActivity("");};
      later(finish,Math.max(100,touchUntil.current-performance.now())+80);
    }
    return true;
  }
  function finishTouchHold(a){
    a.touchPlayer.release();touchUntil.current=Math.max(performance.now()+180,a.touchPlayer.endAt);
    const settle=()=>{if(a.touchPlayer.active){touchUntil.current=Math.max(touchUntil.current,performance.now()+160);later(settle,90);return;}touchUntil.current=0;setActivity("");};
    later(settle,100);
  }

  touchHandler.current=(event)=>{
    const a=actor.current;if(!a||!ready)return;
    switch(event.kind){
      case "press":
        touchPressed.current=true;
        if(!voiceActive&&activity&&!activity.startsWith("touch:"))stopActivity({keepTouch:true});
        a.setPointerLook(0,-.15,0,-.12);
        return;
      case "drag_start":
        dragOrigin.current={...position.current};voicePriorityUntil.current=0;
        stopActivity();
        a.reactionPlayer?.cancel();
        showBubble(dialoguePicker.current?.pick("drag"),"touch");
        touchUntil.current=Infinity;
        setActivity("touch:drag");
        a.setDragVelocity(0);a.setDragging(true);return;
      case "drag_move": {
        if(!dragOrigin.current)return;
        const previous=position.current;
        const next=moveActor(dragOrigin.current.x+event.dx,dragOrigin.current.y+event.dy);
        const distance=Math.hypot(next.x-previous.x,next.y-previous.y);
        a.setWalking(distance>.35,Math.sign(next.x-previous.x)||Math.sign(event.dx)||1,Math.min(160,Math.max(24,event.speed||40)));
        clearTimeout(dragPause.current);dragPause.current=setTimeout(()=>a.setWalking(false),125);
        return;
      }
      case "release":
        clearTimeout(dragPause.current);dragOrigin.current=null;
        a.setDragging(false);a.setWalking(false);a.setDragVelocity(0);
        showBubble(dialoguePicker.current?.pick("release"),"touch");
        touchUntil.current=performance.now()+420;
        later(()=>{touchUntil.current=0;setActivity("");},420);
        return;
      case "end":
        touchPressed.current=false;a.setPointerLook(0,0,0,0);
        if(event.held&&!event.dragging&&(a.touchPlayer?.active?.id==="hold"||a.touchPlayer?.pending?.id==="hold")){
          finishTouchHold(a);
        }
        return;
      case "cancel":
        if(dragOrigin.current){touchUntil.current=0;setActivity("");}
        touchPressed.current=false;dragOrigin.current=null;clearTimeout(dragPause.current);
        a.setDragging(false);a.setWalking(false);a.setDragVelocity(0);a.setPointerLook(0,0,0,0);
        if(a.touchPlayer?.active?.held||a.touchPlayer?.pending?.opts.held)finishTouchHold(a);
        return;
      default:
        playTouch(event.kind,{direction:event.direction||1,held:event.kind==="hold"});
    }
  };

  function pointerDown(event){
    if(event.button!==0||!event.isPrimary||!ready)return;
    const zone=actor.current?.getTouchZone(event.clientX,event.clientY);
    if(!zone)return;
    event.preventDefault();
    if(touchController.current?.down({id:event.pointerId,x:event.clientX,y:event.clientY,zone})){
      try{event.currentTarget.setPointerCapture(event.pointerId);}catch{}
    }
  }

  function pointerMove(event){touchController.current?.move({id:event.pointerId,x:event.clientX,y:event.clientY});}
  function pointerUp(event){touchController.current?.up({id:event.pointerId,x:event.clientX,y:event.clientY});}

  function playReaction(id, options = {}) {
    const a = actor.current;
    if (!a || !ready || !a.reactionPlayer?.bitmap) return false;
    const keepReaction=!!a.reactionPlayer.active?.motion || (options.provenance==="contextual" && a.reactionPlayer.active?.end-performance.now()>100);
    stopActivity({keepReaction});
    const duration = options.duration || window.WAIFU_REACTIONS.duration[id];
    if (!a.reactionPlayer.play(id, { ...options, duration, restart:!keepReaction })) return false;
    a.start();
    setSheet(false);
    setActivity(`reaction:${id}`);
    const finish=()=>{if(a.reactionPlayer.active){later(finish,90);return;}setActivity("");};
    later(finish, Math.max(0,a.reactionPlayer.endAt-performance.now())+80);
    if (isAndroid && settings.floating) {
      Native.floatingReaction({ character: character.id, command: id==="staff_slam"?"motion:staff_slam":id, duration,
        intensity: options.intensity || 1, explicit: options.provenance==="explicit" }).catch(() => {});
    }
    return true;
  }

  async function perform(action, options = {}) {
    if (action.startsWith("reaction:")) return playReaction(action.slice(9));
    const a = actor.current;
    if (!a || !ready) return false;
    if(action==="staff_slam"&&a.reactionPlayer?.motionMeta?.clips.staff_slam)return playReaction("staff_slam",options);
    const switchingDance = action === "dance" && activity === "dance" && a.dancePlayer?.variant;
    if (switchingDance) a.dancePlayer.advanceVariant();
    stopActivity();
    const generation = activityGeneration.current;
    setSheet(false);
    setActivity(action);
    try {
      let duration = 3000;
      if (action === "dance") {
        // Decode alongside the outgoing pose fade so a fast cache hit
        // cannot cut straight from a mid-spin frame to standing.
        const [seconds] = await Promise.all([
          a.prepareDance(),
          switchingDance ? new Promise(resolve => setTimeout(resolve, 155)) : null,
        ]);
        duration = seconds * 1000;
        if (
          actor.current !== a ||
          a.destroyed ||
          activityGeneration.current !== generation
        )
          return false;
        a.setPose("idle", false);
        a.behavior = {
          id: "dance",
          start: performance.now(),
          until: performance.now() + duration,
          manual: true,
        };
        if (isAndroid && settings.floating && document.hidden && character.id === "seraphina") {
          Native.floatingReaction({ character: character.id, command: "dance", duration: duration / 1000,
            intensity: 1, explicit: options.provenance === "explicit" }).catch(() => {});
        }
      } else if (action === "garden") {
        await a.loadSpriteDirect("garden");
        if (
          actor.current !== a ||
          a.destroyed ||
          activityGeneration.current !== generation
        )
          return false;
        duration = 16000;
        a.setPose("idle", false);
        a.behavior = {
          id: "garden",
          start: performance.now(),
          until: performance.now() + duration,
          manual: true,
        };
        later(() => showBubble(character.plant), 13000);
      } else if (action === "walk") {
        const bounds = measureRoom(), origin = {...position.current};
        const reach = Math.max(15, Math.min((bounds.right-bounds.left)/2-125,90));
        duration = 6500;
        const path = roomWalk(origin.x,bounds.minX,bounds.maxX,reach,duration/1000);
        if (!a.canWalk() || !path) { setActivity(""); return false; }
        const started = performance.now();
        const tick = now => {
          if (activityGeneration.current !== generation || !wrapper.current) return;
          const progress = Math.min(1, (now-started)/duration);
          const {x,speed} = path(progress);
          const previous = position.current;
          const next = moveActor(x, origin.y);
          a.setWalking(progress < 1 && speed > 2, Math.sign(next.x-previous.x), speed);
          if (progress < 1) walkingFrame.current = requestAnimationFrame(tick);
          else setActivity("");
        };
        walkingFrame.current = requestAnimationFrame(tick);
        showContext(action);
        return true;
      } else if (action === "relax") {
        duration = 6500;
        a.setPose("tea", false);
      } else {
        const result = controller.current.validate({
          action,
          ...options,
          provenance: options.provenance || "explicit",
        });
        if (!result.ok) throw Error("That movement is not available yet.");
        duration = (action==="jump"&&character.id!=="demon_queen"?Math.min(2.1,result.action.duration):result.action.duration) * 1000;
        if(action==="staff_slam"){
          await a.prepareDemonMotion("staffStamp");
          if(actor.current!==a||a.destroyed||activityGeneration.current!==generation)return false;
          duration=Math.max(1650,duration);
        }
        a.playVoiceAction(action, {
          duration: duration/1000,
          intensity: result.action.intensity,
          provenance: result.action.provenance,
        });
        if(isAndroid&&settings.floating)Native.floatingReaction({character:character.id,command:`motion:${action}`,duration:duration/1000,
          intensity:result.action.intensity,explicit:result.action.provenance==="explicit"}).catch(()=>{});
      }
      if(["dance","garden","relax"].includes(action))showContext(action);
      later(() => {
        a.behavior = null;
        a.setWalking(false);
        a.cancelVoiceAction();
        setActivity("");
      }, duration + 80);
      return true;
    } catch (error) {
      if (actor.current !== a || activityGeneration.current !== generation)
        return false;
      setActivity("");
      onError(error.message);
      return false;
    }
  }

  useEffect(() => {
    setReady(false);
    setReactionReady(false);
    position.current={x:0,y:0};roomBounds.current=null;dragOrigin.current=null;
    if(wrapper.current)wrapper.current.style.transform="";
    touchPressed.current=false;touchUntil.current=0;voicePriorityUntil.current=0;voiceCaption.current="";
    bubbleController.current=new window.WAIFU_TOUCH.BubbleController(text=>setBubble(text));
    dialoguePicker.current=new window.WAIFU_TOUCH.DialoguePicker(character.id);
    touchController.current=new window.WAIFU_TOUCH.TouchGestureRecognizer(event=>touchHandler.current?.(event));
    bubbleController.current.show(character.greeting,"greeting");
    const reactionPlayer = new window.WAIFU_REACTIONS.ReactionPlayer(character.id);
    const touchPlayer = new window.WAIFU_TOUCH.TouchPosePlayer(character.id);
    const queen = character.id === "demon_queen";
    const actorHeight = () => {
      const w=wrapper.current?.closest('.world');
      const top=w?.querySelector('.world-header')?.getBoundingClientRect().bottom||0;
      const bottom=w?.querySelector('.world-controls')?.getBoundingClientRect().top||innerHeight;
      return Math.max(90,Math.min(innerHeight*.5,430,queen?innerWidth-50:Infinity,(bottom-top-14)/.93));
    };
    const a = new window.WaifuMeshAnimator(canvas.current, {
      modelKey: character.id,
      reactionPlayer,
      touchPlayer,
      aspect: queen ? 1.15 : 460 / 600,
      height: actorHeight(),
      microMotion: true,
      depth25D: false,
      stableMotion: true,
      shuffleDances: true,
      physicsStrength: 0.35,
      chestBounce: 0.25,
    });
    actor.current = a;
    controller.current = new window.WAIFU_VOICE_ACTIONS.VoiceActionController();
    controller.current.setVoiceSessionActive(true, character.id, "2d");
    let live = true;
    reactionPlayer.prepare().then((ok) => { if (live) setReactionReady(ok); });
    touchPlayer.prepare();
    a.preloadAll()
      .then(() => {
        if (live) {
          a.start();
          measureRoom();moveActor(position.current.x,position.current.y);
          setReady(true);
        }
      })
      .catch((error) => onError(error.message));
    const resize = () => {bubbleSize.current=null;a.resize(actorHeight());measureRoom();moveActor(position.current.x,position.current.y);};
    const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(resize):null;
    const world=wrapper.current?.closest('.world');
    for(const el of [world?.querySelector('.world-header'),world?.querySelector('.world-controls')])if(el)observer?.observe(el);
    const visibility = () => {
      a.setPaused(document.hidden);
      if(document.hidden){touchController.current?.abort();touchPressed.current=false;}
      if (document.hidden && call.current && !backgroundVoice.current && !checkout.current) {
        voiceCommand("stop", character.id, call.current);
        call.current = null;
        setVoice({ state: "off" });
        onVoiceStatus(false);
      }
    };
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      live = false;
      observer?.disconnect();touchController.current?.destroy();touchController.current=null;
      clearTimeout(dragPause.current);bubbleController.current?.destroy();bubbleController.current=null;
      voiceCommand("stop", character.id, call.current);
      stopBackgroundVoice();
      call.current = null;
      onVoiceStatus(false);
      stopActivity();
      a.destroy();
      actor.current = null;
      setVoiceHandlers(null, null);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [character.id]);

  useEffect(() => {
    const a = actor.current;
    if (!a) return;
    a.setConversationMode(voiceActive || chatOpen);
    a.reducedMotion = { matches: false };
    setVoiceSettings(character.id, settings.memory);
    const applyCue = async (msg) => {
        if (msg.character && msg.character !== character.id)
          return { ok: false };
        if (msg.stop) {
          stopActivity();
          voicePriorityUntil.current=0;
          if (isAndroid && settings.floating) Native.floatingReaction({ character: character.id, command: "cancel" }).catch(() => {});
          return { ok: true };
        }
        if (typeof msg.mouthOpen === "number") {
          a.setMouthOpen(msg.mouthOpen);
          if(voiceActive&&msg.mouthOpen>.12&&voiceCaption.current!=="speaking"){
            voiceCaption.current="speaking";showContext("speaking","voice");
          }
          if (isAndroid && backgroundVoice.current && document.hidden) {
            Native.floatingMouth({ openness: msg.mouthOpen }).catch(() => {});
          }
        }
        if (msg.listening) {
          a.showVoiceListening();
          if(voiceActive&&voiceCaption.current!=="listening"){
            voiceCaption.current="listening";showContext("listening","voice");
          }
          if (isAndroid && settings.floating && document.hidden)
            Native.floatingReaction({ character: character.id, command: "listen" }).catch(() => {});
        }
        if (msg.action || msg.expression) {
          const value = controller.current.validate(msg);
          if (!value.ok) return value;
          const explicit=(msg.provenance||msg.trigger)==="explicit";
          if(dragOrigin.current||(!explicit&&(touchPressed.current||performance.now()<touchUntil.current)))return {ok:false,error:"The character is responding to a touch."};
          const pose = window.WAIFU_REACTIONS.cuePose(character.id, {action:value.action?.id,expression:value.expression?.id,provenance:explicit?"explicit":"contextual"});
          if (pose) {
            if (!playReaction(pose, {
              duration: value.action?.duration ?? value.expression?.duration,
              intensity: value.expression?.intensity ?? value.action?.intensity,
              provenance:explicit?"explicit":"contextual",
              action:value.action?.id,
            })) return { ok: false, error: "The expression is still loading." };
            controller.current.recordTrigger(value.action?.id || value.expression?.id);
            if(explicit)voicePriorityUntil.current=performance.now()+1000*(value.action?.duration??value.expression?.duration??2.5);
            return { ok: true };
          }
          if (value.action && value.action.kind !== "expression") {
            if (!(await perform(value.action.id, { provenance: value.action.provenance,
              duration: value.action.duration, intensity: value.action.intensity })))
              return { ok: false, error: "The movement is still loading." };
          }
          if (value.expression) {
            if (!value.action || value.action.kind === "expression") {
              stopActivity();
              a.setPose("idle", false);
            }
            const expression=value.expression.id, expressionTime=window.WAIFU_REACTIONS.facialDuration(expression,value.expression.duration);
            a.setExpression(expression, value.expression.intensity);
            later(
              () => a.setExpression("neutral", 0),
              expressionTime * 1000,
            );
            if(isAndroid&&settings.floating)Native.floatingReaction({character:character.id,command:`expression:${expression}`,duration:expressionTime,
              intensity:value.expression.intensity,explicit}).catch(()=>{});
          }
          controller.current.recordTrigger(value.action?.id || value.expression?.id);
          if(explicit)voicePriorityUntil.current=performance.now()+1000*(value.action?.duration??value.expression?.duration??2.5);
        }
        return { ok: true };
    };
    chatCue.current=applyCue;
    setVoiceHandlers(applyCue,
      (status) => {
        if (status.intentId && status.intentId !== call.current) return;
        if (status.state === "balance") {
          const { balance } = status;
          onBalance({
            monthlySeconds:balance.monthlySeconds,
            purchasedSeconds:balance.purchasedSeconds,
            remainingSeconds:balance.exhausted ? 0 :
              balance.monthlySeconds + balance.purchasedSeconds + Math.ceil(balance.authorizedMs / 1000),
          });
          if (balance.exhausted) bubbleController.current?.show("We’re out of time. Talk soon!", "greeting");
          return;
        }
        setVoice(status);
        if (status.state !== "reconnecting") onVoiceStatus(status.state === "on");
        if (isAndroid && settings.floating && status.state === "on" && !backgroundVoice.current && !document.hidden) {
          const intentId = call.current;
          Native.backgroundVoice({ enabled: true }).then(() => {
            if (call.current === intentId && intentId) backgroundVoice.current = true;
            else if (!call.current) stopBackgroundVoice();
          }).catch((error) => onError(error.message));
        }
        if (["off", "blocked", "permission"].includes(status.state)) {
          call.current = null;
          voiceCaption.current="";voicePriorityUntil.current=0;
          stopActivity();
          stopBackgroundVoice();
        }
        if (status.notice && status.state === "blocked") onError(status.notice);
      },
    );
  }, [
    ready,
    reactionReady,
    voiceActive,
    chatOpen,
    character.id,
    settings.memory,
    settings.floating,
    onBalance,
  ]);

  useEffect(() => {
    if (
      !ready ||
      settings.behavior !== "playful" || voiceActive || activity || sheet || hoursOpen || chatOpen
    ) return;
    const next = () => {
      timer = setTimeout(() => {
        if (document.hidden || touchPressed.current || performance.now() < touchUntil.current) {
          next();
          return;
        }
        const n = Math.random();
        perform(n < .65 ? "walk" : n < .8 ? "dance" : n < .93 ? "garden" : "relax");
      }, 7000);
    };
    let timer;
    next();
    return () => clearTimeout(timer);
  }, [ready, settings.behavior, voiceActive, activity, sheet, hoursOpen, chatOpen]);

  useEffect(()=>{
    chatGeneration.current++;
    setChatMessages([]);setChatDraft("");setChatError("");setChatOpen(false);setChatBusy(false);
    return ()=>{chatGeneration.current++;};
  },[character.id]);
  useEffect(()=>{if(chatOpen)chatEnd.current?.scrollIntoView({block:"nearest"});},[chatMessages,chatOpen]);
  async function sendChat(event) {
    event.preventDefault();
    const message=chatDraft.trim();
    if(!message||chatBusy||voiceActive)return;
    const generation=chatGeneration.current;
    const history=chatMessages.slice(-8);
    setChatBusy(true);setChatError("");setChatDraft("");
    setChatMessages([...history,{role:"user",text:message}]);
    try {
      const response=await api("buddy-text",{character:character.id,message,history:history.map(turn=>({...turn,text:turn.text.slice(0,650)})),memoryEnabled:settings.memory,remindersEnabled:isAndroid&&settings.reminders?.enabled===true,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone});
      if(chatGeneration.current!==generation)return;
      setChatMessages(previous=>[...previous,{role:"assistant",text:response.reply}]);
      if(!call.current&&(response.action||response.expression))await chatCue.current?.({character:character.id,action:response.action||undefined,expression:response.expression||undefined,provenance:response.action?"explicit":"contextual"});
      if(response.reminder&&chatGeneration.current===generation){
        const result=await scheduleConversationReminder(character.id,response.reminder,crypto.randomUUID());
        if(chatGeneration.current===generation)setChatMessages(previous=>[...previous,{role:"assistant",text:result.scheduled?`Reminder scheduled for ${new Date(result.dueAt).toLocaleString()}.`:result.error||"The reminder couldn't be scheduled."}]);
      }
    }catch(error){if(chatGeneration.current===generation){setChatMessages(history);setChatDraft(message);setChatError(error.message);}}
    finally{if(chatGeneration.current===generation)setChatBusy(false);}
  }
  async function toggleVoice() {
    if (voiceActive || call.current) {
      voiceCommand("stop", character.id, call.current);
      call.current = null;
      stopActivity();
      setVoice({ state: "off" });
      onVoiceStatus(false);
      stopBackgroundVoice();
      return;
    }
    if (!voiceAllowed || voiceLimitReached) {
      onOpenHours();
      return;
    }
    stopActivity();
    call.current = crypto.randomUUID();
    setVoice({ state: "starting" });
    voiceCommand("start", character.id, call.current);
  }

  return (
    <section
      className="world"
      style={{ backgroundImage: `url(/worlds/${character.id}.webp)` }}
    >
      <header className="world-header">
        <button className="icon" aria-label="Choose character" onClick={onBack}>
          <ArrowLeft />
        </button>
        <img src={character.sprite} alt="" />
        <strong>{character.name}</strong>
        <button className="icon" onClick={onBack} aria-label="Switch character">
          <ArrowsLeftRight />
        </button>
        <button className="icon" onClick={onSettings} aria-label="Settings">
          <GearSix />
        </button>
      </header>
      {(voiceLimitReached || voiceActive) && (
        <div className="voice-meter" role="status">
          {voiceLimitReached
            ? "Voice time is used up."
            : warnTime ? (access.remainingSeconds <= 60 ? "1 minute left" : "5 minutes or less left")
            : voice.state === "on" ? "Connected" : voice.notice || "Connecting…"}
        </div>
      )}
      <div className="actor-space" ref={wrapper}>
        <div className={`speech-bubble${bubble?"":" hidden"}`} ref={bubbleElement} aria-live="polite" aria-atomic="true">
          {bubble}
        </div>
        <canvas
          ref={canvas}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerCancel={event=>touchController.current?.abort(event.pointerId)}
          onLostPointerCapture={event=>touchController.current?.abort(event.pointerId)}
          onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();playTouch("tap");}}}
          role="button" tabIndex={0}
          aria-label={character.name}
        />
      </div>
      {!ready && <div className="loading">Preparing your world…</div>}
      <div className="world-controls">
        {(warnTime || voiceLimitReached || (voiceActive && access.checkoutEnabled)) && <div className="call-add-hours">
          <span>Add voice hours</span>
          <button className="commerce-pill" onClick={() => voiceActive && access.checkoutEnabled ? setHoursOpen(true) : onOpenHours()}>
            Add hours
          </button>
        </div>}
        {hoursOpen && <CallHoursSheet offers={offers} busy={checkoutBusy}
          onBuy={buyDuringCall} onClose={() => setHoursOpen(false)} />}
        <div className="behavior-switch" aria-label="Behavior">
          {["calm", "playful"].map((mode) => (
            <button
              key={mode}
              aria-pressed={settings.behavior === mode}
              className={settings.behavior === mode ? "selected" : ""}
              onClick={() => {
                stopActivity();
                settings.onBehavior(mode);
              }}
            >
              {mode === "calm" ? "Calm" : "Playful"}
            </button>
          ))}
        </div>
        {chatOpen && !voiceActive ? <section className="room-chat" aria-label="Text conversation">
          <div className="chat-title"><strong>Chat with {character.name}</strong><button className="icon" aria-label="Close chat" onClick={()=>setChatOpen(false)}><X/></button></div>
          <div className="chat-messages" aria-live="polite">{!chatMessages.length&&<p className="small">{character.greeting} Your plan includes 30 text messages per day.</p>}{chatMessages.map((item,index)=><p key={index} className={`chat-message ${item.role}`}>{item.text}</p>)}{chatBusy&&<p className="small">{character.name} is thinking…</p>}<div ref={chatEnd}/></div>
          {chatError&&<p role="alert" className="small">{chatError}</p>}
          <form className="chat-input" onSubmit={sendChat}><input aria-label="Message" placeholder="Write a message…" maxLength={800} value={chatDraft} onChange={event=>setChatDraft(event.target.value)}/><button className="icon" type="submit" disabled={chatBusy||!chatDraft.trim()} aria-label="Send message"><PaperPlaneRight/></button></form>
        </section> : voiceActive ? (
          <div className="voice-panel">
            <span className="audio-bars">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <p>
              {voice.state === "on"
                ? "Listening"
                : voice.notice || "Connecting…"}
            </p>
            <button
              className="icon end-call"
              aria-label="End voice call"
              onClick={toggleVoice}
            >
              <PhoneDisconnect />
            </button>
          </div>
        ) : (
          <div className="world-actions">
            <button
              className="talk-button"
              onClick={toggleVoice}
              disabled={!ready}
            >
              <Microphone />
              <span>Talk</span>
            </button>
            {access.active&&<button className="outline compact chat-open" onClick={()=>{stopActivity();setChatOpen(true);}} disabled={!ready}><ChatCircle/> Chat</button>}
            <button
              className="outline compact"
              onClick={() => setSheet(true)}
              disabled={!ready}
            >
              <SquaresFour />
              Activities
            </button>
          </div>
        )}
      </div>
      {sheet && (
        <div className="sheet-shade" onClick={() => setSheet(false)}>
          <section
            className="activity-sheet" role="dialog" aria-modal="true" aria-label="Activities"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="icon sheet-close"
              onClick={() => setSheet(false)}
              autoFocus aria-label="Close activities"
            >
              <X />
            </button>
            <h2>Spend a little time</h2>
            <div className="activity-grid">
              {[["walk", Footprints],["dance", MusicNotes],["garden", Plant],["relax", Coffee]].map(([id, Icon]) => (
                <button key={id} onClick={() => perform(id)}>
                  <Icon size={26} weight="duotone" aria-hidden="true"/>
                  <span>{id[0].toUpperCase() + id.slice(1)}</span>
                </button>
              ))}
            </div>
            {reactionReady && <>
              <h3>Expressions & reactions</h3>
              <div className="reaction-grid">
                {window.WAIFU_REACTIONS.ids.map((id, index) => (
                  <button key={id} data-reaction={id} onClick={() => playReaction(id)}>
                    {window.WAIFU_REACTIONS.labels[character.id][index]}
                  </button>
                ))}
                {character.id === "demon_queen" && <button data-reaction="staff_slam" onClick={() => perform("staff_slam")}>
                  Staff slam
                </button>}
              </div>
            </>}
            <p>You can also ask her during voice chat.</p>
            {activity && <button className="outline" onClick={() => {stopActivity();setSheet(false);}}>Stop activity</button>}
          </section>
        </div>
      )}
    </section>
  );
}
