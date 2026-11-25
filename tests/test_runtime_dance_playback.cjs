const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert/strict');

const root = path.join(__dirname, '..');
for (const file of ['vendor/vrm-bundle.js', 'shared/defaults.js', 'shared/dance-player.js', 'content/secondary-motion.js', 'content/authored-motion.js', 'content/vrm-animator.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(root, file), 'utf8'));
}
const T = WAIFU_VRM_VENDOR.THREE;
global.chrome = { runtime: { getURL: p => p } };
global.fetch = async p => new Response(fs.readFileSync(path.join(root, p)));

WaifuVrmAnimator.prototype._initThree = function() {
  this.scene = new T.Scene();
  this.pivotGroup = new T.Group();
  this.scene.add(this.pivotGroup);
  this.camera = new T.PerspectiveCamera();
  this.renderer = { render() {} };
  this._tmpEuler = new T.Euler();
  this._tmpDeltaQ = new T.Quaternion();
  this._tmpConjQ = new T.Quaternion();
};
WaifuVrmAnimator.prototype.resize = function(h) { this.displayHeight = h; };

function createRig(model) {
  const bytes = fs.readFileSync(path.join(root, 'assets/models', model === 'seraphina' ? 'seraphina.vrm' : 'companion_alt.vrm'));
  const j = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12))), parents = new Map();
  j.nodes.forEach((n, i) => (n.children || []).forEach(c => parents.set(c, i)));
  function matrix(i) {
    const n = j.nodes[i], m = new T.Matrix4().compose(new T.Vector3(...(n.translation || [0, 0, 0])), new T.Quaternion(...(n.rotation || [0, 0, 0, 1])), new T.Vector3(...(n.scale || [1, 1, 1])));
    return parents.has(i) ? matrix(parents.get(i)).multiply(m) : m;
  }
  const bones = j.extensions.VRMC_vrm.humanoid.humanBones, byIndex = new Map(Object.entries(bones).map(([k, b]) => [b.node, k]));
  const points = Object.fromEntries(Object.entries(bones).map(([k, b]) => [k, new T.Vector3().setFromMatrixPosition(matrix(b.node))]));
  const a = new WaifuVrmAnimator({ style: {} }, { modelKey: model, height: 440 });
  a.modelRoot = new T.Group();
  a.pivotGroup.add(a.modelRoot);
  a.modelHeight = points.head.y + points.head.y * 0.12;
  a.isVrmModel = true;
  for (const key of Object.keys(bones)) {
    let parent = parents.get(bones[key].node);
    while (parent !== undefined && !byIndex.has(parent)) parent = parents.get(parent);
    const pkey = byIndex.get(parent), node = new T.Object3D();
    node.name = key;
    node.position.copy(points[key]);
    if (pkey) node.position.sub(points[pkey]);
    a.boneMap.set(key, { node, restLocalQ: node.quaternion.clone(), restLocalPos: node.position.clone(), isNormalizedVrm: true, pkey });
  }
  for (const rec of a.boneMap.values()) (a.boneMap.get(rec.pkey)?.node || a.modelRoot).add(rec.node);
  const expressionsApplied = {};
  a._applyExpression = (k, v) => { expressionsApplied[k] = v; };
  a.expressionsApplied = expressionsApplied;
  a.vrm = {
    scene: a.modelRoot,
    update() {},
    expressionManager: {
      setValue(name, val) { expressionsApplied[name] = val; }
    },
    humanoid: {
      getNormalizedBoneNode: k => a.boneMap.get(k)?.node,
      getRawBoneNode: k => a.boneMap.get(k)?.node
    }
  };
  a.legLength = points.hips.y - points.leftFoot.y;
  a.legSegments = {};
  for (const side of ['left', 'right']) {
    a.legSegments[side] = [points[side + 'UpperLeg'].distanceTo(points[side + 'LowerLeg']), points[side + 'LowerLeg'].distanceTo(points[side + 'Foot'])];
  }
  a.startTime = 0;
  a.lastFrameTime = 0;
  a._captureSupportRest();
  return a;
}

