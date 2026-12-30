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
  const duration = { listen: 2.3, laugh: 2.5, shy: 2.8, surprised: 1.8, confused: 2.6, upset: 2.8, thinking: 3.2, greeting: 2.7, signature: 2.6, staff_slam: 2.3, refuse_dance: 2.4 };
  const greetingHoldTarget=hold=>12-4*(.5-.5*Math.cos(hold/740*Math.PI*2));
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const smooth = n => { n=clamp(n,0,1);return n*n*(3-2*n); };
  const faceOnly = ["neutral", "smile", "smirk", "wink", "eye_roll", "proud"];
  const facialDuration = (id,seconds) => Math.min(seconds || 2.5, id==="wink"?.30:id==="eye_roll"?1.15:6);
  const MOTION_FRAME_MS=1000/24;
  const MOTION_ENTRY=12*MOTION_FRAME_MS;

  // Registration of the matching expression artwork against each idle head.
  // Entries are [atlas offset x, y, scale] keyed by frame index in the reaction atlas.
  const faceRegistration = {
    seraphina: {
      0:[6,-4,.73], 1:[13,4,.69], 2:[14,8,.68], 3:[14,3,.69],
      4:[15,1,.68], 5:[7,-5,.73], 7:[11,1,.70], 8:[13,5,.69],
    },
    gothic_red: {
      0:[9,8,.69], 1:[9,8,.69], 2:[10,7,.69], 3:[11,6,.68],
      4:[11,4,.69], 5:[13,6,.69], 7:[8,3,.70], 8:[6,9,.69],
    },
    demon_queen: {
      0:[80,6,.72], 1:[64,6,.74], 2:[70,4,.74], 3:[66,-3,.73],
      5:[90,3,.75], 7:[83,5,.73], 9:[80,6,.72], 18:[82,6,.72],
    },
  };
  function faceDrawing(character, cue) {
    const queen=character==="demon_queen";
    if (queen) {
      if (cue==="concern" || cue==="thinking" || cue==="confused") return 9;
      if (cue==="mad" || cue==="pout" || cue==="upset") return 5;
      if (cue==="proud" || cue==="smirk" || cue==="smile") return -1;
      if (cue==="laugh") return 1;
      return ids.indexOf(expressionMap[cue]);
    }
    if (cue==="concern" || cue==="pout") return 5;
    if (cue==="mad") return character==="gothic_red" ? 8 : 5;
    if (cue==="proud") return character==="gothic_red" ? 7 : 8;
    if (cue==="smirk") return 0;
    if (cue==="smile" || cue==="laugh") return -1;
    if (cue==="thinking") return character==="gothic_red" ? 0 : 4;
    return ids.indexOf(expressionMap[cue]);
  }

  // Riha's staff sequence uses a wider atlas. The head dips on impact,
  // then rises again. These are lip centers in the 495 x 450 cels.
  const staffLips=[[240,195],[239,197],[248,191],[251,192],[252,192],[252,204],
    [241,216],[244,226],[249,237],[248,227],[249,208],[244,200],[242,195],
    [242,195],[240,194],[240,194],[240,195]];
  const refusalLips=[[240,195],[237,194],[233,190],[230,188],[227,188],[227,188],
    [225,190],[225,191],[224,191],[225,191],[232,197],[236,199],[239,199]];
  const restLips={seraphina:[167,157],gothic_red:[165,171],demon_queen:[240,195]};
  // The lower left corner is occluded by Seraphina's fingers.
  const laughLips=[[157,143],[154,143],[152,144],[152,144],[152,144],[152,144],[152,144]];

  function registerLips(character,frame,i) {
    if(frame.mouth)return;
    const queen=character==="demon_queen";
    const center=frame.id==="staff_slam"?staffLips[i]:
      frame.id==="refuse_dance"?refusalLips[i]:i<2?restLips[character]:null;
    if(center){
      const [x,y]=center;
      frame.mouth=[x-15,y-11,30,22];
      if(i<2)frame.open=false;
    }else if(frame.id==="laugh" && character==="seraphina" && laughLips[i-6]){
      frame.mouth=[...laughLips[i-6],35,24];
    }else if(frame.id==="thinking" && i>=6){
      // The fingers stop just below the lip. Keep the entire patch above them.
      if(queen)frame.mouth=[238,182+Math.min(8,Math.max(0,i-6)*2),18,12];
      if(character==="seraphina")frame.mouth=[158-Math.round((i-6)*.65),141,16,14];
    }
  }

  // Position the head between authored cels without blending two drawings.
  // The registered lip landmark is a proxy for lateral head travel. Smooth
  // its path, then compensate by rotating around the soles. No mesh stretching
  // or per-frame pixel reads, and the painted endpoints remain exact.
  function headPath(character,id,clip) {
    const x=clip.mouths.map((mouth,i)=>{
      const f={id,mouth};
      registerLips(character,f,i);
      return f.mouth ? f.mouth[0]+f.mouth[2]/2 : null;
    });
    if(x.length!==clip.count || x.some(v=>v==null))return null;
    const last=x.length-1;
    const curve=x.map((v,i)=>{
      if(!i || i===last)return v;
      const at=j=>x[clamp(i+j,0,last)];
      return (at(-2)+4*at(-1)+6*v+4*at(1)+at(2))/16;
    });
    return {x,curve};
  }

  function headCorrection(a,character,i,target,mouth,height){
    if(!mouth)return 0;
    if(a.headPath===undefined)a.headPath=headPath(character,a.id,a.motion);
    if(!a.headPath)return 0;
    const {x,curve}=a.headPath;
    const t=clamp(target,Math.max(0,i-.7),Math.min(curve.length-1,i+.7));
    const j=Math.floor(t),k=Math.min(curve.length-1,j+1);
    const desired=curve[j]+(t-j)*(curve[k]-curve[j]);
    const arm=height-mouth[1]-mouth[3]/2;
    return clamp((desired-x[i])/arm,-.032,.032);
  }

  // In the motion strips the mouth often changes two cels before the
  // corresponding body key. Never add an aperture over an open vowel.
  function paintedOpen(character,frame) {
    const {id,phase,open}=frame.frame;
    if(open!=null)return open;
    const i=frame.motionIndex ?? (phase==="prep"?4:phase==="entry"?8:12);
    if(id==="refuse_dance")return i>=10;
    if(id==="staff_slam")return i>=2 && i<=5;
    if(character==="demon_queen")return i>=6 && ["surprised","double_tap","repeated_taps"].includes(id);
    if(character==="gothic_red"){
      if(["laugh","thinking","greeting","surprised","swipe"].includes(id))return true;
      if(id==="confused")return i>=6;
      if(id==="shy")return i>=6 && i<10;
      if(id==="head_pat")return i>=10;
      if(id==="signature")return i>=6;
      if(["listen","hold"].includes(id))return i>=6;
    }else if(["confused","repeated_taps"].includes(id) || (["laugh","swipe"].includes(id) && i>=6))return true;
    return i>=6 && ["surprised","confused","greeting","signature","double_tap","tap","hand_tap"].includes(id);
  }

  // The face follows the spoken phrase independently of the one body cue
  // permitted per turn. Never use text to trigger an activity or command.
  function speechEmotion(text) {
    const words = text.toLowerCase().replaceAll("’","'").slice(-160);
    const line = words.split(/[.!?。！？\n]+\s*(?=\S)/u).at(-1);
    if (/\b(?:i'm (?:so |really )?sorry|that sounds (?:hard|tough|rough)|here for you|that must (?:hurt|be hard)|don't worry|that's awful|are you okay)\b|大丈夫|ごめん|चिंता मत/u.test(line)) return "concern";
    if (/\b(?:ha[ -]?ha(?:ha)*|hehe|giggles?|laughs?|hilarious)\b|ふふ|あはは|हाहा/u.test(line)) return "laugh";
    if (/\b(?:unacceptable|how dare|you dare|absolutely not|furious|i'm (?:so )?(?:angry|mad)|enough of that)\b|許さない|怒った|गुस्सा/u.test(line)) return "mad";
    if (/\b(?:blush(?:ing)?|embarrass(?:ing|ed)|flustered|you're too sweet|i'm shy)\b|恥ずかしい|शर्म/u.test(line)) return "shy";
    if (/\b(?:wow|no way|oh my gosh|oh my god|what the hell|are you kidding|what a surprise|seriously|unbelievable)\b|まさか|びっくり|अरे वाह/u.test(line)) return "surprised";
    if (/\b(?:you got me|you little rascal|nice try|your majesty|how very clever)\b/u.test(line)) return "smirk";
    if (/\b(?:hmm+|let me think|i wonder|maybe we|let's see)\b|うーん|なるほど|सोचने दो/u.test(line)) return "thinking";
    if (/\b(?:congrat(?:s|ulations)|amazing|proud of you|we won|yatta|well done|great job|you did it|that's wonderful|yay|thank you|love that|happy to|so glad)\b|やった|すごい|ありがとう|बधाई|शाबाश/u.test(line)) return "smile";
    return null;
  }
  function speechFace(character, cue = {}) {
    const queen = character === "demon_queen";
    const face = cue.expression || ({
      chuckle:"laugh", clap:"laugh", reassure:"concern", fold_arms:"pout",
      impatient:"mad", staff_slam:"mad", victory:"proud", head_shake:"confused",
      tilt:"thinking", regal_lift:"proud", turn_away:"pout"
    })[cue.action];
    if (face === "neutral") return "neutral";
    // Winks and eye rolls have their own short clocks. Never pin them open.
    if (!face || face === "wink" || face === "eye_roll") return queen ? "proud" : "smile";
    if (queen && (face === "smile" || face === "laugh")) return "smirk";
    return face;
  }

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

  function voiceTiming(character, cue) {
    const pose = cuePose(character, cue) || (cue.action === "staff_slam" ? "staff_slam" : null);
    const emphasis = ["laugh", "surprised", "upset"].includes(pose) ||
      ["smile", "proud", "smirk", "wink"].includes(cue.expression) || cue.action === "victory";
    const lead = pose ? MOTION_ENTRY / 1000 : cue.expression ? .175 : 0;
    return { emphasis, lead };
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
        roll=(queen?.008:-.018)*weight + (a.action==="nod"?.020*Math.sin(elapsed*.010*tempo):.004*pulse)*weight;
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
      case "upset": roll=(queen?.012:red?.015:.010)*Math.sin(elapsed*.005)*weight;break;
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

  // Landmarks follow the head, but their rectangles can include the nose,
  // fingers or chin. Trace the ink once per cel in the original pixel grid.
  function traceMouth(frame, character, sample) {
    const {x,y,mouth,id,phase}=frame.frame;
    const i=frame.motionIndex ?? (phase==="prep"?4:phase==="entry"?8:12);
    const [mx,my,mw,mh]=mouth;
    const w=sample.canvas.width, h=sample.canvas.height;
    // The early hold frames tilt Seraphina's smile below its landmark.
    const shift=character==="seraphina" && id==="hold" && i>=2 && i<6 ? 7 : 0;
    const left=Math.round(mx+mw/2)-w/2, top=Math.round(my+mh/2)+shift-h/2;
    sample.clearRect(0,0,w,h);
    sample.drawImage(frame.image,x+left,y+top,w,h,0,0,w,h);
    const pixels=sample.getImageData(0,0,w,h).data;
    const green=(u,v)=>pixels[(v*w+u)*4+1];
    const open=paintedOpen(character,frame);
    const queen=character==="demon_queen";
    const covered=character==="seraphina" && id==="laugh" && i>=6;
    const grin=queen && id==="listen" && i>=2;
    const center=w/2, mid=h/2;
    const handNearChin=queen && (id==="think" || (id==="thinking" && i>=6));
    const points=[];
    const halfWidth=Math.min(center-2,Math.ceil(mw/2)+3);
    // Follow the upper lip out from the middle. Reject isolated dots and
    // stop before a nearby lash or jawline can extend the corners.
    for(const direction of [-1,1]){
      let last=mid, gap=0;
      for(let d=0;d<halfWidth;d++){
        const u=center+(direction<0?-1-d:d);
        let best=Infinity,row;
        const reach=d===0?Math.min(handNearChin?4:8,mh/2):open?5:3;
        for(let v=Math.ceil(last-reach);v<=last+reach;v++){
          if(v<1 || v>=h-1 || (handNearChin && v>mid+3))continue;
          if(!open && Math.abs(v-mid)>7)continue;
          if(pixels[(v*w+u)*4]<75 && v>mid+4)continue;
          const score=green(u,v)+Math.abs(v-last)*(open?10:4);
          if(score<best){best=score;row=v;}
        }
        if(best>197){
          if(++gap>2 && d>5)break;
          continue;
        }
        gap=0;
        last=row;
        if(open){
          let upper=row,lower=row;
          // Include white teeth between the upper outline and the tongue.
          const ink=v=>green(u,v)<196 && (v<mid+4 || pixels[(v*w+u)*4]>75);
          while(upper>1 && ink(upper-1))upper--;
          while(lower<h-2 && ink(lower+1))lower++;
          if(lower-upper<6 && lower<mid){
            for(let v=lower+1;v<=lower+7;v++){
              if(ink(v)){
                lower=v;
                while(lower<h-2 && ink(lower+1))lower++;
                break;
              }
            }
          }
          // A pale tooth highlight can separate the top outline from
          // the darker inner mouth by several pixels.
          for(let v=upper-1;v>=Math.max(1,upper-6);v--){
            if(ink(v) && green(u,v)<180){
              upper=v;
              while(upper>1 && ink(upper-1))upper--;
              break;
            }
          }
          // The startled drawing has a pale lower lip below the tongue.
          if(queen && id==="surprised" && i<10){
            for(let v=lower+1;v<=mid+9;v++){
              if(ink(v))lower=v;
            }
          }
          if(lower>=h-3 || upper<=2)break;
          if(queen && id==="repeated_taps" && (lower>mid+11 || upper>mid+3))break;
          points.push({u,upper,lower});
          last=clamp(Math.round((upper+lower)/2),mid-6,mid+6);
        }else{
          if(grin)while(row>mid-6 && green(u,row-1)<184)row--;
          points.push({u,row});
        }
      }
    }
    if(points.length<5)return null;
    points.sort((a,b)=>a.u-b.u);
    // A single bright highlight can split a vertical run of lip pixels.
    // Close that gap only when both neighboring columns agree.
    if(open){
      for(let j=1;j<points.length-1;j++){
        const before=points[j-1],after=points[j+1],point=points[j];
        if(after.u-before.u!==2)continue;
        point.lower=Math.max(point.lower,Math.min(before.lower,after.lower));
        point.upper=Math.min(point.upper,Math.max(before.upper,after.upper));
      }
    }
    return {left,top,w,h,pixels,points,covered,handNearChin};
  }

  function drawAperture(layer,trace,amount) {
    const {points,handNearChin}=trace;
    const first=points[0].u, last=points.at(-1).u;
    const span=last-first;
    // Fit a curve through both corners and the middle of the painted line.
    // Preserve the gap in a small smile until the first voiced syllable.
    const mean=group=>group.reduce((sum,p)=>sum+p.row,0)/group.length+.5;
    const edge=Math.max(1,Math.round(points.length*.18));
    const left=mean(points.slice(0,edge)),right=mean(points.slice(-edge));
    const middle=mean(points.slice(edge,-edge));
    const bend=clamp((middle-(left+right)/2)*1.6,-4,4);
    const tilt=(right-left)*1.2;
    const radius=span*(.27+.17*amount);
    const depth=Math.min(handNearChin?3:8,span*.42)*amount;
    const y=middle+bend*.12;
    layer.translate((first+last+1)/2,y);
    layer.transform(1,tilt/span,0,1,0,0);
    const corner=-bend*(2*radius/span)**2;
    const inside=layer.createLinearGradient(0,0,0,depth);
    inside.addColorStop(0,"#71313d");
    inside.addColorStop(.46,"#b45160");
    inside.addColorStop(1,"#ffa1a0");
    layer.fillStyle=inside;
    layer.strokeStyle="#743845";
    layer.lineWidth=.9;
    layer.beginPath();
    layer.moveTo(-radius,corner);
    layer.quadraticCurveTo(0,-corner,radius,corner);
    layer.quadraticCurveTo(0,2*depth-corner,-radius,corner);
    layer.fill();
    layer.stroke();
  }

  function vowelArtwork(trace) {
    const {w,h,pixels,points,covered}=trace;
    const center=w/2;
    const mean=points.reduce((sum,p)=>sum+(p.upper+p.lower)/2,0)/points.length;
    let slope=0,variance=0;
    for(const {u,upper,lower} of points){
      slope+=(u-center)*((upper+lower)/2-mean);
      variance+=(u-center)**2;
    }
    slope=clamp(slope/variance,-.48,.48);
    const art=document.createElement("canvas");
    art.width=w;art.height=h;
    const layer=art.getContext("2d");
    const lips=layer.createImageData(w,h),skin=layer.createImageData(w,h);
    // Sample only clean skin above the smile. The lower edge may touch a
    // finger, the jawline or even the top of a collar.
    const color=[0,0,0];
    let count=0;
    for(const {u,upper} of points){
      for(let v=Math.max(0,upper-6);v<upper;v++){
        const index=(v*w+u)*4;
        if(pixels[index]<225 || pixels[index+1]<200 || pixels[index]-pixels[index+1]<10)continue;
        for(let k=0;k<3;k++)color[k]+=pixels[index+k];
        count++;
      }
    }
    if(!count)return null;
    for(const {u,upper,lower} of points){
      const strength=covered?clamp((u-center+7)/5,0,1):1;
      for(let v=upper-1;v<=lower+1;v++){
        const index=(v*w+u)*4;
        for(let k=0;k<3;k++){
          lips.data[index+k]=pixels[index+k];
          skin.data[index+k]=color[k]/count;
        }
        const alpha=255*strength;
        lips.data[index+3]=v<upper || v>lower?0:alpha;
        skin.data[index+3]=alpha;
        // Blend away the white highlight just outside the original lip.
        // Keep the near-black jaw outline and fingers untouched.
        for(const delta of [-1,1,-w,w]){
          const neighbor=index+delta*4;
          if(pixels[neighbor]<105 || skin.data[neighbor+3]>=alpha*.8)continue;
          for(let k=0;k<3;k++)skin.data[neighbor+k]=color[k]/count;
          skin.data[neighbor+3]=alpha*.8;
        }
      }
    }
    layer.putImageData(lips,0,0);
    return {art,skin,mean,slope};
  }

  function compressVowel(layer,trace,amount) {
    const vowel=trace.vowel ??= vowelArtwork(trace);
    if(!vowel)return;
    const {art,skin,mean,slope}=vowel;
    // Compress toward a single sloping axis to keep tilted teeth smooth.
    const scale=.14+.86*amount;
    layer.putImageData(skin,0,0);
    layer.imageSmoothingQuality="high";
    layer.transform(1,slope*(1-scale),0,scale,0,(mean-slope*art.width/2)*(1-scale));
    layer.drawImage(art,0,0);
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
        while(this.motionCache.size>4){
          const victim=[...this.motionCache.keys()].find(k=>k!==id&&k!==this.active?.id&&k!==this.pending?.id&&k!=="listen");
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
      // Join the preload even if the audio beat is already scheduled. Keep
      // rendering the live idle face during decode, then commit to one bank.
      const timed = a.speechLeadMs != null;
      if(timed) a.decodeUntil=now+(ids.includes(a.id)?clamp(a.speechLeadMs-120,90,200):500);
      a.loadingMotion=true;a.requestedAt=now;
      a.motionReady=this.loadMotion(a.id).then(clip=>{
        if(this.destroyed||this.active!==a||!a.loadingMotion)return false;
        a.loadingMotion=false;const delay=Math.max(0,performance.now()-now);
        a.start+=delay;a.end+=delay;
        if(timed)a.speechLeadMs=Math.max(0,a.speechLeadMs-delay);
        if(clip){a.motion=clip;a.motionIndex=0;a.motionAt=-Infinity;}
        else if(a.id==="refuse_dance" || a.id==="staff_slam")a.id="upset";
        return !!clip;
      });
    }
    beginReturn(a,now,stepMs){
      // Keep the visible position and the earliest finish. Repeated direction
      // changes must not keep extending the outgoing strip or replay its peak.
      const index=a.motionIndex||0;
      const distance=a.motion.forward?a.motion.count-1-index:index;
      const duration=Math.max(34,distance*stepMs);
      if(!a.returning || now+duration<a.end){
        a.returning={start:now,index,duration,roll:a.lastRoll||0,lift:a.lastLift||0};
        a.end=now+duration;
      }
      a.forceRecovery=true;
      a.listening=false;
    }
    queueRecovery(id,opts,seconds,now){
      const a=this.active;
      const spoken=opts.speechLeadMs!=null;
      if(a.motion){
        if(!a.forceRecovery || (spoken && !a.fastReturn)){
          this.beginReturn(a,now,spoken?17:30);
          a.fastReturn=spoken;
        }
      }else if(!this.pending){
        a.listening=false;
        a.recovery=Math.max(0,Math.min(spoken?155:300,a.end-now));
        a.end=now+a.recovery;
      }
      // Replace only the destination. Measure the real wait at handoff so a
      // slow display or a replacement cue cannot shift the next speech beat.
      this.pending={id,opts:{...opts,duration:seconds,restart:true},queuedAt:now,end:Math.max(now,a.end)+seconds*1000};
      if(this.motionMeta?.clips?.[id])this.loadMotion(id).catch(()=>{});
    }
    finish(now,options){
      const old=this.active,next=this.pending;this.active=null;this.pending=null;
      if(next&&(old?.motion||now<next.end)){
        if(next.opts.speechLeadMs!=null)
          next.opts.speechLeadMs=Math.max(0,next.opts.speechLeadMs-Math.max(0,now-next.queuedAt));
        this.play(next.id,next.opts,now);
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
      // Only the entrance needs extra time to show each drawing. Stretching
      // the entire hold makes a 2.5s reaction last 6s on a busy phone.
      const entering=a.arrivedAt==null;
      if(entering && !reduced&&!a.forceRecovery&&!a.returning&&lostTime>0&&a.speechLeadMs==null){
        a.start+=lostTime;
        a.end+=lostTime;
      }
      a.motionClockAt=now;
      const elapsed=Math.max(0,now-a.start),remaining=a.held?Infinity:Math.max(0,a.end-now);
      // A streaming reply may leave less than half a second for the entrance.
      // Keep the original recovery speed, even when a voice cue arrives late.
      // The expressive face first appears halfway through the strip. Leave
      // time for the hands to follow it, especially on soft conversation cues.
      const minimum=a.contextual ? (a.id==="surprised"?260:340) : 240;
      const queenListen = this.character==="demon_queen" && a.id==="listen" && a.speechLeadMs==null && !a.forceRecovery;
      const arrive=queenListen ? 240 : clamp(a.speechLeadMs ?? MOTION_ENTRY, minimum, MOTION_ENTRY);
      const leave=a.forceRecovery && a.returning ? a.returning.duration : MOTION_ENTRY;
      const progress=clamp(Math.min(elapsed/arrive,remaining/leave),0,1);
      return {elapsed,remaining,arrive,leave,phase:progress<.34?0:progress<.78?1:2,weight:reduced?0:smooth(progress)*a.intensity};
    }
    motionTarget(a,now,time,mainTarget=12){
      if(!a.forceRecovery&&a.arrivedAt==null&&a.id!=="double_tap"){
        // If an early render was late, finish the entrance first. Do not
        // let the hold/recovery clock outrun the last authored movement cel.
        if(time.elapsed>=time.arrive){
          a.end=Math.max(a.end,now+MOTION_ENTRY+200);
          return 12;
        }
        const p=clamp(time.elapsed/time.arrive,0,1);
        return 12*(a.contextual ? .55*p+.45*smooth(p) : p);
      }
      if(!a.held&&(a.forceRecovery||time.remaining<=MOTION_ENTRY)){
        if(!a.returning){
          a.returning={start:now,index:a.motionIndex||0,duration:Math.max(120,(a.motionIndex||0)*MOTION_FRAME_MS)};
          a.end=Math.max(a.end,now+a.returning.duration);
        }
        const r=a.returning, p=clamp((now-r.start)/r.duration,0,1);
        const eased=a.forceRecovery ? .72*p+.28*smooth(p) : a.contextual ? .55*p+.45*smooth(p) : p;
        return r.index*(1-eased);
      }
      return time.elapsed<time.arrive?12*clamp(time.elapsed/time.arrive,0,1):mainTarget;
    }
    motionFrame(a,now,target,{roll=0,lift=0,reduced=false,prefix=this.bank,options={}}={}){
      const max=a.motion.count-1,terminal=a.motion.forward?max:0;
      const handoff=a.forceRecovery && (a.releasing || a.fastReturn);
      const timedEntry=a.speechLeadMs!=null && !a.arrivedAt && !a.forceRecovery && !a.motion.forward;
      const listenEntry=this.character==="demon_queen" && a.id==="listen" && a.speechLeadMs==null && !a.arrivedAt && !a.forceRecovery;
      if(reduced){a.motionIndex=Math.round(target);}
      else if(now-a.motionAt>=(timedEntry||handoff||listenEntry ? 15 : 24)){
        const next=clamp(Math.round(target),0,max),previous=a.motionIndex;
        // At low frame rates catch up by at most two drawings on voice
        // handoffs. Regular playback still steps through each drawing.
        if(a.motionAt===-Infinity)a.motionIndex=0;
        else if(handoff)a.motionIndex=previous+clamp(next-previous,-2,2);
        else if(timedEntry||listenEntry)a.motionIndex=previous+clamp(next-previous,0,2);
        else if(next!==previous)a.motionIndex=previous+Math.sign(next-previous);
        if(a.motionAt===-Infinity||a.motionIndex!==previous)a.motionAt=now;
      }
      const i=a.motionIndex||0;
      if(i===12&&a.arrivedAt==null)a.arrivedAt=now;
      if(!a.held&&now>=a.end&&i===terminal){
        if(a.finalShown)return this.finish(now,options);
        a.finalShown=true;
      }
      const phase=i>=12?2:i>=8?1:0,w=this.meta.width,h=this.meta.height;
      const clip=a.motion,frame={x:i%clip.columns*w,y:Math.floor(i/clip.columns)*h,id:a.id,phase:["prep","entry","peak"][phase],mouth:clip.mouths[i]};
      registerLips(this.character,frame,i);
      if(!reduced && !clip.forward && a.id!=="staff_slam" && a.id!=="refuse_dance"){
        // When interrupted, decay from the actual angle and lift at release.
        // Re-evaluating a partial entrance as a full hold causes a snap.
        if(a.returning){
          const r=a.returning;
          r.roll??=a.lastRoll??0;r.lift??=a.lastLift??0;
          const remaining=1-smooth((now-r.start)/r.duration);
          roll=r.roll*remaining;lift=r.lift*remaining;
        }
        a.lastRoll=roll;a.lastLift=lift;
        roll+=headCorrection(a,this.character,i,target,frame.mouth,h);
      }
      // Riha's touch-hold frame 6 dips 6px below the resting sole line (441 vs 435).
      const offsetY=this.character==="demon_queen" && a.id==="hold" && i===6 ? -8 : 0;
      return {key:`${prefix}_${a.id}_${phase}`,image:clip.image,frame,w,h,offsetX:0,offsetY,flipX:false,reaction:true,player:this,roll,lift,motionIndex:i,motionCount:clip.count};
    }
    play(id, opts = {}, now = performance.now()) {
      if (!this.bitmap || this.destroyed || (!ids.includes(id) && !((id === "staff_slam" || id === "refuse_dance") && this.character === "demon_queen" && this.motionMeta?.clips[id]))) return false;
      const seconds = clamp(Number(opts.duration) || duration[id], this.motionMeta?1.45:.9, 6);
      const intensity=clamp(Number(opts.intensity) || 1,.1,1);
      if(opts.restart)this.pending=null;
      // Consecutive conversation cues of the same kind extend the pose instead
      // of restarting at idle and flickering during a sentence.
      if (this.active?.id===id && this.active.end-now>MOTION_ENTRY && !opts.restart &&
          !this.active.returning && !this.active.forceRecovery && !this.active.releasing) {
        this.pending=null;
        this.active.end=Math.max(this.active.end,now+seconds*1000);
        this.active.intensity=intensity;this.active.listening=false;
        if(opts.speechLeadMs!=null){
          // Keep the original timing while the drawing is still entering.
          if(this.active.arrivedAt!=null)this.active.speechLeadMs=opts.speechLeadMs;
          this.active.explicit=opts.provenance==="explicit";
          this.active.contextual=opts.provenance==="contextual";
        }
        this.active.action=opts.action||this.active.action;return true;
      }
      // A burst can replace a cue before the first draw. In particular,
      // do not play an unseen forward-only sequence just to reach its end.
      if(this.active&&!opts.restart&&!this.active.loadingMotion&&this.active.motionAt!==-Infinity&&
         (this.active.end>now+100 || this.active.motion)){
        // A new conversational cue can arrive before the previous sentence's
        // reaction has settled. Recover the old drawing first, then begin the
        // new pose. Only the latest pending cue is retained.
        this.queueRecovery(id,opts,seconds,now);
        return true;
      }
      this.pending=null;
      this.active = { id, start: now, end: now + seconds * 1000, duration: seconds * 1000,
        intensity, action:opts.action, grounded:!!opts.grounded, listening: false,
        speechLeadMs:opts.speechLeadMs, explicit:opts.provenance==="explicit",
        contextual:opts.speechLeadMs!=null && opts.provenance==="contextual" };
      this.attachMotion(this.active,now);
      return true;
    }
    get endAt(){return this.pending?.end||this.active?.end||0;}
    settle(now=performance.now()){
      this.pending=null;
      const a=this.active;
      if(!a || a.loadingMotion){ this.cancel();return false; }
      a.listening=false;
      a.releasing=true;
      if(a.motion){
        this.beginReturn(a,now,21);
      }else{
        a.recovery=220;
        a.end=Math.min(a.end,now+a.recovery);
      }
      return true;
    }
    finishPhrase(now) {
      // A short answer should not leave the character clapping at silence.
      // Keep a readable beat and the full recovery, including on late cues.
      const a=this.active;
      if(!a?.contextual || this.pending || a.returning || a.motion?.forward || a.loadingMotion)return;
      a.end=Math.min(a.end,Math.max(a.start+1150,now+MOTION_ENTRY+100));
    }
    releaseSpeechPose(now) {
      const a=this.active;
      if(!a || a.speechLeadMs==null || a.explicit || a.motion?.forward || this.pending ||
        a.returning || a.loadingMotion || a.end-now<320) return;
      a.end=now+320;
      a.recovery=320;
      if(a.motion){
        a.forceRecovery=true;
        a.returning={start:now,index:a.motionIndex||0,duration:320};
      }
    }
    listen(now = performance.now()) {
      this.listeningUntil = now + 1250;
      if(this.pending)return;
      if (this.active && !this.active.listening && (this.active.end > now || this.active.returning)) return;
      if (this.active?.listening && this.active.end > now) {
        if(this.active.releasing || this.active.returning)return;
        // Extend the attentive hold, not the preparation pose.
        this.active.end = Math.max(this.active.end, now + 1350);
        return;
      }
      if (now - this.lastListen < (this.character==="demon_queen"?450:850) || !this.play("listen", {duration: 2.3, intensity: .65}, now)) return;
      this.active.listening = this.active.attentive = true;
      this.lastListen = now;
    }
    resolve(now, { speaking = false, reduced = false } = {}) {
      const a = this.active;
      if (!a || !this.bitmap) return null;
      // Android can suspend the room canvas while the overlay keeps talking.
      // Never replay an expired sentence when the room becomes visible again.
      if((a.speechLeadMs!=null || a.listening || this.pending?.opts.speechLeadMs!=null) &&
          now-a.end>200 && now-(a.lastDraw??a.start)>250){
        if(!this.pending || now>=this.pending.end){this.cancel();return null;}
        return this.finish(now,{speaking,reduced});
      }
      a.lastDraw=now;
      if(a.loadingMotion){
        if(a.decodeUntil==null || now<a.decodeUntil)return null;
        a.loadingMotion=false;
        if(!ids.includes(a.id))a.id="upset";
        a.speechLeadMs=Math.max(0,a.speechLeadMs-(now-a.start));
        a.end+=now-a.start;a.start=now;
      }
      if (a.listening && speaking) {
        // Release the listening posture in one short recovery, not an abrupt
        // jump to a second face when the assistant starts to reply.
        if (!a.releasing && a.motion) this.settle(now);
        else if (!a.releasing) { a.releasing=true;a.end=Math.min(a.end,now+280); }
      }
      if(a.motion){
        if(a.motion.forward){
          const p=clamp((now-a.start)/a.duration,0,1),beats=[[0,0],[.20,4],[.32,4],[.49,8],[.62,8],[.79,12],[1,16]];
          const j=Math.max(1,beats.findIndex(b=>b[0]>=p)),before=beats[j-1],after=beats[j];
          const r=a.returning;
          const target=r ? r.index+(16-r.index)*clamp((now-r.start)/r.duration,0,1)
            : now>=a.end?16:before[1]+(after[1]-before[1])*(p-before[0])/(after[0]-before[0]);
          return this.motionFrame(a,now,reduced?(now>=a.end?16:8):target,{reduced,options:{speaking,reduced}});
        }
        const time=this.motionTime(a,now,reduced),{roll,lift}=reactionMotion(this.character,a,time,reduced);
        let main=12;const hold=Math.max(0,a.arrivedAt?now-a.arrivedAt:0),red=this.character==="gothic_red",queen=this.character==="demon_queen";
        if(a.id==="signature"&&(red||queen)){
          // One firm foot plant per spoken cue. Looping back through the
          // preparation face repeatedly changes the eyes and mouth mid-word.
          const period=queen?1050:900;
          const p=a.speechLeadMs!=null?Math.min(.45,hold/period):(hold%period)/period;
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
      const entry = a.speechLeadMs == null ? (a.id==="surprised"?320:470) : clamp(a.speechLeadMs,205,470);
      const time=timeline(a,now,{reduced,fast:a.id==="surprised",entry,recovery:a.recovery||(a.releasing?280:520)});
      if(!time)return null;
      let {phase,roll,lift}=reactionMotion(this.character,a,time,reduced);
      if(a.speechLeadMs!=null && a.id==="signature" && this.character!=="seraphina" &&
         time.elapsed>time.arrive+460)phase=0;
      const index = ids.indexOf(a.id) + phase * 9;
      const frame = this.meta.frames[index];
      return { key: `reaction_${a.id}_${phase}`, image: this.bitmap, frame,
        w: this.meta.width, h: this.meta.height, flipX: false, offsetX: 0, offsetY: 0,
        reaction: true, roll, lift };
    }
    drawEyes(ctx,width,height,cue,weight,celebrate) {
      const laughing=cue==="laugh" && this.character!=="demon_queen" && celebrate;
      const index=laughing ? "laugh" : faceDrawing(this.character,cue);
      const registration=laughing ? (this.character==="seraphina"?[-17,0,1]:[0,-2,1]) :
        faceRegistration[this.character]?.[index];
      if(!registration || !this.bitmap || !this.meta) return false;
      const [ox,oy,scale]=registration;
      const cell=this.meta.frames[index];
      const top=this.character==="seraphina"?110:this.character==="gothic_red"?130:174;
      const h=this.character==="demon_queen"?80:87;
      const cache=this.eyes??=new Map();
      let patch=cache.get(index);
      if(!patch){
        patch=document.createElement("canvas");patch.width=178;patch.height=h;
        const layer=patch.getContext("2d");
        if(laughing)layer.drawImage(celebrate,130+ox,top+oy,178,h,0,0,178,h);
        else layer.drawImage(this.bitmap,cell.x+ox+130*scale,cell.y+oy+top*scale,178*scale,h*scale,0,0,178,h);
        layer.globalCompositeOperation="destination-in";
        for(const [dx,dy,f] of [[178,0,.14],[0,h,.16]]){
          const mask=layer.createLinearGradient(0,0,dx,dy);
          mask.addColorStop(0,"transparent");mask.addColorStop(f,"black");
          mask.addColorStop(1-f,"black");mask.addColorStop(1,"transparent");
          layer.fillStyle=mask;layer.fillRect(0,0,178,h);
        }
        cache.set(index,patch);
      }
      ctx.save();
      // Tight snap transition avoids lingering double-iris ghosting over idle eyes.
      ctx.globalAlpha=smooth((weight-.26)/.10);
      ctx.drawImage(patch,-100*width/460,(top-600)*height/600,178*width/460,h*height/600);
      ctx.restore();
      return true;
    }
    draw(ctx, frame, width, height, openness, speaking = false) {
      const { image, w, h } = frame;
      const { x, y } = frame.frame;
      if(frame.atomic)ctx.globalCompositeOperation="copy";
      ctx.drawImage(image, x, y, w, h, -width / 2, -height, width, height);
      if(frame.atomic)ctx.globalCompositeOperation="source-over";
      if(speaking || openness >= .06 || (this.active?.speechLeadMs!=null && paintedOpen(this.character,frame)))
        this.drawLips(ctx,frame,width,height,openness);
    }
    drawLips(ctx, frame, width, height, openness) {
      if(!frame.frame.mouth)return;
      const level=Math.round(clamp(openness,0,1)*10);
      const open=paintedOpen(this.character,frame);
      if(open ? level===10 : !level)return;
      const cache=this.plates ??=new Map();
      const key=frame.key+":"+(frame.motionIndex??"key");
      let trace=cache.get(key);
      if(!cache.has(key)){
        if(!this.lipSample){
          const canvas=document.createElement("canvas");
          canvas.width=56;canvas.height=42;
          this.lipSample=canvas.getContext("2d",{willReadFrequently:true});
        }
        trace=traceMouth(frame,this.character,this.lipSample);
        cache.set(key,trace);
        if(cache.size>80)cache.delete(cache.keys().next().value);
      }
      if(!trace)return;
      const {left,top,w,h}=trace;
      const levels=trace.levels ??= [];
      if(!levels[level]){
        const plate=document.createElement("canvas");
        plate.width=w;plate.height=h;
        const layer=plate.getContext("2d");
        if(open)compressVowel(layer,trace,level/10);
        else drawAperture(layer,trace,level/10);
        levels[level]=plate;
      }
      ctx.drawImage(levels[level],(left/frame.w-.5)*width,(top/frame.h-1)*height,
        w/frame.w*width,h/frame.h*height);
    }
    cancel() { this.active = null; this.pending=null; this.listeningUntil = 0; }
    destroy() { this.destroyed = true; this.cancel(); this.bitmap?.close(); this.bitmap = null; this.plates?.clear();this.eyes?.clear();for(const clip of this.motionCache.values())clip.image.close();this.motionCache.clear();this.motionLoading.clear(); }
  }

  root.WAIFU_REACTIONS = { ids, labels, duration, cuePose, voiceTiming, speechFace, speechEmotion, paintedOpen, faceOnly, facialDuration, timeline, smooth, reactionMotion, greetingHoldTarget, ReactionPlayer };
})(globalThis);
