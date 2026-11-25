const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
vm.runInThisContext(fs.readFileSync(path.join(root, 'vendor/vrm-bundle.js'), 'utf8'));
const T = WAIFU_VRM_VENDOR.THREE;

function parseGlb(buffer) {
  const dataView = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const magic = dataView.getUint32(0, true);
  assert.equal(magic, 0x46546c67, 'Valid GLB magic');
  const jsonLen = dataView.getUint32(12, true);
  const jsonChunk = new Uint8Array(buffer.buffer, buffer.byteOffset + 20, jsonLen);
  const jsonStr = new TextDecoder('utf-8').decode(jsonChunk);
  const doc = JSON.parse(jsonStr);
  const binOffset = 20 + jsonLen;
  const binLen = dataView.getUint32(binOffset, true);
  const binData = new Uint8Array(buffer.buffer, buffer.byteOffset + binOffset + 8, binLen);
  return { doc, binData };
}

function getVrmRestPositions(vrmDoc) {
  const nodes = vrmDoc.nodes;
  const humanBones = vrmDoc.extensions?.VRMC_vrm?.humanoid?.humanBones || {};

  const parentMap = new Map();
  nodes.forEach((n, idx) => {
    (n.children || []).forEach(ch => parentMap.set(ch, idx));
  });

  function getWorldRest(nodeIdx) {
    const path = [];
    let curr = nodeIdx;
    while (parentMap.has(curr)) {
      path.push(curr);
      curr = parentMap.get(curr);
    }
    path.push(curr);
    path.reverse();

    const pos = new T.Vector3(0, 0, 0);
    const rot = new T.Quaternion();
    for (const idx of path) {
      const n = nodes[idx];
      const t = new T.Vector3(...(n.translation || [0, 0, 0]));
      const r = new T.Quaternion(...(n.rotation || [0, 0, 0, 1]));
      pos.add(t.applyQuaternion(rot));
      rot.multiply(r);
    }
    return pos;
  }

  const restPositions = {};
  for (const [boneName, info] of Object.entries(humanBones)) {
    restPositions[boneName] = getWorldRest(info.node);
  }
  return restPositions;
}

function getRigPositionsFromVrm(doc, binData, animName, tTarget, vrmRest) {
  const anim = doc.animations.find(a => a.name === animName);
  assert(anim, 'Animation ' + animName + ' found');
  const nodes = doc.nodes.map(n => n.name);

  const parents = {
    hips: null, spine: 'hips', chest: 'spine', upperChest: 'chest',
    neck: 'upperChest', head: 'neck',
    leftShoulder: 'upperChest', leftUpperArm: 'leftShoulder',
    leftLowerArm: 'leftUpperArm', leftHand: 'leftLowerArm',
    rightShoulder: 'upperChest', rightUpperArm: 'rightShoulder',
    rightLowerArm: 'rightUpperArm', rightHand: 'rightLowerArm',
    leftUpperLeg: 'hips', leftLowerLeg: 'leftUpperLeg', leftFoot: 'leftLowerLeg',
    rightUpperLeg: 'hips', rightLowerLeg: 'rightUpperLeg', rightFoot: 'rightLowerLeg'
  };

  const channelMap = new Map();
  for (const ch of anim.channels) {
    const node = nodes[ch.target.node];
    const sampler = anim.samplers[ch.sampler];
    const accIn = doc.accessors[sampler.input];
    const bvIn = doc.bufferViews[accIn.bufferView];
    const times = new Float32Array(binData.buffer, binData.byteOffset + (bvIn.byteOffset || 0) + (accIn.byteOffset || 0), accIn.count);
    const accOut = doc.accessors[sampler.output];
    const bvOut = doc.bufferViews[accOut.bufferView];
    const dim = ch.target.path === 'rotation' ? 4 : 3;
    const vals = new Float32Array(binData.buffer, binData.byteOffset + (bvOut.byteOffset || 0) + (accOut.byteOffset || 0), accOut.count * dim);
    channelMap.set(node + ':' + ch.target.path, { times, vals, dim });
  }

  // Sample quaternions at target time
  const quats = new Map();
  for (const bone of Object.keys(parents)) {
    const entry = channelMap.get(bone + ':rotation');
    if (!entry) {
      quats.set(bone, new T.Quaternion());
      continue;
    }
    const { times, vals } = entry;
    let idx = 0;
    while (idx < times.length - 1 && times[idx + 1] <= tTarget) idx++;
    const t0 = times[idx], t1 = times[Math.min(idx + 1, times.length - 1)];
    const q0 = new T.Quaternion(vals[idx * 4], vals[idx * 4 + 1], vals[idx * 4 + 2], vals[idx * 4 + 3]);
    if (t0 === t1 || idx >= times.length - 1) {
      quats.set(bone, q0);
    } else {
      const u = Math.max(0, Math.min(1, (tTarget - t0) / (t1 - t0)));
      const q1 = new T.Quaternion(vals[(idx + 1) * 4], vals[(idx + 1) * 4 + 1], vals[(idx + 1) * 4 + 2], vals[(idx + 1) * 4 + 3]);
      quats.set(bone, q0.slerp(q1, u));
    }
  }

  // Forward kinematics using true VRM rest offsets derived from shipped VRM
  const worldRot = new Map();
  const worldPos = new Map();
  for (const [bone, parent] of Object.entries(parents)) {
    const localQ = quats.get(bone) || new T.Quaternion();
    if (!parent) {
      worldRot.set(bone, localQ.clone());
      worldPos.set(bone, new T.Vector3(0, 0, 0));
    } else {
      const pRot = worldRot.get(parent);
      const pPos = worldPos.get(parent);
      worldRot.set(bone, pRot.clone().multiply(localQ));
      const restOffset = (vrmRest[bone] || new T.Vector3()).clone().sub(vrmRest[parent] || new T.Vector3());
      worldPos.set(bone, pPos.clone().add(restOffset.applyQuaternion(pRot)));
    }
  }

  return { worldPos, worldRot };
}

