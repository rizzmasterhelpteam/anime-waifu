const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..');
const scope={window:{devicePixelRatio:1},performance:{now:()=>0},cancelAnimationFrame(){},requestAnimationFrame:()=>1};
vm.createContext(scope);
for(const file of ['shared/defaults.js','content/animator.js'])vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),scope);
const keys=['walk_left','walk_pass_left','walk_contact_right','walk_pass_right'];
for(const model of ['seraphina','gothic_red','demon_queen'])for(const height of [180,480,1000])for(const direction of [-1,1]){
 let draws=[],scales=[];
 const states=[];
 const ctx={
  globalCompositeOperation:"source-over",clearRect(){},translate(){},rotate(){},beginPath(){},rect(){},clip(){},
  save(){states.push(this.globalCompositeOperation);},
  restore(){this.globalCompositeOperation=states.pop();},
  scale:(...args)=>scales.push(args),
  drawImage:(...args)=>draws.push({args,alpha:ctx.globalAlpha,operation:ctx.globalCompositeOperation})
 };
 const canvas={style:{transform:'perspective(560px) rotateY(8deg)'},getContext:()=>ctx};
 const animator=new scope.WaifuMeshAnimator(canvas,{modelKey:model,height});
 const chestLayer={canvas:{name:"garment"},clearRect(){},drawImage(){},fillRect(){},createLinearGradient:()=>({addColorStop(){}})};
 animator.chestLayer=chestLayer;
 const files=scope.WAIFU_SHARED.getSpriteFiles(model);
 for(const key of [...keys,'idle']){const png=fs.readFileSync(path.join(root,files[key]));animator.sprites.set(key,{key,width:png.readUInt32BE(16),height:png.readUInt32BE(20)});}
 animator.walkAmount=1;animator.setWalking(true,direction,height*.42);
 animator.targetLookX=1;animator.targetLookY=-1;animator.hoverTarget=1;animator.bounceStart=0;
 const seen=new Set();
 let peak=0,patchFrames=0;
 for(let frame=1;frame<=180;frame++){
  draws=[];scales=[];animator.renderFrame(frame*1000/60);
  const {args,alpha,operation}=draws[0];assert(keys.includes(args[0].key));seen.add(args[0].key);
  assert.equal(args.length,5,'Draw the complete original bitmap before garment motion');
  assert.equal(alpha,1);assert.equal(operation,"source-over");
  assert(Math.abs(args[3]/args[4]-460/600)<1e-10,'Preserve source aspect ratio');
  assert(draws.length<=2,'The second draw can only be the local garment patch');
  if(draws.length===2){
   const patch=draws[1];
   assert.equal(patch.args[0],chestLayer.canvas);
   assert.equal(patch.operation,"source-atop","Garment motion preserves the sprite alpha");
   assert(patch.args[7]<args[3]*.2,'Patch stays within the torso width');
   assert(patch.args[6]>=args[2]+args[4]*.44 && patch.args[6]+patch.args[8]<args[2]+args[4]*.65);
   patchFrames++;
  }
  peak=Math.max(peak,Math.abs(animator.chestOffset));
  assert.equal(scales.length,1);assert.equal(Math.abs(scales[0][0]),1);assert.equal(scales[0][1],1);
  assert.equal(canvas.style.transform,'','Walking must not tilt the sprite with CSS perspective');
 }
 assert.equal(seen.size,4,'The complete contact/pass cycle must still animate');
 assert(patchFrames>0,'Foot contacts must drive visible garment movement on all three characters');
 assert(peak>(model==='demon_queen'?2.8:4.2) && peak<=(model==='demon_queen'?6.5:9),
  'Foot contacts must produce a visible, bounded chest response at normal display sizes');
 const lastStride=draws[0].args[0].key;
 animator.setWalking(false);
 let reachedIdle=false;
 for(let frame=181;frame<=202;frame++){
  draws=[];
  animator.renderFrame(frame*1000/60);
  assert(draws.length<=2,'Stopping keeps the complete source frame with at most one local overlay');
  assert.equal(draws[0].args.length,5);
  assert.equal(draws[0].alpha,1);
  const key=draws[0].args[0].key;
  if(key==='idle')reachedIdle=true;
  assert.equal(key,reachedIdle?'idle':lastStride,'Hold the final step and switch to idle once');
 }
 assert.equal(reachedIdle,true);
 for(let frame=203;frame<=280;frame++)animator.renderFrame(frame*1000/60);
 assert.equal(animator.chestOffset,0,'The spring must settle after the last step');
 animator.setDragging(true);
 animator.renderFrame(281*1000/60);
 assert.equal(canvas.style.transform,'','A stationary model held by the pointer must stay flat');
 animator.setDragging(false);
 animator.renderFrame(282*1000/60);
 if(model!=='demon_queen'){
  const scale=Number(/scale\(([^)]+)\)/.exec(canvas.style.transform)?.[1]);
  assert(scale>1&&scale<1.01,'Release must ease the perspective effect back in');
 }
 animator.behavior={id:model==='demon_queen'?'staffStamp':'garden',start:4600,until:6500};
 animator.sprites.set('garden',animator.sprites.get('idle'));
 animator.setWalking(true,direction,height*.46);
 draws=[];
 animator.renderFrame(5000);
 assert(keys.includes(draws[0].args[0].key),'Walking must take priority over a lingering activity');
 animator.setPhysicsOptions(true,1,0);
 animator.chestTap=true;
 draws=[];
 animator.renderFrame(5017);
 assert.equal(draws.length,1,'Zero strength disables the garment overlay');
 assert.equal(animator.chestOffset,0);
 animator.sprites.delete(keys[1]);
 assert.equal(animator.canWalk(),false,'A stroll requires the complete walking cycle');
 animator.destroy();
}
console.log('2D walk and stop stability passed for all three characters in both directions at three sizes.');
