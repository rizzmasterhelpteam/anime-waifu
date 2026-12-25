(function (root) {
  "use strict";

  const ids = ["listen", "laugh", "shy", "surprised", "confused", "upset", "thinking", "greeting", "signature"];
  const labels = {
    seraphina: ["Listen", "Laugh", "Shy", "Surprised", "Confused", "Upset", "Thinking", "Wave", "Reassure"],
    gothic_red: ["Listen", "Clap & laugh", "Embarrassed", "Startled", "Confused", "Pout", "Thinking", "Wave", "Foot stomp"],
    demon_queen: ["Listen", "Scoff", "Flustered", "Surprised", "Skeptical", "Angry stance", "Thinking", "Beckon", "Foot tap"],
  };
  const expressionMap = {
    laugh: "laugh", blush: "shy", shy: "shy", embarrassed: "shy",
    surprised: "surprised", confused: "confused", mad: "upset", pout: "upset", thinking: "thinking",
  };
  const actionMap = {
    nod: "listen", lean_in: "listen", regal_lift: "listen", chuckle: "laugh", tilt: "confused",
    fold_arms: "upset", wave: "greeting", present: "signature", impatient: "signature", reassure: "signature", clap: "laugh",
  };
  const duration = { listen: 2.3, laugh: 2.5, shy: 2.8, surprised: 1.8, confused: 2.6, upset: 2.8, thinking: 3.2, greeting: 2.7, signature: 2.6,staff_slam:2.3 };
  const greetingHoldTarget=hold=>12-4*(.5-.5*Math.cos(hold/740*Math.PI*2));
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const smooth = n => { n=clamp(n,0,1);return n*n*(3-2*n); };
  const faceOnly = ["neutral", "smile", "smirk", "wink", "eye_roll", "proud"];
  const facialDuration = (id,seconds) => Math.min(seconds || 2.5, id==="wink"?.68:id==="eye_roll"?1.15:6);
  const MOTION_FRAME_MS=1000/24;
  const MOTION_ENTRY=12*MOTION_FRAME_MS;

  function cuePose(character, cue = {}) {
    const { action, expression } = cue;
    if (action === "impatient" && character === "seraphina") return null;
    if ((action === "reassure" && character !== "seraphina") || (action === "clap" && character !== "gothic_red") || (action === "staff_slam" && character !== "demon_queen")) return null;
    if (action === "present" && character !== "seraphina") return null;
    if (action === "fold_arms" && character !== "gothic_red") return null;
    // A genuinely different physical movement must keep its original animation.
    if (action && !Object.hasOwn(actionMap, action) && !Object.hasOwn(expressionMap, action)) return null;
    if ((cue.provenance || cue.trigger) === "explicit" && actionMap[action]) return actionMap[action];
    if (["wave", "present", "impatient", "fold_arms", "reassure", "clap"].includes(action)) return actionMap[action];
    if (expression === "smirk" && character === "demon_queen") return "laugh";
    if (faceOnly.includes(expression)) return null;
    return expressionMap[expression] || expressionMap[action] || actionMap[action] || null;
  }

  // Pose changes are intentional drawing changes, NOT opacity blends or
  // whole-body warps. A common eased timing curve gives each drawing time to
  // read, while keeping the foot anchor and silhouette fully opaque.
  function timeline(a, now, {entry=470,recovery=520,fast=false,reduced=false}={}) {
    const elapsed=Math.max(0,now-a.start),remaining=a.held?Infinity:a.end-now;
    const arrive=Math.min(entry,a.duration*.27),leave=Math.min(recovery,a.duration*.27);
    const lead=fast?24:42,tail=fast?30:42;
    if (remaining<=0) return null;
    if (!reduced && (elapsed<lead || remaining<tail)) return null;
    const entryProgress=clamp((elapsed-lead)/Math.max(1,arrive-lead),0,1);
    const exitProgress=clamp((remaining-tail)/Math.max(1,leave-tail),0,1);
    const progress=Math.min(entryProgress,exitProgress);
    const phase=reduced?2:progress<.43?0:progress<.95?1:2;
    return {elapsed,remaining,arrive,leave,phase,weight:reduced?0:smooth(progress)*a.intensity};
  }

  function reactionMotion(character,a,time,reduced) {
    if(reduced)return {phase:a.id==="signature"&&character!=="seraphina"?0:2,roll:0,lift:0};
    let {phase,elapsed,remaining,arrive,leave,weight}=time;
    const queen=character==="demon_queen",red=character==="gothic_red";
    const tempo=red?1.28:queen?.72:1;
    const main=elapsed>=arrive && remaining>=leave;
    const hold=Math.max(0,elapsed-arrive),pulse=Math.sin(hold*.0065*tempo);
    let roll=0,lift=0;
    switch(a.id){
      case "listen":
        // A deliberate nod/acknowledgement, rather than replaying the entrance
        // whenever another microphone activity event arrives.
        roll=(queen?.014:-.020)*weight + (a.action==="nod"?.023*Math.sin(elapsed*.010*tempo):.005*pulse)*weight;
        break;
      case "laugh":
        roll=(queen?.009:.018)*pulse*weight;
        lift=queen?0:Math.pow(Math.sin(hold*.008*tempo),2)*.009*weight;
        // Crimson actually opens and closes her hands on a clap; the other
        // characters hold their own laugh/scoff artwork.
        if(main&&red){const beat=hold%490;phase=beat<195?1:2;}
        break;
      case "shy": roll=(queen?.006:-.012)*weight+.004*pulse*weight;break;
      case "surprised": {
        const recoil=Math.sin(Math.PI*clamp(elapsed/Math.min(650,a.duration*.5),0,1));
        roll=(queen?.022:-.016)*recoil*weight;
        lift=(red?.012:queen?0:.005)*recoil*weight;break;
      }
      case "confused": roll=(queen?.013:-.018)*weight+.004*pulse*weight;break;
      case "upset": roll=(queen?.016:red?.020:.010)*Math.sin(elapsed*.005)*weight;break;
      case "thinking": roll=(queen?.006:-.012)*weight+.003*pulse*weight;break;
      case "greeting":
        roll=(queen?.008:.015)*pulse*weight;
        // Crimson's smile/face differs substantially from the preparation
        // drawing, so never toggle her whole face back to preparation mid-wave.
        if(main&&!queen){const beat=hold%(red?570:680);phase=beat<230?1:2;}
        break;
      case "signature":
        roll=(red||queen)?Math.sin((elapsed-arrive)*Math.PI*2/(queen?980:720))*weight*(queen?.012:.024):.010*pulse*weight;
        if(main&&(red||queen)){
          // Both entry and peak show the foot raised. Include the planted
          // prep cel in every cycle so the foot really lands before lifting.
          const beat=hold%(queen?980:720),p=beat/(queen?980:720);
          phase=p<.22?1:p<.46?2:p<.61?1:0;
        }else if((red||queen)&&elapsed>=arrive&&remaining<leave){
          // Finish with the foot down; do not lift it again in recovery.
          phase=0;
        }
        break;
    }
    return {phase,roll,lift:a.grounded?0:lift};
  }

  class ReactionPlayer {
    constructor(character, url = (p) => root.chrome.runtime.getURL(p)) {
      this.character = character;
      this.url = url;
      this.active = null;
      this.pending = null;
      this.listeningUntil = 0;
      this.lastListen = -Infinity;
      this.destroyed = false;
      this.motionCache=new Map();this.motionLoading=new Map();this.bank="reaction";
    }
    async prepare() {
      if (!this.loading) this.loading = (async () => {
        const path = `assets/reactions/${this.character}`;
        const [meta, data] = await Promise.all([
          fetch(this.url(`${path}.json`)).then(r => { if (!r.ok) throw Error("Missing reaction metadata"); return r.json(); }),
          fetch(this.url(`${path}.webp`)).then(r => { if (!r.ok) throw Error("Missing reaction atlas"); return r.blob(); }),
        ]);
        const bitmap = await createImageBitmap(data);
        if (this.destroyed) { bitmap.close(); return false; }
        if (meta.frames.length !== 27 || bitmap.width !== meta.width * 3 || bitmap.height !== meta.height * 9) {
          bitmap.close(); throw Error("Invalid reaction atlas");
        }
        this.meta = meta;
        this.bitmap = bitmap;
        await this.prepareMotionBank();
        return true;
      })().catch(() => { this.loading = null; return false; });
      return this.loading;
    }
    async prepareMotionBank(){
      try{
        const res=await fetch(this.url(`assets/reaction-motion/${this.character}/${this.bank}.json`));
        if(!res.ok)return false;
        const m=await res.json();
        if(this.destroyed||m.character!==this.character||m.bank!==this.bank||m.width!==this.meta.width||m.height!==this.meta.height||m.steps!==4)return false;
        this.motionMeta=m;
        // Only decode one likely first action. The other strips stay on disk
        // until requested, rather than consuming the phone's entire texture budget.
        this.loadMotion(this.bank==="touch"?"tap":"listen").catch(()=>{});
        return true;
      }catch{return false;}
    }
    async loadMotion(id){
      const descriptor=this.motionMeta?.clips?.[id];if(!descriptor||this.destroyed)return null;
      if(this.motionCache.has(id))return this.motionCache.get(id);
      if(this.motionLoading.has(id))return this.motionLoading.get(id);
      const task=(async()=>{
        const r=await fetch(this.url(descriptor.path),{signal:AbortSignal.timeout(4000)});
        if(!r.ok)throw Error("Motion strip unavailable");
        const image = descriptor.video
          ? await root.MobileDanceVideo.decodeMotion(this.meta, descriptor, await r.arrayBuffer())
          : await createImageBitmap(await r.blob());
        if(this.destroyed){image.close();return null;}
        const {width:w,height:h}=this.meta;
        if(descriptor.count!==(descriptor.forward?17:13)||image.width!==w*descriptor.columns||image.height!==h*Math.ceil(descriptor.count/descriptor.columns)){
          image.close();throw Error("Invalid reaction motion strip");
        }
        const clip={image,...descriptor};this.motionCache.set(id,clip);
        while(this.motionCache.size>2){
          const victim=[...this.motionCache.keys()].find(k=>k!==id&&k!==this.active?.id);
          if(!victim)break;this.motionCache.get(victim).image.close();this.motionCache.delete(victim);
        }
        return clip;
      })().catch(()=>null).finally(()=>this.motionLoading.delete(id));
      this.motionLoading.set(id,task);return task;
    }
    attachMotion(a,now){
      if(!this.motionMeta?.clips?.[a.id])return;
      a.duration=Math.max(1450,a.duration);a.end=a.start+a.duration;
      const cached=this.motionCache.get(a.id);
      if(cached){a.motion=cached;a.motionIndex=0;a.motionAt=-Infinity;return;}
      a.loadingMotion=true;a.requestedAt=now;
      a.motionReady=this.loadMotion(a.id).then(clip=>{
        if(this.destroyed||this.active!==a||!a.loadingMotion)return false;
        a.loadingMotion=false;const delay=Math.max(0,performance.now()-now);
        a.start+=delay;a.end+=delay;
        if(clip){a.motion=clip;a.motionIndex=0;a.motionAt=-Infinity;}
        return !!clip;
      });
    }
    queueRecovery(id,opts,seconds,now){
      const a=this.active;
      // A complete opaque return is more important than jumping to a new pose
      // before the existing movement has finished.
      const recovery=a.motion?Math.max(220,(a.motion.forward?16-(a.motionIndex||0):(a.motionIndex||0))*MOTION_FRAME_MS):Math.min(300,a.end-now);
      a.end=now+recovery;a.recovery=recovery;a.forceRecovery=!!a.motion;
      this.pending={id,opts:{...opts,duration:seconds,restart:true},end:a.end+seconds*1000};
      if(a.motion)this.loadMotion(id).catch(()=>{});
    }
    finish(now,options){
      const old=this.active,next=this.pending;this.active=null;this.pending=null;
      if(next&&(old?.motion||now<next.end)){
        this.play(next.id,next.opts,old?.motion?now:old.end);
        return this.resolve(now,options);
      }
      return null;
    }
    motionTime(a,now,reduced){
      // Advance the entrance/hold clock by at most one authored cel per
      // render. Under a slow WebView frame rate, the clock must wait for the
      // actual jump apex, foot contact, or gesture peak to be displayed.
      const previous=a.motionClockAt??a.start;
      const lostTime=Math.max(0,now-previous-MOTION_FRAME_MS);
      if(!reduced&&!a.forceRecovery&&!a.returning&&lostTime>0){
        a.start+=lostTime;
        a.end+=lostTime;
        if(a.arrivedAt!=null)a.arrivedAt+=lostTime;
      }
      a.motionClockAt=now;
      const elapsed=Math.max(0,now-a.start),remaining=a.held?Infinity:Math.max(0,a.end-now);
      const arrive=MOTION_ENTRY,leave=MOTION_ENTRY;
      const progress=clamp(Math.min(elapsed/arrive,remaining/leave),0,1);
      return {elapsed,remaining,arrive,leave,phase:progress<.34?0:progress<.78?1:2,weight:reduced?0:smooth(progress)*a.intensity};
    }
    motionTarget(a,now,time,mainTarget=12){
      if(!a.forceRecovery&&!a.arrivedAt&&a.id!=="double_tap"){
        // If an early render was late, finish the entrance first. Do not
        // let the hold/recovery clock outrun the last authored movement cel.
        if(time.elapsed>=MOTION_ENTRY){
          a.end=Math.max(a.end,now+MOTION_ENTRY+200);
          return 12;
        }
        return 12*clamp(time.elapsed/MOTION_ENTRY,0,1);
      }
      if(!a.held&&(a.forceRecovery||time.remaining<=MOTION_ENTRY)){
        if(!a.returning){
          a.returning={start:now,index:a.motionIndex||0,duration:Math.max(120,(a.motionIndex||0)*MOTION_FRAME_MS)};
          a.end=Math.max(a.end,now+a.returning.duration);
        }
        const r=a.returning;return r.index*(1-clamp((now-r.start)/r.duration,0,1));
      }
      return time.elapsed<MOTION_ENTRY?12*clamp(time.elapsed/MOTION_ENTRY,0,1):mainTarget;
    }
    motionFrame(a,now,target,{roll=0,lift=0,reduced=false,prefix=this.bank,options={}}={}){
      const max=a.motion.count-1,terminal=a.motion.forward?max:0;
      if(reduced){a.motionIndex=Math.round(target);}
      else if(now-a.motionAt>=27){
        const next=clamp(Math.round(target),0,max),previous=a.motionIndex;
        // Never skip a painted cel even after a lost render callback. A late
        // frame catches up one step at a time, including the final return.
        if(a.motionAt===-Infinity)a.motionIndex=0;
        else if(next!==previous)a.motionIndex=previous+Math.sign(next-previous);
        if(a.motionAt===-Infinity||a.motionIndex!==previous)a.motionAt=now;
      }
      const i=a.motionIndex||0;
      if(i===12&&!a.arrivedAt)a.arrivedAt=now;
      if(!a.held&&now>=a.end&&i===terminal){
        if(a.finalShown)return this.finish(now,options);
        a.finalShown=true;
      }
      const phase=i>=12?2:i>=8?1:0,w=this.meta.width,h=this.meta.height;
      const clip=a.motion,frame={x:i%clip.columns*w,y:Math.floor(i/clip.columns)*h,id:a.id,phase:["prep","entry","peak"][phase],mouth:clip.mouths[i]};
      return {key:`${prefix}_${a.id}_${phase}`,image:clip.image,frame,w,h,offsetX:0,offsetY:0,flipX:false,reaction:true,player:this,roll,lift,motionIndex:i,motionCount:clip.count};
    }
    play(id, opts = {}, now = performance.now()) {
      if (!this.bitmap || this.destroyed || (!ids.includes(id)&&!(id==="staff_slam"&&this.character==="demon_queen"&&this.motionMeta?.clips.staff_slam))) return false;
      const seconds = clamp(Number(opts.duration) || duration[id], this.motionMeta?1.45:.9, 6);
      const intensity=clamp(Number(opts.intensity) || 1,.1,1);
      if(opts.restart)this.pending=null;
      // Consecutive conversation cues of the same kind extend the pose instead
      // of restarting at idle and flickering during a sentence.
      if (this.active?.id===id && this.active.end-now>520 && !opts.restart) {
        this.pending=null;
        this.active.end=Math.max(this.active.end,now+seconds*1000);
        this.active.intensity=intensity;this.active.listening=false;
        this.active.action=opts.action||this.active.action;return true;
      }
      if(this.active&&this.active.id!==id&&this.active.end>now+100&&!opts.restart){
        // A new conversational cue can arrive before the previous sentence's
        // reaction has settled. Recover the old drawing first, then begin the
        // new pose. Only the latest pending cue is retained.
        this.queueRecovery(id,opts,seconds,now);
        return true;
      }
      this.pending=null;
      this.active = { id, start: now, end: now + seconds * 1000, duration: seconds * 1000,
        intensity, action:opts.action, grounded:!!opts.grounded, listening: false };
      this.attachMotion(this.active,now);
      return true;
    }
    get endAt(){return this.pending?.end||this.active?.end||0;}
    listen(now = performance.now()) {
      this.listeningUntil = now + 1250;
      if(this.pending)return;
      if (this.active && this.active.end > now && !this.active.listening) return;
      if (this.active?.listening && this.active.end > now) {
        if(this.active.releasing)return;
        // Extend the attentive hold, not the preparation pose.
        this.active.end = Math.max(this.active.end, now + 1350);
        return;
      }
      if (now - this.lastListen < 850 || !this.play("listen", {duration: 2.3, intensity: .65}, now)) return;
      this.active.listening = true;
      this.lastListen = now;
    }
    resolve(now, { speaking = false, reduced = false } = {}) {
      const a = this.active;
      if (!a || !this.bitmap) return null;
      if(a.loadingMotion)return null;
      if (a.listening && speaking) {
        // Release the listening posture in one short recovery, not an abrupt
        // jump to a second face when the assistant starts to reply.
        if (!a.releasing) { a.releasing=true;if(a.motion){a.forceRecovery=true;a.end=now+Math.max(180,a.motionIndex*MOTION_FRAME_MS);}else a.end=Math.min(a.end,now+280); }
      }
      if(a.motion){
        if(a.motion.forward){
          const p=clamp((now-a.start)/a.duration,0,1),beats=[[0,0],[.20,4],[.32,4],[.49,8],[.62,8],[.79,12],[1,16]];
          const j=Math.max(1,beats.findIndex(b=>b[0]>=p)),before=beats[j-1],after=beats[j];
          const target=a.forceRecovery||now>=a.end?16:before[1]+(after[1]-before[1])*(p-before[0])/(after[0]-before[0]);
          return this.motionFrame(a,now,reduced?(now>=a.end?16:8):target,{reduced,options:{speaking,reduced}});
        }
        const time=this.motionTime(a,now,reduced),{roll,lift}=reactionMotion(this.character,a,time,reduced);
        let main=12;const hold=Math.max(0,a.arrivedAt?now-a.arrivedAt:0),red=this.character==="gothic_red",queen=this.character==="demon_queen";
        if(a.id==="signature"&&(red||queen)){
          const p=(hold%(queen?1050:900))/(queen?1050:900);
          main=12-8*(p<.45?smooth(p/.45):p<.68?1:1-smooth((p-.68)/.32));
        }else if(a.id==="laugh"&&red){
          main=12-4*(.5-.5*Math.cos(hold/600*Math.PI*2));
        }else if(a.id==="greeting"&&!queen){
          main=greetingHoldTarget(hold);
        }
        if(reduced&&a.id==="signature"&&(red||queen))main=4;
        const target=reduced?(now>=a.end?0:main):this.motionTarget(a,now,time,main);
        return this.motionFrame(a,now,target,{roll,lift,reduced,options:{speaking,reduced}});
      }
      if (now >= a.end) {
        return this.finish(now,{speaking,reduced});
      }
      const time=timeline(a,now,{reduced,fast:a.id==="surprised",entry:a.id==="surprised"?320:470,recovery:a.recovery||(a.releasing?280:520)});
      if(!time)return null;
      const {phase,roll,lift}=reactionMotion(this.character,a,time,reduced);
      const index = ids.indexOf(a.id) + phase * 9;
      const frame = this.meta.frames[index];
      return { key: `reaction_${a.id}_${phase}`, image: this.bitmap, frame,
        w: this.meta.width, h: this.meta.height, flipX: false, offsetX: 0, offsetY: 0,
        reaction: true, roll, lift };
    }
    draw(ctx, frame, width, height, openness) {
      const { image, w, h } = frame;
      const { x, y, mouth } = frame.frame;
      if(frame.atomic)ctx.globalCompositeOperation="copy";
      ctx.drawImage(image, x, y, w, h, -width / 2, -height, width, height);
      if(frame.atomic)ctx.globalCompositeOperation="source-over";
      // Only animate a locally registered, visible painted mouth. Never apply
      // the old idle mouth or eyebrow coordinates to these different drawings.
      // A hand over the lips, laughing with eyes closed, or an already open
      // startled mouth must not be warped into a large dark hole by speech.
      if (!mouth || openness < .08 || (frame.frame.id === "laugh" && this.character === "seraphina" && frame.frame.phase !== "prep")) return;
      const [mx, my, mw, mh] = mouth;
      const px = -width / 2 + mx / w * width, py = -height + my / h * height;
      const dw = mw / w * width, dh = mh / h * height;
      // Animate the painted lips of this very cel. Borrowing a mouth from a
      // different expression also changes the surrounding cheek and chin.
      const level = Math.round(clamp(openness,0,1) * 6);
      if (!level) return;
      const cache = this.plates ??= new Map();
      const key = `${frame.key}:${frame.motionIndex??"key"}:${level}`;
      let plate = cache.get(key);
      if (!plate) {
        plate = document.createElement("canvas"); plate.width = mw; plate.height = mh;
        const layer = plate.getContext("2d");
        const upper=Math.max(1,Math.floor(mh*.32));
        const lower=Math.max(1,Math.floor(mh*.28));
        const lips=mh-upper-lower;
        const extension=Math.min(lower-1,mh*.095*level/6);
        layer.drawImage(image,x+mx,y+my,mw,upper,0,0,mw,upper);
        layer.drawImage(image,x+mx,y+my+upper,mw,lips,0,upper,mw,lips+extension);
        layer.drawImage(image,x+mx,y+my+upper+lips,mw,lower,0,upper+lips+extension,mw,lower-extension);
        layer.globalCompositeOperation = "destination-in";
        for (const [dx,dy,n] of [[mw,0,mw],[0,mh,mh]]) {
          const g=layer.createLinearGradient(0,0,dx,dy);
          g.addColorStop(0,"transparent");g.addColorStop(Math.min(.2,3/n),"black");
          g.addColorStop(1-Math.min(.2,3/n),"black");g.addColorStop(1,"transparent");
          layer.fillStyle=g;layer.fillRect(0,0,mw,mh);
        }
        cache.set(key,plate);
        if(cache.size>384)cache.delete(cache.keys().next().value);
      }
      ctx.drawImage(plate, px, py, dw, dh);
    }
    cancel() { this.active = null; this.pending=null; this.listeningUntil = 0; }
    destroy() { this.destroyed = true; this.cancel(); this.bitmap?.close(); this.bitmap = null; this.plates?.clear();for(const clip of this.motionCache.values())clip.image.close();this.motionCache.clear();this.motionLoading.clear(); }
  }

  root.WAIFU_REACTIONS = { ids, labels, duration, cuePose, faceOnly, facialDuration, timeline, smooth, reactionMotion, greetingHoldTarget, ReactionPlayer };
})(globalThis);
