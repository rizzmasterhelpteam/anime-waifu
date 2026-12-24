const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'mobile/assets/animations/seraphina/dance.json')));
const pageTime = index => (index * manifest.framesPerPage + 1) * 1000 / manifest.fps;
let delayPage = null;
const delayed = new Map();
const bitmaps = [];
const scope = {
  Blob, AbortSignal,
  chrome: {runtime: {getURL: value => value}},
  fetch: async url => ({
    ok: true,
    json: async () => manifest,
    arrayBuffer: async () => Uint8Array.of(Number(url.match(/dance-(\d+)/)[1])).buffer,
  }),
  createImageBitmap: async blob => {
    const page = new Uint8Array(await blob.arrayBuffer())[0];
    if (page === delayPage) await new Promise(resolve => delayed.set(page, resolve));
    const bitmap = {page, closed: false, close() {this.closed = true;}};
    bitmaps.push(bitmap);
    return bitmap;
  },
};
vm.createContext(scope);
vm.runInContext(fs.readFileSync(path.join(root, 'shared/dance-player.js'), 'utf8'), scope);

(async () => {
  const player = new scope.WAIFU_DANCE.SpriteDance();
  await player.prepare('seraphina');
  let clears = 0, draws = 0;
  const ctx = {save() {}, restore() {}, drawImage(bitmap) {
    assert(!bitmap.closed, 'A displayed dance page must stay alive');draws++;
  }};
  const paint = time => player.draw(ctx, {start: 0}, time, 0, 0, 320, 420, () => clears++, true);

  assert(paint(pageTime(0)));
  // A layout resize or another pose can clear the canvas between two calls
  // for the same 24fps cel. It must be repainted rather than deduplicated.
  assert(paint(pageTime(0)));
  assert.equal(draws, 2);
  assert.equal(clears, 2);

  delayPage = 2;
  assert(paint(pageTime(1)));
  await new Promise(resolve => setImmediate(resolve));
  assert(delayed.has(2));
  const previous = clears;
  assert.equal(paint(pageTime(2)), false);
  assert.equal(clears, previous, 'A missing atlas must preserve the previous complete frame');
  assert.equal(paint(pageTime(4)), false);
  await new Promise(resolve => setImmediate(resolve));
  delayed.get(2)();
  await Promise.all([...player.pending.values()]);
  assert(!player.pages.has(2), 'A late page must be discarded after playback has passed it');
  assert(player.pages.size <= 2);
  assert(paint(pageTime(4)));

  delayPage = 6;
  assert(paint(pageTime(5)));
  await new Promise(resolve => setImmediate(resolve));
  player.release();
  delayed.get(6)();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(player.pages.size, 0, 'A cancelled dance must not be repopulated by decoding');
  assert(bitmaps.every(bitmap => bitmap.closed), 'All decoded pages must be closed after release');

  // Android's opaque path publishes a complete independent cel, not a clear
  // followed by an atlas upload. Holding a late frame also survives a resize.
  delayPage=null;
  const celLayers=[];
  scope.document={createElement:()=>{
    const layer={globalCompositeOperation:'source-over',uploads:0,drawImage(bitmap){assert(!bitmap.closed);assert.equal(this.globalCompositeOperation,'copy');this.uploads++;}};
    celLayers.push(layer);return {width:0,height:0,getContext:()=>layer};
  }};
  const atomic=new scope.WAIFU_DANCE.SpriteDance();await atomic.prepare('seraphina');
  const front={canvas:{width:320,height:420},globalCompositeOperation:'source-over',globalAlpha:1,uploads:0,
    save(){},restore(){},drawImage(cel){assert.equal(this.globalCompositeOperation,'copy');assert.equal(cel,atomic.cel);this.uploads++;}};
  let commits=0;const publish=t=>atomic.draw(front,{start:0},t,0,0,front.canvas.width,front.canvas.height,()=>commits++,true);
  assert(publish(0));assert(publish(16));assert.equal(front.uploads,1);assert.equal(celLayers[0].uploads,1);
  assert(publish(42));assert.equal(front.uploads,2);
  delayPage=2;assert(publish(pageTime(1)));await new Promise(resolve=>setImmediate(resolve));
  const readyIndex=atomic.celIndex,previousUploads=front.uploads;
  assert.equal(publish(pageTime(2)),false);assert.equal(front.uploads,previousUploads);assert.equal(atomic.celIndex,readyIndex);
  front.canvas.width=480;assert.equal(publish(pageTime(2)),false);assert.equal(front.uploads,previousUploads+1,'Resize must restore the actual last dance cel, not idle');
  delayed.get(2)();await Promise.all([...atomic.pending.values()]);assert(publish(pageTime(2)));assert(atomic.celIndex>readyIndex);
  assert.equal(commits,front.uploads);atomic.release();assert.equal(atomic.cel,null);

  // A delayed first paint still starts at idle. The finishing idle cel must
  // be ready before the final activity timer, with a fixed width in between.
  delayPage=null;
  const early = new scope.WAIFU_DANCE.SpriteDance();
  await early.prepare('gothic_red');
  const surface = {canvas:{width:320,height:420},save(){},restore(){},drawImage(){}};
  const displayEarly = ms => early.draw(surface,{start:0},ms,0,0,320,420,undefined,true);
  assert(displayEarly(0));
  assert.equal(early.prefetch.index,2);
  const lastTime = (manifest.framesPerPage - 0.5)*1000/manifest.fps;
  assert(displayEarly(lastTime));
  await Promise.all([...early.pending.values()]);
  assert.deepEqual([...early.pages.keys()], [1,2]);
  assert(displayEarly(lastTime+5), "retained last page cel must be available");
  assert.equal(early.pending.size,0,"no redundant decode while displaying the retained cel");
  assert(displayEarly(pageTime(1)));
  early.release();
  assert.equal(early.prefetch,null);
  const atlasDraws = [];
  scope.document = {createElement() {
    const layer = {save() {}, restore() {}, drawImage(...args) { atlasDraws.push(args); }};
    return {getContext: () => layer};
  }};
  const aligned = new scope.WAIFU_DANCE.SpriteDance();
  await aligned.prepare('seraphina');
  const idle = {};
  const behavior = {start: 0, until: 10000};
  const destination = {canvas: {width: 320, height: 420}, save() {}, restore() {}, drawImage() {}};
  const display = now => aligned.draw(destination, behavior, now, 0, 0, 320, 420, undefined, true, idle);
  assert(display(140));
  assert.equal(aligned.celIndex, 0);
  assert.equal(atlasDraws.at(-1)[0], idle);
  assert(display(191));
  const edgeDraw = atlasDraws.find(args => args.length === 9);
  assert(edgeDraw);
  assert.equal(edgeDraw[7], manifest.width * 1.11);
  const near = (a, b) => Math.abs(a - b) < 0.001;
  assert(near(edgeDraw[6] + edgeDraw[8] * 821 / 840, manifest.height * 816 / 840));
  assert.equal(display(9950), false); // Load the last page on demand.
  await Promise.all([...aligned.pending.values()]);
  assert(display(9950));
  assert.equal(aligned.celIndex, manifest.frameCount - 1);
  assert.equal(atlasDraws.at(-1)[0], idle);
  aligned.release();
  console.log('Dance flicker regressions passed: bounded atlas cache, cancellation, one atomic presentation per cel, and retained frame during resize/decode.');
})().catch(error => {console.error(error);process.exitCode = 1;});
