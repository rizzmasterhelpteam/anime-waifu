const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
for (const file of [
  'vendor/vrm-bundle.js',
  'shared/defaults.js',
  'shared/voice-action-catalog.js',
  'shared/dance-player.js',
  'content/authored-motion.js',
  'content/vrm-animator.js',
  'content/animator.js'
]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, file), 'utf8'));
}

const T = WAIFU_VRM_VENDOR.THREE;
global.chrome = {
  runtime: { getURL: p => p },
  storage: { local: { get: async () => ({ settings: { activeModel: 'seraphina' } }) } }
};
global.fetch = async p => new Response(fs.readFileSync(path.join(root, p)));

function createRig(model) {
  const bytes = fs.readFileSync(path.join(root, 'assets/models', model === 'seraphina' ? 'seraphina.vrm' : 'companion_alt.vrm'));
  const j = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
  const parents = new Map();
  j.nodes.forEach((n, i) => (n.children || []).forEach(c => parents.set(c, i)));

  function matrix(i) {
    const n = j.nodes[i];
    const m = new T.Matrix4().compose(
      new T.Vector3(...(n.translation || [0, 0, 0])),
      new T.Quaternion(...(n.rotation || [0, 0, 0, 1])),
      new T.Vector3(...(n.scale || [1, 1, 1]))
    );
    return parents.has(i) ? matrix(parents.get(i)).multiply(m) : m;
  }

  const bones = j.extensions.VRMC_vrm.humanoid.humanBones;
  const byIndex = new Map(Object.entries(bones).map(([k, b]) => [b.node, k]));
  const points = Object.fromEntries(Object.entries(bones).map(([k, b]) => [k, new T.Vector3().setFromMatrixPosition(matrix(b.node))]));
  const a = new WaifuVrmAnimator({ style: {} }, { modelKey: model, height: 440 });
  a.modelRoot = new T.Group();
  a.pivotGroup.add(a.modelRoot);
  a.modelHeight = points.head.y + points.head.y * 0.12;
  a.isVrmModel = true;

  for (const key of Object.keys(bones)) {
    let parent = parents.get(bones[key].node);
    while (parent !== undefined && !byIndex.has(parent)) parent = parents.get(parent);
    const pkey = byIndex.get(parent);
    const node = new T.Object3D();
    node.name = key;
    node.position.copy(points[key]);
    if (pkey) node.position.sub(points[pkey]);
    a.boneMap.set(key, { node, restLocalQ: node.quaternion.clone(), restLocalPos: node.position.clone(), isNormalizedVrm: true, pkey });
  }

  for (const rec of a.boneMap.values()) {
    (a.boneMap.get(rec.pkey)?.node || a.modelRoot).add(rec.node);
  }

  const expressionValues = new Map();
  a.vrm = {
    scene: a.modelRoot,
    update() {},
    humanoid: { getNormalizedBoneNode: k => a.boneMap.get(k)?.node, getRawBoneNode: k => a.boneMap.get(k)?.node },
    expressionManager: {
      setValue(name, val) { expressionValues.set(name, val); },
      getValue(name) { return expressionValues.get(name) || 0; }
    }
  };
  a._expressionValues = expressionValues;

  a.legLength = points.hips.y - points.leftFoot.y;
  a.legSegments = {};
  for (const side of ['left', 'right']) {
    a.legSegments[side] = [
      points[side + 'UpperLeg'].distanceTo(points[side + 'LowerLeg']),
      points[side + 'LowerLeg'].distanceTo(points[side + 'Foot'])
    ];
  }
  a.startTime = 0;
  a.lastFrameTime = 0;
  a._captureSupportRest();
  return a;
}

WaifuVrmAnimator.prototype._initThree = function () {
  this.scene = new T.Scene();
  this.pivotGroup = new T.Group();
  this.scene.add(this.pivotGroup);
  this.camera = new T.PerspectiveCamera();
  this.renderer = { render() {} };
  this._tmpEuler = new T.Euler();
  this._tmpDeltaQ = new T.Quaternion();
  this._tmpConjQ = new T.Quaternion();
};
WaifuVrmAnimator.prototype.resize = function (h) { this.displayHeight = h; };

