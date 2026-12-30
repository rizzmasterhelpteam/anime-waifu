(function (root) {
  "use strict";

  const {
    SPRITE_POSES,
    WALK_SPRITES = {},
    EXTRA_SPRITES = {},
    ALL_SPRITE_FILES = {}
  } = root.WAIFU_SHARED;

  const SPRITE_FILE_MAP = Object.keys(ALL_SPRITE_FILES).length > 0
    ? ALL_SPRITE_FILES
    : Object.assign(
        {},
        Object.fromEntries(Object.entries(SPRITE_POSES).map(([k, v]) => [k, v.file])),
        WALK_SPRITES,
        EXTRA_SPRITES
      );

  const WALK_FRAMES = ["walk_left", "walk_pass_left", "walk_contact_right", "walk_pass_right"];
  const JUMP_TAKEOFF = .21;
  const JUMP_LANDING = .77;
  const CHEST_DRAW_THRESHOLD = .25;
  // Local garment patches in the registered 460 × 600 sprite coordinates.
  // Outfit-specific spring response; armor settles faster than fitted fabric.
  const CHEST_RIGS = {
    seraphina: {
      hz: 2.9, damping: .43, gain: 1.1, limit: 9,
      patches: { idle: [181, 274, 73, 48], wave: [181, 274, 73, 48], wave_alt: [181, 274, 73, 48],
        walk: [151, 273, 62, 47], celebrate: [170, 271, 76, 49] }
    },
    gothic_red: {
      hz: 3.2, damping: .47, gain: 1.08, limit: 8,
      patches: { idle: [180, 280, 66, 57], wave: [180, 280, 66, 57],
        walk: [183, 275, 42, 50], celebrate: [178, 280, 68, 57] }
    },
    demon_queen: {
      hz: 3.7, damping: .55, gain: .95, limit: 6.5,
      patches: { idle: [207, 312, 55, 56], wave: [207, 312, 55, 56],
        walk: [178, 314, 51, 49], celebrate: [203, 281, 74, 63],
        staffStamp_0: [204, 293, 53, 51], staffStamp_1: [205, 349, 57, 50],
        staffStamp_2: [207, 298, 55, 55] }
    }
  };
  // Mouth bounds in the original 460 × 600 drawings. The open-mouth plates are
  // painted in each character's wave pose and share her original lip colors.
  const VOICE_CHEEKS = {
    seraphina: {x:[180, 280], y:185, color:"235,70,110"},
    gothic_red: {x:[182, 266], y:205, color:"225,45,75"},
    demon_queen: {x:[181, 263], y:251, color:"224,73,105"}
  };
  // Registered idle and closed eye regions [x, y, width, height, sourceX, sourceY].
  // Use the unobstructed eye for winks. Riha's second lid mirrors her first.
  const EXPRESSION_LIDS = {
    seraphina: [[229,139,70,51,214,143]],
    gothic_red: [[229,154,72,52,233,162],[138,165,67,52,142,157]],
    demon_queen: [[231,209,71,40,234,230],[138,211,71,40,234,230]]
  };
  // Stay just inside the painted lash line. Red highlights in the lash and
  // hair otherwise get mistaken for iris pixels during a sideways glance.
  const RED_GAZE_PATHS = {
    demon_queen: [
      "M162 226 Q186 227 204 233 Q201 247 181 244 Q166 243 162 226Z",
      "M237 233 Q254 226 277 225 Q273 244 256 243 Q239 244 237 233Z"
    ],
    gothic_red: [
      "M154 185 Q171 172 190 180 Q199 189 191 201 Q182 211 166 201Z",
      "M237 182 Q252 167 282 172 Q279 197 261 198 Q244 199 237 182Z"
    ]
  };
  const SPEECH_ART = {
    seraphina: { idle: [222, 209], open: [222, 208], width: 46, height: 30,
      think:[206,208], celebrate:[206,206], walk:[161,213] },
    gothic_red: { idle: [220, 228], open: [220, 224], victory: [219, 218], width: 50, height: 35,
      think:[204,224], celebrate:[218,223], walk:[168,217], pass:[168,215] },
    demon_queen: { idle: [220, 261], width: 44, height: 28,
      think:[223,266], celebrate:[232,233], wave:[238,318], walk:[158,276], pass:[158,274] }
  };

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  const EYE_ROIS = [
    { x0: 148, y0: 130, w: 64, h: 62 },
    { x0: 224, y0: 128, w: 74, h: 62 }
  ];
  const RED_EYE_ROIS = {
    gothic_red: [
      { x0: 151, y0: 172, w: 53, h: 43 },
      { x0: 232, y0: 159, w: 56, h: 48 }
    ],
    demon_queen: [
      { x0: 151, y0: 212, w: 62, h: 42 },
      { x0: 230, y0: 210, w: 59, h: 43 }
    ]
  };

  function createOffscreenCanvas(w, h) {
    if (typeof document === "undefined" || typeof document.createElement !== "function") return null;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }

  function extractEyeRegion(roiData, w, h, redEyes) {
    const px = roiData.data;
    const n = w * h;
    const irisSeeds = [];
    const irisMask = new Uint8Array(n);
    const scleraMask = new Uint8Array(n);
    const darkMask = new Uint8Array(n);

    for (let i = 0; i < n; i++) {
      const idx = i * 4;
      const r = px[idx];
      const g = px[idx + 1];
      const b = px[idx + 2];
      const a = px[idx + 3];
      const lum = (r + g + b) / 3;
      if (lum < 120) darkMask[i] = 1;
      if (a > 180 && lum >= 120 && b >= r - 2 && b - r < 16 && g >= r - 6 && lum > 180) {
        scleraMask[i] = 1;
      }
      const irisColor = redEyes
        ? r - g > 47 && r - b > 18 && g < 144 && b < 183
        : b - g > 44 && b - r > 22 && r < 168 && g < 132 && b > 110;
      if (a > 200 && irisColor) {
        irisMask[i] = 1;
        irisSeeds.push(i % w, (i / w) | 0);
      }
    }

    const seedCount = irisSeeds.length >> 1;
    if (seedCount < 60) return null;

    // Median filter rejects any stray hair/accessory pixel far from iris centroid
    const xs = [];
    const ys = [];
    for (let i = 0; i < irisSeeds.length; i += 2) {
      xs.push(irisSeeds[i]);
      ys.push(irisSeeds[i + 1]);
    }
    const sx = [...xs].sort((a, b) => a - b);
    const sy = [...ys].sort((a, b) => a - b);
    const mx = sx[sx.length >> 1];
    const my = sy[sy.length >> 1];

    let minX = w, maxX = 0, minY = h, maxY = 0, validSeeds = 0;
    const seedQueue = [];
    for (let i = 0; i < xs.length; i++) {
      if (Math.abs(xs[i] - mx) <= 17 && Math.abs(ys[i] - my) <= 17) {
        validSeeds++;
        if (xs[i] < minX) minX = xs[i];
        if (xs[i] > maxX) maxX = xs[i];
        if (ys[i] < minY) minY = ys[i];
        if (ys[i] > maxY) maxY = ys[i];
        seedQueue.push(ys[i] * w + xs[i]);
      }
    }
    if (validSeeds < 60) return null;

    const ix = 0.5 * (minX + maxX);
    const iy = 0.5 * (minY + maxY) + 1.0;
    const rx = clamp((maxX - minX) * 0.5 + 0.9, 11.5, 15.0);
    const ry = clamp((maxY - minY) * 0.5 + 1.4, 12.5, 16.0);
    const invRx2 = 1 / (rx * rx);
    const invRy2 = 1 / (ry * ry);

    const sockMask = new Uint8Array(n);
    const ellArr = new Float32Array(n);
    const passable = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
      const dy = y - iy;
      const inY = y >= iy - ry - 2 && y <= iy + ry + 3;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const dx = x - ix;
        const ell = dx * dx * invRx2 + dy * dy * invRy2;
        ellArr[i] = ell;
        if (inY && Math.abs(dx) <= rx + 12) {
          if ((irisMask[i] || scleraMask[i] || ell <= 0.85) && (!darkMask[i] || ell <= 0.65)) {
            passable[i] = 1;
          }
        }
      }
    }

    const q = new Int32Array(n);
    let qHead = 0, qTail = 0;
    for (let i = 0; i < seedQueue.length; i++) {
      const idx = seedQueue[i];
      if (!sockMask[idx]) {
        sockMask[idx] = 1;
        q[qTail++] = idx;
      }
    }
    while (qHead < qTail) {
      const cur = q[qHead++];
      const cx = cur % w;
      const cy = (cur / w) | 0;
      if (cx > 0) { const ni = cur - 1; if (!sockMask[ni] && passable[ni]) { sockMask[ni] = 1; q[qTail++] = ni; } }
      if (cx + 1 < w) { const ni = cur + 1; if (!sockMask[ni] && passable[ni]) { sockMask[ni] = 1; q[qTail++] = ni; } }
      if (cy > 0) { const ni = cur - w; if (!sockMask[ni] && passable[ni]) { sockMask[ni] = 1; q[qTail++] = ni; } }
      if (cy + 1 < h) { const ni = cur + w; if (!sockMask[ni] && passable[ni]) { sockMask[ni] = 1; q[qTail++] = ni; } }
    }

    const pureScleraIdx = [];
    for (let i = 0; i < n; i++) {
      if (sockMask[i] && ellArr[i] > 1.04 && scleraMask[i]) {
        pureScleraIdx.push(i);
      }
    }

    const scleraCanvas = createOffscreenCanvas(w, h);
    const irisCanvas = createOffscreenCanvas(w, h);
    const clipCanvas = createOffscreenCanvas(w, h);
    if (!scleraCanvas || !irisCanvas || !clipCanvas) return null;

    const sCtx = scleraCanvas.getContext("2d");
    const iCtx = irisCanvas.getContext("2d");
    const cCtx = clipCanvas.getContext("2d");
    const sImg = sCtx.createImageData(w, h);
    const iImg = iCtx.createImageData(w, h);
    const cImg = cCtx.createImageData(w, h);
    sImg.data.set(px);

    for (let i = 0; i < n; i++) {
      const idx = i * 4;
      if (sockMask[i]) {
        cImg.data[idx] = 255;
        cImg.data[idx + 1] = 255;
        cImg.data[idx + 2] = 255;
        cImg.data[idx + 3] = 255;

        // Distance-weighted sclera infill preserves natural upper-eyelid shadow gradient
        if (!(ellArr[i] > 1.04 && scleraMask[i])) {
          if (pureScleraIdx.length > 6) {
            const x = i % w;
            const y = (i / w) | 0;
            let sr = 0, sg = 0, sb = 0, sw = 0;
            for (let k = 0; k < pureScleraIdx.length; k++) {
              const si = pureScleraIdx[k];
              const dx = (si % w) - x;
              const dy = ((si / w) | 0) - y;
              const d2 = dy * dy * 2.5 + dx * dx * 0.35 + 0.1;
              const wgt = 1 / (d2 * Math.sqrt(d2));
              const sBase = si * 4;
              sr += px[sBase] * wgt;
              sg += px[sBase + 1] * wgt;
              sb += px[sBase + 2] * wgt;
              sw += wgt;
            }
            sImg.data[idx] = clamp(Math.round(sr / sw), 0, 255);
            sImg.data[idx + 1] = clamp(Math.round(sg / sw), 0, 255);
            sImg.data[idx + 2] = clamp(Math.round(sb / sw), 0, 255);
            sImg.data[idx + 3] = 255;
          } else {
            sImg.data[idx] = 245;
            sImg.data[idx + 1] = 245;
            sImg.data[idx + 2] = 252;
            sImg.data[idx + 3] = 255;
          }
        }

        // Solid iris disc + internal highlights (excludes outer sclera corners)
        if (ellArr[i] <= 1.0 && (!scleraMask[i] || ellArr[i] <= 0.84)) {
          iImg.data[idx] = px[idx];
          iImg.data[idx + 1] = px[idx + 1];
          iImg.data[idx + 2] = px[idx + 2];
          iImg.data[idx + 3] = clamp(Math.round((1.05 - ellArr[i]) * 5 * 255), 0, 255);
        }
      } else {
        const y = (i / w) | 0;
        if (y < iy - 1 && ellArr[i] <= 0.94) {
          const sy = Math.min(h - 1, y + 4);
          const si = sy * w + (i % w);
          if (sockMask[si] && ellArr[si] <= 0.88) {
            const sBase = si * 4;
            iImg.data[idx] = px[sBase];
            iImg.data[idx + 1] = px[sBase + 1];
            iImg.data[idx + 2] = px[sBase + 2];
            iImg.data[idx + 3] = clamp(Math.round((1.0 - ellArr[i]) * 4.5 * 255), 0, 255);
          }
        }
      }
    }

    sCtx.putImageData(sImg, 0, 0);
    iCtx.putImageData(iImg, 0, 0);
    cCtx.putImageData(cImg, 0, 0);
    return { scleraCanvas, irisCanvas, clipCanvas, w, h };
  }

  function buildEyeRig(bmp, modelKey) {
    const probe = createOffscreenCanvas(74, 62);
    if (!probe || !bmp) return null;
    const pCtx = probe.getContext && probe.getContext("2d", { willReadFrequently: true });
    if (!pCtx || typeof pCtx.getImageData !== "function" || typeof pCtx.putImageData !== "function") {
      return null;
    }
    const eyes = [];
    const redROIs = RED_EYE_ROIS[modelKey];
    for (const roi of redROIs || EYE_ROIS) {
      pCtx.clearRect(0, 0, roi.w, roi.h);
      pCtx.drawImage(bmp, roi.x0, roi.y0, roi.w, roi.h, 0, 0, roi.w, roi.h);
      const data = pCtx.getImageData(0, 0, roi.w, roi.h);
      const region = extractEyeRegion(data, roi.w, roi.h, Boolean(redROIs));
      if (!region) return null;
      eyes.push(Object.assign({ x0: roi.x0, y0: roi.y0 }, region));
    }
    return eyes;
  }

  function base64ToBlob(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: "image/png" });
  }

  class WaifuMeshAnimator {
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: true });
      this.displayHeight = options.height || 175;
      this.aspect = options.aspect || 460 / 600;
      this.microMotion = options.microMotion !== false;
      this.depth25D = options.depth25D !== false;
      this.stableMotion = options.stableMotion === true;
      this.shuffleDances = options.shuffleDances === true;
      this.stationaryIdle = options.stationaryIdle === true;
      this.modelKey = options.modelKey || "seraphina";
      this.reactionPlayer = options.reactionPlayer || null;
      this.touchPlayer = options.touchPlayer || null;

      this.sprites = new Map();
      this.loadingPromises = new Map();
      this.batchLoadPromise = null;

      this.startTime = performance.now();
      this.lastFrameTime = this.startTime;
      this.currentPose = "idle";
      this.poseEnteredAt = this.startTime;
      this.rafId = null;
      this.destroyed = false;
      this.paused = false;

      // Natural autonomous blink scheduler (used during idle)
      this.nextBlinkAt = this.startTime + 2200;
      this.blinkUntil = 0;
      this.doubleBlinkQueued = false;

      // Look & interaction state
      this.targetLookX = 0;
      this.targetLookY = 0;
      this.lookX = 0;
      this.lookY = 0;
      this.targetEyeX = 0;
      this.targetEyeY = 0;
      this.eyeX = 0;
      this.eyeY = 0;
      this.eyeRigs = new Map();
      this.eyeScratchCanvas = null;
      this.eyeScratchCtx = null;

      this.dragVelX = 0;
      this.smoothDragLag = 0;
      this.hoverTarget = 0;
      this.hoverBoost = 0;
      this.bounceStart = -9999;

      // Walk & 60fps continuous motion state (-1 = left, 1 = right)
      this.walkTarget = 0;
      this.resetChestMotion();
      this.setPhysicsOptions(options.physicsEnabled !== false, options.physicsStrength ?? .9, options.chestBounce ?? 1);
      this.reducedMotion = root.matchMedia?.("(prefers-reduced-motion: reduce)");
      this.walkAmount = 0;
      this.walkDir = -1;
      this.dragging = false;
      this.dragDepth = 1;
      this.walkPhase = 0;
      this.walkSpeed = 0;
      this.targetWalkSpeed = 0;
      this.sipBlend = 0;
      this.smoothBodyRot = 0;
      this.smoothBodyY = 0;
      this.smoothBodyScaleX = 1;
      this.smoothBodyScaleY = 1;
      this.lastCanvasTransform = "";

      // Voice emotion, lip sync and gesture state
      this.apiExpression = null;
      this.apiExpressionWeight = 0;
      this.mouthOpenWeight = 0;
      this.speechMouthOpen = 0;
      this.conversationMode = false;
      this.blushWeight = 0;
      this.voiceAction = null;

      this.resize(this.displayHeight);
    }

    resize(heightPx, { preview = false } = {}) {
      this.displayHeight = clamp(Number(heightPx) || 175, 90, 1000);
      this.displayWidth = Math.round(this.displayHeight * this.aspect);
      const dpr = Math.min((typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1, 2, Math.sqrt(1800000 / (this.displayWidth * this.displayHeight)));

      this.dpr = dpr;
      const cssW = `${this.displayWidth}px`;
      const cssH = `${this.displayHeight}px`;
      const nextW = Math.round(this.displayWidth * dpr);
      const nextH = Math.round(this.displayHeight * dpr);
      if (this.canvas.style.width !== cssW) this.canvas.style.width = cssW;
      if (this.canvas.style.height !== cssH) this.canvas.style.height = cssH;
      // Keep the existing pixels during a slider drag. Changing either backing
      // dimension clears the canvas and is much more expensive than CSS sizing.
      if (preview) return;
      const backingChanged = this.canvas.width !== nextW || this.canvas.height !== nextH;
      if (this.canvas.width !== nextW) this.canvas.width = nextW;
      if (this.canvas.height !== nextH) this.canvas.height = nextH;
      if(backingChanged){
        this.dancePlayer?.invalidatePresentation?.();
        this.poseGroup=null;
        this.poseFade=null;
      }

      if (backingChanged || !this.microMotion || this.paused) {
        this.renderFrame(performance.now());
      }
    }

    async fetchViaBackground() {
      const modelKey = this.modelKey;
      if (!chrome?.runtime?.sendMessage) return false;
      try {
        const resp = await chrome.runtime.sendMessage({ type: "GET_SPRITES", model: this.modelKey });
        if (!resp || !resp.ok || !resp.sprites) return false;
        await Promise.all(
          Object.entries(resp.sprites).map(async ([poseId, b64]) => {
            if (!b64 || this.sprites.has(poseId)) return;
            const blob = base64ToBlob(b64);
            const bmp = await createImageBitmap(blob);
            if (this.destroyed || this.modelKey !== modelKey) { bmp.close(); return; }
            this.sprites.set(poseId, bmp);
          })
        );
        return this.sprites.size > 0;
      } catch {
        return false;
      }
    }

    async loadSpriteDirect(poseId) {
      const modelKey = this.modelKey;
      if (this.sprites.has(poseId)) return this.sprites.get(poseId);
      if (this.loadingPromises.has(poseId)) return this.loadingPromises.get(poseId);

      const spriteFiles = root.WAIFU_SHARED?.getSpriteFiles
        ? root.WAIFU_SHARED.getSpriteFiles(this.modelKey)
        : SPRITE_FILE_MAP;
      const defaultIdle = spriteFiles.idle;
      if (/^(staffStamp_[0-2]|wingFlare_[0-2])$/.test(poseId) && modelKey === "demon_queen") {
        spriteFiles[poseId] = `assets/sprites/demon-queen/${poseId}.png`;
      }
      const filePath = spriteFiles[poseId] || defaultIdle;
      const promise = (async () => {
        const url = chrome.runtime.getURL(filePath);
        const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!resp.ok) throw new Error(`Failed to fetch ${filePath}`);
        const blob = await resp.blob();
        const bmp = await createImageBitmap(blob);
        if (this.destroyed || this.modelKey !== modelKey) { bmp.close(); return null; }
        this.sprites.set(poseId, bmp);
        return bmp;
      })().finally(() => { if (this.loadingPromises.get(poseId) === promise) this.loadingPromises.delete(poseId); });

      this.loadingPromises.set(poseId, promise);
      return promise;
    }

    async loadSprite(poseId) {
      if (this.sprites.has(poseId)) return this.sprites.get(poseId);
      await this.preloadAll();
      if (this.sprites.has(poseId)) return this.sprites.get(poseId);
      return this.loadSpriteDirect(poseId).catch(() => null);
    }

    async preloadAll() {
      if (!this.batchLoadPromise) {
        this.batchLoadPromise = (async () => {
          const spriteFiles = root.WAIFU_SHARED?.getSpriteFiles
            ? root.WAIFU_SHARED.getSpriteFiles(this.modelKey)
            : SPRITE_FILE_MAP;
          // Paint idle first; load other poses without encoding all sprites in messages.
          await this.loadSpriteDirect("idle").catch(() => null);
          if (!this.destroyed) this.renderFrame(performance.now());
          await Promise.all(Object.keys(spriteFiles).filter(id => !this.sprites.has(id))
            .map(id => this.loadSpriteDirect(id).catch(() => null)));
          if (Object.keys(spriteFiles).some(id => !this.sprites.has(id))) await this.fetchViaBackground();
        })();
      }
      return this.batchLoadPromise;
    }

    async prepareDemonMotion(id) {
      if (id === "wingFlare") {
        if (!await this.loadSprite("idle")) throw Error("Demon Queen sprite unavailable");
        return;
      }
      const frames = await Promise.all([0, 1, 2].map(index => this.loadSpriteDirect(`${id}_${index}`)));
      if (frames.some(frame => !frame)) throw Error("Demon Queen motion unavailable");
    }

    async prepareDance() {
      // Preparing a new performance must not be mistaken for the cleanup of
      // the previous one by an animation tick while the new atlas loads.
      this.danceWasPlaying=false;
      if (this.modelKey === "demon_queen") {
        throw Error("Riha refuses to dance.");
      }
      if(!root.WAIFU_DANCE)throw Error('Reload the extension to load dance playback');
      this.dancePlayer??=new root.WAIFU_DANCE.SpriteDance();
      return this.dancePlayer.prepare(this.modelKey, this.shuffleDances);
    }

    cancelDance(){
      if(this.behavior?.id==='dance')this.behavior=null;
      this.danceWasPlaying=false;this.dancePresentedGeneration=null;
      this.dancePlayer?.release();
    }

    async setModelKey(modelKey) {
      const cleanKey = ["demon_queen", "gothic_red"].includes(modelKey) ? modelKey : "seraphina";
      if (this.modelKey === cleanKey) return;
      this.dancePlayer?.release();
      this.behavior=null;
      this.modelKey = cleanKey;
      this.poseRequest = (this.poseRequest || 0) + 1;
      for (const bmp of this.sprites.values()) bmp.close?.();
      this.sprites.clear();
      this.loadingPromises.clear();
      this.batchLoadPromise = null;
      this.eyeRigs.clear();
      this.expressionLids=null;
      this.gazeMask=null;
      this.speechMouthOpen = 0;
      this.speechPlates?.clear();
      this.mouthOpenWeight = 0;
      this.resetChestMotion();
      this.demonWingSource = null;
      this.demonWingFrames?.clear();
      await this.preloadAll();
      const current = this.currentPose || "idle";
      if (this.sprites.has(current)) {
        this.baseImage = this.sprites.get(current);
      }
      this.renderFrame(performance.now());
    }

    async setPose(poseId, withBounce = true) {
      const request = this.poseRequest = (this.poseRequest || 0) + 1;
      const model = this.modelKey;
      const target = SPRITE_POSES[poseId] ? poseId : "idle";
      if (!this.sprites.has(target)) {
        await this.loadSprite(target);
      }
      if (this.destroyed || request !== this.poseRequest || model !== this.modelKey) return;
      if (target !== this.currentPose) {
        this.currentPose = target;
        this.poseEnteredAt = performance.now();
      }
      if (withBounce) {
        this.triggerBounce();
      }
      if (!this.microMotion || this.paused) {
        this.renderFrame(performance.now());
      }
    }

    setActingState(feelings,unresolved=false) {
      const f=feelings||{};
      this.restFace=unresolved || f.annoyance>=55 ? (this.modelKey==="demon_queen"?"mad":"pout")
        : f.embarrassment>48 ? "shy" : f.sadness>39 ? "thinking"
        : f.happiness>76 ? (this.modelKey==="demon_queen"?"smirk":"smile") : null;
      this.restEnergy=Math.max(-1,Math.min(1,((Number(f.energy)||65)-65)/40));
      this.restGuarded=!!unresolved;
      if (!this.gestureFace && !this.playbackFace) this.transitionFace(this.restFace,this.restFace ? .48 : 0);
    }

    setExpression(name, weight = 1.0) {
      this.gestureFace = name && name !== "neutral" && weight > 0 ? name : null;
      this.transitionFace(this.gestureFace || this.playbackFace || this.restFace, this.gestureFace ? weight : this.playbackFace ? .92 : .48);
    }

    setSpeechFrame(openness, face) {
      // Packet gaps close the jaw immediately, but should not reset the
      // eyes and then re-apply the same expression one frame later.
      if(!face && !openness && this.conversationMode && this.playbackFace){
        this.faceReleaseAt ??= performance.now()+120;
        this.setMouthOpen(0);
        return;
      }
      this.faceReleaseAt=null;
      face = face || null;
      if (face !== this.playbackFace) {
        if (face && this.playbackFace) {
          // A second phrase can arrive before the first gesture's timer
          // expires. Let the new delivery take over without a second action.
          if (this.gestureFace !== "wink" && this.gestureFace !== "eye_roll") this.gestureFace=null;
          this.reactionPlayer?.releaseSpeechPose?.(performance.now());
          // Hide the change between two different eye drawings in a natural
          // blink. Never interrupt a wink, held pose, or closely spaced cue.
          const now=performance.now();
          if(this.conversationMode && this.currentPose==="idle" && !this.reducedMotion?.matches &&
              !this.gestureFace && !this.reactionPlayer?.active && !this.touchPlayer?.active &&
              now-this.blinkUntil>1550 && now-(this.expressionStartedAt??0)>900){
            this.nextBlinkAt=now+35;
          }
        }
        this.playbackFace = face;
        if (!this.gestureFace) this.transitionFace(face || this.restFace, face ? .92 : .48);
      }
      if (openness > .06) this.voiceListenUntil = 0;
      this.setMouthOpen(openness);
    }

    resetSpeechFrame() {
      this.faceReleaseAt=null;
      this.playbackFace=null;
      this.speechMouthOpen=0;
      this.delivery=null;
      this.voiceListenUntil=0;
      this.listenBeganAt=null;
      this.setMouthOpen(0);
      this.setExpression("neutral",0);
    }

    // The mouth follows individual syllables. Posture follows breath groups,
    // with one accented movement on entry or a stressed word after a dip.
    // All times are on the render clock so 30 and 60 Hz share the same arcs.
    updateDelivery(now, dt) {
      if (!this.conversationMode || !this.reactionPlayer || this.reducedMotion?.matches) {
        this.delivery=null;
        return;
      }
      const red=this.modelKey==="gothic_red", queen=this.modelKey==="demon_queen";
      const d=this.delivery ??= {lastVoice:-Infinity, accent:-Infinity, level:0,
        roll:0, focus:0, strength:0, sign:1};
      const mouth=this.speechMouthOpen, gap=now-d.lastVoice;
      const face=this.playbackFace;
      const thoughtful=face==="concern" || face==="thinking" || face==="shy" || face==="blush" || face==="embarrassed";
      const firm=face==="mad" || face==="proud" || face==="pout";
      const voiced=face && mouth>.13;
      const animated=face==="laugh" || face==="surprised" || face==="mad" || face==="smirk";
      // Strong reactions carry the accent into the next phrase. Retain the
      // gentler sway for comfort, and keep the rig anchored to its feet.
      const tempo=(red?1.16:queen?.83:1)*(animated?1.12:1);
      if(voiced){
        const phrase=gap>255;
        const stress=mouth>.51 && mouth>d.level+.21;
        if((phrase || stress) && now-d.accent>560/tempo){
          d.accent=now;
          d.sign=firm || face==="surprised" ? 1 : thoughtful ? -1 : -d.sign;
          d.strength=(red?.024:queen?.013:.018)*(phrase?1:.74)*(thoughtful?.7:animated?1.36:1);
        }
        d.lastVoice=now;
      }
      d.level+=(mouth-d.level)*(1-Math.exp(-dt*5));
      const age=(now-d.accent)*tempo;
      const arc=age<440 ? Math.sin(Math.PI*age/440)**2 : 0;
      const ease=1-Math.exp(-dt*13);
      const stance=face==="smirk" ? -.016 : face==="mad" ? .019 :
        firm?.012:thoughtful?-.013:face==="surprised"?.021:0;
      const target=face ? (stance + d.sign*d.strength*arc) * (red?1.06:queen?.86:1) : 0;
      d.roll+=(target-d.roll)*ease;
      // Glance aside briefly in a thinking pause and meet the listener again.
      // Keep deliberate eye rolls, winks and pointer input in control.
      const aside=face && !voiced && gap>95 && gap<580 && !firm && face!=="laugh";
      d.focus+=((aside?(red?-.32:queen?.18:.24):0)-d.focus)*ease;
    }

    transitionFace(name, weight) {
      const next = name || "neutral";
      const now = performance.now();
      this.updateExpression(now);
      const strength=clamp(Number(weight)||0,0,1);
      // Even a subtle wink has to close all the way before it opens.
      const target=next==="neutral" ? 0 : next==="wink" && strength>0 ? 1 : strength;
      const previous=this.visibleExpression||"neutral";
      if (next===this.apiExpression && target===this.apiExpressionWeight) return;
      if(next!=="neutral"&&previous!==next)this.expressionStartedAt=now;
      this.expressionTransition = {
        start:now, from:this.visibleExpressionWeight||0,
        previous, next, target,
        release:previous!==next&&next!=="neutral"&&(this.visibleExpressionWeight||0)>.02?85:0
      };
      this.apiExpression = next;
      this.apiExpressionWeight = target;
      if (["blush", "shy", "embarrassed"].includes(this.apiExpression)) {
        this.blushWeight = this.apiExpressionWeight * (this.apiExpression === "blush" ? 1.0 : this.apiExpression === "embarrassed" ? 0.95 : 0.65);
      } else {
        this.blushWeight = 0;
      }
      if (!this.motionLoopEnabled && !this.paused) this.renderFrame(performance.now());
    }

    updateExpression(now) {
      const tr=this.expressionTransition;
      if(!tr)return;
      const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
      const age=Math.max(0,now-tr.start);
      if(age<tr.release){
        this.visibleExpression=tr.previous;
        this.visibleExpressionWeight=tr.from*(1-smooth(age/tr.release));
      }else{
        this.visibleExpression=tr.next==="neutral"?tr.previous:tr.next;
        // A wink plays once even when speech holds the same expression.
        if (tr.next === "wink") {
          const elapsed = age - tr.release;
          const closing = smooth(elapsed / 90);
          const opening = smooth((elapsed - 185) / 115);
          this.visibleExpressionWeight = closing * (1 - opening);
          if (opening === 1) {
            this.visibleExpression = "neutral";
            this.expressionTransition = null;
          }
          return;
        }
        const t=smooth((age-tr.release)/(tr.next==="neutral"?215:175));
        const from=tr.release?0:tr.from;
        this.visibleExpressionWeight=from+(tr.target-from)*t;
        if(t>=1){this.visibleExpression=tr.next;this.expressionTransition=null;}
      }
    }

    setMouthOpen(weight = 0) {
      this.mouthOpenWeight = clamp(Number(weight) || 0, 0, 1);
      if (!this.motionLoopEnabled && !this.paused) this.renderFrame(performance.now());
    }

    showVoiceListening() {
      if (this.conversationMode && !this.paused && !this.playbackFace) {
        const now = performance.now();
        if(!(now<this.voiceListenUntil))this.listenBeganAt=now;
        this.voiceListenUntil = now + 1250;
        // Riha's eyebrow-raise listen cue responds right away; others wait briefly
        // so tiny mic pops don't trigger a full gesture.
        const listenDelay = this.modelKey === "demon_queen" ? 80 : 180;
        if (now-this.listenBeganAt>=listenDelay && !this.behavior && !this.touchPlayer?.active && this.walkAmount < .12 && !(now < this.voiceAction?.until)) {
          this.reactionPlayer?.listen(now);
        }
      }
    }

    prepareSpeech(pose) {
      this.voiceListenUntil=0;
      if(this.reactionPlayer?.active?.listening && pose!=="listen")this.reactionPlayer.settle(performance.now());
      if(pose)this.reactionPlayer?.loadMotion(pose);
    }

    setConversationMode(enabled) {
      if (enabled && this.conversationMode) return;
      this.conversationMode = enabled;
      if (enabled) {
        this.start();
      } else {
        if (this.reactionPlayer?.active?.listening) this.reactionPlayer.cancel();
        this.voiceListenUntil = 0;
        this.voiceListenWeight = 0;
        this.setActingState(null);
        this.resetSpeechFrame();
        if (!this.microMotion) this.stopLoop();
      }
    }

    get motionLoopEnabled() {
      return this.microMotion || this.conversationMode;
    }

    setBlush(weight = 0) {
      this.blushWeight = clamp(Number(weight) || 0, 0, 1);
      if (!this.microMotion || this.paused) this.renderFrame(performance.now());
    }

    playVoiceAction(actionId, options = {}) {
      const dur = (Number(options.duration) || 3.0) * 1000;
      if(actionId==="jump"&&this.modelKey!=="demon_queen"&&this.touchPlayer?.bitmap){
        // Use the existing authored bend, take-off, tucked legs and landing
        // instead of levitating the normal standing drawing.
        this.voiceAction=null;
        this.touchPlayer.play("double_tap",{duration:root.WAIFU_TOUCH.jumpDuration(this.modelKey,dur/1000),intensity:options.intensity});
        this.setPose("idle",false);this.start();return true;
      }
      if(actionId==="staff_slam"&&this.modelKey==="demon_queen"){
        const start=performance.now();
        this.voiceAction=null;this.behavior={id:"staffStamp",start,until:start+dur,manual:true};
        this.setPose("idle",false);this.start();return true;
      }
      this.voiceAction = {
        name: actionId,
        start: performance.now(),
        until: performance.now() + dur,
        duration: dur,
        provenance: options.provenance || 'contextual',
        intensity: options.intensity ?? 1
      };
      if (actionId === 'jump') this.setPose('idle', false);
      else if (actionId === 'wave' && this.modelKey !== 'demon_queen') this.setPose('wave', false);
      else if (['fold_arms', 'point', 'present'].includes(actionId)) this.setPose('think', false);
      else if (['victory', 'celebrate', 'heart_pose'].includes(actionId)) this.setPose('celebrate', false);
      else this.setPose('idle', false);
      this.start();
      return true;
    }

    cancelVoiceAction({keepReaction=false}={}) {
      if(!keepReaction)this.reactionPlayer?.cancel();
      this.voiceAction = null;
      this.setExpression("neutral", 0);
      this.setBlush(0);
      this.setPose("idle", false);
    }

    setMicroMotion(enabled) {
      if (this.microMotion === Boolean(enabled)) return;
      this.microMotion = Boolean(enabled);
      if (!this.microMotion) {
        this.lastCanvasTransform = "";
        this.canvas.style.transform = "";
      }
      if (this.motionLoopEnabled && !this.paused && !this.destroyed) {
        this.lastFrameTime = performance.now();
        this.start();
      } else {
        this.stopLoop();
        this.renderFrame(performance.now());
      }
    }

    setDepth25D(enabled) {
      this.depth25D = Boolean(enabled);
      if (!this.depth25D) {
        this.lastCanvasTransform = "";
        this.canvas.style.transform = "";
      }
      if (!this.microMotion || this.paused) {
        this.renderFrame(performance.now());
      }
    }

    canWalk() {
      return this.motionLoopEnabled && !this.paused && WALK_FRAMES.every(key => this.sprites.has(key));
    }

    setWalking(active, dirX = 0, speedPx = this.displayHeight * 0.42) {
      const next = active ? 1 : 0;
      if (this.walkTarget !== next) {
        this.deferBlink();
        if (next && this.canWalk()) this.walkAmount = Math.max(this.walkAmount, .13);
      }
      if (!next) this.dragTravel = 0;
      this.walkTarget = next;
      this.targetWalkSpeed = active ? Math.max(0, speedPx) : 0;
      if (active && dirX > 0.5) {
        this.walkDir = 1;
      } else if (active && dirX < -0.5) {
        this.walkDir = -1;
      }
    }

    dragStep(dx, dy, speed) {
      if (!this.dragging || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
      if (Math.hypot(dx,dy)<.1) return;
      // Track net travel, not the sign of the last pointer sample. Small
      // reversals cancel each other out, including during a vertical drag.
      const threshold = clamp(this.displayHeight * .025, 4, 10);
      const travel = (this.dragTravel || 0) + dx;
      const turn = Math.abs(travel) >= threshold ? Math.sign(travel) : 0;
      this.dragTravel = turn ? 0 : travel;
      this.setWalking(true, turn, speed);
    }

    setDragging(active) {
      this.dragTravel = 0;
      this.dragging = active;
      if (active) {
        this.dragDepth = 0;
        this.resetChestMotion();
      }
      this.deferBlink();
    }

    deferBlink() {
      this.blinkUntil = 0;
      this.doubleBlinkQueued = false;
      this.nextBlinkAt = Math.max(this.nextBlinkAt, performance.now() + 350);
    }

    setPaused(paused) {
      const next = Boolean(paused);
      if (next === this.paused) return;
      this.paused = next;
      if (this.paused) {
        this.resetChestMotion();
        this.stopLoop();
      } else if (this.motionLoopEnabled && !this.destroyed) {
        this.lastFrameTime = performance.now();
        this.start();
      }
    }

    setPointerLook(nx, ny, eyeNx = nx, eyeNy = ny) {
      this.targetLookX = clamp(nx, -1, 1);
      this.targetLookY = clamp(ny, -1, 1);
      this.targetEyeX = clamp(eyeNx, -1, 1);
      this.targetEyeY = clamp(eyeNy, -1, 1);
    }

    getTouchZone(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const px = (clientX - rect.left) * this.canvas.width / rect.width;
      const py = (clientY - rect.top) * this.canvas.height / rect.height;
      if (px < 0 || py < 0 || px >= this.canvas.width || py >= this.canvas.height) return null;
      // One tiny alpha read on press, never a canvas readback during animation.
      try {
        const data = this.ctx.getImageData(Math.max(0, Math.min(this.canvas.width-3, Math.floor(px)-1)),
          Math.max(0, Math.min(this.canvas.height-3, Math.floor(py)-1)), 3, 3).data;
        if (![3,7,11,15,19,23,27,31,35].some(i => data[i] > 40)) return null;
      } catch { return null; }
      const g = this.touchGeometry;
      if (!g) return "body";
      const dx = px-g.x, dy = py-g.y, cos=Math.cos(g.roll), sin=Math.sin(g.roll);
      const localX=(dx*cos+dy*sin)/g.sx,localY=(-dx*sin+dy*cos)/g.sy;
      const normalizedX=(localX/g.w+.5),normalizedY=(localY/g.h+1);
      // All art banks share the same 600-unit vertical registration. The wider
      // Queen atlas has transparent side padding, removed in this conversion.
      const x = 230 + (normalizedX-.5)*(g.w/g.h)*600, y=normalizedY*600;
      const zones = {
        seraphina: {head:[100,20,350,242],hands:[[145,344,185,418],[270,343,319,419]]},
        gothic_red: {head:[78,24,382,269],hands:[[115,379,160,454],[279,379,325,459]]},
        demon_queen: {head:[78,20,322,285],hands:[[128,388,175,449],[311,299,355,360]]},
      }[this.modelKey] || {head:[80,20,380,260],hands:[]};
      const inside=([x0,y0,x1,y1])=>x>=x0&&x<=x1&&y>=y0&&y<=y1;
      // On expressive poses the hands may be raised: honor the authored
      // per-frame hand regions when present, otherwise use the standing hit zones.
      if (g.meta?.hands?.some(([mx,my,mw,mh])=>normalizedX*g.sw>=mx&&normalizedX*g.sw<=mx+mw&&normalizedY*g.sh>=my&&normalizedY*g.sh<=my+mh)) return "hand";
      if (inside(zones.head)) return "head";
      if (zones.hands.some(inside)) return "hand";
      return "body";
    }

    getEyeRig(poseKey, bmp) {
      if (this.eyeRigs.has(poseKey)) return this.eyeRigs.get(poseKey);
    const rig = buildEyeRig(bmp, this.modelKey);
      this.eyeRigs.set(poseKey, rig);
      return rig;
    }

    setHover(hovered) {
      this.hoverTarget = hovered ? 1 : 0;
    }

    setDragVelocity(vx) {
      this.dragVelX = clamp(vx, -40, 40);
    }

    triggerBounce() {
      this.bounceStart = performance.now();
      this.chestTap = true;
    }

    setPhysicsOptions(enabled, strength, chest) {
      this.chestGain = enabled === false ? 0 : clamp(Number(strength) || 0, 0, 1) * clamp(Number(chest) || 0, 0, 1);
      if (!this.chestGain) this.resetChestMotion();
    }

    resetChestMotion() {
      this.chestOffset = 0;
      this.chestVelocity = 0;
      this.chestTap = false;
      this.chestStep = this.chestHop = -1;
      this.chestCue = null;
      this.chestJumpPhase = 0;
      this.chestListening = false;
      this.staffImpactActive = false;
    }

    updateChestMotion(rig, dt, now, walking, voiceCue, staffImpact) {
      if (!this.chestGain || !rig || !this.motionLoopEnabled || this.paused || this.dragging || this.reducedMotion?.matches) {
        this.resetChestMotion();
        return 0;
      }

      let impulse = this.chestTap ? 160 : 0;
      this.chestTap = false;
      const step = walking && this.walkTarget ? Math.floor(this.walkPhase / Math.PI) : -1;
      if (step >= 0 && this.chestStep >= 0 && step !== this.chestStep) {
        const pace = clamp(this.walkSpeed / (this.displayHeight * .46), .5, 1.25);
        impulse += 220 * pace * this.walkAmount;
      }
      this.chestStep = step;

      const celebrating = this.microMotion && !this.conversationMode && !walking && this.currentPose === "celebrate";
      const hop = celebrating ? Math.floor((now - this.startTime) * .0042 / (2 * Math.PI)) : -1;
      if (hop >= 0 && this.chestHop >= 0 && hop !== this.chestHop) impulse += 220;
      this.chestHop = hop;

      if (staffImpact && !this.staffImpactActive) impulse += 320;
      this.staffImpactActive = staffImpact;

      if (voiceCue !== this.chestCue) {
        this.chestJumpPhase = 0;
        const gestureImpulse = {
          nod: 135, head_shake: 110, tilt: 110, lean_in: 120,
          chuckle: 200, wave: 170, victory: 240, regal_lift: 105,
          bow: 150, stretch: 160, wing_flare: 165
        };
        impulse += (gestureImpulse[voiceCue?.name] || 0) * (voiceCue?.intensity ?? 1);
      }
      this.chestCue = voiceCue;
      const listening = this.voiceListenWeight > .2 && !voiceCue;
      if (listening && !this.chestListening) impulse += 80;
      this.chestListening = listening;
      if (voiceCue?.name === "jump") {
        const phase = (now - voiceCue.start) / voiceCue.duration;
        if (phase >= JUMP_TAKEOFF && this.chestJumpPhase < JUMP_TAKEOFF && phase < JUMP_LANDING) {
          impulse += 65 * voiceCue.intensity;
        }
        if (phase >= JUMP_LANDING && this.chestJumpPhase < JUMP_LANDING) impulse += 320 * voiceCue.intensity;
        this.chestJumpPhase = phase;
      }

      if (!this.chestOffset && !this.chestVelocity && !impulse) return 0;
      const spring = 2 * Math.PI * rig.hz;
      const damping = 2 * rig.damping * spring;
      this.chestVelocity = (this.chestVelocity || 0) + impulse * this.chestGain * rig.gain;
      this.chestOffset ||= 0;
      const substeps = Math.ceil(dt * 120);
      const elapsed = dt / substeps;
      for (let i = 0; i < substeps; i++) {
        this.chestVelocity -= (spring * spring * this.chestOffset + damping * this.chestVelocity) * elapsed;
        this.chestOffset = clamp(this.chestOffset + this.chestVelocity * elapsed, -rig.limit, rig.limit);
      }
      if (Math.abs(this.chestOffset) < .015 && Math.abs(this.chestVelocity) < .25) {
        this.chestOffset = this.chestVelocity = 0;
      }
      return this.chestOffset;
    }

    start() {
      if (this.destroyed || this.rafId !== null) return;
      if (!this.motionLoopEnabled || this.paused) {
        this.renderFrame(performance.now());
        return;
      }
      const tick = (now) => {
        if (this.destroyed || !this.motionLoopEnabled || this.paused) {
          this.rafId = null;
          return;
        }
        const animatedBlink = (this.modelKey === "demon_queen" || this.conversationMode) && now < this.blinkUntil;
        const fineMotion = this.conversationMode && (this.voiceAction || this.speechMouthOpen > .02 ||
          now < this.voiceListenUntil || this.voiceListenWeight > .01 || this.expressionTransition || this.visibleExpressionWeight>.02);
        const settling = Math.abs(this.targetLookX - this.lookX) > .01 ||
          Math.abs(this.targetLookY - this.lookY) > .01 ||
          Math.abs(this.targetEyeX - this.eyeX) > .02 ||
          Math.abs(this.targetEyeY - this.eyeY) > .02 ||
          Math.abs(this.smoothBodyRot) > .004;
        const movingChest = Math.abs(this.chestOffset) >= CHEST_DRAW_THRESHOLD;
        const frameRate = this.behavior?.id === "dance" || this.walkAmount > .01 || animatedBlink || fineMotion || settling || movingChest || this.reactionPlayer?.active || this.touchPlayer?.active ? 60 : 30;
        // Android WebView may round consecutive vsync timestamps to 16 and
        // 17 ms. Rejecting the 16 ms ticks visibly halves the voice cadence.
        const tolerance=frameRate===60 ? 1.5 : .5;
        if (now - this.lastFrameTime >= 1000 / frameRate - tolerance) this.renderFrame(now);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    stopLoop() {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    destroy() {
      this.dancePlayer?.release();
      this.reactionPlayer?.destroy();
      this.touchPlayer?.destroy();
      this.destroyed = true;
      this.stopLoop();
      for (const bmp of this.sprites.values()) {
        if (bmp && typeof bmp.close === "function") {
          bmp.close();
        }
      }
      this.sprites.clear();
      this.eyeRigs.clear();
      this.eyeScratchCanvas = null;
      this.eyeScratchCtx = null;
      this.expressionLids=null;
      this.speechPlates?.clear();
      this.demonWingSource = null;
      this.demonWingFrames?.clear();
      this.chestLayer = this.chestMask = null;
    }

    updateBlinkState(now) {
      if (!this.microMotion || this.dragging || this.walkAmount > 0.12 || this.currentPose !== "idle") {
        return false;
      }
      if(this.expressionClosesEyes() && this.visibleExpressionWeight>.02){
        this.blinkUntil=0;
        this.nextBlinkAt=Math.max(this.nextBlinkAt,now+400);
        return false;
      }
      if (now >= this.nextBlinkAt) {
        this.blinkUntil = now + 155;
        if (this.doubleBlinkQueued) {
          this.doubleBlinkQueued = false;
          this.nextBlinkAt = now + 2600 + Math.random() * 2800;
        } else if (Math.random() < 0.24) {
          this.doubleBlinkQueued = true;
          this.nextBlinkAt = now + 240;
        } else {
          this.nextBlinkAt = now + 2800 + Math.random() * 2600;
        }
      }
      return now < this.blinkUntil;
    }

    resolveActiveFrame(now) {
      const responding = !this.dragging && !this.walkTarget && (this.touchPlayer?.active || this.reactionPlayer?.active);
      if (this.walkAmount > 0.12 && this.canWalk() && !responding && (this.behavior?.id!=='dance'||this.dragging)) {
        const key = WALK_FRAMES[Math.floor(this.walkPhase / (Math.PI * 0.5))];
        return { key, offsetX: 0, offsetY: 0, flipX: this.walkDir > 0, isSipping: false };
      }
      if (this.modelKey === "demon_queen" && this.motionLoopEnabled && now < this.behavior?.until) {
        const { id, start } = this.behavior;
        if (id === "wingFlare") {
          return { key: "idle", offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
        }
        if (id === "staffStamp") {
          const elapsed = Math.max(0, now - start);
          const stages = [[170, null], [460, 0], [650, 1], [1370, 2]];
          const index = stages.find(([end]) => elapsed < end)?.[1];
          const key = index == null ? "idle" : `${id}_${index}`;
          return { key, offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
        }
      }
      const touch = !this.behavior && !this.dragging && this.touchPlayer?.resolve(now, {reduced: this.reducedMotion?.matches});
      if (touch) return touch;
      const reaction = !this.behavior && !this.dragging && this.reactionPlayer?.resolve(now, {
        speaking: this.speechMouthOpen > .07, reduced: this.reducedMotion?.matches,
      });
      if (reaction) return reaction;
      // 2) Tea break: cozy sip every 5 seconds (3.6s..5.0s of every 5s cycle)
      if (this.currentPose === "tea" && this.microMotion && this.sprites.has("tea_sip")) {
        const teaElapsed = Math.max(0, now - this.poseEnteredAt);
        const teaCycleMs = teaElapsed % 5000;
        if (teaCycleMs >= 3600) {
          return { key: "tea_sip", offsetX: 0, offsetY: 0, flipX: false, isSipping: true };
        }
        return { key: "tea", offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
      }

      // 3) Crisp 2-frame same-arm animated waving (inward <-> outward)
      if (this.currentPose === "wave" && this.motionLoopEnabled) {
        // Crimson's alternate drawing changes her head/torso, not just the hand.
        // Keep one registered drawing and articulate its raised arm at render time.
        if (this.modelKey === "gothic_red" || this.modelKey === "crimson") {
          return { key: "wave", offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
        }
        const waveBeat = Math.floor((now - this.poseEnteredAt) / 300) % 2;
        if (waveBeat === 1 && this.sprites.has("wave_alt")) {
          return { key: "wave_alt", offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
        }
        return { key: "wave", offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
      }

      // 4) Pixel-locked natural blink while idle
      if (this.currentPose === "idle" && this.updateBlinkState(now) && this.sprites.has("idle_blink")) {
        if (this.modelKey === "demon_queen" || (this.conversationMode && this.reactionPlayer)) {
          const phase = clamp(1 - (this.blinkUntil - now) / 155, 0, 1);
          const blink = Math.min(1, Math.sin(phase * Math.PI)*(this.conversationMode?1.28:1));
          return { key: "idle", blink, offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
        }
        return { key: "idle_blink", offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
      }

      return { key: this.currentPose, offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
    }

    registrationStage() {
      const { width, height } = this.canvas;
      // Every cel is registered in 600 vertical units. The Queen has room for
      // her wings, but her body uses the same scale as her narrower idle art.
      const sourceWidth = this.modelKey === "demon_queen" && this.aspect >= 1.1 ? 660 : 460;
      const drawHeight = Math.min(height * .93, width * .89 * 600 / sourceWidth);
      return { height: drawHeight, scale: drawHeight / 600, x: width / 2, y: height * .97 };
    }

    beginPoseChange(group, now, registeredIdle = false) {
      const wasAtIdle=this.registeredIdle;
      this.registeredIdle=registeredIdle;
      if (!this.stableMotion || this.poseGroup === group) return;
      const previous = this.poseGroup;
      this.poseGroup = group;
      this.poseFade = null;
      if (!previous || this.dragging || this.paused || this.reducedMotion?.matches) return;
      // Reaction and touch strips start and end on the idle drawing. A second
      // snapshot fade ghosts the incoming hands and freezes the outgoing lips.
      if((previous==="idle" || wasAtIdle) &&
          (group==="idle" || registeredIdle))return;
      // Skip crossfade only when the clip starts and ends on exact idle.
      if ((this.modelKey === "seraphina" ||
          (this.modelKey === "gothic_red" && this.dancePlayer?.meta?.exactIdleEndpoints === true)) &&
          (group === "video" || (previous === "video" && this.videoReachedIdle))) return;
      const {width, height} = this.canvas;
      const snapshot = this.poseSnapshot ??= createOffscreenCanvas(width, height);
      if (!snapshot) return;
      if (snapshot.width !== width) snapshot.width = width;
      if (snapshot.height !== height) snapshot.height = height;
      const layer = snapshot.getContext("2d");
      layer.globalCompositeOperation = "copy";
      layer.drawImage(this.canvas, 0, 0);
      this.poseFade = {start: now, duration: group === "walk" || previous === "walk" ? 80 : 120};
    }

    renderFrame(now) {
      if (this.poseFade) this.dancePlayer?.invalidatePresentation?.();
      this.renderPose(now);
      if (!this.poseFade) return;
      const t = Math.max(0, (now - this.poseFade.start) / this.poseFade.duration);
      if (t >= 1 || this.dragging) {
        this.poseFade = null;
        return;
      }
      // Blend a single frozen outgoing pose with the current complete frame.
      // Premultiplied weights add to one, keeping shared opaque areas solid.
      const previous = 1 - t*t*(3-2*t);
      const ctx = this.ctx;
      ctx.save();
      ctx.globalAlpha = previous;
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.globalCompositeOperation = "lighter";
      ctx.drawImage(this.poseSnapshot, 0, 0);
      ctx.restore();
    }

    renderPose(now) {
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      this.touchGeometry = null;

      const dt = clamp((now - this.lastFrameTime) * 0.001, 0.001, 0.05);
      this.lastFrameTime = now;
      if(this.faceReleaseAt!=null && now>=this.faceReleaseAt){
        this.faceReleaseAt=null;
        this.playbackFace=null;
        this.reactionPlayer?.finishPhrase?.(now);
        if(!this.gestureFace)this.transitionFace(this.restFace,this.restFace ? .48 : 0);
      }
      const mouthSpeed = this.mouthOpenWeight > (this.speechMouthOpen || 0) ? 36 : 25;
      this.speechMouthOpen = (this.speechMouthOpen || 0) +
        (this.mouthOpenWeight - (this.speechMouthOpen || 0)) * (1 - Math.exp(-mouthSpeed * dt));
      this.updateExpression(now);
      this.updateDelivery(now,dt);

      // Frame-rate-independent exponential smoothing for liquid 60fps+ feel
      const lerpFactor = 1 - Math.exp(-11 * dt);
      this.lookX += (this.targetLookX - this.lookX) * lerpFactor;
      this.lookY += (this.targetLookY - this.lookY) * lerpFactor;
      const eyeLerp = 1 - Math.exp(-18 * dt);
      const expressionWeight=this.visibleExpressionWeight||0;
      const eyeRoll=this.visibleExpression==="eye_roll"?expressionWeight:0;
      const activeVoiceAction = now < this.voiceAction?.until ? this.voiceAction : null;
      // A real upward/sideways gaze using the existing iris rig, not extra
      // painted strokes across the eyes. It blends back to pointer tracking.
      const rollAge=Math.max(0,now-(this.expressionStartedAt??now));
      const aside=!this.gestureFace && !this.dragging && Math.abs(this.targetEyeX)<.05 ? this.delivery?.focus || 0 : 0;
      let gazeX=(this.targetEyeX+aside)*(1-eyeRoll)+Math.sin(Math.min(1,rollAge/650)*Math.PI)*.8*eyeRoll;
      let gazeY=this.targetEyeY*(1-eyeRoll)-.8*eyeRoll;
      if(this.modelKey==="demon_queen" && this.visibleExpression==="shy"){
        gazeX+=(.96-gazeX)*expressionWeight;
        gazeY+=(.58-gazeY)*expressionWeight;
      }
      // The eyes lead the turn, then return to the listener before her
      // shoulders settle. An eye roll or wink still owns its own timing.
      if(activeVoiceAction && this.reactionPlayer && !this.dragging && !eyeRoll){
        const {name,start,duration,intensity}=activeVoiceAction;
        const progress=clamp((now-start)/duration,0,1);
        const lead=Math.sin(Math.PI*clamp(progress*1.15,0,1))*intensity;
        const side=this.modelKey==="gothic_red"?-1:1;
        if(name==="turn_away" || name==="ignore"){
          gazeX+=side*.88*lead;
          gazeY+=.3*lead;
        }else if(name==="look_back"){
          gazeX-=side*.82*lead;
          gazeY-=.28*lead;
        }else if(name==="nod" || name==="bow"){
          gazeY+=.54*lead;
        }
      }
      this.eyeX += (gazeX - this.eyeX) * eyeLerp;
      this.eyeY += (gazeY - this.eyeY) * eyeLerp;
      this.hoverBoost += (this.hoverTarget - this.hoverBoost) * lerpFactor;
      const listening = this.conversationMode && now < this.voiceListenUntil &&
        this.speechMouthOpen < .06 && !this.playbackFace && !activeVoiceAction &&
        !this.reactionPlayer?.active;
      this.voiceListenWeight = (this.voiceListenWeight || 0) * (1 - lerpFactor) + Number(listening) * lerpFactor;

      const walkLerp = 1 - Math.exp(-15 * dt);
      this.walkAmount += (this.walkTarget - this.walkAmount) * walkLerp;
      // Hold the last stride as momentum settles, then return to the standing sprite once.
      if (this.motionLoopEnabled && this.walkTarget) {
        this.walkSpeed += (this.targetWalkSpeed - this.walkSpeed) * (1 - Math.exp(-10 * dt));
        const cyclesPerSecond = clamp(this.walkSpeed / (this.displayHeight * .46), .48, 1.6);
        this.walkPhase = (this.walkPhase + dt * Math.PI * 2 * cyclesPerSecond) % (Math.PI * 2);
      } else if (this.walkAmount <= 0.01) {
        this.walkPhase = 0;
        this.walkSpeed = 0;
      }

      const dragLerp = 1 - Math.exp(-14 * dt);
      this.smoothDragLag += (this.dragVelX - this.smoothDragLag) * dragLerp;
      this.dragVelX *= Math.exp(-10 * dt);

      const dancing = this.behavior?.id==='dance' && now<this.behavior.until && this.motionLoopEnabled && !this.dragging;
      if(dancing){this.walkTarget=0;this.walkAmount=0;}
      const walking = !dancing && this.walkAmount > .12 && this.canWalk() &&
        (this.dragging || this.walkTarget || !(this.reactionPlayer?.active || this.touchPlayer?.active));
      if(dancing && this.dancePlayer?.meta){
        this.resetChestMotion();
        this.canvas.style.transform='';this.lastCanvasTransform='';
        this.danceWasPlaying=true;
        this.dancePresentedGeneration=this.dancePlayer.generation;
        const duration=this.dancePlayer.meta.duration,blend=root.WAIFU_DANCE.weight((now-this.behavior.start)/1000,duration);
        const idle=this.sprites.get('idle');
        if(this.stableMotion){
          this.beginPoseChange("video", now);
          const stage=this.registrationStage(),meta=this.dancePlayer.meta;
          const drawWidth=stage.height*meta.width/meta.height;
          const drawn=this.dancePlayer.draw(ctx,this.behavior,now,stage.x-drawWidth/2,stage.y-stage.height,drawWidth,stage.height,undefined,true,idle);
          this.videoReachedIdle = this.dancePlayer.celIndex === meta.frameCount - 1;
          // When decoding is late the independent cel is still available,
          // including after resize. Standing art is only an initial fallback.
          if(!drawn&&!this.dancePlayer.cel&&idle){
            const idleWidth=stage.height*460/600;
            ctx.save();ctx.globalCompositeOperation='copy';ctx.drawImage(idle,stage.x-idleWidth/2,stage.y-stage.height,idleWidth,stage.height);ctx.restore();
          }
          this.touchGeometry={x:stage.x,y:stage.y,w:drawWidth,h:stage.height,roll:0,sx:1,sy:1,sw:meta.width,sh:meta.height};
          return;
        }
        // Do not clear the last complete frame until the next atlas page is ready.
        this.dancePlayer.draw(ctx,this.behavior,now,w*.055,h*.04,w*.89,h*.93,()=>{
          ctx.clearRect(0,0,w,h);
          if(idle && blend<1){ctx.save();ctx.globalAlpha=1-blend;ctx.drawImage(idle,w*.055,h*.04,w*.89,h*.93);ctx.restore();}
        });
        return;
      }else if(this.danceWasPlaying){if(this.dancePlayer?.generation===this.dancePresentedGeneration)this.dancePlayer?.release();this.danceWasPlaying=false;}

      if(!walking&&this.motionLoopEnabled&&this.behavior?.id==='garden'&&now<this.behavior.until&&this.sprites.has('garden')){
        this.resetChestMotion();
        this.canvas.style.transform='';this.lastCanvasTransform='';
        this.drawGardenFrame(now);return;
      }

      const frame = this.resolveActiveFrame(now);
      const staffImpact = frame.key === "staffStamp_1";
      const activeImg = frame.image || this.sprites.get(frame.key) || this.sprites.get("idle");
      if (!activeImg) return;
      if (this.stableMotion) {
        const group = frame.reaction ? frame.key.replace(/_[^_]+$/, "") :
          frame.key.startsWith("walk_") ? "walk" :
          frame.key === "idle_blink" ? "idle" : frame.key;
        this.beginPoseChange(group, now, frame.motionIndex===0 ||
          (frame.motionCount===17 && frame.motionIndex===16));
      }
      const opaqueReaction=this.stableMotion&&frame.reaction;
      if(!opaqueReaction)ctx.clearRect(0, 0, w, h);

      // Rigid articulated character transform anchored at her feet (zero rubber mesh distortion!)
      const padX = w * 0.055;
      const padTop = h * 0.04;
      const padBottom = h * 0.03;
      const sourceAspect = frame.reaction ? frame.w / frame.h : (activeImg.width || 460) / (activeImg.height || 600);
      const drawH = this.stableMotion ? this.registrationStage().height : Math.min(h - padTop - padBottom, (w - padX * 2) / sourceAspect);
      const drawW = drawH * sourceAspect;

      const pivotX = w * 0.5;
      const pivotY = h - padBottom;

      let translateX = 0;
      let translateY = 0;
      let rotRad = 0;
      let scaleX = 1;
      let scaleY = 1;

      const t = (now - this.startTime) * 0.001;

      if (this.microMotion) {
        // Smooth C-infinity pose targets blended across state switches at 60fps
        let targetBodyRot = 0;
        let targetBodyY = 0;
        let targetScaleX = 1;
        let targetScaleY = 1;

        const sipTarget = this.currentPose === "tea" && frame.isSipping ? 1 : 0;
        this.sipBlend += (sipTarget - this.sipBlend) * (1 - Math.exp(-12 * dt));

        if (this.walkAmount > 0.01) {
          const walkEase = this.walkAmount * this.walkAmount * (3 - 2 * this.walkAmount);
          const stepArc = 0.5 - 0.5 * Math.cos(this.walkPhase * 2);
          targetBodyY -= stepArc * (h * 0.004) * walkEase;
          targetBodyRot += this.walkDir * (0.005 + stepArc * 0.003) * walkEase;
          
          
        } else if (this.conversationMode) {
          // Listening and speaking share a stable silhouette with feet locked,
          // while subtle personality-tuned breathing sway prevents stiffness.
          const sway = this.modelKey === "gothic_red" ? .0075 : this.modelKey === "demon_queen" ? .0035 : .006;
          targetBodyRot = Math.sin(t * 1.35) * sway + Math.sin(t * .65) * sway * .35;
          if(this.visibleExpression==="proud")targetBodyRot+=.018*expressionWeight;
          else if(this.visibleExpression==="smile"||this.visibleExpression==="smirk")targetBodyRot-=.012*expressionWeight;
          else if(this.visibleExpression==="eye_roll")targetBodyRot+=.012*expressionWeight;
        } else {
          switch (this.currentPose) {
            case "wave": {
              const waveArc = 0.5 - 0.5 * Math.cos(t * 3.8);
              const bodyWeight = this.modelKey === "gothic_red" || this.modelKey === "crimson" ? 0.35 : 1;
              targetBodyRot += (Math.sin(t * 3.8) * 0.02 + Math.sin(t * 1.9) * 0.007) * bodyWeight;
              targetBodyY -= waveArc * (h * 0.008) * bodyWeight;
              break;
            }
            case "celebrate": {
              const hop = 0.5 - 0.5 * Math.cos(t * 4.2);
              targetBodyRot += Math.sin(t * 3.9) * 0.036;
              targetBodyY -= hop * (h * 0.008);
              targetScaleY += (hop - 0.4) * 0.026;
              targetScaleX -= (hop - 0.4) * 0.015;
              break;
            }
            case "think":
              targetBodyRot += -0.034 + Math.sin(t * 1.35) * 0.013;
              targetBodyY += Math.sin(t * 2.0) * (h * 0.005);
              targetScaleY += Math.sin(t * 2.0) * 0.004;
              break;
            case "tea": {
              const idleRot = Math.sin(t * 1.35) * 0.016;
              const idleY = Math.sin(t * 1.35) * (h * 0.004);
              const sipRot = -0.022 + Math.sin(t * 1.35) * 0.004;
              const sipY = h * 0.0045;
              targetBodyRot += idleRot + (sipRot - idleRot) * this.sipBlend;
              targetBodyY += idleY + (sipY - idleY) * this.sipBlend;
              targetScaleY += -0.006 * this.sipBlend + Math.sin(t * 1.8) * 0.004 * (1 - this.sipBlend);
              break;
            }
            default: {
              // Calm living weight shift + smooth harmonic breathing
              const breath = Math.sin(t * 2.05);
              targetBodyRot += Math.sin(t * 1.4) * 0.006 + Math.sin(t * 0.7) * 0.005;
              targetBodyY += breath * (h * 0.006);
              targetScaleY += breath * 0.005;
              break;
            }
          }
          if (this.modelKey !== "demon_queen") targetBodyRot += this.lookX * 0.022;
        }

        const poseLerp = 1 - Math.exp(-14 * dt);
        this.smoothBodyRot += (targetBodyRot - this.smoothBodyRot) * poseLerp;
        this.smoothBodyY += (targetBodyY - this.smoothBodyY) * poseLerp;
        this.smoothBodyScaleX += (targetScaleX - this.smoothBodyScaleX) * poseLerp;
        this.smoothBodyScaleY += (targetScaleY - this.smoothBodyScaleY) * poseLerp;

        rotRad += this.smoothBodyRot;
        translateY += this.smoothBodyY;
        scaleX *= this.smoothBodyScaleX;
        scaleY *= this.smoothBodyScaleY;

        // Tactile spring bounce on click / pose switch
        const bounceAge = (now - this.bounceStart) * 0.001;
        if (bounceAge >= 0 && bounceAge < 0.38) {
          const decay = Math.exp(-8 * bounceAge);
          const s = Math.sin(bounceAge * 24) * decay * 0.008;
          scaleY *= 1 + s;
          scaleX *= 1 - s * 0.55;
          translateY -= (0.5 - 0.5 * Math.cos(bounceAge * 26)) * decay * (h * 0.022);
        }

        // Subtle drag inertia lean
        rotRad += clamp(this.smoothDragLag * 0.0032, -0.09, 0.09);
      }

      // Subtle 2.5D perspective depth tilt on canvas card when enabled (high precision, zero CSS transition fighting rAF)
      // Keep her fine outline and facial details at native canvas scale.
      if (!this.dragging) this.dragDepth += (1 - this.dragDepth) * lerpFactor;
      const depthWeight = this.dragDepth * clamp(1 - this.walkAmount / .12, 0, 1);
      if (!this.conversationMode && this.modelKey !== "demon_queen" && this.microMotion && this.depth25D && depthWeight > .001) {
        const tiltY = (this.lookX * 3.0 * depthWeight).toFixed(3);
        const tiltX = (-this.lookY * 2.0 * depthWeight).toFixed(3);
        const hoverScale = (1 + this.hoverBoost * 0.028 * depthWeight).toFixed(5);
        const nextTransform = `perspective(560px) rotateY(${tiltY}deg) rotateX(${tiltX}deg) scale(${hoverScale})`;
        if (nextTransform !== this.lastCanvasTransform) {
          this.lastCanvasTransform = nextTransform;
          this.canvas.style.transform = nextTransform;
        }
      } else if (this.lastCanvasTransform || this.canvas.style.transform) {
        this.lastCanvasTransform = "";
        this.canvas.style.transform = "";
      }

      if (this.motionLoopEnabled && this.walkAmount < .1 && !(this.stableMotion && frame.reaction)) {
        const motion = this.microMotion && !this.conversationMode
          ? root.WAIFU_SHARED.behaviorMotion?.(this.behavior,now) : null;
        if(motion){translateX+=motion.x*drawW;translateY+=motion.y*drawH;rotRad+=motion.roll+motion.bend*.15;scaleX*=1-Math.abs(motion.turn)*.12;}
        if (this.modelKey === "demon_queen" && this.behavior?.id === "staffStamp" && frame.key === "staffStamp_1") {
          const impact = clamp((now - this.behavior.start - 460) / 190, 0, 1);
          rotRad += Math.sin(impact * Math.PI) * .025;
        }
        if (activeVoiceAction) {
          const t = (now - activeVoiceAction.start) / 1000;
          const dur = Math.max(.1, activeVoiceAction.duration / 1000);
          const act = activeVoiceAction.name;
          const gestureWeight = Math.sin(Math.PI * clamp(t / dur, 0, 1)) * activeVoiceAction.intensity;
          const accent=this.modelKey==='gothic_red'?1.35:this.modelKey==='demon_queen'?.7:1;
          if(act==='tilt'){
            rotRad+=.061*gestureWeight*accent;
          }else if(act==='lean_in'){
            rotRad-=.045*gestureWeight;
          }else if(act==='chuckle'){
            const pulse=Math.sin(t*9)*gestureWeight*accent;
            rotRad+=pulse*.013;
            translateY-=Math.abs(pulse)*drawH*.012;
          }else if(act==='regal_lift'){
            rotRad-=gestureWeight*.018;
          }else if(act==='nod'){
            const nod=Math.sin(Math.PI*clamp(t/dur,0,1))**2;
            rotRad+=nod*.042*accent;
            scaleY-=nod*.022;
          }else if(act==='head_shake'){
            const sway = Math.sin(t/dur*Math.PI*4)*gestureWeight*accent;
            translateX+=sway*drawW*.013;
            rotRad+=sway*.033;
          }else if(act==='turn_away'){
            const direction=this.modelKey==='gothic_red'?-1:1;
            translateX+=direction*drawW*.018*gestureWeight;
            rotRad+=direction*.04*gestureWeight;
          }else if(act==='ignore'){
            const direction=this.modelKey==='gothic_red'?-1:1;
            rotRad+=direction*.054*gestureWeight;
            translateX+=direction*drawW*.026*gestureWeight;
          }else if(act==='look_back'){
            rotRad-=(this.modelKey==='gothic_red'?-1:1)*.045*gestureWeight;
          }else if(act==='fold_arms'){
            rotRad+=.028*gestureWeight;
          }else if(act==='point'||act==='present'){
            rotRad-=(act==='point'?.065:.04)*gestureWeight;
            translateX+=drawW*.02*gestureWeight;
          }else if(act==='heart_pose'){
            // A small, held tilt gives the affectionate cue its own beat.
            rotRad-=.032*gestureWeight;
            translateY-=drawH*.005*gestureWeight;
          }else if(act==='victory'){
            rotRad+=Math.sin(t*4)*.035*gestureWeight*accent;
            translateY-=drawH*.018*gestureWeight;
          }else if(act==='bow'){
            const u=Math.sin(Math.min(1,t/dur)*Math.PI);
            rotRad+=u*.070;
          }else if(act==='stretch'){
            const u=Math.sin(Math.min(1,t/dur)*Math.PI);
            rotRad+=Math.sin(t*2)*.028*u;
          }else if(act==='wave' && this.modelKey==='demon_queen'){
            // Her greeting is a measured inclination. The staff stays planted.
            rotRad+=.025*gestureWeight;
          }else if(act==='jump'){
            const phase=clamp(t/dur,0,1);
            if (phase < JUMP_TAKEOFF || phase >= JUMP_LANDING) {
              const compression = phase < JUMP_TAKEOFF ? Math.sin(phase / JUMP_TAKEOFF * Math.PI) :
                Math.sin((phase - JUMP_LANDING) / (1 - JUMP_LANDING) * Math.PI) * .7;
              scaleY *= 1 - compression * .07;
              scaleX *= 1 + compression * .025;
            } else {
              const air = (phase - JUMP_TAKEOFF) / (JUMP_LANDING - JUMP_TAKEOFF);
              const lift = Math.min(drawH * .125, Math.max(0, pivotY - drawH - h * .006));
              translateY -= 4 * air * (1 - air) * lift;
              rotRad += Math.sin(air * Math.PI * 2) * .021 * accent;
            }
          }
        }
      }

      const regX = (frame.offsetX / 460) * drawW;
      const regY = (frame.offsetY / 600) * drawH;
      if (this.stationaryIdle && !activeVoiceAction && frame.key.startsWith('idle')) {
        translateX = 0;
        translateY = 0;
      }
      if (frame.reaction) {
        if(this.stableMotion){rotRad=frame.roll+this.smoothBodyRot*.35;translateX=0;translateY=0;}
        else rotRad += frame.roll;
        translateY -= Math.min(drawH * frame.lift, Math.max(0, pivotY-drawH+drawH*.025));
      }

      if (this.conversationMode && !this.behavior && !this.dragging && this.walkAmount < .1 &&
          !this.reducedMotion?.matches) {
        // Carry the same weight shift through both sides of an atlas change.
        // Attenuate delivery roll during active reaction strips so sway never double-stacks.
        if (frame.reaction && this.stableMotion) rotRad+=this.smoothBodyRot*.65;
        const lean=this.modelKey==="gothic_red"?-.037:this.modelKey==="demon_queen"?.022:-.029;
        rotRad+=lean*this.voiceListenWeight;
        if (!frame.reaction && !this.touchPlayer?.active && !activeVoiceAction && !this.playbackFace) {
          const energy=this.restEnergy || 0;
          const sway=Math.sin(now*(.00165+energy*.00035));
          rotRad+=sway*(.003+energy*.002)+(this.restGuarded ? -lean*.24 : 0);
        }
        if(!this.touchPlayer?.active && activeVoiceAction?.provenance!=="explicit" && !this.reactionPlayer?.active?.motion?.forward)
          rotRad+=(this.delivery?.roll || 0)*(frame.reaction?.35:1);
      }

      // Keep the walking silhouette and feet on the original opaque drawing.
      // Torso follow-through is composited only inside the fitted garment patch.
      if (this.stableMotion || this.walkAmount > .12) { scaleX = 1; scaleY = 1; }
      // Always draw at 100% full opacity so colors never wash out
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.translate(pivotX + translateX + regX, pivotY + translateY + regY);
      ctx.rotate(rotRad);
      ctx.scale(frame.flipX ? -scaleX : scaleX, scaleY);
      this.touchGeometry={x:pivotX+translateX+regX,y:pivotY+translateY+regY,w:drawW,h:drawH,roll:rotRad,
        sx:frame.flipX?-scaleX:scaleX,sy:scaleY,sw:frame.w||activeImg.width,sh:frame.h||activeImg.height,meta:frame.frame};
      if (frame.reaction) {
        // A strip owns the entire silhouette. Do not resume a spring frozen
        // several seconds earlier when it hands back to the standing art.
        if(this.chestOffset || this.chestVelocity || this.chestTap || this.chestCue)this.resetChestMotion();
        frame.atomic=opaqueReaction;
        (frame.player || this.reactionPlayer).draw(ctx, frame, drawW, drawH, this.speechMouthOpen, !!this.playbackFace);
        ctx.restore();
        return;
      }
      const wingFlare = this.voiceAction?.name === "wing_flare" && now < this.voiceAction.until
        ? this.voiceAction : this.behavior?.id === "wingFlare" ? this.behavior : null;
      if (frame.key === "wave" && this.motionLoopEnabled && (this.modelKey === "gothic_red" || this.modelKey === "crimson")) {
        this.drawCrimsonWave(ctx, activeImg, drawW, drawH, now);
      } else if (this.motionLoopEnabled && !this.reducedMotion?.matches && this.modelKey === "demon_queen" &&
          frame.key === "idle" && wingFlare && now < wingFlare.until) {
        this.drawDemonWingFlare(ctx, activeImg, drawW, drawH, now, wingFlare);
      } else {
        ctx.drawImage(activeImg, -drawW * .5, -drawH, drawW, drawH);
      }
      const chestRig = CHEST_RIGS[this.modelKey === "crimson" ? "gothic_red" : this.modelKey];
      const chestOffset = this.updateChestMotion(chestRig, dt, now, walking, activeVoiceAction, staffImpact);
      const patchKey = walking ? "walk" :
        frame.key === "idle_blink" || !this.sprites.has(frame.key) ? "idle" : frame.key;
      const chestPatch = chestRig?.patches[patchKey];
      if (chestPatch && Math.abs(chestOffset) >= CHEST_DRAW_THRESHOLD) {
        this.drawChestFollowThrough(ctx, activeImg, drawW, drawH, chestPatch, chestOffset);
      }

      // Expressive 60fps eyeball gaze tracking inside exact pixel-clipped eye sockets
      if (frame.key === "idle" && !frame.blink && !this.expressionClosesEyes() &&
          (this.microMotion || this.conversationMode) && (Math.abs(this.eyeX) > 0.02 || Math.abs(this.eyeY) > 0.02)) {
        const paths=typeof Path2D==="function" && RED_GAZE_PATHS[this.modelKey];
        if(paths){
          this.gazeMask??=new Path2D(paths.join(" "));
          const dx=clamp(this.eyeX,-1,1)*(frame.flipX ? -4 : 4);
          const dy=clamp(this.eyeY,-1,1)*1.35;
          ctx.save();
          ctx.translate(-drawW/2,-drawH);
          ctx.scale(drawW/460,drawH/600);
          ctx.clip(this.gazeMask);
          ctx.drawImage(activeImg,145,165,145,85,145+dx,165+dy,145,85);
          ctx.restore();
        }
        const rig = paths ? null : this.getEyeRig(frame.key, activeImg);
        if (rig) {
          if (!this.eyeScratchCanvas) {
            this.eyeScratchCanvas = createOffscreenCanvas(74, 62);
            this.eyeScratchCtx = this.eyeScratchCanvas && this.eyeScratchCanvas.getContext("2d");
          }
          const eCtx = this.eyeScratchCtx;
          if (eCtx) {
            const redEyes = Boolean(RED_EYE_ROIS[this.modelKey]);
            const ox = (frame.flipX ? -1 : 1) * this.eyeX * (redEyes ? 5 : 7.8);
            const oy = this.eyeY * (redEyes ? 2.5 : 4.4);
            for (const eye of rig) {
              eCtx.clearRect(0, 0, eye.w, eye.h);
              eCtx.globalCompositeOperation = "source-over";
              eCtx.drawImage(eye.scleraCanvas, 0, 0);
              eCtx.drawImage(eye.irisCanvas, ox, oy);
              eCtx.globalCompositeOperation = "destination-in";
              eCtx.drawImage(eye.clipCanvas, 0, 0);
              eCtx.globalCompositeOperation = "source-over";

              const dx = -drawW * 0.5 + (eye.x0 / 460) * drawW;
              const dy = -drawH + (eye.y0 / 600) * drawH;
              const dw = (eye.w / 460) * drawW;
              const dh = (eye.h / 600) * drawH;
              ctx.drawImage(this.eyeScratchCanvas, 0, 0, eye.w, eye.h, dx, dy, dw, dh);
            }
          }
        }
      }

      if (frame.key === "idle") {
        if(frame.blink && this.conversationMode && this.reactionPlayer && this.modelKey!=="demon_queen")
          this.drawLids(ctx,drawW,drawH,frame.blink);
        else if(frame.blink)this.drawDemonBlink(ctx,drawW,drawH,frame.blink);
        else this.drawVoiceExpression(ctx,drawW,drawH);
      }

      // 2D Cheek Blush Overlay in face coordinate space
      const faceBlush = this.playbackFace && ["smile","laugh","smirk"].includes(this.visibleExpression)
        ? this.visibleExpressionWeight * (this.visibleExpression === "smirk" ? .16 : .36)
        : ["blush", "shy", "embarrassed"].includes(this.visibleExpression)
        ? this.visibleExpressionWeight * (this.visibleExpression === "shy" ? .65 : 1)
        : this.blushWeight;
      const cheek = VOICE_CHEEKS[this.modelKey === "crimson" ? "gothic_red" : this.modelKey];
      if (faceBlush > 0.02 && (frame.key === "idle" || frame.key === "idle_blink") && cheek) {
        const alpha = clamp(faceBlush * 0.74, 0, 0.74);
        const cheekY = -drawH + cheek.y / 600 * drawH;
        const rW = 21 / 460 * drawW;
        const rH = 13 / 600 * drawH;
        const color = "rgba(" + cheek.color + ",";

        for (const x of cheek.x) {
          const cx = -drawW * .5 + x / 460 * drawW;
          ctx.save();
          ctx.translate(cx,cheekY);
          ctx.scale(rW,rH);
          const grad = ctx.createRadialGradient(0,0,0,0,0,1);
          grad.addColorStop(0, color + alpha + ")");
          grad.addColorStop(0.5, color + (alpha * 0.5) + ")");
          grad.addColorStop(1, color + "0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.ellipse(0,0,1,1,0,0,Math.PI*2);
          ctx.fill();
          ctx.restore();
        }
      }

      if (this.conversationMode || this.speechMouthOpen > .055) {
        this.drawSpeechMouth(ctx, drawW, drawH, frame.key, activeImg);
      }

      ctx.restore();
    }

    drawLids(ctx,width,height,closure) {
      const closed=this.sprites.get("idle_blink"),open=this.sprites.get("idle");
      if(!closed || !open)return;
      const red=this.modelKey==="gothic_red";
      const eyes=red ? [[139,168,63,44],[230,156,69,50]] : [[147,150,58,41],[230,143,66,42]];
      ctx.save();
      ctx.translate(-width/2,-height);
      ctx.scale(width/460,height/600);
      // The lash descends while the visible portion of the iris stays still.
      for(const [x,y,w,h] of eyes){
        ctx.drawImage(closed,x,y,w,h,x,y,w,h);
        if(closure<.75){
          const inset=Math.round(h*closure*.76);
          const lash=Math.round(h*.36);
          ctx.drawImage(open,x,y+inset,w,h-inset,x,y+inset,w,h-inset);
          ctx.drawImage(open,x,y,w,lash,x,y+inset,w,lash*(1-closure*.42));
        }
      }
      ctx.restore();
    }

    expressionClosesEyes() {
      return this.visibleExpression==="wink" ||
        (this.modelKey==="gothic_red" && this.visibleExpression==="laugh") ||
        (this.modelKey==="demon_queen" && this.visibleExpression==="embarrassed");
    }

    drawExpressionLids(ctx,width,height,weight) {
      const queen=this.modelKey==="demon_queen";
      const closed=this.sprites.get(queen?"idle_blink":"celebrate");
      const lids=EXPRESSION_LIDS[this.modelKey];
      if(!lids || !closed || !this.sprites.has("idle"))return;
      const closure=clamp((weight-.06)/.58,0,1);
      if(!closure)return;
      ctx.save();
      ctx.translate(-width/2,-height);
      ctx.scale(width/460,height/600);
      const plates=this.expressionLids??=[];
      for(const [i,[x,y,w,h,sx,sy]] of lids.entries()){
        let plate=plates[i];
        if(!plate){
          plate=createOffscreenCanvas(w,h);
          const layer=plate.getContext("2d");
          // Trim the corners where the source cel meets the nose and hair.
          layer.beginPath();
          layer.moveTo(0,h*.65);
          layer.lineTo(0,0);
          layer.lineTo(w,0);
          layer.lineTo(w,h*.62);
          layer.lineTo(w*.72,h);
          layer.lineTo(w*.21,h);
          layer.closePath();
          layer.clip();
          layer.drawImage(closed,sx,sy,w,h,0,0,w,h);
          layer.globalCompositeOperation="destination-in";
          for(const [dx,dy] of [[w,0],[0,h]]){
            const mask=layer.createLinearGradient(0,0,dx,dy);
            mask.addColorStop(0,"transparent");
            mask.addColorStop(.10,"black");
            mask.addColorStop(.9,"black");
            mask.addColorStop(1,"transparent");
            layer.fillStyle=mask;
            layer.fillRect(0,0,w,h);
          }
          plates[i]=plate;
        }
        ctx.save();
        ctx.translate(x,y);
        if(queen && i===1){
          ctx.translate(w,0);
          ctx.scale(-1,1);
        }
        ctx.drawImage(plate,0,0);
        if(closure<1){
          // Reveal the original iris between converging lashes. An alpha
          // blend here leaves an extra lash across the open pupil.
          const inset=w*(.11+.09*closure);
          const gap=h*(1-closure)*.61;
          const cy=h*(queen ? .57 : .53);
          const curve=queen ? 5 : -8;
          ctx.beginPath();
          ctx.moveTo(inset,cy);
          ctx.quadraticCurveTo(w*.5,cy+curve-gap,w-inset,cy);
          ctx.strokeStyle=queen?"#2e101b":"#341622";
          ctx.lineWidth=4;
          ctx.stroke();
          ctx.quadraticCurveTo(w*.5,cy+curve+gap,inset,cy);
          ctx.clip();
          if(queen && i===1){
            ctx.translate(w,0);
            ctx.scale(-1,1);
          }
          ctx.drawImage(this.sprites.get("idle"),x,y,w,h,0,0,w,h);
        }
        ctx.restore();
        if(this.visibleExpression==="wink")break;
      }
      ctx.restore();
    }

    drawVoiceExpression(ctx, width, height) {
      const weight = this.visibleExpressionWeight || 0;
      const cue = this.visibleExpression;
      if (weight < .02 || cue === "neutral" || (cue === "blush" && !this.playbackFace)) return;

      const queen = this.modelKey === "demon_queen";
      if(this.expressionClosesEyes()){
        this.drawExpressionLids(ctx,width,height,weight);
        return;
      }
      if(queen && (cue==="shy" || cue==="blush"))return;
      if(cue==="eye_roll")return;
      if (this.reactionPlayer) {
        if (this.conversationMode && this.reactionPlayer.drawEyes?.(ctx,width,height,cue,weight,this.sprites.get("celebrate"))) return;
        // Full emotional expressions come from the matching authored sprite
        // bank. Do not duplicate eyebrows or draw a second eye on that art.
        // Smile/smirk are small facial changes, not a full-body laugh.
        if(!queen&&!this.playbackFace&&["smile","smirk","proud"].includes(cue)&&this.speechMouthOpen<.06){
          const art=SPEECH_ART[this.modelKey],idle=this.sprites.get("idle");
          if(art&&idle){
            const level=Math.round(weight*5);
            const key=`expression:${cue}:${level}`;
            const plates=this.speechPlates??=new Map();
            let plate=plates.get(key);
            if(!plate){plate=this.createSpeechPlate(art,idle,art.idle,level/5*(cue==="smile"?.38:.23));if(plate)plates.set(key,plate);}
            if(plate)ctx.drawImage(plate,(art.idle[0]-art.width/2-230)*width/460,(art.idle[1]-Math.floor(art.height/2)-600)*height/600,art.width*width/460,art.height*height/600);
          }
        }
        return;
      }
      const eyes = RED_EYE_ROIS[this.modelKey] || EYE_ROIS;
      const eyeReaction = ["mad", "pout", "surprised", "smirk", "proud"].includes(cue);
      ctx.save();
      ctx.translate(-width / 2, -height);
      ctx.scale(width / 460, height / 600);
      ctx.globalAlpha = weight * .75;
      ctx.strokeStyle = queen ? "#542839" : this.modelKey === "gothic_red" ? "#662c42" : "#77608e";
      ctx.lineWidth = 2.5;
      ctx.lineCap = "round";
      if (eyeReaction || ["thinking", "confused", "eye_roll", "embarrassed", "wink"].includes(cue)) {
        eyes.forEach((eye, i) => {
          const x = eye.x0 + eye.w / 2;
          const y = eye.y0 + (cue === "surprised" ? -1 : 4);
          const slant = cue === "mad" ? (i === 0 ? 6 : -6) : cue === "pout" ? (i === 0 ? -3 : 3) :
            ["thinking", "confused"].includes(cue) ? (i === 0 ? -5 : 2) : 0;
          ctx.beginPath();
          ctx.moveTo(x - 9, y - slant);
          ctx.quadraticCurveTo(x, y - (cue === "surprised" ? 7 : 3), x + 9, y + slant);
          ctx.stroke();
        });
      } else {
        eyes.forEach(eye => {
          const x = eye.x0 + eye.w / 2;
          const y = eye.y0 + eye.h * .79;
          ctx.beginPath();
          ctx.moveTo(x - 8, y + 1);
          ctx.quadraticCurveTo(x, y + (cue === "shy" ? 5 : -4), x + 8, y + 1);
          ctx.stroke();
        });
      }
      ctx.restore();
    }

    drawSpeechMouth(ctx, width, height, pose, sprite) {
      const art = SPEECH_ART[this.modelKey === "crimson" ? "gothic_red" : this.modelKey];
      if (!art) return;
      if (this.playbackFace && this.reactionPlayer && !pose.startsWith("idle")) {
        const walking=pose.startsWith("walk_");
        const point=walking ? (pose.includes("pass") && art.pass || art.walk) : art[pose];
        if (point) {
          const [x,y]=point, queen=this.modelKey==="demon_queen";
          const open=!queen && (pose==="celebrate" || (pose==="think" && this.modelKey==="gothic_red"));
          const mw=walking ? (queen?20:32) : pose==="celebrate" ? 46 : 30;
          const mh=walking?16:pose==="celebrate"?32:20;
          this.reactionPlayer.drawLips(ctx, { image:sprite, w:460, h:600, key:pose,
            frame:{x:0,y:0,id:pose,phase:"prep",mouth:[x-mw/2,y-mh/2,mw,mh],open} },
            width,height,this.speechMouthOpen);
          return;
        }
      }
      const resting = pose === "idle" || pose === "idle_blink";
      const target = resting ? art.idle : (pose === "wave" || pose === "wave_alt") ? art.open :
        pose === "celebrate" ? art.victory : null;
      if (!target) return;
      const mood = this.conversationMode && this.visibleExpressionWeight > .38 ? this.visibleExpression : null;
      const serious = ["concern","confused","pout","mad","thinking"].includes(mood);
      const queenSmirk = this.modelKey === "demon_queen" && !serious && mood !== "surprised" &&
        (mood === "proud" || mood === "smirk" || mood === "smile" || mood === "laugh" || this.playbackFace);
      const shape = mood === "surprised" ? "round" :
        serious ? "serious" :
        queenSmirk ? "smirk" : "usual";
      const openness = Math.round(clamp(this.speechMouthOpen, 0, 1) * 12);
      if (resting && !openness && (shape === "usual" || (this.modelKey === "demon_queen" && shape === "smirk"))) return;

      const cache = this.speechPlates ??= new Map();
      const key = `${pose}:${shape}:${openness}`;
      let plate = cache.get(key);
      if (!plate) {
        plate = this.createSpeechPlate(art, sprite, target, openness / 12, shape);
        if (!plate) return;
        cache.set(key, plate);
      }
      const [x, y] = target;
      ctx.drawImage(plate,
        (x - art.width / 2 - 230) * width / 460, (y - Math.floor(art.height / 2) - 600) * height / 600,
        art.width * width / 460, art.height * height / 600);
    }

    createSpeechPlate(art, sprite, target, opening, shape = "usual") {
      const { width, height } = art;
      const plate = createOffscreenCanvas(width, height);
      const layer = plate?.getContext("2d");
      const closed = this.sprites.get("idle");
      const open = art.open && this.sprites.get("wave");
      if (!layer || !closed || (art.open && !open)) return null;
      const middle = Math.floor(height / 2);

      if (shape !== "usual") {
        // A sympathetic, startled, or smirking reply must not inherit the
        // wrong mouth curve. Sample clean flat skin below the painted lip
        // (above the mouth intersects Crimson's highlight and Seraphina's nose
        // tick) and paint a tapered lip at the same anchor.
        const [cx,cy]=art.idle, center=width/2, round=shape==="round", smirk=shape==="smirk";
        layer.drawImage(closed,cx-center,cy-middle,width,height,0,0,width,height);
        layer.save();
        layer.beginPath();
        layer.ellipse(center+1,middle,width*.47,10.5,0,0,Math.PI*2);
        layer.clip();
        layer.drawImage(closed,cx-center,cy+7,width,4,0,middle-8,width,17);
        layer.restore();
        layer.lineCap="round";
        if(smirk){
          const half=10+opening*2.5;
          const lift=3.8;
          const top=middle+1.4;
          const gap=opening*10.0;
          const fill=layer.createLinearGradient(0,top-lift,0,top+gap+2);
          fill.addColorStop(0,"#733b45");fill.addColorStop(.48,"#af5963");fill.addColorStop(1,"#f6a29a");
          layer.strokeStyle="#3e1d1f";layer.lineWidth=1.7;
          layer.beginPath();
          layer.moveTo(center-half+1.5,top+.6);
          layer.quadraticCurveTo(center+1.8,top+1.9,center+half+1.2,top-lift);
          if(opening>0.04){
            layer.fillStyle=fill;
            layer.quadraticCurveTo(center+1.8,top+1.9+gap*1.55,center-half+1.5,top+.6);
            layer.fill();
            layer.beginPath();
            layer.moveTo(center-half+1.5,top+.6);
            layer.quadraticCurveTo(center+1.8,top+1.9,center+half+1.2,top-lift);
          }
          layer.stroke();
        }else{
          const half=round?4+opening*4:9+opening*3;
          const gap=opening*(round?16:11);
          const bend=round?gap*.47:2.5;
          const top=middle-(round?gap*.34:1);
          const fill=layer.createLinearGradient(0,top,0,top+gap+1);
          fill.addColorStop(0,"#733b45");fill.addColorStop(.48,"#af5963");fill.addColorStop(1,"#f6a29a");
          layer.fillStyle=fill;layer.strokeStyle="#693b46";layer.lineWidth=1.4;
          layer.beginPath();layer.moveTo(center-half,top+bend);
          layer.quadraticCurveTo(center,top-bend,center+half,top+bend);
          layer.stroke();
          layer.quadraticCurveTo(center,top-bend+gap*2,center-half,top+bend);
          layer.fill();
        }
      } else if (open) {
        const [closedX, closedY] = art.idle;
        layer.drawImage(closed, closedX - width / 2, closedY - middle, width, height, 0, 0, width, height);
        if (opening > 0) {
          const [openX, openY] = art.open;
          const drawnHeight = height * (.33 + opening * .53);
          layer.globalAlpha = Math.min(1, opening * 4);
          // Exclude the nose highlight above the lips on the wave artwork.
          const inset = this.modelKey==="gothic_red" ? 7 : 4;
          const ratio = drawnHeight / height;
          layer.drawImage(open, openX - width / 2, openY - middle + inset, width, height - inset,
            0, middle - (middle - inset) * ratio, width, (height - inset) * ratio);
          layer.globalAlpha = 1;
        }
      } else {
        const [x, y] = target;
        const left = x - width / 2, top = y - middle;
        const upper = middle - 5, lips = 10, lower = height - upper - lips;
        const elongation = opening * 4;
        layer.drawImage(sprite, left, top, width, upper, 0, 0, width, upper);
        layer.drawImage(sprite, left, top + upper, width, lips, 0, upper, width, lips + elongation);
        layer.drawImage(sprite, left, top + upper + lips, width, lower, 0, upper + lips + elongation, width, lower - elongation);
        if (opening > .15) {
          // Keep her painted frown as the upper lip. A warm, shaded opening and
          // a moving lower edge read as the lip separating at speaking sizes.
          const center = width / 2, cornerY = middle + 1;
          const aperture = (opening - .15) * 7;
          const inner = layer.createLinearGradient(0, middle - 2, 0, cornerY + aperture);
          inner.addColorStop(0, "#783e49");
          inner.addColorStop(.5, "#a45b66");
          inner.addColorStop(1, "#d58c91");
          layer.fillStyle = inner;
          layer.beginPath();
          layer.moveTo(center - 8, cornerY + 1);
          layer.quadraticCurveTo(center + 1, middle + 2, center + 8.5, cornerY - 2);
          layer.quadraticCurveTo(center + 1, middle + 2 + aperture * 2, center - 8, cornerY + 1);
          layer.fill();
        }
      }

      // Taper the skin patch to the original face at every edge.
      layer.globalCompositeOperation = "destination-in";
      const fx = shape === "usual" ? 4 / width : Math.min(.14, 5 / width);
      const fy = shape === "usual" ? 4 / height : Math.min(.18, 5 / height);
      for (const [axisX, axisY, f] of [[width, 0, fx], [0, height, fy]]) {
        const mask = layer.createLinearGradient(0, 0, axisX, axisY);
        mask.addColorStop(0, "transparent");
        mask.addColorStop(f, "black");
        mask.addColorStop(1 - f, "black");
        mask.addColorStop(1, "transparent");
        layer.fillStyle = mask;
        layer.fillRect(0, 0, width, height);
      }
      return plate;
    }

    drawDemonWingFlare(ctx, sprite, width, height, now, motion) {
      const progress = clamp((now - motion.start) / (motion.until - motion.start), 0, 1);
      if(this.stableMotion){
        // Gapless hinge-pinned horizontal spread + upward sweep shear.
        // At x = hinge every pixel stays pinned (0 px tear or white slit).
        const wave=Math.sin(Math.PI*progress)**2;
        const spread=.16*wave,tilt=.16*wave;
        ctx.save();ctx.translate(-width*.5,-height);ctx.scale(width/460,height/600);
        for(const [side,x0,x1,hinge] of [[-1,0,76,76],[1,376,460,376]]){
          ctx.save();
          ctx.translate(hinge,0);
          ctx.transform(1+spread,-side*tilt,0,1,0,0);
          ctx.translate(-hinge,0);
          ctx.beginPath();ctx.rect(x0,234,x1-x0,225);ctx.clip();
          ctx.drawImage(sprite,0,0,460,600);ctx.restore();
        }
        ctx.beginPath();ctx.rect(0,0,460,600);ctx.rect(0,234,76,225);ctx.rect(376,234,84,225);ctx.clip('evenodd');
        ctx.drawImage(sprite,0,0,460,600);ctx.restore();return;
      }
      const openness = Math.round(12 * Math.sin(Math.PI * progress) ** 2);
      if (this.demonWingSource !== sprite) {
        this.demonWingSource = sprite;
        this.demonWingFrames = new Map();
      }
      let frame = this.demonWingFrames.get(openness);
      if (openness && !frame) {
        frame = createOffscreenCanvas(460, 600);
        const layer = frame?.getContext("2d");
        if (layer) {
          layer.drawImage(sprite, 0, 0, 460, 600);
          // The outer bands contain only wings below the staff head. Keep their inner edges anchored.
          for (let y = 252; y < 447; y++) {
            const spread = openness * Math.sin(Math.PI * (y - 252) / 195) ** 2;
            layer.clearRect(0, y, 72, 1);
            layer.clearRect(382, y, 78, 1);
            layer.drawImage(sprite, 0, y, 72, 1, -spread, y, 72 + spread, 1);
            layer.drawImage(sprite, 382, y, 78, 1, 382, y, 78 + spread, 1);
          }
          this.demonWingFrames.set(openness, frame);
        } else {
          frame = null;
        }
      }
      ctx.drawImage(frame || sprite, -width * .5, -height, width, height);
    }

    drawChestFollowThrough(ctx, sprite, width, height, bounds, offset) {
      const [left, top, patchWidth, patchHeight] = bounds;
      // Reuse one small scratch surface. Integer strip edges keep the warped
      // fabric continuous before it is composited back onto the original sprite.
      this.chestLayer ??= createOffscreenCanvas(160, 132)?.getContext("2d");
      const layer = this.chestLayer;
      if (!layer) return;
      const scale = 2;
      const w = patchWidth * scale;
      const h = patchHeight * scale;
      const spriteX = sprite.width / 460;
      const spriteY = sprite.height / 600;
      layer.clearRect(0, 0, w, h);
      let previousEnd = 0;
      for (let i = 0; i < 4; i++) {
        const from = i / 4;
        const to = (i + 1) / 4;
        const influence = i === 3 ? 0 : i === 1 ? 1 : .5;
        const end = Math.round(h * to + offset * influence * scale);
        layer.drawImage(sprite, left * spriteX, (top + patchHeight * from) * spriteY,
          patchWidth * spriteX, patchHeight * .25 * spriteY, 0, previousEnd, w, end - previousEnd);
        previousEnd = end;
      }

      if (this.chestMaskWidth !== w) {
        this.chestMaskWidth = w;
        this.chestMask = layer.createLinearGradient(0, 0, w, 0);
        for (const [position, color] of [[0, "transparent"], [.23, "black"], [.77, "black"], [1, "transparent"]]) {
          this.chestMask.addColorStop(position, color);
        }
      }
      layer.globalCompositeOperation = "destination-in";
      layer.fillStyle = this.chestMask;
      layer.fillRect(0, 0, w, h);
      layer.globalCompositeOperation = "source-over";

      const x = -width / 2 + width * left / 460;
      const y = -height + height * top / 600;
      const drawWidth = width * patchWidth / 460;
      const drawHeight = height * patchHeight / 600;
      ctx.save();
      // Restrict the compositing pass to the patch and preserve destination alpha.
      ctx.beginPath();
      ctx.rect(x, y, drawWidth, drawHeight);
      ctx.clip();
      ctx.globalCompositeOperation = "source-atop";
      ctx.drawImage(layer.canvas, 0, 0, w, h, x, y, drawWidth, drawHeight);
      ctx.restore();
    }

    drawDemonBlink(ctx, width, height, closure, sides = [1, -1]) {
      ctx.save();
      ctx.translate(-width * .5, -height);
      ctx.scale(width / 460, height / 600);
      // Mirror the eyelid shape about the nose, keeping the brows and face on the idle sprite.
      for (const side of sides) {
        ctx.save();
        ctx.translate(220, 0);
        ctx.scale(side, 1);
        ctx.translate(-220, 0);
        ctx.beginPath();
        ctx.moveTo(153, 224);
        ctx.bezierCurveTo(170, 220, 196, 221, 209, 231);
        ctx.bezierCurveTo(206, 245, 184, 251, 168, 243);
        ctx.quadraticCurveTo(157, 236, 153, 224);
        ctx.clip();
        const lidY = 220 + closure * 24;
        const skin = ctx.createLinearGradient(0, 218, 0, 248);
        skin.addColorStop(0, "#f5cab9");
        skin.addColorStop(1, "#ffe0d2");
        ctx.fillStyle = skin;
        ctx.beginPath();
        ctx.moveTo(150, 216);
        ctx.lineTo(212, 216);
        ctx.lineTo(212, lidY);
        ctx.quadraticCurveTo(182, lidY + 14 * closure, 150, lidY - 3);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "#422122";
        ctx.lineWidth = 2.6;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(155, lidY - 2);
        ctx.quadraticCurveTo(181, lidY + 8 * closure, 207, lidY - 1);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    drawGardenFrame(now) {
      if (this.modelKey === "demon_queen") {
        this.drawDemonGarden(now);
        return;
      }
      const ctx=this.ctx,w=this.canvas.width,h=this.canvas.height,t=Math.max(0,(now-this.behavior.start)/1000);
      const state=root.WAIFU_SHARED.gardenState(t),crimson=this.modelKey==='gothic_red';
      const top=crimson?70:46,foot=crimson?1351:1391,center=crimson?570:600;
      const stage=this.registrationStage(),seedX=crimson?221:231,seedY=crimson?581:584,seedTop=crimson?34:25;
      const scale=this.stableMotion?stage.scale*(seedY-seedTop)/(foot-top):h*.865/(foot-top),elbow=crimson?[410,712]:[390,707];
      const returned=this.stableMotion&&(t<.8||state.look>=.5);
      this.beginPoseChange(returned ? "idle" : "garden", now);
      const angle=.07-.12*state.pour-.02*state.lift;
      const rotate=(x,y,a)=>({x:elbow[0]+Math.cos(a)*(x-elbow[0])-Math.sin(a)*(y-elbow[1]),y:elbow[1]+Math.sin(a)*(x-elbow[0])+Math.cos(a)*(y-elbow[1])});
      const nozzle=rotate(crimson?89:98,crimson?970:973,angle),aim=rotate(crimson?89:98,crimson?970:973,-.07);
      const soil={x:Math.max(68,aim.x-15),y:foot-95};
      ctx.clearRect(0,0,w,h);ctx.save();
      ctx.translate(this.stableMotion?stage.x+(seedX-230)*stage.scale-center*scale:w*.5-center*scale,
        this.stableMotion?stage.y+(seedY-600)*stage.scale-foot*scale:h*.944-foot*scale);ctx.scale(scale,scale);
      ctx.save();ctx.globalAlpha=state.pot;
      ctx.fillStyle='#0002';ctx.beginPath();ctx.ellipse(soil.x,foot-5,58,9,0,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#b87354';ctx.strokeStyle='#744839';ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(soil.x-52,soil.y+5);ctx.lineTo(soil.x+52,soil.y+5);ctx.lineTo(soil.x+40,foot-10);ctx.lineTo(soil.x-40,foot-10);ctx.closePath();ctx.fill();ctx.stroke();
      ctx.fillStyle='#d48768';ctx.fillRect(soil.x-58,soil.y-4,116,18);ctx.fillStyle=state.watering||state.growth>0?'#35271f':'#493126';ctx.beginPath();ctx.ellipse(soil.x,soil.y,49,8,0,0,Math.PI*2);ctx.fill();ctx.restore();
      if(state.growth>0){
        ctx.save();ctx.translate(soil.x,soil.y);ctx.scale(state.growth,state.growth);ctx.strokeStyle='#437b49';ctx.lineWidth=7;ctx.beginPath();ctx.moveTo(0,0);ctx.quadraticCurveTo(-7,-75,4,-150);ctx.stroke();
        for(let i=0;i<4;i++){ctx.save();ctx.translate(0,-30-i*30);ctx.rotate((i%2?1:-1)*.65);ctx.fillStyle='#77b56a';ctx.beginPath();ctx.ellipse(i%2?24:-24,0,28,11,0,0,Math.PI*2);ctx.fill();ctx.restore();}
        ctx.fillStyle=crimson?'#c85c7b':'#dca9dd';for(let i=0;i<5;i++){const a=i/5*Math.PI*2;ctx.beginPath();ctx.ellipse(4+Math.cos(a)*13,-151+Math.sin(a)*13,12,10,a,0,Math.PI*2);ctx.fill();}ctx.restore();
      }
      if(state.watering){
        ctx.save();ctx.strokeStyle='#83c9eb';ctx.lineWidth=3;ctx.lineCap='round';
        for(let i=0;i<3;i++){ctx.globalAlpha=state.pour*(.55+.2*Math.sin(t*13+i));ctx.beginPath();ctx.moveTo(nozzle.x+i*3-3,nozzle.y+i*3);ctx.quadraticCurveTo(nozzle.x-18,nozzle.y+(soil.y-nozzle.y)*.3,soil.x+i*4-4,soil.y);ctx.stroke();}ctx.restore();
      }
      const image=this.sprites.get('garden');
      ctx.save();ctx.globalAlpha=this.stableMotion?Number(!returned):1-state.look;
      const arm=()=>{
        // Only the forearm and its already-gripped can move. Keeping these in
        // the same pixel layer makes the handle/fingers impossible to separate.
        const points=crimson?[[407,680],[460,722],[380,796],[353,818],[383,990],[248,1045],[48,1030],[40,930],[172,927],[163,847],[215,777],[287,715],[370,674]]:[[378,681],[418,714],[326,811],[354,958],[241,1034],[51,1024],[45,934],[173,935],[171,854],[216,781],[354,689]];
        ctx.moveTo(...points[0]);for(const p of points.slice(1))ctx.lineTo(...p);ctx.closePath();
      };
      // Both source drawings have transparent space around this extended arm.
      // Rotate around the elbow, retaining the entire original grip and can.
      ctx.save();ctx.beginPath();ctx.rect(0,0,image.width,image.height);arm();ctx.clip('evenodd');ctx.drawImage(image,0,0);ctx.restore();
      ctx.save();ctx.translate(...elbow);ctx.rotate(angle);ctx.translate(-elbow[0],-elbow[1]);ctx.beginPath();arm();ctx.clip();ctx.drawImage(image,0,0);ctx.restore();
      ctx.restore();
      const idle=this.sprites.get('idle');
      if(idle&&(returned||(!this.stableMotion&&state.look>0))){
        const fit=this.stableMotion?stage.scale/scale:(foot-top)/558;
        ctx.save();ctx.globalAlpha=this.stableMotion?1:state.look;
        ctx.drawImage(idle,center-(this.stableMotion?seedX:crimson?226:249)*fit,
          foot-(this.stableMotion?seedY:583)*fit,460*fit,600*fit);ctx.restore();
      }
      ctx.restore();
      this.gardenFrame={nozzle,soil,angle,state,scale};
    }

    drawDemonGarden(now) {
      const { ctx, canvas } = this;
      const elapsed = Math.max(0, (now - this.behavior.start) / 1000);
      const state = root.WAIFU_SHARED.gardenState(elapsed);
      const scale = this.stableMotion?this.registrationStage().scale:Math.min(canvas.width * 0.89 / 460, canvas.height * 0.93 / 600);
      const returned=this.stableMotion&&(elapsed<.8||state.look>=.5);
      this.beginPoseChange(returned ? "idle" : "garden", now);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.translate((canvas.width - 460 * scale) / 2, canvas.height * 0.97 - 600 * scale);
      ctx.scale(scale, scale);
      ctx.save();
      ctx.globalAlpha = this.stableMotion?Number(!returned):1 - state.look;
      ctx.drawImage(this.sprites.get("garden"), 0, 0);
      ctx.restore();
      const idle = this.sprites.get("idle");
      if (idle && (returned||(!this.stableMotion&&state.look>0))) {
        ctx.globalAlpha = this.stableMotion?1:state.look;
        ctx.drawImage(idle, 0, 0);
      }
      ctx.globalAlpha = state.pot;
      ctx.fillStyle = "#a75948";
      ctx.beginPath();
      ctx.moveTo(345, 518); ctx.lineTo(427, 518); ctx.lineTo(416, 578); ctx.lineTo(356, 578);
      ctx.fill();
      ctx.fillStyle = "#483024";
      ctx.beginPath(); ctx.ellipse(386, 518, 41, 9, 0, 0, Math.PI * 2); ctx.fill();
      if (state.watering) {
        ctx.globalAlpha = state.pour * (0.75 + 0.15 * Math.sin(elapsed * 16));
        ctx.strokeStyle = "#91d6fb";
        ctx.lineWidth = 3;
        for (const offset of [-5, 0, 5]) {
          ctx.beginPath(); ctx.moveTo(386, 449 + offset);
          ctx.quadraticCurveTo(407 + offset, 465, 386 + offset, 518); ctx.stroke();
        }
      }
      if (state.growth > 0) {
        const height = 87 * state.growth;
        ctx.globalAlpha = 1;
        ctx.strokeStyle = "#5a9558"; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(386, 518); ctx.lineTo(386, 518 - height); ctx.stroke();
        ctx.fillStyle = "#84b66c";
        for (const side of [-1, 1]) {
          ctx.beginPath(); ctx.ellipse(386 + side * height * .19, 518 - height * .48, height * .22, height * .09, side * -.55, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = "#d95383";
        ctx.beginPath(); ctx.arc(386, 518 - height, height * .15, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    drawCrimsonWave(ctx, image, width, height, now) {
      // The silhouette left of the elbow is isolated from the face and hair.
      // Two clipped draws rotate the same pixels; no full-frame swaps or fades.
      const sx = width / 460, sy = height / 600;
      const arm = () => {
        ctx.moveTo(45, 245); ctx.lineTo(101, 245);
        ctx.lineTo(111, 239); ctx.lineTo(145, 245);
        ctx.lineTo(158, 278); ctx.lineTo(174, 301);
        ctx.lineTo(179, 332); ctx.lineTo(166, 349);
        ctx.lineTo(139, 341); ctx.lineTo(114, 310);
        ctx.lineTo(45, 292); ctx.closePath();
      };
      ctx.save();
      ctx.translate(-width * 0.5, -height);
      ctx.scale(sx, sy);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, 460, 600); arm(); ctx.clip('evenodd');
      ctx.drawImage(image, 0, 0, 460, 600);
      ctx.restore();
      const elapsed = Math.max(0, (now - this.poseEnteredAt) * 0.001);
      const easeIn = Math.min(1, elapsed / 0.30);
      const angle = Math.sin(elapsed * Math.PI * 2 * 1.3) * 0.036 * easeIn;
      ctx.save();
      ctx.translate(174, 325); ctx.rotate(angle); ctx.translate(-174, -325);
      ctx.beginPath(); arm(); ctx.clip();
      ctx.drawImage(image, 0, 0, 460, 600);
      ctx.restore();
      ctx.restore();
    }
  }

  root.WaifuMeshAnimator = WaifuMeshAnimator;
})(typeof globalThis !== "undefined" ? globalThis : window);