function checkMeshPrimitiveTopology(doc, binData, prim, name) {
  const indAcc = doc.accessors[prim.indices];
  const indBv = doc.bufferViews[indAcc.bufferView];
  const indOffset = (indBv.byteOffset || 0) + (indAcc.byteOffset || 0);
  const isUint32 = indAcc.componentType === 5125;
  const indices = isUint32
    ? new Uint32Array(binData.buffer, binData.byteOffset + indOffset, indAcc.count)
    : new Uint16Array(binData.buffer, binData.byteOffset + indOffset, indAcc.count);

  const posAcc = doc.accessors[prim.attributes.POSITION];
  const posBv = doc.bufferViews[posAcc.bufferView];
  const posOffset = (posBv.byteOffset || 0) + (posAcc.byteOffset || 0);
  const verts = new Float32Array(binData.buffer, binData.byteOffset + posOffset, posAcc.count * 3);

  const normAcc = doc.accessors[prim.attributes.NORMAL];
  const normBv = doc.bufferViews[normAcc.bufferView];
  const normOffset = (normBv.byteOffset || 0) + (normAcc.byteOffset || 0);
  const norms = new Float32Array(binData.buffer, binData.byteOffset + normOffset, normAcc.count * 3);

  // Check duplicate triangles
  const faceCounts = new Map();
  let duplicateCount = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]].sort((a, b) => a - b).join(':');
    const c = (faceCounts.get(tri) || 0) + 1;
    faceCounts.set(tri, c);
    if (c === 2) duplicateCount++;
  }

  // Calculate average normal Z component
  let sumZ = 0;
  for (let i = 2; i < norms.length; i += 3) sumZ += norms[i];
  const meanZ = sumZ / (norms.length / 3);

  console.log(`  ${name}: verts=${posAcc.count}, tris=${indices.length / 3}, duplicates=${duplicateCount}, meanNormalZ=${meanZ.toFixed(3)}`);
  assert.equal(duplicateCount, 0, `${name} must contain zero duplicate/reversed coincident triangles`);
  return { vertexCount: posAcc.count, triangleCount: indices.length / 3, duplicateCount, meanZ };
}