async function runCatalogTests() {
  console.log('Testing semantic action catalog and controller rules...');
  const ctrl = new WAIFU_VOICE_ACTIONS.VoiceActionController();

  // Rule 1: Rejected when voice session is not active
  assert.equal(ctrl.voiceSessionActive, false);
  const inactiveReq = ctrl.validate({ action: 'nod' });
  assert.equal(inactiveReq.ok, false, 'Must reject action when voice session is inactive');

  // Activate session
  ctrl.setVoiceSessionActive(true, 'seraphina', '3d');
  assert.equal(ctrl.voiceSessionActive, true);

  // Rule 2: Unknown actions rejected
  const unknownReq = ctrl.validate({ action: 'somersault' });
  assert.equal(unknownReq.ok, false);
  assert(unknownReq.error.includes('Unknown action ID'));

  // Rule 3: Provenance enforcement (physical routines require explicit user request)
  for (const phys of ['jump', 'pushup', 'bow', 'stretch', 'heart_pose']) {
    const contextual = ctrl.validate({ action: phys, provenance: 'contextual' });
    assert.equal(contextual.ok, false, `${phys} must not trigger contextually`);
    assert(contextual.error.includes('requires explicit user request'));

    const explicit = ctrl.validate({ action: phys, provenance: 'explicit' });
    assert.equal(explicit.ok, true, `${phys} must trigger explicitly`);
  }

  // Rule 4: Twerk is honestly reported as unsupported
  const twerkReq = ctrl.validate({ action: 'twerk', provenance: 'explicit' });
  assert.equal(twerkReq.ok, false);
  assert.equal(twerkReq.unsupported, true);
  assert(twerkReq.error.includes('unsupported'));

  // Rule 5: 2D Push-up is honestly reported as unsupported (no faked bitmap warping)
  ctrl.setVoiceSessionActive(true, 'seraphina', '2d');
  const pushup2d = ctrl.validate({ action: 'pushup', provenance: 'explicit' });
  assert.equal(pushup2d.ok, false);
  assert.equal(pushup2d.unsupported, true, '2D pushup must report unsupported honestly');

  // Switch back to 3D
  ctrl.setVoiceSessionActive(true, 'seraphina', '3d');

  // Rule 6: Contextual reaction cooldown
  const nod1 = ctrl.validate({ action: 'nod', provenance: 'contextual' });
  assert.equal(nod1.ok, true);
  ctrl.recordTrigger('nod');
  const nod2 = ctrl.validate({ action: 'nod', provenance: 'contextual' });
  assert.equal(nod2.ok, false);
  assert.equal(nod2.cooldown, true, 'Contextual reaction within cooldown must be rejected');

  // Explicit bypasses cooldown
  const nodExplicit = ctrl.validate({ action: 'nod', provenance: 'explicit' });
  assert.equal(nodExplicit.ok, true, 'Explicit request bypasses contextual cooldown');

  // Rule 7: Bounded clamping (intensity [0.1, 1.0], duration, repetitions)
  const clamped = ctrl.validate({ action: 'jump', provenance: 'explicit', intensity: 5.0, duration: 99.0, repetitions: 10 });
  assert.equal(clamped.ok, true);
  assert.equal(clamped.action.intensity, 1.0);
  assert(clamped.action.duration <= 12.0);
  assert.equal(clamped.action.repetitions, 2);

  // Rule 8: Absence from Playful automatic pool
  const routine = new WAIFU_SHARED.ActivityDirector(Math.random, 0);
  const brain = new WAIFU_SHARED.CompanionBrain();
  for (let i = 0; i < 100; i++) {
    const act = routine.pick(i * 10000, true);
    assert(!WAIFU_VOICE_ACTIONS.ALL_ACTIONS[act] || ['wave', 'dance', 'garden', 'walk'].includes(act), 'Only existing shared activities can also be voice requests');
    const mood = brain.tick(i * 100000, false, 'playful');
    assert(!WAIFU_VOICE_ACTIONS.ALL_ACTIONS[mood] || ['dance','garden','walk'].includes(mood), 'Only existing shared activities can also be brain activities');
  }

  for (const character of ['seraphina', 'gothic_red', 'demon_queen']) {
    ctrl.setVoiceSessionActive(true, character, '2d');
    for (const action of ['dance','garden','walk','bow','stretch','wave','nod','head_shake','fold_arms','turn_away','look_back','point','present','victory','heart_pose','ignore']) {
      assert(ctrl.validate({action,provenance:'explicit'}).ok, `${character} accepts ${action}`);
    }
    for (const expression of Object.keys(WAIFU_VOICE_ACTIONS.EXPRESSIONS)) {
      assert(ctrl.validate({expression,provenance:'explicit'}).ok, `${character} accepts ${expression}`);
    }
    assert.equal(ctrl.isActionSupported('wing_flare'), character === 'demon_queen');
  }

  console.log('Semantic controller and trigger rules verified successfully!');
}

