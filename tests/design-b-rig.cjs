const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..');
for(const file of ['vendor/vrm-bundle.js','shared/defaults.js','shared/dance-player.js','content/secondary-motion.js','content/authored-motion.js','content/vrm-animator.js'])vm.runInThisContext(fs.readFileSync(path.join(root,file),'utf8'));
const {THREE:T,createVrmGltfLoader}=WAIFU_VRM_VENDOR;
global.chrome={runtime:{getURL:p=>p}};
global.fetch=async p=>new Response(fs.readFileSync(path.join(root,p)));
global.self=global;
function doc(file){const raw=fs.readFileSync(file);return {raw,json:JSON.parse(raw.subarray(20,20+raw.readUInt32LE(12)))};}
function rest(g){const parents=new Map();g.nodes.forEach((n,i)=>(n.children||[]).forEach(c=>parents.set(c,i)));const cache=new Map();
 function world(i){if(!cache.has(i)){const n=g.nodes[i];const m=n.matrix?new T.Matrix4().fromArray(n.matrix):new T.Matrix4().compose(new T.Vector3(...(n.translation||[0,0,0])),new T.Quaternion(...(n.rotation||[0,0,0,1])),new T.Vector3(...(n.scale||[1,1,1])));cache.set(i,parents.has(i)?world(parents.get(i)).clone().multiply(m):m);}return cache.get(i);}
 return Object.fromEntries(Object.entries(g.extensions.VRMC_vrm.humanoid.humanBones).map(([key,b])=>[key,new T.Vector3().setFromMatrixPosition(world(b.node))]));
}
WaifuVrmAnimator.prototype._initThree=function(){this.scene=new T.Scene();this.pivotGroup=new T.Group();this.scene.add(this.pivotGroup);this.camera=new T.PerspectiveCamera(30,460/600,.01,20);this.renderer={render(){}};this._tmpEuler=new T.Euler();this._tmpDeltaQ=new T.Quaternion();this._tmpConjQ=new T.Quaternion();};
WaifuVrmAnimator.prototype.resize=function(h){this.displayHeight=h;};
(async()=>{
 const file=process.argv[2]||path.join(root,'assets/models/companion_alt.vrm');const {raw,json:g}=doc(file);
 const design=g.asset.extras.crimsonDesignB;
 assert(design,'Expected Crimson design metadata');
 assert(raw.length<=(design.version===2?8_000_000:20*1024*1024));
 assert(g.meshes.reduce((sum,mesh)=>sum+mesh.primitives.length,0)<=20);
 const triangles=g.meshes.reduce((sum,m)=>sum+m.primitives.reduce((n,p)=>n+g.accessors[p.indices].count/3,0),0);assert(triangles<=80000);
 const skin=g.materials.filter(material=>/(Face|Body)_00_SKIN/.test(material.name));
 assert.equal(skin.length,2);
 for(const material of skin){
  assert.equal(material.extensions?.VRMC_materials_mtoon?.shadingToonyFactor,.35,'Expected soft toon skin shading');
  assert.notEqual(material.alphaMode,'BLEND','Skin must depth-test without blended transparency');
 }
 for(const material of g.materials.filter(material=>material.name.startsWith('DesignB_'))){
  assert.equal(material.alphaMode??'OPAQUE','OPAQUE','Wardrobe and accessories must be opaque');
 }
 const reference=JSON.parse(fs.readFileSync(path.join(root,'design/crimson-design-b/rig-reference.json'),'utf8'));
 const prior=Object.fromEntries(Object.entries(reference.humanoidRestPositions).map(([key,p])=>[key,new T.Vector3(...p)])),next=rest(g);
 const authoredPath='assets/animations/gothic_red/authored-actions.glb';
 const motionFile=process.argv[3]||path.join(root,authoredPath);
 const crypto=require('node:crypto');for(const [file,hash] of Object.entries(reference.protectedAssets)){
  if(file===authoredPath&&design.version===2)continue;
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'),hash,'Protected asset changed: '+file);
 }
 if(design.version===2){
  const motion=doc(motionFile).json;
  assert.equal(motion.extras.crimsonDetailedMotion,1);
  assert.equal(motion.extras.clips.dance.sourceClip,'2d-dance-gothic_red');
  assert.equal(motion.extras.clips.walk.airborneHeightLegLengths,0);
 }
 for(const key of Object.keys(prior))assert(prior[key].distanceTo(next[key])<.0001,'Rest joint changed: '+key);
 const controls=g.asset.extras.crimsonDesignB.expressions;assert.equal(controls.length,16);
 for(const name of controls){const expr=g.extensions.VRMC_vrm.expressions.custom['crimson_'+name];assert(expr,'Missing expression '+name);for(const bind of expr.morphTargetBinds){const mesh=g.meshes[g.nodes[bind.node].mesh];assert(mesh.extras.targetNames[bind.index]);}}
 assert.equal(g.extensions.VRMC_springBone.springs.length,25);assert(g.extensions.VRMC_springBone.springs.every(s=>s.colliderGroups.length));
 // Load the actual skinned mesh, VRM expression manager and native springs.
 // Only image decoding is replaced; topology, morphs and all rig transforms are real.
 const loader=createVrmGltfLoader();loader.register(()=>({name:'CPUTextureStub',loadTexture(){const texture=new T.DataTexture(new Uint8Array([255,255,255,255]),1,1);texture.needsUpdate=true;return Promise.resolve(texture);}}));
 const gltf=await loader.parseAsync(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),'');
 const a=new WaifuVrmAnimator({style:{}},{modelKey:'gothic_red',height:440});a._setupRigFromGltf(gltf,{source:'test',name:'Design B'});
 const {raw:motion}=doc(motionFile);
 a.authoredMotion=await WaifuAuthoredMotion.create(a,motion.buffer.slice(motion.byteOffset,motion.byteOffset+motion.byteLength));await a.authoredMotion.loadVoiceActions();
 a.nextBlinkAt=Infinity;a.blinkUntil=0;let clock=1000;a.lastFrameTime=clock;
 const signatures=new Set();
 for(const name of controls){a.setExpression(name,.85);clock+=1000/60;a.renderFrame(clock);assert.equal(a.vrm.expressionManager.getValue('crimson_'+name),.85);const influences=a.morphMeshes.flatMap(m=>m.morphTargetInfluences.map(v=>Math.round(v*1000)));signatures.add(influences.join(','));}
 assert(signatures.size>=15,'The emotion catalog must produce distinct actual facial morph states');
 a.setExpression('wink',1);clock+=1000/60;a.renderFrame(clock);assert.equal(a.vrm.expressionManager.getValue('blinkLeft'),1);assert.equal(a.vrm.expressionManager.getValue('blinkRight'),0);assert.equal(a.vrm.expressionManager.getValue('blink'),0);
 a.setExpression('shy',.85);a.blinkUntil=clock+75;a.renderFrame(clock);assert.equal(a.vrm.expressionManager.getValue('blink'),1);assert(Math.abs(a.vrm.expressionManager.getValue('crimson_shy'))<1e-6,'Blink must mask overlapping emotional eyelid closure');a.blinkUntil=0;
 a.cancelVoiceAction();a.playVoiceAction('pushup');a.voiceAction.start=clock;a.voiceAction.until=clock+7600;
 for(let i=0;i<455;i++){
  const level=i%60<30?.8:0;
  const previous=a.vrm.expressionManager.getValue('aa');
  clock+=1000/60;a.setMouthOpen(level);a.renderFrame(clock);
  assert.equal(a.authoredMotion.name,'pushup');
  const mouth=a.vrm.expressionManager.getValue('aa');
  if(a.detailedCrimson){
   assert(mouth>=Math.min(previous,level)&&mouth<=Math.max(previous,level),'Speech must ease toward its target without overshoot');
   if(i%60===0)assert(mouth>0&&mouth<level);
   if(i%60===29)assert(mouth>.78);
   if(i%60===59)assert.equal(mouth,0);
  }else assert.equal(mouth,level);
  for(const mesh of a.morphMeshes)assert(mesh.morphTargetInfluences.every(Number.isFinite));
 }
 a.cancelVoiceAction();a.setExpression('neutral',0);a.setMouthOpen(0);
 for(const action of ['walk','dance','garden','heart_pose','stretch','bow','ignore']){
  a.behavior=null;a.setWalking(false);a.cancelVoiceAction();
  if(action==='walk')a.setWalking(true,1,150);
  else if(['dance','garden'].includes(action))a.behavior={id:action,start:clock,until:clock+16000,crimson:true};
  else{a.playVoiceAction(action);a.voiceAction.start=clock;a.voiceAction.until=clock+6000;}
  for(let i=0;i<120;i++){clock+=1000/60;a.renderFrame(clock);for(const rec of a.boneMap.values())assert(rec.node.quaternion.toArray().every(Number.isFinite));}
 }
 const secondary=a.secondaryMotion;assert(secondary.bones.some(b=>b.group==='cloth'));assert(secondary.nativeRest.length>=25);
 secondary.setOptions(false,0,0);secondary.reset(true);for(const b of secondary.bones)assert(b.node.quaternion.angleTo(b.restQ)<1e-6);
 a._disposeCurrentModel();assert.equal(a.authoredMotion,null);
 console.log(JSON.stringify({passed:true,bytes:raw.length,triangles,restBones:Object.keys(next).length,distinctFaceStates:signatures.size,hairSprings:25,realSkinnedRig:true},null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
