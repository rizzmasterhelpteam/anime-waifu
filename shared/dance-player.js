(function(root){
 'use strict';
 const canonical=k=>k==='demon_queen'?'demon_queen':(k==='gothic_red'||k==='crimson')?'gothic_red':'seraphina';
 const url=p=>chrome.runtime.getURL(p);
 async function resource(path,type){const r=await fetch(url(path),{signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Dance asset unavailable: '+path);return type==='json'?r.json():r.arrayBuffer();}
 const weight=(elapsed,duration)=>Math.max(0,Math.min(1,elapsed/.25,(duration-elapsed)/.25));
 const skeletalWeight=(elapsed,duration)=>{const u=Math.max(0,Math.min(1,elapsed/.6,(duration-elapsed)/.6));return u*u*(3-2*u);};
 const ease=(value)=>{const t=Math.max(0,Math.min(1,value));return t*t*(3-2*t);};
 // Eye midpoint and shoe baseline measured in the 640 × 840 mobile cels.
 // The legacy atlas uses the same stage proportions at half resolution.
 const seraphinaIdle={eyeX:308,eyeY:235,soleY:816};
 const seraphinaDanceEnds=[{eyeX:314,eyeY:213,soleY:821},{eyeX:305,eyeY:214,soleY:821}];
 // The Android room recreates its animator when the user leaves and comes
 // back. Keep each character's shuffle order for the life of that WebView.
 const danceShuffles = {
  seraphina: { variants: null, base: null, remaining: [], lastVariant: null },
  gothic_red: { variants: null, base: null, remaining: [], lastVariant: null },
 };
 class SpriteDance {
  constructor(){this.prefetch=null;this.pages=new Map();this.pending=new Map();this.generation=0;this.meta=null;this.model=null;this.variant='';this.shuffleId='';this.wanted=new Set([0,1]);this.cel=null;this.celIndex=-1;this.presentation=null;}
  advanceVariant(){
   const order = danceShuffles[this.model];
   const active = this.shuffleId || this.variant;
   if (!order || !active || !order.remaining.includes(active)) return;
   order.lastVariant = active;
   order.remaining = order.remaining.filter(id => id !== active);
  }
  async prepare(key, shuffle = false){
   key = canonical(key);
   if (key === 'demon_queen') throw Error('Riha refuses to dance.');
   const order = danceShuffles[key];
   if (!order || !shuffle) return this.prepareClip(key);

   const generation = this.generation;
   if (!order.variants) {
    const data = await resource(`assets/animations/${key}/variants.json`, 'json').catch(() => []);
    if (this.generation !== generation) throw Error('Dance cancelled');
    const valid = id => typeof id === 'string' && /^[0-9a-f]{8}$/.test(id);
    if (Array.isArray(data)) {
     order.base = null;
     order.variants = [...new Set(data)].filter(valid);
    } else if (data && Array.isArray(data.variants)) {
     order.base = valid(data.base) ? data.base : null;
     const list = order.base ? [order.base, ...data.variants] : data.variants;
     order.variants = [...new Set(list)].filter(valid);
    } else {
     order.base = null;
     order.variants = [];
    }
   }
   if (!order.remaining.length) {
    order.remaining = order.variants.slice();
    for (let i = order.remaining.length - 1; i > 0; i--) {
     const j = Math.floor(Math.random() * (i + 1));
     [order.remaining[i], order.remaining[j]] = [order.remaining[j], order.remaining[i]];
    }
    const last = order.remaining.indexOf(order.lastVariant);
    if (last >= 0) order.remaining.push(...order.remaining.splice(last, 1));
   }

   for (const id of order.remaining) {
    const isBase = order.base && id === order.base;
    const loading = this.prepareClip(key, isBase ? '' : id, id);
    const attempt = this.generation;
    try {
     return await loading;
    } catch (error) {
     if (this.generation !== attempt) throw error;
    }
   }
   return this.prepareClip(key);
  }

  async prepareClip(key, variant = '', shuffleId = ''){
   if(this.model!==key||this.variant!==variant||!this.meta||this.video){
    this.release();
    const generation=this.generation;
    this.model=key;
    this.variant=variant;
    this.shuffleId=shuffleId||variant;
    const directory = variant ? key + '/' + variant : key;
    const manifest=await resource(`assets/animations/${directory}/dance.json`,'json');
    if(generation!==this.generation)throw Error('Dance cancelled');
    const {width,height,fps,frameCount,duration,columns,framesPerPage,pages}=manifest;
    const standardSize=(width===320&&height===420)||(width===640&&height===840)||
     (key==='seraphina'&&variant&&width===720&&height===840);
    const validRate=fps===24&&Number.isInteger(frameCount)&&frameCount>0&&
     Number.isFinite(duration)&&Math.abs(frameCount/fps-duration)<=.001;
    const validAtlas=Number.isInteger(columns)&&columns>0&&Number.isInteger(framesPerPage)&&framesPerPage>0&&
     columns*width<=4096&&Math.ceil(framesPerPage/columns)*height<=4096&&
     columns*Math.ceil(framesPerPage/columns)*width*height<=320*420*24&&
     Array.isArray(pages)&&pages.length===Math.ceil(frameCount/framesPerPage);
    if(!standardSize||!validRate||!validAtlas ||
       (variant && (manifest.id !== variant || manifest.registeredToIdle !== true ||
        pages.some(page => !page.startsWith(`assets/animations/${directory}/`))))) {
     throw Error('Invalid dance manifest');
    }
    if(manifest.video){
     if(manifest.video!==`assets/animations/${directory}/dance.bin`)throw Error('Invalid dance video');
     const data=await resource(manifest.video);
     if(generation!==this.generation)throw Error('Dance cancelled');
     this.video=new root.MobileDanceVideo(manifest,data);
    }
    this.meta=manifest;
   }
   this.wanted=new Set([0,1]);
   for(const [id,bitmap]of this.pages)if(!this.wanted.has(id)){bitmap.close();this.pages.delete(id);}
   const generation=this.generation;
   const loaded=await Promise.all([this.page(0),this.page(1)]);
   if(generation!==this.generation||!loaded[0]||(this.meta.pages.length>1&&!loaded[1]))throw Error('Dance cancelled or unavailable');
   this.cel=null;this.celIndex=-1;this.presentation=null;
   return this.meta.duration;
  }
  // Fetch one compressed page ahead of the decoder. Only the current
  // and following pages ever need to be expanded to full-size bitmaps.
  prefetchPage(index){
   const path=this.meta?.pages[index];
   if(this.video||!path||this.prefetch?.index===index||this.pending.has(index)||this.pages.has(index))return;
   this.prefetch={index,bytes:resource(path).catch(()=>null)};
  }
  page(index){
   if(!this.meta?.pages[index])return Promise.resolve(null);
   if(this.pages.has(index))return Promise.resolve(this.pages.get(index));
   if(this.pending.has(index))return this.pending.get(index);
   const generation=this.generation,path=this.meta.pages[index];
   const cached=this.prefetch?.index===index?this.prefetch.bytes:null;
   if(cached)this.prefetch=null;
   const promise=(async()=>{
    const buffer=this.video?null:(cached&&await cached)||await resource(path);
    if(generation!==this.generation||!this.wanted.has(index))return null;
    const bitmap=this.video?await this.video.page(index):await createImageBitmap(new Blob([buffer],{type:'image/webp'}));
    if(generation!==this.generation||!this.wanted.has(index)){bitmap.close();return null;}
    this.pages.set(index,bitmap);
    return bitmap;
   })().finally(()=>{if(generation===this.generation)this.pending.delete(index);});
   this.pending.set(index,promise);return promise;
  }
  draw(ctx,behavior,now,x,y,w,h,beforeDraw,opaque=false,idle=null){
   const m=this.meta;if(!m)return false;
   const alignedDance=opaque&&idle&&(this.model==='seraphina'||this.model==='gothic_red');
   let elapsed=(now-behavior.start)/1000;
   if(alignedDance&&Number.isFinite(behavior.until)){
    // Start from the first actual paint and leave time to present exact idle
    // at the end, even when a WebView repaint comes one or two cels late.
    if(this.celIndex<0)this.handoffStart=now;
    elapsed=(now-this.handoffStart)*m.duration/Math.max(1,behavior.until-this.handoffStart-50);
   }
   const index=Math.min(m.frameCount-1,Math.max(0,Math.floor(elapsed*m.fps))),page=Math.floor(index/m.framesPerPage),slot=index%m.framesPerPage;
   const atomic=opaque&&ctx.canvas&&typeof document!=='undefined';
   const retained=atomic&&this.cel&&this.celIndex===index;
   if(!retained){
    if(!this.wanted.has(page)||!this.wanted.has(page+1)){
     this.wanted=new Set([page,page+1]);
     for(const [id,bitmap]of this.pages)if(!this.wanted.has(id)){bitmap.close();this.pages.delete(id);}
    }
    if(!this.pages.has(page+1)&&!this.pending.has(page+1))this.page(page+1).catch(()=>{});
    if(atomic)this.prefetchPage(page+2);
   }
   const bitmap=this.pages.get(page);
   if(atomic){
    // Decode into a tiny independent cel before touching the display canvas.
    // The WebView compositor never observes an empty backing store, and the
    // published cel stays alive even when its larger atlas page is released.
    if(bitmap&&this.celIndex!==index){
     if(!this.cel){this.cel=document.createElement('canvas');this.cel.width=m.width;this.cel.height=m.height;}
     const layer=this.cel.getContext('2d');
     const edge=Math.min(index,m.frameCount-1-index);
     layer.globalCompositeOperation='copy';
     const sourceX=slot%m.columns*m.width,sourceY=Math.floor(slot/m.columns)*m.height;
     if(alignedDance && !m.registeredToIdle){
      const end=seraphinaDanceEnds[Number(index>=m.frameCount/2)];
      const alignment=1-ease(edge/(.75*m.fps));
      const scaleX=1.11;
      const fitHeight=(seraphinaIdle.soleY-seraphinaIdle.eyeY)/(end.soleY-end.eyeY);
      const scaleY=.99+(fitHeight-.99)*alignment;
      const eyeOffset=seraphinaIdle.eyeX-(320+(end.eyeX-320)*scaleX);
      const left=(m.width-m.width*scaleX)/2+eyeOffset*alignment*m.width/640;
      const top=(seraphinaIdle.soleY-end.soleY*scaleY)*m.height/840;
      const mix=ease(edge/4);
      layer.save();
      if(mix>0){
       layer.globalAlpha=mix;
       layer.drawImage(bitmap,sourceX,sourceY,m.width,m.height,left,top,m.width*scaleX,m.height*scaleY);
      }
      if(mix<1){
       const idleWidth=m.height*460/600;
       // Add premultiplied layers only when there's a dance frame to blend.
       if(mix>0)layer.globalCompositeOperation='lighter';
       layer.globalAlpha=1-mix;
       layer.drawImage(idle,(m.width-idleWidth)/2,0,idleWidth,m.height);
      }
      layer.restore();
     }else if(alignedDance && m.exactIdleEndpoints !== false && (index===0 || index===m.frameCount-1)){
      const idleWidth = m.height * 460 / 600;
      layer.drawImage(idle, (m.width - idleWidth) / 2, 0, idleWidth, m.height);
     }else{
      layer.drawImage(bitmap,sourceX,sourceY,m.width,m.height,0,0,m.width,m.height);
     }
     this.celIndex=index;
     if ((this.shuffleId || this.variant) && index === m.frameCount - 1) {
      this.advanceVariant();
     }
     // The final cel has independent storage. Reuse its atlas slot now
     // instead of waiting until the first paint of the next page.
     if(slot===m.framesPerPage-1 && m.pages[page+2]){
      this.wanted=new Set([page+1,page+2]);
      bitmap.close();
      this.pages.delete(page);
      this.page(page+2).catch(()=>{});
     }
    }
    if(!bitmap&&!retained)this.page(page).catch(()=>{});
    if(!this.cel)return false;
    const signature=[this.celIndex,ctx.canvas.width,ctx.canvas.height,x,y,w,h].join(':');
    if(this.presentation?.ctx!==ctx||this.presentation.signature!==signature){
     // Atomic replacement, including transparent pixels. No clearRect on the
     // visible surface and no redundant upload of the same 24 fps image.
     beforeDraw?.();
     ctx.save();ctx.globalAlpha=1;ctx.globalCompositeOperation='copy';
     ctx.drawImage(this.cel,0,0,m.width,m.height,x,y,w,h);ctx.restore();
     this.presentation={ctx,signature};
    }
    return Boolean(bitmap||retained);
   }
   if(!bitmap){this.page(page).catch(()=>{});return false;}
   // The canvas may have been cleared by resize or another pose since the
   // preceding call. Always repaint a ready cel, even at the same frame index.
   beforeDraw?.();
   ctx.save();ctx.globalAlpha=opaque?1:weight(elapsed,m.duration);ctx.drawImage(bitmap,slot%m.columns*m.width,Math.floor(slot/m.columns)*m.height,m.width,m.height,x,y,w,h);ctx.restore();return true;
  }
  invalidatePresentation(){this.presentation=null;}
  release(){this.generation++;this.video?.close();this.video=null;this.prefetch=null;for(const bitmap of this.pages.values())bitmap.close();this.pages.clear();this.pending.clear();this.meta=null;this.model=null;this.variant='';this.shuffleId='';this.wanted=new Set([0,1]);this.cel=null;this.celIndex=-1;this.presentation=null;}
 }
 class SkeletonDance {
  constructor(){this.model=null;this.scene=null;this.generation=0;}
  async prepare(key){
   key=canonical(key);if(this.model===key&&this.scene){this.action.reset().play();return this.duration;}
   this.release();const generation=this.generation,V=root.WAIFU_VRM_VENDOR,T=V.THREE;
   const buffer=await resource('assets/animations/'+key+'/dance-natural.glb');
   const gltf=await new Promise((resolve,reject)=>new V.GLTFLoader().parse(buffer,'',resolve,reject));
   if(generation!==this.generation)throw Error('Dance cancelled');
   if(!gltf.animations[0])throw Error('Missing dance tracks');
   this.model=key;this.scene=gltf.scene;this.mixer=new T.AnimationMixer(this.scene);this.action=this.mixer.clipAction(gltf.animations[0]);this.action.setLoop(T.LoopOnce,1);this.action.clampWhenFinished=true;this.action.play();this.duration=gltf.animations[0].duration;
   this.euler=new T.Euler();this.beforeQ=new T.Quaternion();this.targetQ=new T.Quaternion();this.targets=new Map();this.scene.traverse(n=>{if(n.name)this.targets.set(n.name,n);});
   this.faceCues=gltf.parser?.json?.extras?.faceCues||null;
   return this.duration;
  }
  apply(animator,behavior,now){
   if(!this.scene)return;
   const elapsed=Math.max(0,(now-behavior.start)/1000),blend=skeletalWeight(elapsed,this.duration);
   this.mixer.setTime(Math.min(this.duration,elapsed));
   const motionRoot=this.targets.get('root');
   if(motionRoot&&animator.pivotGroup){
    animator._danceRootBase??=animator.pivotGroup.position.clone();
    animator.pivotGroup.position.copy(animator._danceRootBase).addScaledVector(motionRoot.position,(animator.legLength||1)*blend);
    this.euler.setFromQuaternion(motionRoot.quaternion,'XYZ');animator.pivotGroup.rotation.y+=this.euler.y*blend;
   }
   if(this.boundAnimator!==animator){
    this.boundAnimator=animator;this.bindings=[];
    for(const [key,node]of this.targets){const record=animator.boneMap.get(key);if(record)this.bindings.push({key,node,record});}
   }
   for(const {key,node,record}of this.bindings){
    if(record.isNormalizedVrm){
     node.quaternion.normalize();
     this.targetQ.copy(record.restLocalQ).multiply(node.quaternion);
     record.node.quaternion.slerp(this.targetQ,blend);
     if(key==='hips')record.node.position.lerp(record.restLocalPos,blend);
     continue;
    }
    this.beforeQ.copy(record.node.quaternion);this.euler.setFromQuaternion(node.quaternion,'XYZ');
    animator._setBoneWorldEuler(key,this.euler.x,this.euler.y,this.euler.z);
    this.targetQ.copy(record.node.quaternion);
    record.node.quaternion.slerpQuaternions(this.beforeQ,this.targetQ,blend);
   }
  }
  applyFace(animator,behavior,now){
   if(!this.faceCues?.length)return;
   const elapsed=Math.max(0,(now-behavior.start)/1000),frame=Math.min(this.faceCues.length-1,elapsed*24),a=Math.floor(frame),b=Math.min(this.faceCues.length-1,a+1),u=frame-a,blend=skeletalWeight(elapsed,this.duration);
   const left=Math.max(0,Math.min(1,(this.faceCues[a][0]*(1-u)+this.faceCues[b][0]*u)*blend));
   const right=Math.max(0,Math.min(1,(this.faceCues[a][1]*(1-u)+this.faceCues[b][1]*u)*blend));
   if(Math.abs(left-right)<0.02){
    animator._applyExpression('blink',Math.max(left,right));
    animator._applyExpression('blinkLeft',0);
    animator._applyExpression('blinkRight',0);
   }else{
    animator._applyExpression('blink',0);
    animator._applyExpression('blinkLeft',left);
    animator._applyExpression('blinkRight',right);
   }
  }
  release(){this.generation++;this.mixer?.stopAllAction();if(this.scene)this.mixer?.uncacheRoot(this.scene);this.scene=null;this.model=null;this.faceCues=null;this.boundAnimator=null;this.bindings=null;this.targets?.clear();}
 }
 root.WAIFU_DANCE={SpriteDance,SkeletonDance,weight};
})(globalThis);
