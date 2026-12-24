(function (root) {
  "use strict";

  const ids = ["tap", "head_pat", "hand_tap", "double_tap", "hold", "repeated_taps", "swipe", "drag", "release"];
  const labels = ["First tap", "Head pat", "Hand tap", "Double tap", "Hold", "Repeated taps", "Swipe", "Drag", "Release"];
  const durations = { tap: 1.7, head_pat: 2, hand_tap: 1.6, double_tap: 1.55, hold: 2.4, repeated_taps: 2.2, swipe: 1.5, drag: 1.5, release: 1.65 };
  const durationFor=(character,id)=>character==='seraphina'&&id==='tap'?root.WAIFU_REACTIONS.duration.greeting:durations[id];
  const timings = Object.freeze({ slop: 9, tapWindow: 250, hold: 500, swipeTime: 190, swipeDistance: 36, burstQuiet: 520 });
  const dialogue = {
    seraphina: {
      tap: ["Hey, bestie!", "Oh, hi there!", "You rang?", "Good to see you!", "What's up, bestie?", "Hello, you!"],
      head_pat: ["Aww, that's sweet.", "That's rather nice.", "Hehe, my hair!", "How thoughtful, bestie.", "You're in a good mood!", "Thank you, bestie."],
      hand_tap: ["High five, bestie!", "Nice teamwork!", "Up top!", "We've got this!", "A little celebration!", "Cheers to that!"],
      double_tap: ["Oh! You startled me!", "Whoops, hello!", "Well, that woke me up!", "A little surprise!", "Hehe, that was quick.", "Someone's energetic!"],
      hold: ["What's on your mind?", "I'm listening, bestie.", "Take your time.", "Something you'd like to share?", "No rush at all.", "How's your day going?"],
      repeated_taps: ["Hey, behave yourself!", "Easy there, bestie!", "One at a time, please.", "Hehe, I noticed!", "That's quite a rhythm!", "All right, all right!"],
      swipe: ["Oh, that way?", "A little change of scenery!", "My hair has a mind of its own.", "Quite the breeze!", "Which way, bestie?", "Let's take a look."],
      drag: ["Where are we going?", "Lead the way, bestie.", "A little stroll it is.", "Easy does it!", "Let's explore this corner.", "I'll follow your lead."],
      release: ["Here is nice.", "There we go!", "A lovely spot.", "All settled.", "Perfect, bestie.", "Let me straighten my dress."],
    },
    gothic_red: {
      tap: ["Big Brother! Hi!", "Hey, hey!", "Yatta! Hello!", "Guess what!", "Hii, Big Brother!", "Oh! It's you!"],
      head_pat: ["Hehe, thank you!", "My ribbon looks okay, right?", "Aww, that was nice!", "Arigatou!", "You're so silly!", "Hehe, Big Brother!"],
      hand_tap: ["Yay! High five!", "Teamwork!", "We did it!", "Yatta!", "Up top, Big Brother!", "Nice one!"],
      double_tap: ["Waaah! Again!", "Boing!", "You surprised me!", "Hehe, that was fun!", "Whoa, so quick!", "I'm awake now!"],
      hold: ["Something you wanna tell me?", "Honto? What's up?", "I'm all ears!", "Tell me when you're ready.", "What's the big news?", "Need a hand?"],
      repeated_taps: ["Mou! That tickles!", "Hey, that's too many taps!", "One at a time!", "Pfft, you're teasing me!", "Okay, okay, I get it!", "Such a silly Big Brother!"],
      swipe: ["Huh? This way?", "Whoa, what was that?", "My hair!", "Wait, where are we looking?", "Eh? Over there?", "That was unexpected!"],
      drag: ["Adventure time!", "Here we go!", "Which way, Big Brother?", "Whoa, slow down!", "A little trip!", "Onward!"],
      release: ["Made it!", "Ta-da!", "Let me fix my ribbon!", "This spot is cute!", "Perfect landing!", "Yatta, all settled!"],
    },
    demon_queen: {
      tap: ["What is it, mortal?", "You have my attention.", "Speak, puny mortal.", "Hmm? A petition?", "Proceed.", "Your queen is listening."],
      head_pat: ["Do not touch my crown!", "Mind the horns!", "Such familiarity, mortal.", "My crown is not a toy.", "Show some decorum!", "That is quite enough."],
      hand_tap: ["You may greet your queen.", "A proper greeting, at last.", "Very well, mortal.", "A royal acknowledgment.", "Hmph. Accepted.", "You have my permission."],
      double_tap: ["Such insolence!", "What was that?!", "Hmph! A surprise.", "Mind my staff, mortal!", "Most unexpected.", "I was not startled."],
      hold: ["Speak your intentions.", "I await your petition.", "Take your time, mortal.", "Well? I am listening.", "Hm. What do you require?", "You may proceed."],
      repeated_taps: ["Enough, puny mortal!", "Cease that incessant tapping!", "Have some patience!", "Hmph. I noticed the first time.", "My audience requires decorum.", "That will suffice!"],
      swipe: ["What demands my attention?", "A most peculiar wind.", "Hmph. Over there?", "Be mindful of my wings.", "Very well. I shall look.", "Intriguing, mortal."],
      drag: ["I can walk myself!", "A queen proceeds with dignity.", "Lead on, mortal.", "Mind my wings.", "A royal procession, then.", "At a dignified pace!"],
      release: ["Finally.", "A suitable spot.", "Hmph. I am settled.", "My dignity remains intact.", "Very well, mortal.", "This position will suffice."],
    },
  };
  const contextual = {
    seraphina: { walk: "A little stroll, bestie.", dance: "Let's have a little fun!", garden: "Time to water the plants.", relax: "A little break sounds lovely.", listening: "I'm listening, bestie.", speaking: "Seraphina is replying…" },
    gothic_red: { walk: "Let's look around!", dance: "Watch this, Big Brother!", garden: "Time to tend my little garden!", relax: "Tea break!", listening: "I'm all ears!", speaking: "Crimson is replying…" },
    demon_queen: { walk: "A royal stroll.", dance: "Observe, mortal.", garden: "The garden awaits its queen.", relax: "A moment of royal rest.", listening: "You may speak, mortal.", speaking: "The Queen is replying…" },
  };

  class DialoguePicker {
    constructor(character, random = Math.random) { this.character = character; this.random = random; this.recent = new Map(); }
    pick(id) {
      const lines = dialogue[this.character]?.[id]; if (!lines?.length) return "";
      const last = this.recent.get(id) || [];
      const options = lines.filter(line => !last.includes(line));
      const selected = options[Math.min(options.length-1, Math.floor(this.random()*options.length))];
      this.recent.set(id, [...last, selected].slice(-2));
      return selected;
    }
  }

  // Timers and clock are injectable so both Android views follow one tested rule set.
  class TouchGestureRecognizer {
    constructor(emit, { now = () => performance.now(), schedule = (fn, delay) => root.setTimeout(fn, delay), cancel = id => root.clearTimeout(id) } = {}) {
      this.emit = emit; this.now = now; this.schedule = schedule; this.cancelTimer = cancel;
      this.pointer = null; this.chain = null; this.burstUntil = -Infinity;
    }
    clear(name) { if (this[name] != null) this.cancelTimer(this[name]); this[name] = null; }
    clearChain() { this.clear("tapTimer"); this.chain = null; }
    down(e) {
      if (this.pointer || !e.zone) return false;
      const t = this.now();
      if (this.chain && t-this.chain.last <= timings.tapWindow) this.clear("tapTimer");
      this.pointer = { ...e, start: t, last: t, startX: e.x, startY: e.y, dx:0, dy:0, speed:0, moved:false, dragging:false, held:false };
      this.emit({ kind:"press", ...this.pointer });
      this.holdTimer = this.schedule(() => {
        const p=this.pointer;if(!p||p.moved||p.dragging)return;
        p.held=true;this.clearChain();this.emit({kind:"hold",...p});
      },timings.hold);
      return true;
    }
    update(e) {
      const p=this.pointer;if(!p||p.id!==e.id)return null;
      const t=this.now();const dx=e.x-p.x,dy=e.y-p.y;
      p.speed=Math.min(2400,Math.hypot(dx,dy)*1000/Math.max(16,t-p.last));
      p.x=e.x;p.y=e.y;p.dx=e.x-p.startX;p.dy=e.y-p.startY;p.last=t;
      if(Math.hypot(p.dx,p.dy)>timings.slop) {p.moved=true;this.clear("holdTimer");this.clearChain();}
      return p;
    }
    beginDrag(p) {
      if (!p||p.dragging)return;
      p.dragging=true;this.clear("dragTimer");this.clear("holdTimer");this.clearChain();
      this.emit({kind:"drag_start",...p});
      this.emit({kind:"drag_move",...p});
    }
    swipeDeadline(p) {
      // Give a qualifying flick a short release window when a busy frame
      // delivers its first movement near the cutoff. A continued move after
      // the normal deadline still commits to dragging immediately.
      return Math.max(timings.swipeTime, (p.flickAt ?? 0) + 100);
    }
    move(e) {
      const p=this.update(e);if(!p||!p.moved)return;
      if(p.dragging){this.emit({kind:"drag_move",...p});return;}
      const age=this.now()-p.start;
      if(Math.abs(p.dy)>Math.abs(p.dx)*.65 || age>=timings.swipeTime) this.beginDrag(p);
      else {
        if (p.flickAt == null && Math.abs(p.dx)>=timings.swipeDistance) {
          p.flickAt=age;
          this.clear("dragTimer");
        }
        if(this.dragTimer==null)this.dragTimer=this.schedule(()=>{
          this.dragTimer=null;
          if(this.pointer===p&&p.moved)this.beginDrag(p);
        },Math.max(0,this.swipeDeadline(p)-age));
      }
    }
    up(e) {
      const p=this.update(e);if(!p)return;
      this.clear("holdTimer");this.clear("dragTimer");this.pointer=null;
      const t=this.now();
      if(p.dragging){this.emit({kind:"drag_move",...p});this.emit({kind:"release",...p});}
      else if(p.moved){
        if(t-p.start<=this.swipeDeadline(p)&&Math.abs(p.dx)>=timings.swipeDistance&&Math.abs(p.dy)<=Math.abs(p.dx)*.65)
          this.emit({kind:"swipe",...p,direction:Math.sign(p.dx)});
      } else if(!p.held) {
        if(t<this.burstUntil){this.burstUntil=t+timings.burstQuiet;}
        else {
          // Use the same contact edge that reserved the chain in down().
          // A release delayed by rendering should still complete that tap.
          const count=this.chain&&p.start-this.chain.last<=timings.tapWindow?this.chain.count+1:1;
          const zone=count===1?p.zone:this.chain.zone;
          this.clear("tapTimer");this.chain={count,zone,last:t,id:p.id};
          if(count>=3){this.clearChain();this.burstUntil=t+timings.burstQuiet;this.emit({kind:"repeated_taps",...p});}
          else this.tapTimer=this.schedule(()=>{const c=this.chain;this.clearChain();if(!c)return;this.emit({kind:c.count===2?"double_tap":c.zone==="head"?"head_pat":c.zone==="hand"?"hand_tap":"tap",...p,id:c.id});},timings.tapWindow);
        }
      }
      this.emit({kind:"end",...p});
    }
    abort(id) {
      if(id!=null&&this.pointer?.id!==id)return;
      const p=this.pointer;this.clear("holdTimer");this.clear("dragTimer");this.clearChain();this.pointer=null;
      if(p)this.emit({kind:"cancel",...p});
    }
    destroy(){this.abort();this.emit=()=>{};}
  }

  class BubbleController {
    constructor(render,{now=()=>performance.now(),schedule=(fn,delay)=>root.setTimeout(fn,delay),cancel=id=>root.clearTimeout(id)}={}) {
      this.render=render;this.now=now;this.schedule=schedule;this.cancelTimer=cancel;this.active=null;
    }
    show(text,source="context",duration=4000){
      if(!text)return false;
      const priority={greeting:0,voice:1,context:2,touch:3}[source]??1,t=this.now();
      if(this.active&&this.active.until>t&&this.active.priority>priority)return false;
      if(this.active?.text===text&&this.active.until>t)return false;
      if(this.timer!=null)this.cancelTimer(this.timer);
      const entry={text,source,priority,until:t+duration};this.active=entry;this.render(text,entry);
      this.timer=this.schedule(()=>{if(this.active===entry){this.active=null;this.render("",null);}},duration);
      return true;
    }
    destroy(){if(this.timer!=null)this.cancelTimer(this.timer);this.active=null;this.render("",null);}
  }

  root.WAIFU_TOUCH={ids,labels,durations,durationFor,timings,dialogue,contextual,DialoguePicker,TouchGestureRecognizer,BubbleController};
})(globalThis);