(async () => {
  console.log('Running targeted regression checks for visual quality...');

  // 1. Seraphina VRM derivation & dance waist gesture checks
  const seraVrmBuffer = fs.readFileSync(path.join(root, 'assets/models/seraphina.vrm'));
  const seraVrmParsed = parseGlb(seraVrmBuffer);
  const seraVrmRest = getVrmRestPositions(seraVrmParsed.doc);

  const seraAnimBuffer = fs.readFileSync(path.join(root, 'assets/animations/seraphina/authored-actions.glb'));
  const seraAnimParsed = parseGlb(seraAnimBuffer);
  const seraMeta = seraAnimParsed.doc.extras.clips.dance;

  assert.equal(seraMeta.loop, false, 'Dance loop must be false (no forced loop closure)');
  assert.equal(seraMeta.seamBlendSeconds, 0, 'Dance seamBlendSeconds must be 0');
  assert(seraMeta.airborneHeightLegLengths > 0, 'Dance must preserve source-supported airborne movement');

  const seraAt9_5 = getRigPositionsFromVrm(seraAnimParsed.doc, seraAnimParsed.binData, 'dance', 9.5, seraVrmRest);
  const leftHand = seraAt9_5.worldPos.get('leftHand');
  const leftLowerArm = seraAt9_5.worldPos.get('leftLowerArm');
  const chest = seraAt9_5.worldPos.get('chest');
  const spine = seraAt9_5.worldPos.get('spine');

  console.log('Seraphina at 9.5s (derived from shipped VRM):');
  console.log('  Left hand pos:', leftHand);
  console.log('  Left elbow pos:', leftLowerArm);
  console.log('  Spine pos:', spine);
  console.log('  Chest pos:', chest);

  // Proximity to actual avatar waist surface:
  // Seraphina Body mesh lateral waist apex is at x = 0.121m, y ~ 0.05m
  const waistSurfaceX = 0.1210;
  const waistProximity = Math.abs(leftHand.x - waistSurfaceX);
  console.log(`  Wrist proximity to waist surface: ${(waistProximity * 100).toFixed(2)} cm`);

  assert(leftHand.y < chest.y, 'Left hand must be below chest on waist');
  assert(waistProximity <= 0.035, `Left hand must rest directly against waist surface (within 3.5cm, actual: ${(waistProximity * 100).toFixed(2)} cm)`);
  assert(leftLowerArm.x > 0.15, 'Left elbow must flare naturally outward to the side');

  // 2. Gothic Red dance checks
  const redBuffer = fs.readFileSync(path.join(root, 'assets/animations/gothic_red/authored-actions.glb'));
  const redParsed = parseGlb(redBuffer);
  const redMeta = redParsed.doc.extras.clips.dance;

  assert.equal(redMeta.loop, false, 'Gothic Red dance loop must be false');
  assert.equal(redMeta.seamBlendSeconds, 0, 'Gothic Red dance seamBlendSeconds must be 0');
  assert(redMeta.airborneHeightLegLengths > 0, 'Gothic Red dance must preserve source-supported airborne movement');

  // 3. Crimson model geometry and topology checks
  const altBuffer = fs.readFileSync(path.join(root, 'assets/models/companion_alt.vrm'));
  const altParsed = parseGlb(altBuffer);
  const designB = Boolean(altParsed.doc.asset.extras?.crimsonDesignB);
  const mesh5 = designB
    ? altParsed.doc.meshes.find(m=>m.primitives.some(p=>altParsed.doc.materials[p.material].name==='DesignB_Ivory'))
    : altParsed.doc.meshes[5];
  assert(mesh5, 'Crimson wardrobe exists');
  if (!designB) assert.equal(mesh5.primitives.length, 9, 'Legacy wardrobe has 9 primitives');
  const cravat = designB ? mesh5.primitives.find(p=>altParsed.doc.materials[p.material].name==='DesignB_Ivory') : mesh5.primitives[3];
  const ribbon = designB ? mesh5.primitives.find(p=>altParsed.doc.materials[p.material].name==='DesignB_RubySatin') : mesh5.primitives[8];

  console.log('Crimson model topology & duplicate checks:');
  const prim3Check = checkMeshPrimitiveTopology(altParsed.doc, altParsed.binData, cravat, 'Sculpted Cravat');
  const prim8Check = checkMeshPrimitiveTopology(altParsed.doc, altParsed.binData, ribbon, 'Hair Ribbon Bow');

  assert(prim3Check.vertexCount >= 400, 'Cravat is 3-tier ruffles');
  assert(prim8Check.vertexCount >= 250, 'Hair bow has volumetric loops & tails');

  // 4. Synchronized comparison board verification
  console.log('Verifying generated comparison boards...');
  const seraBoard = path.join(root, 'tests/visual_review/seraphina_dance_synchronized_comparison.png');
  const redBoard = path.join(root, 'tests/visual_review/gothic_red_dance_synchronized_comparison.png');

  assert(fs.existsSync(seraBoard), 'Seraphina comparison board must exist');
  assert(fs.existsSync(redBoard), 'Crimson comparison board must exist');
  assert(fs.statSync(seraBoard).size > 100000, 'Seraphina comparison board must contain rendered images (>100KB)');
  assert(fs.statSync(redBoard).size > 100000, 'Crimson comparison board must contain rendered images (>100KB)');
  console.log(`  Seraphina board: ${fs.statSync(seraBoard).size} bytes`);
  console.log(`  Crimson board: ${fs.statSync(redBoard).size} bytes`);

  console.log('\nAll targeted validation checks passed successfully!');
})().catch(err => {
  console.error('\nTargeted regression check failed:', err);
  process.exitCode = 1;
});