async function run3DVoiceActionTests() {
  console.log('Testing native 3D voice actions and expression rendering...');
  for (const model of ['seraphina', 'gothic_red']) {
    const a = createRig(model);
    a.authoredMotion = await WaifuAuthoredMotion.create(a, await WaifuAuthoredMotion.fetchBuffer(model));
    await a.authoredMotion.loadVoiceActions();

    // Verify all 14 voice action clips exist in library
    const expectedClips = ['nod', 'head_shake', 'wave', 'fold_arms', 'turn_away', 'look_back', 'point', 'victory', 'present', 'heart_pose', 'bow', 'stretch', 'jump', 'pushup'];
    for (const name of expectedClips) {
      assert(a.authoredMotion.actions.has(name), `Missing voice action clip in ${model}: ${name}`);
    }

    if (model === 'gothic_red') {
      // Exercise the actual selected clip with a single consistent clock.
      a.playVoiceAction('pushup', {duration: 6.5, repetitions: 3});
      const start = a.voiceAction.start;
      assert.equal(a.voiceAction.repetitions, 1, 'A floor routine must fit its bounded completion budget');
      assert(Math.abs(a.voiceAction.until-start-7600)<1, 'Standing recovery must not be cut at 6.5 seconds');
      a.lastFrameTime=start;
      const previous = new Map();
      let contact=null,maxRate=0;
      for(let i=0;i<456;i++){
        a.setMouthOpen(.8);
        a.authoredMotion.renderFrame(start+i*1000/60);
        assert.equal(a.authoredMotion.name,'pushup','The tested body action must actually be playing');
        assert.equal(a._expressionValues.get('aa'),.8);
        a.pivotGroup.updateWorldMatrix(true,true);
        for(const [key,rec] of a.boneMap){
          if(previous.has(key))maxRate=Math.max(maxRate,previous.get(key).angleTo(rec.node.quaternion)*60);
          previous.set(key,rec.node.quaternion.clone());
        }
        if(i>=144&&i<=312){
          const hand=a.boneMap.get('leftHand').node.getWorldPosition(new T.Vector3());
          contact??=hand.clone();
          assert(hand.distanceTo(contact)<.001,'The planted hand must stay within 1 mm during the presses');
          assert(hand.y>.005&&hand.y<.04,'Wrist must remain just above the support plane');
        }
      }
      assert(maxRate<22,'Pushup entry/cycle/exit must not contain joint snaps');
      a.cancelVoiceAction();
      a.playVoiceAction('heart_pose');
      const heartStart=a.voiceAction.start;a.lastFrameTime=heartStart;
      for(let i=0;i<=96;i++)a.authoredMotion.renderFrame(heartStart+i*1000/60);
      a.pivotGroup.updateWorldMatrix(true,true);
      const left=a.boneMap.get('leftHand').node.getWorldPosition(new T.Vector3());
      const right=a.boneMap.get('rightHand').node.getWorldPosition(new T.Vector3());
      assert(left.distanceTo(right)<a.legLength*.18,'Heart hands must meet in front of the chest');
      a.cancelVoiceAction();
      a.microMotion=false;
      a.playVoiceAction('jump');
      assert.notEqual(a.authoredMotion.select(a.voiceAction.start+500).name,'jump','Disabled animation must not play voice movement');
      a.cancelVoiceAction();a.microMotion=true;
      const bow=a.authoredMotion.actions.get('bow'),load=a.authoredMotion.loadVoiceActions;
      a.authoredMotion.actions.delete('bow');
      let finishLoad;
      a.authoredMotion.loadVoiceActions=()=>new Promise(resolve=>{finishLoad=()=>{a.authoredMotion.actions.set('bow',bow);resolve();};});
      assert.equal(a.playVoiceAction('bow'),false);
      a.cancelVoiceAction();finishLoad();await new Promise(resolve=>setImmediate(resolve));
      assert.equal(a.voiceAction,null,'Finishing an asset load must not resurrect a cancelled request');
      a.authoredMotion.loadVoiceActions=load;
      console.log('Crimson: supported hands, completed recovery, continuous joints, heart contact and cancelled loading verified.');
    }

    // Test blush attachment to cheek coordinates
    a._initBlush();
    assert(a.blushGroup, 'Blush group must exist');
    assert.equal(a.blushGroup.parent, a.boneMap.get('head').node, 'Blush group must be parented to head bone');
    assert.equal(a.blushGroup.children.length, 2, 'Must have left and right cheek blush meshes');
    const leftCheek = a.blushGroup.children[0];
    const rightCheek = a.blushGroup.children[1];
    const expectedX = model === 'gothic_red' ? 0.029 : 0.038;
    assert(Math.abs(Math.abs(leftCheek.position.x) - expectedX) < 0.005, 'Left cheek X coordinate derived from face skin');
    assert(Math.abs(Math.abs(rightCheek.position.x) - expectedX) < 0.005, 'Right cheek X coordinate derived from face skin');

    // Test blush expression
    a.setExpression('blush', 0.8);
    assert(a.blushWeight > 0.5, 'Blush weight must be active');
    assert(a.blushMaterial.opacity > 0.4, 'Blush material opacity must be positive');
    assert.equal(a.blushGroup.visible, true, 'Blush group must be visible');

    a.setExpression('neutral', 0);
    assert.equal(a.blushWeight, 0, 'Blush must clear on neutral');
    assert.equal(a.blushGroup.visible, false, 'Blush group must hide on neutral');

    // Test asymmetric wink and blink composition (no double-closed eyelid)
    a.blinkUntil = 0;
    a.nextBlinkAt = Infinity; // Isolate the explicit wink from random blink scheduling.
    a.setExpression('wink', 1.0);
    let clock = 1000;
    a.lastFrameTime = clock;
    a.authoredMotion.renderFrame(clock);
    assert.equal(a._expressionValues.get('blinkLeft'), 1.0, 'Wink must close left eye');
    assert.equal(a._expressionValues.get('blinkRight'), 0.0, 'Right eye must stay open during wink');
    assert.equal(a._expressionValues.get('blink'), 0.0, 'Symmetric blink must not double-close eyelids');

    // Test voice lip sync ('aa') while major actions are playing (including pushup and dance)
    for (const testAction of ['pushup', 'jump', 'bow', 'dance']) {
      if (testAction === 'dance') {
        a.behavior = { id: 'dance', start: clock, until: clock + 10000, crimson: model === 'gothic_red' };
      } else {
        a.playVoiceAction(testAction, { duration: 5.0 });
      }

      // 1. Silent phase: mouthOpen = 0
      a.setMouthOpen(0.0);
      clock += 100;
      a.lastFrameTime = clock;
      a.authoredMotion.renderFrame(clock);
      assert.equal(a._expressionValues.get('aa'), 0.0, `Silent speech during ${testAction} must have aa = 0`);

      // 2. Active speech phase: mouthOpen = 0.8
      a.setMouthOpen(0.8);
      clock += 100;
      a.lastFrameTime = clock;
      a.authoredMotion.renderFrame(clock);
      assert.equal(a._expressionValues.get('aa'), 0.8, `Active speech lip sync during ${testAction} MUST have aa = 0.8`);

      // Clear
      a.cancelVoiceAction();
      a.behavior = null;
    }

    // Test playback continuity and ground contact for all voice action clips
    for (const act of expectedClips) {
      a.playVoiceAction(act, { duration: 3.0 });
      let maxSpeed = 0;
      let lowest = Infinity;
      const prev = new Map();

      for (let f = 0; f < 30; f++) {
        clock += 1000 / 60;
        a.lastFrameTime = clock;
        a.authoredMotion.renderFrame(clock);
        a.pivotGroup.updateWorldMatrix(true, true);

        for (const [key, rec] of a.boneMap) {
          const q = rec.node.quaternion;
          assert(q.toArray().every(Number.isFinite), `${model} ${act} ${key} finite quaternion`);
          if (prev.has(key)) {
            const spd = prev.get(key).angleTo(q) * 60;
            if (spd > maxSpeed) maxSpeed = spd;
            assert(spd < 25, `Discontinuous joint in ${model} ${act} ${key}: ${spd} rad/s`);
          }
          prev.set(key, q.clone());
        }

        for (const side of ['left', 'right']) {
          const foot = a.boneMap.get(side + 'Foot').node;
          const worldQ = foot.getWorldQuaternion(new T.Quaternion());
          const worldP = foot.getWorldPosition(new T.Vector3());
          for (const o of a.authoredMotion.metadata.soleOffsets[side]) {
            const p = new T.Vector3(...o).multiplyScalar(a.legLength).applyQuaternion(worldQ).add(worldP);
            lowest = Math.min(lowest, p.y);
          }
        }
      }

      if (act !== 'pushup') {
        assert(lowest > -0.035 * a.legLength, `Shoe penetrated floor during ${act}: ${lowest}`);
      }
      a.cancelVoiceAction();
    }
  }

  console.log('3D voice actions, blush geometry, wink composition, and lip-sync verified!');
}

