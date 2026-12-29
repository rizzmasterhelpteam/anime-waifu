(function(root){
  "use strict";
  const {ids,durationFor}=root.WAIFU_TOUCH;
  const {timeline,smooth,reactionMotion,greetingHoldTarget}=root.WAIFU_REACTIONS;
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  // A spoken jump uses the same take-off, flight and landing as a double tap.
  const jumpDuration=(character,seconds)=>character==="demon_queen"
    ? Math.max(.92,seconds) : clamp(seconds,durationFor(character,"double_tap"),2.1);
  // The shared painted-mouth renderer is inherited from the expression player.
  // The touch bank has its own keys, timeline and bitmap; existing voice cues
  // keep their original assets and animation behaviour.
  class TouchPosePlayer extends root.WAIFU_REACTIONS.ReactionPlayer {
    constructor(...args){super(...args);this.bank="touch";}
    preparePress(zone){
      // Use the existing tap/hold recognition window to decode the likely
      // drawing. The same promise is joined if the user releases early.
      const id=zone==="head"?"head_pat":zone==="hand"?"hand_tap":"tap";
      this.loadMotion(id);
      this.loadMotion("hold");
    }
    async prepare(){
      if(!this.loading)this.loading=(async()=>{
        const path=`assets/touch-poses/${this.character}`;
        const [meta,blob]=await Promise.all([
          fetch(this.url(`${path}.json`)).then(r=>{if(!r.ok)throw Error("Missing touch metadata");return r.json()}),
          fetch(this.url(`${path}.webp`)).then(r=>{if(!r.ok)throw Error("Missing touch atlas");return r.blob()}),
        ]);
        const bitmap=await createImageBitmap(blob);
        if(this.destroyed){bitmap.close();return false;}
        if(meta.character!==this.character||meta.frames.length!==27||bitmap.width!==meta.width*3||bitmap.height!==meta.height*9){bitmap.close();throw Error("Invalid touch atlas");}
        this.meta=meta;this.bitmap=bitmap;await this.prepareMotionBank();return true;
      })().catch(()=>{this.loading=null;return false;});
      return this.loading;
    }
    play(id,opts={},now=performance.now()){
      if(!this.bitmap||this.destroyed||!ids.includes(id)||id==="drag"||id==="release")return false;
      const duration=clamp(Number(opts.duration)||durationFor(this.character,id),this.motionMeta?1.45:.8,6)*1000;
      if(this.active?.motion&&!opts.restart){
        this.active.held=false;
        this.queueRecovery(id,opts,duration/1000,now);
        return true;
      }
      this.pending=null;
      this.active={id,start:now,end:now+duration,duration,intensity:clamp(Number(opts.intensity)||1,.1,1),direction:Math.sign(opts.direction||1),held:!!opts.held};
      this.attachMotion(this.active,now);
      return true;
    }
    resolve(now,{reduced=false}={}){
      const a=this.active;if(!a||!this.bitmap)return null;
      if(a.loadingMotion)return null;
      if(!a.motion&&!a.held&&now>=a.end)return this.finish(now,{reduced});
      const greeting=this.character==='seraphina'&&a.id==='tap';
      const time=a.motion?this.motionTime(a,now,reduced):timeline(a,now,{entry:greeting?470:400,recovery:greeting?520:440,fast:a.id==="double_tap",reduced});
      if(!time)return null;
      const {elapsed,remaining,arrive,leave,weight:ease}=time;
      let {phase}=time;
      if(reduced&&a.id==="double_tap"&&this.character!=="demon_queen")phase=1;
      // Physical action phases: a planted preparation and landing plus the
      // authored airborne drawing. The Queen recoils instead of jumping.
      let roll=0,lift=0,jumpTarget=null;
      const tempo=this.character==="gothic_red"?1.35:this.character==="demon_queen"?.72:1;
      if(!reduced){
        if(a.id==="double_tap"&&this.character!=="demon_queen"){
          // Take-off, an airborne pose at the apex, then the planted entry
          // pose for landing. Never freeze the tucked legs on the floor.
          const takeoff=a.motion?335:Math.min(280,a.duration*.23),flight=Math.min(this.character==="gothic_red"?640:560,a.duration*.46);
          const p=clamp((elapsed-takeoff)/flight,0,1);
          lift=4*p*(1-p)*(this.character==="gothic_red"?.070:.052)*a.intensity;
          if(p>0&&p<1)phase=p>.18&&p<.82?2:1;
          else if(p>=1)phase=remaining<leave*.44?0:1;
          if(a.motion && !a.forceRecovery)jumpTarget=elapsed<takeoff?8*clamp(elapsed/takeoff,0,1):8+4*Math.sin(Math.PI*p);
          roll=Math.sin(p*Math.PI*2)*.012*ease;
        }else if(a.id==="double_tap"){
          const recoil=Math.sin(Math.PI*smooth(Math.min(1,elapsed/600)));
          roll=.034*recoil*ease;
        }else if(a.id==="swipe")roll=a.direction*.025*ease;
        else if(a.id==="repeated_taps")roll=Math.sin(elapsed*.006*tempo)*.013*ease;
        else if(greeting)({phase,roll,lift}=reactionMotion(this.character,{...a,id:'greeting'},time,reduced));
        else if(a.id==="hand_tap"||a.id==="tap")roll=Math.sin(elapsed*.006*tempo)*.009*ease;
        else if(a.id==="head_pat")roll=-.012*ease+Math.sin(elapsed*.003*tempo)*.004*ease;
        else roll=Math.sin(elapsed*.003*tempo)*.005*ease;
      }
      if(a.motion){
        const waveHold=Math.max(0,now-(a.arrivedAt??now));
        const peak=greeting?greetingHoldTarget(waveHold):12;
        let target=reduced?(now>=a.end&&!a.held?0:a.id==="double_tap"&&this.character!=="demon_queen"?8:12):this.motionTarget(a,now,time,peak);
        if(jumpTarget!==null&&!a.returning)target=jumpTarget;
        // The airborne drawing follows the actual jump trajectory. A late
        // pose cannot keep its legs tucked after the floor contact.
        return this.motionFrame(a,now,target,{roll,lift,reduced,prefix:"touch",options:{reduced}});
      }
      const frame=this.meta.frames[ids.indexOf(a.id)+phase*9];
      return {key:`touch_${a.id}_${phase}`,image:this.bitmap,frame,w:this.meta.width,h:this.meta.height,flipX:false,offsetX:0,offsetY:0,reaction:true,player:this,roll,lift};
    }
    release(now=performance.now()){
      if(this.pending?.opts.held)this.pending.opts.held=false;
      if(this.active?.held){
        this.active.held=false;
        if(this.active.motion){this.active.forceRecovery=true;this.active.end=now+Math.max(180,(this.active.motionIndex||0)*1000/24);}
        else{this.active.end=now+420;this.active.duration=Math.max(700,now-this.active.start+420);}
      }
    }
  }
  root.WAIFU_TOUCH.TouchPosePlayer=TouchPosePlayer;
  root.WAIFU_TOUCH.jumpDuration=jumpDuration;
})(globalThis);