(async () => {
  console.log('Testing full dance playback and facial morph bounds...');
  for (const model of ['seraphina', 'gothic_red']) {
    console.log('--- Testing model:', model);
    const a = createRig(model);
    a.authoredMotion = await WaifuAuthoredMotion.create(a, await WaifuAuthoredMotion.fetchBuffer(model));
    assert(a.authoredMotion, 'Authored motion must load');
    
    const dur = await a.prepareDance();
    assert.equal(dur, 10, 'Dance duration must be 10s');
    
    let clock = 1000;
    a.behavior = { id: 'dance', start: clock, until: clock + 10000, crimson: model === 'gothic_red', manual: true };
    
    let armMoves = 0;
    let prevQ = null;
    let maxBlinkLeft = 0, maxBlinkRight = 0, maxBlink = 0, maxHappy = 0;
    let maxSilentAa = 0;
    let speakingAaChecked = false;
    
    for (let frame = 0; frame <= 600; frame++) {
      clock += 1000 / 60;
      
      // Simulate speech arrival during active dance performance (frames 180 to 240, t ~ 3.0s to 4.0s)
      const isSpeakingFrame = frame >= 180 && frame <= 240;
      a.mouthOpenWeight = isSpeakingFrame ? 0.8 : 0.0;
      
      a.renderFrame(clock);
      
      const armQ = a.boneMap.get('leftUpperArm').node.quaternion.clone();
      if (prevQ && armQ.angleTo(prevQ) > 0.001) armMoves++;
      prevQ = armQ;
      
      const sel = a.authoredMotion.name;
      if (frame < 600) {
        assert.equal(sel, 'dance', 'Selection must be dance during active performance');
      }
      
      // Verify speaking assertion while active action is actually dance
      if (frame === 210) {
        assert.equal(sel, 'dance', 'Action must be dance while speaking assertion runs');
        assert.equal(a.expressionsApplied.aa, 0.8, 'Speaking dance must honor requested mouth weight (0.8) while dancing');
        speakingAaChecked = true;
      }
      
      // Track expressions
      if (a.expressionsApplied.blinkLeft !== undefined) maxBlinkLeft = Math.max(maxBlinkLeft, a.expressionsApplied.blinkLeft);
      if (a.expressionsApplied.blinkRight !== undefined) maxBlinkRight = Math.max(maxBlinkRight, a.expressionsApplied.blinkRight);
      if (a.expressionsApplied.blink !== undefined) maxBlink = Math.max(maxBlink, a.expressionsApplied.blink);
      if (a.expressionsApplied.happy !== undefined) maxHappy = Math.max(maxHappy, a.expressionsApplied.happy);
      
      if (!isSpeakingFrame) {
        if (a.expressionsApplied.aa !== undefined) maxSilentAa = Math.max(maxSilentAa, a.expressionsApplied.aa);
      }
    }
    
    assert(speakingAaChecked, 'Speaking assertion during active dance must have executed');
    console.log(model, 'arm movement frames:', armMoves, '/ 600');
    assert(armMoves > 300, 'Arm must animate dynamically during dance');
    console.log(model, 'Expressions during silent dance phases:', { maxBlink, maxBlinkLeft, maxBlinkRight, maxHappy, maxSilentAa });
    assert.equal(maxSilentAa, 0, 'Silent dance phases must keep mouth closed (maxSilentAa === 0)');
    assert(maxHappy <= 0.035, 'Dance must not force happy compound expression');
    assert(maxBlink <= 1.0 && maxBlinkLeft <= 1.0 && maxBlinkRight <= 1.0, 'Eyelid weights must stay <= 1.0');
  }
  console.log('TEST PASSED SUCCESSFULLY!');
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