async function run2DVoiceActionTests() {
  console.log('Testing 2D sprite voice actions and facial overlays...');
  const requestFrame = global.requestAnimationFrame;
  const cancelFrame = global.cancelAnimationFrame;
  global.requestAnimationFrame = () => 1;
  global.cancelAnimationFrame = () => {};
  let transform;
  let cheeks;
  const canvas = {
    getContext: () => ({
      save() {}, restore() {},
      translate(x, y) { transform ??= { x, y }; },
      rotate(angle) { if (transform && transform.angle === undefined) transform.angle = angle; },
      scale() {},
      drawImage() {}, clearRect() {}, fill() {}, fillRect() {},
      beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
      ellipse() {}, createRadialGradient() { cheeks++; return { addColorStop() {} }; }
    }),
    style: {}
  };

  for (const model of ['seraphina', 'gothic_red', 'demon_queen']) {
    const animator = new WaifuMeshAnimator(canvas, { modelKey: model });
    assert.equal(typeof animator.setExpression, 'function');
    assert.equal(typeof animator.setMouthOpen, 'function');
    assert.equal(typeof animator.setBlush, 'function');
    assert.equal(typeof animator.playVoiceAction, 'function');
    assert.equal(typeof animator.cancelVoiceAction, 'function');

    // Test expression & blush
    animator.setExpression('blush', 0.9);
    assert.equal(animator.apiExpression, 'blush');
    assert(animator.blushWeight > 0.5);

    // Test mouth open
    animator.setMouthOpen(0.8);
    assert.equal(animator.mouthOpenWeight, 0.8);

    // Test 2D gestures
    for (const act of ['nod', 'head_shake', 'wave', 'turn_away', 'bow', 'stretch', 'jump']) {
      const ok = animator.playVoiceAction(act, { duration: 2.5 });
      assert.equal(ok, true, `2D playVoiceAction must succeed for ${act}`);
      assert.equal(animator.voiceAction.name, act);
    }

    // Test cancellation
    animator.cancelVoiceAction();
    assert.equal(animator.voiceAction, null);
    assert.equal(animator.apiExpression, 'neutral');
    assert.equal(animator.mouthOpenWeight, 0.8, 'Cancelling a gesture leaves active speech alone');
    animator.setConversationMode(false);
    assert.equal(animator.mouthOpenWeight, 0);
    assert.equal(animator.speechMouthOpen, 0);
    assert.equal(animator.blushWeight, 0);

    animator.resize(250);
    animator.sprites.set('idle', {width:460,height:600});
    animator.setMicroMotion(false);
    assert.equal(animator.rafId, null, 'Idle animation is disabled outside a call');
    animator.setConversationMode(true);
    assert.notEqual(animator.rafId, null, 'Voice should start the draw loop even with idle animation off');
    const start = performance.now();
    transform = null;
    animator.renderFrame(start);
    assert(transform, 'Render an actual 2D idle frame');
    const idleAnchor = transform.y;
    const idleAngle = transform.angle;
    animator.showVoiceListening();
    transform = null;
    animator.renderFrame(start + 100);
    assert(Math.abs(transform.angle - idleAngle) > .008, `${model} visibly leans while listening`);
    animator.setExpression('blush', .9);
    cheeks = 0;
    transform = null;
    animator.renderFrame(start + 300);
    assert.equal(cheeks, 2, `${model} draws blush on both cheeks`);
    animator.playVoiceAction('jump', {duration:.92});
    const jumpStart = animator.voiceAction.start;
    transform = null;
    animator.renderFrame(jumpStart + 450);
    assert(transform.y < idleAnchor - 12, `${model} visibly lifts off the baseline`);
    let beforeLanding = 0;
    let landingPeak = 0;
    for (let offset = 460; offset < 2200; offset += 1000 / 60) {
      animator.renderFrame(jumpStart + offset);
      const displacement = Math.abs(animator.chestOffset);
      if (offset < 708) beforeLanding = displacement;
      else landingPeak = Math.max(landingPeak, displacement);
    }
    assert(beforeLanding < .5, `${model} takeoff motion diminishes before landing`);
    assert(landingPeak > (model === 'demon_queen' ? 3 : 5) &&
      landingPeak <= (model === 'demon_queen' ? 6.5 : 9),
      `${model} has visible, bounded chest follow-through on landing`);
    assert.equal(animator.chestOffset, 0, 'The landing motion settles completely');
    animator.reducedMotion = { matches:true };
    animator.chestTap = true;
    animator.renderFrame(jumpStart + 2217);
    assert.equal(animator.chestOffset, 0, 'Reduced motion leaves the garment still');
    animator.cancelVoiceAction();
    animator.setConversationMode(false);
    assert.equal(animator.voiceListenUntil, 0);
    assert.equal(animator.voiceListenWeight, 0);
    assert.equal(animator.rafId, null, 'Voice should release the draw loop when the call ends');
  }

  global.requestAnimationFrame = requestFrame;
  global.cancelAnimationFrame = cancelFrame;
  console.log('2D sprite voice actions and expressions verified successfully!');
}

(async () => {
  await runCatalogTests();
  await run3DVoiceActionTests();
  await run2DVoiceActionTests();
  console.log('\n=============================================');
  console.log('ALL VOICE ACTION TEST SUITES PASSED CLEANLY!');
  console.log('=============================================\n');
})().catch(err => {
  console.error(err);
  process.exit(1);
});

