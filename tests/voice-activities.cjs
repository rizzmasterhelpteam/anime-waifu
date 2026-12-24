const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const source = read('content/companion.js');
const behavior = source.slice(source.indexOf('  async function performBehavior('), source.indexOf('  let toolbarOpenTimer'));
const listener = source.slice(source.indexOf('  chrome.runtime.onMessage.addListener('), source.indexOf('  chrome.storage.onChanged.addListener('));

async function run() {
  for (const character of ['seraphina', 'gothic_red', 'demon_queen']) {
    let receive;
    const calls = [];
    const state = {
      console:{...console,warn() {}}, performance, setTimeout: () => 1, clearTimeout() {},
      WaifuVrmAnimator:null,
      voiceControlsMotion: true, behaviorRequest: 0,
      activeVoiceAction:null, activeVoiceActionTimer:null, activeVoiceExpressionTimer:null,
      document: {hidden:false}, isDragging:false, activeRenderMode:'2d',
      hostEl:{dataset:{state:'ready'}}, voiceSnapshot:{intentId:'call',revision:1},
      settings:{activeModel:character,interactionFrequency:'quiet',microMotion:false,position:{right:24,bottom:18}},
      animator:{
        sprites:new Map([['idle',{}], ['garden',{}]]),
        async prepareDance() { return 8; },
        setPose(pose) { calls.push(['pose',pose]); },
        playVoiceAction(action) { calls.push(['action',action]); return true; },
        setExpression(expression) { calls.push(['expression',expression]); },
        setPointerLook() {}
      },
      chrome:{runtime:{id:'extension',onMessage:{addListener(fn) { receive=fn; }}}},
      isFullscreenBlocked:()=>false, isDomainHidden:()=>false,
      cancelActiveVoiceAction() { state.activeVoiceAction=null; },
      stopStroll() {}, cancelDance() { state.behaviorRequest++; },
      gardenSequence:{stop() {}, start() { calls.push(['garden']); }},
      behaviorPropTimer:null, behaviorProp:{hidden:true},
      isUserTypingNow:()=>false, lastBehaviorBubble:0, timer:null,
      pickPersonalityLine:()=>null, showBubble() {},
      triggerTemporaryPose() { throw Error('Voice activities cannot use the automatic pose guard'); },
      displaySize:()=>280,
      window:{innerWidth:1280,innerHeight:720,WAIFU_SHARED:{wanderDestination:()=>({right:180,bottom:35})}},
      runSmoothStroll(delta,duration,options) { calls.push(['walk', options.voiceRequested]); return true; }
    };
    vm.createContext(state);
    vm.runInContext(read('shared/voice-action-catalog.js'),state);
    state.voiceActionController = new state.WAIFU_VOICE_ACTIONS.VoiceActionController();
    state.voiceActionController.setVoiceSessionActive(true,character,'2d');
    vm.runInContext(behavior + listener,state);
    const request = payload => new Promise(resolve => receive({type:'WAIFU_AI_ACTION',intentId:'call',character,provenance:'explicit',...payload}, {id:'extension'},resolve));
    for (const action of ['wave','bow','stretch','nod','head_shake','turn_away','heart_pose']) {
      assert((await request({action})).ok, `${character} ${action} reaches the renderer`);
      assert(calls.some(call=>call[0]==='action'&&call[1]===action));
    }
    for (const expression of ['blush','smile','mad','pout','wink','confused']) {
      assert((await request({expression})).ok);
      assert(calls.some(call=>call[0]==='expression'&&call[1]===expression));
      assert(calls.some(call=>call[0]==='pose'&&call[1]==='idle'));
    }
    for (const action of ['dance','garden','walk']) {
      assert((await request({action})).ok, `${character} ${action} works during a calm voice call`);
      if (action !== 'walk') assert.equal(state.animator.behavior.id,action);
    }
    assert(calls.some(call=>call[0]==='walk'&&call[1]===true));
    state.animator.prepareDance=async()=>{throw Error('Missing asset');};
    assert.equal((await request({action:'dance'})).ok,false,'A failed asset load must report failure');
    assert.equal((await request({action:'pushup'})).ok,false,'Unavailable 2D actions must report failure');
  }
  console.log('Voice activity routing passed for all three characters, including calm calls, expressions and asset failures.');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
