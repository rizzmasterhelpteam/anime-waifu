(function(root){
 'use strict';
 const T=root.WAIFU_VRM_VENDOR.THREE;
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 const damp=(v,target,rate,dt)=>v+(target-v)*(1-Math.exp(-rate*dt));
 const ease=v=>{v=clamp(v,0,1);return v*v*(3-2*v);};
 const buffers=new Map();
 const voiceBuffers=new Map();

 class WaifuAuthoredMotion {
  static fetchBuffer(model){
   model=(model==='gothic_red'||model==='crimson')?'gothic_red':'seraphina';
   if(!buffers.has(model))buffers.set(model,(async()=>{
    const response=await fetch(chrome.runtime.getURL('assets/animations/'+model+'/authored-actions.glb'),{signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error('Authored animation library failed to load');return response.arrayBuffer();
   })().catch(error=>{buffers.delete(model);throw error;}));
   return buffers.get(model);
  }
  static fetchVoiceBuffer(model){
   model=(model==='gothic_red'||model==='crimson')?'gothic_red':'seraphina';
   if(!voiceBuffers.has(model))voiceBuffers.set(model,(async()=>{
    const response=await fetch(chrome.runtime.getURL('assets/animations/'+model+'/voice-actions.glb'),{signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error('Voice animation library failed to load');return response.arrayBuffer();
   })().catch(error=>{voiceBuffers.delete(model);throw error;}));
   return voiceBuffers.get(model);
  }
  static async create(animator,buffer){
   const gltf=await new Promise((resolve,reject)=>new root.WAIFU_VRM_VENDOR.GLTFLoader().parse(buffer,'',resolve,reject));
   return new WaifuAuthoredMotion(animator,gltf);
  }
  async loadVoiceActions(){
   if(this.voiceActionsLoaded)return;
   if(this.voiceLoad)return this.voiceLoad;
   if(!this.a)return;
   const animator=this.a;
   this.voiceLoad=(async()=>{
    const buf=await WaifuAuthoredMotion.fetchVoiceBuffer(animator.modelKey);
    const gltf=await new Promise((resolve,reject)=>new root.WAIFU_VRM_VENDOR.GLTFLoader().parse(buf,'',resolve,reject));
    if(this.a!==animator)return;
    for(const clip of gltf.animations){
     if(!this.actions.has(clip.name)){
      this.actions.set(clip.name,this.mixer.clipAction(clip));
     }
    }
    for(const [name,meta]of Object.entries(gltf.parser.json.extras?.clips||{})){
     if(!this.metadata.clips[name])this.metadata.clips[name]=meta;
    }
    this.voiceActionsLoaded=true;
   })();
   try{await this.voiceLoad;}finally{this.voiceLoad=null;}
  }
  constructor(animator,gltf){
   this.a=animator;this.scene=gltf.scene;this.mixer=new T.AnimationMixer(this.scene);
   this.actions=new Map(gltf.animations.map(clip=>[clip.name,this.mixer.clipAction(clip)]));
   for(const key of ['idle','walk','dance','water','foldArms','consume','wave','celebrate','talk'])if(!this.actions.has(key))throw Error('Missing authored animation: '+key);
   this.voiceActionsLoaded=false;
   this.loadVoiceActions().catch(()=>{});
   this.metadata=gltf.parser.json.extras;this.targets=new Map();this.scene.traverse(node=>{if(node.name)this.targets.set(node.name,node);});
   if(!(this.metadata?.clips?.walk?.footTravelLegLengths>0))throw Error('Invalid authored gait metadata');
   this.bindings=[];
   for(const [key,record]of animator.boneMap){const target=this.targets.get(key);if(record.isNormalizedVrm&&target)this.bindings.push({key,record,target,from:record.node.quaternion.clone()});}
   this.base=animator.pivotGroup.position.clone();this.rootPosition=new T.Vector3();this.fromRoot=new T.Vector3();this.targetRoot=new T.Vector3();
   this.scratchQ=new T.Quaternion();this.gazeQ=new T.Quaternion();this.scratchEuler=new T.Euler();this.point=new T.Vector3();
   this.clipTime=0;this.age=0;this.name=null;this.token=null;this.blending=false;
   this.speechMouth=0;
   this.followRootX=0;this.followRootY=0;
   // Fit the prop to the authored curled grip, in normalized axes. The raw
   // rendered fingers supply its live position after VRM humanoid updates.
   const water=this.actions.get('water');water.play();this.mixer.setTime(water.getClip().duration*.58);
   const byNode=new Map(this.bindings.map(b=>[b.record.node,b]));
   const matrix=node=>{if(node===animator.pivotGroup)return new T.Matrix4();const b=byNode.get(node),q=b?b.record.restLocalQ.clone().multiply(b.target.quaternion):node.quaternion;
    const local=new T.Matrix4().compose(b?b.record.restLocalPos:node.position,q,node.scale);return node.parent?matrix(node.parent).multiply(local):local;};
   const handMatrix=matrix(animator.boneMap.get('rightHand').node),handQ=new T.Quaternion().setFromRotationMatrix(handMatrix);
   const canQ=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),.65);
   this.waterGripCorrection=handQ.invert().multiply(canQ);
   const grip=new T.Vector3(),keys=['rightMiddleIntermediate','rightMiddleDistal'];let count=0;
   for(const key of keys){const n=animator.boneMap.get(key)?.node;if(n){grip.add(new T.Vector3().setFromMatrixPosition(matrix(n)));count++;}}
   if(count)grip.multiplyScalar(1/count);else grip.setFromMatrixPosition(handMatrix);
   const scale=animator.modelHeight*.06,tip=new T.Vector3(-1.45,-.32,0).multiplyScalar(scale).applyQuaternion(canQ).add(grip);
   const velocity=new T.Vector3(-.87,.5,0).normalize().applyQuaternion(canQ).multiplyScalar(animator.modelHeight*.24),gravity=animator.modelHeight*3;
   const fall=(velocity.y+Math.sqrt(velocity.y*velocity.y+2*gravity*Math.max(0,tip.y-animator.modelHeight*.083)))/gravity;
   this.waterPotPosition=tip.addScaledVector(velocity,fall);this.waterPotPosition.y=animator.modelHeight*.005;
   water.stop();this.mixer.setTime(0);
  }
  walkSpeedPx(rate=1){
   const a=this.a,clip=this.metadata.clips.walk;
   return clip.footTravelLegLengths*a.legLength/a.modelHeight*(a.displayHeight*.85)/clip.duration*rate;
  }
  select(now){
   const a=this.a,b=a.behavior,active=a.microMotion&&b&&now<b.until,t=active?Math.max(0,(now-b.start)/1000):0;
   if(a.microMotion&&a.voiceAction&&now<a.voiceAction.until){
    const va=a.voiceAction,action=this.actions.get(va.name);
    if(action){
     const dur=action.getClip().duration,elapsed=Math.max(0,(now-va.start)/1000),maxDur=(va.repetitions||1)*dur;
     if(elapsed>=maxDur){a.voiceAction=null;}
     else{
      const time=va.repetitions>1?elapsed%dur:Math.min(elapsed,dur-.0001);
      return {name:va.name,token:'voice:'+va.name+':'+va.start,time,speed:va.speed||1};
     }
    }
   }
   if(!a.microMotion){const name={wave:'wave',think:'foldArms',tea:'consume',celebrate:'celebrate'}[a.currentPose]||'idle';return {name,token:'static:'+name,time:name==='idle'||name==='consume'?0:this.actions.get(name).getClip().duration*.3};}
   if(a.walkAmount>.09)return {name:'walk',token:'walk',speed:clamp(a.walkSpeed/this.walkSpeedPx(),.25,1.35)};
   if(active){
    const token=b.id+':'+b.start;
    if(b.id==='garden'){
     const garden=root.WAIFU_SHARED.gardenState(t);
     if(t<1)return {name:'idle',token:token+':soil'};
     if(t<8.05)return {name:'water',token:token+':water',time:garden.source*this.actions.get('water').getClip().duration};
     if(t<11.8)return {name:'idle',token:token+':grow'};
     return {name:'talk',token:token+':present'};
    }
    if(b.id==='dance'){
     const dur=this.actions.get('dance')?.getClip()?.duration||10.0;
     if(t>=dur)return {name:'idle',token:token+':done'};
     return {name:'dance',token,time:Math.min(t,dur),speed:1};
    }
    if(['pout','sidestep'].includes(b.id))return {name:'foldArms',token,speed:.85};
    if(b.id==='showPlant')return {name:'talk',token,speed:.85};
    if(b.id==='rest')return {name:'consume',token,time:this.sipTime(t)};
   }
   const name={idle:'idle',wave:'wave',think:'foldArms',tea:'consume',celebrate:'celebrate'}[a.currentPose]||'idle';
   return {name,token:name+':'+a.poseEnteredAt,speed:name==='wave'?.85:name==='celebrate'?(a.modelKey==='gothic_red'?.75:.65):1,time:name==='consume'?this.sipTime((now-a.poseEnteredAt)/1000):undefined};
  }
  sipTime(age){const phase=((age%8)+8)%8;return phase<4?0:(phase-4)/4*this.actions.get('consume').getClip().duration;}
  apply(selection,dt){
   const a=this.a,changed=selection.token!==this.token;
   if(changed){
    const first=this.name===null;
    for(const b of this.bindings)b.from.copy(b.record.node.quaternion);
    this.fromRoot.copy(a.pivotGroup.position).sub(this.base).multiplyScalar(1/a.legLength);
    this.action?.stop();this.action=this.actions.get(selection.name);
    const loop=this.metadata?.clips?.[selection.name]?.loop!==false;
    this.action.reset().setLoop(loop?T.LoopRepeat:T.LoopOnce,loop?Infinity:1).play();
    this.action.clampWhenFinished=true;
    this.name=selection.name;this.token=selection.token;this.clipTime=0;this.age=first?1:0;
   }
   this.age+=dt;this.clipTime+=dt*(selection.speed??1);
   const duration=this.action.getClip().duration;
   const loop=this.metadata?.clips?.[selection.name]?.loop!==false;
   this.phase=selection.time===undefined?(loop?this.clipTime%duration:Math.min(this.clipTime,duration-.00001)):clamp(selection.time,0,duration-.00001);
   this.mixer.setTime(this.phase);
   // A single whole-pose handoff; no per-joint lag, Euler reconstruction or
   // hinge enforcement is allowed to reshape the authored performance.
   const blend=a.microMotion?ease(this.age/.45):1;this.blending=blend<1;
   for(const {record,target,from}of this.bindings){
    this.scratchQ.copy(record.restLocalQ).multiply(target.quaternion).normalize();
    record.node.quaternion.slerpQuaternions(from,this.scratchQ,blend);record.node.position.copy(record.restLocalPos);
   }
   this.targetRoot.copy(this.targets.get('motionRoot').position);
   this.rootPosition.lerpVectors(this.fromRoot,this.targetRoot,blend);
   a.pivotGroup.position.copy(this.base).addScaledVector(this.rootPosition,a.legLength);
   // Only transitions need a floor safeguard. The final clips already include
   // a shoe-sole fit for each avatar and retain the source foot roll.
   if(this.blending||a.designBFootSoles){
    a.pivotGroup.updateWorldMatrix(true,true);let lowest=Infinity;
    for(const side of ['left','right']){
     const foot=a.boneMap.get(side+'Foot')?.node;if(!foot)continue;
     foot.getWorldQuaternion(this.scratchQ);
     for(const offset of (a.designBFootSoles||this.metadata.soleOffsets)[side]){
      this.point.fromArray(offset).multiplyScalar(a.legLength).applyQuaternion(this.scratchQ).add(foot.getWorldPosition(this.targetRoot));
      a.pivotGroup.parent.worldToLocal(this.point);lowest=Math.min(lowest,this.point.y);
     }
    }
    if(Number.isFinite(lowest)&&lowest<0)a.pivotGroup.position.y-=lowest;
   }
  }
  renderFrame(now){
   const a=this.a,dt=clamp((now-a.lastFrameTime)/1000,.001,.06);a.lastFrameTime=now;
   const t=(now-a.startTime)/1000;
   a.walkSpeed=damp(a.walkSpeed,a.microMotion?a.targetWalkSpeed:0,8,dt);
   a.walkAmount=damp(a.walkAmount,a.microMotion&&a.walkTarget?1:0,8,dt);
   if(!a.microMotion){a.walkAmount=0;a.walkSpeed=0;}
   a.lookX=damp(a.lookX,a.microMotion?a.targetLookX:0,6,dt);a.lookY=damp(a.lookY,a.microMotion?a.targetLookY:0,6,dt);
   a.eyeX=damp(a.eyeX,a.microMotion?a.targetEyeX:0,12,dt);a.eyeY=damp(a.eyeY,a.microMotion?a.targetEyeY:0,12,dt);
   a.hoverBoost=damp(a.hoverBoost,a.hoverTarget,8,dt);a.smoothDragLag=damp(a.smoothDragLag,a.dragVelX,9,dt);a.dragVelX*=Math.exp(-10*dt);a.dragVelY*=Math.exp(-10*dt);
   a.orbitYaw=damp(a.orbitYaw,a.targetOrbitYaw,14,dt);a.orbitPitch=damp(a.orbitPitch,a.targetOrbitPitch,14,dt);
   a.zoomLevel=damp(a.zoomLevel,a.targetZoomLevel,14,dt);a.zoomPanY=damp(a.zoomPanY,a.targetZoomPanY,12,dt);
   const active=a.microMotion&&a.behavior&&now<a.behavior.until;
   const away=active&&['pout','sidestep'].includes(a.behavior.id)?(a.modelKey==='gothic_red'?.32:.16):0;
   const heading=a.walkAmount>.09?a.walkDir*1.25:away;
   const turn=clamp(damp(a.walkYaw,heading,6,dt)-a.walkYaw,-1.7*dt,1.7*dt);
   a.walkYaw+=turn;
   a.pivotGroup.rotation.set(0,a.orbitYaw+a.walkYaw,0);
   const selection=this.select(now);
   this.floorFraming=damp(this.floorFraming||0,selection.name==='pushup'?1:0,5,dt);
   this.reachFraming=damp(this.reachFraming||0,selection.name==='stretch'?1:0,5,dt);
   const focus=a.modelHeight*((.50-.25*this.floorFraming+.06*this.reachFraming)*(1-clamp((a.zoomLevel-1)*1.15,0,1))+a.zoomPanY*clamp((a.zoomLevel-1)*1.15,0,1)),distance=a.baseCamDist*(1+.35*this.floorFraming+.18*this.reachFraming)/Math.max(1,a.zoomLevel);
   a.camera.position.set(0,focus+Math.sin(a.orbitPitch)*distance,Math.cos(a.orbitPitch)*distance);a.camera.lookAt(0,focus,0);
   a.walkPhase+=dt*(selection.name==='walk'?(selection.speed||1)*Math.PI*2/this.actions.get('walk').getClip().duration:0);
   this.apply(selection,dt);
   let followX=0,followY=0;
   if(a.detailedCrimson){
    if(a.microMotion&&!a.paused){
     followX=clamp((.65*(this.rootPosition.x-this.followRootX)+.18*turn)/dt,-1,1);
     followY=clamp(.22*(this.rootPosition.y-this.followRootY)/dt,-.6,.6);
    }
    this.followRootX=this.rootPosition.x;this.followRootY=this.rootPosition.y;
   }
   a.secondaryMotion?.update(dt,t,a.walkPhase,a.walkAmount,selection.name==='celebrate'?.15:0,
    a.dragVelX*60/a.displayHeight+followX,a.dragVelY*60/a.displayHeight+followY,a.microMotion&&!a.paused);
   // Keep eye/head response small enough that it cannot overwrite a gesture.
   const head=a.boneMap.get('head');
   if(head&&a.microMotion&&['idle','talk','foldArms'].includes(selection.name)){
    this.scratchEuler.set(a.lookY*.035,a.lookX*.08,0);this.gazeQ.setFromEuler(this.scratchEuler);head.node.quaternion.multiply(this.gazeQ);
   }
   if(a._lookAtTargetObj){
    const glance=a.detailedCrimson&&a.microMotion&&['idle','talk','dance'].includes(selection.name)
     ?.055*Math.sin(t*(selection.name==='dance'?1.2:.66)):0;
    a._lookAtTargetObj.position.set(a.eyeX*.45+glance,a.modelHeight*(selection.name==='water'||selection.name==='plant'?.35:.82)-a.eyeY*.2,2.2);
   }
   const tea=selection.name==='consume';
   for(const prop of a.teaPropNodes){prop.visible=tea;prop.scale.setScalar(tea?ease(this.age/.35):1);}
   let blink=0;
   if(a.microMotion){
    if(now>=a.nextBlinkAt&&a.blinkUntil<now){a.blinkUntil=now+150;a.nextBlinkAt=now+2600+Math.random()*2600;}
    if(now<a.blinkUntil)blink=Math.sin((a.blinkUntil-now)/150*Math.PI);
   }
   let leftWink=0,rightWink=0;
   if(selection.name==='dance'){
    const cues=this.metadata?.clips?.dance?.faceCues;
    if(cues?.length){
     const frame=Math.min(cues.length-1,this.phase*24),i=Math.floor(frame),j=Math.min(cues.length-1,i+1),u=frame-i;
     leftWink=cues[i][0]*(1-u)+cues[j][0]*u;
     rightWink=cues[i][1]*(1-u)+cues[j][1]*u;
    }
   }
   if(a.apiExpression==='wink'){
    leftWink=Math.max(leftWink,a.apiExpressionWeight||0.9);
   }
   const effLeft=clamp(Math.max(leftWink,blink),0,1);
   const effRight=clamp(Math.max(rightWink,blink),0,1);
   if(Math.abs(effLeft-effRight)<0.001){
    a._applyExpression('blink',effLeft);
    a._applyExpression('blinkLeft',0);
    a._applyExpression('blinkRight',0);
   }else{
    a._applyExpression('blink',0);
    a._applyExpression('blinkLeft',effLeft);
    a._applyExpression('blinkRight',effRight);
   }
   const expr=a.apiExpression,w=a.apiExpressionWeight||0;
   let mouth=a.mouthOpenWeight;
   if(a.detailedCrimson){
    this.speechMouth=damp(this.speechMouth,mouth,mouth>this.speechMouth?34:19,dt);
    if(!mouth&&this.speechMouth<.007)this.speechMouth=0;
    mouth=this.speechMouth;
   }
   if(a.designBExpressions){
    for(const name of ['happy','relaxed','angry','surprised'])a._applyExpression(name,0);
    for(const name of a.designBExpressions){
     // Mouth pose shapes stay modest while the independent speech viseme is active.
     const eyeMood=['shy','laugh','surprised','thinking','mad','ignore','embarrassed','proud'].includes(name);
     const blinkMask=eyeMood?1-Math.max(effLeft,effRight):1;
     let restingSmile=0;
     if(name==='smile'&&(!expr||expr==='neutral')){
      if(selection.name==='idle')restingSmile=a.detailedCrimson ? .28+.055*Math.sin(t*.75) : .42;
      else if(a.detailedCrimson&&selection.name==='dance')restingSmile=.17+.07*Math.sin(this.phase*2.1);
      else if(a.detailedCrimson&&selection.name==='talk')restingSmile=.24;
     }
     const mouthMask=1-(a.detailedCrimson ? .60 : .25)*mouth;
     a._applyExpression('crimson_'+name,Math.max(restingSmile,expr===name?w:0)*mouthMask*blinkMask);
    }
   }else{
   let happy=selection.name==='dance'?0:Math.max(['wave','celebrate','victory'].includes(selection.name)?.2:.035,['happy','smile'].includes(expr)?w:0);
   if(expr==='laugh')happy=Math.max(happy,0.95*w);
   if(expr==='proud')happy=Math.max(happy,0.65*w);
   if(expr==='blush'||expr==='embarrassed')happy=Math.max(happy,0.3*w);
   if(expr==='wink')happy=Math.max(happy,0.35*w);
   a._applyExpression('happy',happy);
   let relaxed=Math.max(tea?.12:0,selection.name==='dance'?0:(expr==='relaxed'?w:0));
   if(['shy','thinking','eye_roll'].includes(expr))relaxed=Math.max(relaxed,0.4*w);
   a._applyExpression('relaxed',relaxed);
   let angry=Math.max(away?.18:0,selection.name==='dance'?0:(['angry','mad'].includes(expr)?0.7*w:0));
   if(expr==='ignore')angry=Math.max(angry,0.35*w);
   a._applyExpression('angry',angry);
   a._applyExpression('surprised',expr==='surprised'?0.85*w:0);
   if(expr==='smirk'){a._applyExpression('Fcl_MTH_SkinFung_R',0.65*w);a._applyExpression('Fcl_BRW_Fun',0.35*w);}
   else{a._applyExpression('Fcl_MTH_SkinFung_R',0);}
   if(expr==='pout'){a._applyExpression('Fcl_MTH_Down',0.75*w);a._applyExpression('Fcl_MTH_Small',0.45*w);a._applyExpression('Fcl_BRW_Sorrow',0.45*w);}
   else if(expr==='confused'){a._applyExpression('Fcl_BRW_Sorrow',0.5*w);a._applyExpression('Fcl_BRW_Surprised',0.3*w);a._applyExpression('Fcl_MTH_Down',0.35*w);}
   else{a._applyExpression('Fcl_MTH_Down',0);a._applyExpression('Fcl_MTH_Small',0);a._applyExpression('Fcl_BRW_Sorrow',0);a._applyExpression('Fcl_BRW_Surprised',0);}
   if(expr&&!['happy','smile','relaxed','angry','mad','blink','wink','laugh','proud','blush','embarrassed','shy','thinking','eye_roll','ignore','surprised','smirk','pout','confused'].includes(expr))a._applyExpression(expr,w);
   }
   a._applyExpression('aa',mouth);
   // Humanoid animation, expressions and native spring bones update together.
   if(a.vrm){const count=Math.max(1,Math.ceil(dt*60));for(let i=0;i<count;i++)a.vrm.update(dt/count);}
   a.secondaryMotion?.apply();
   if(tea){
    // The source holds a small item. Keep the saucer level while following the
    // hand's authored path; tilt the cup slightly toward the mouth during a sip.
    a.pivotGroup.updateWorldMatrix(true,true);
    const sip=Math.sin(this.phase/this.action.getClip().duration*Math.PI);
    for(const prop of a.teaPropNodes){
     if(!prop.isGroup)continue;
     prop.parent.getWorldQuaternion(this.scratchQ).invert();a.pivotGroup.getWorldQuaternion(this.gazeQ);this.scratchQ.multiply(this.gazeQ);
     this.gazeQ.setFromEuler(this.scratchEuler.set(-.3*sip,0,0));prop.quaternion.copy(this.scratchQ).multiply(this.gazeQ);
    }
   }
   a._updateGarden3D(now);a.renderer.render(a.scene,a.camera);
  }
  dispose(){this.mixer.stopAllAction();this.mixer.uncacheRoot(this.scene);this.bindings.length=0;this.targets.clear();this.a=null;}
 }
 root.WaifuAuthoredMotion=WaifuAuthoredMotion;
})(globalThis);
