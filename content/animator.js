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
  // Mouth bounds in the original 460 × 600 drawings. The open-mouth plates are
  // painted in each character's wave pose and share her original lip colors.
  const SPEECH_ART = {
    seraphina: { idle: [222, 209], open: [222, 208], width: 46, height: 30 },
    gothic_red: { idle: [220, 228], open: [220, 224], victory: [219, 218], width: 50, height: 35 },
    demon_queen: { idle: [220, 261], width: 44, height: 28 }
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
      this.aspect = 460 / 600;
      this.microMotion = options.microMotion !== false;
      this.depth25D = options.depth25D !== false;
      this.modelKey = options.modelKey || "seraphina";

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
      this.torsoImpact = null;
      this.staffImpactActive = false;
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
      if (/^(dance_[0-4]|staffStamp_[0-2]|wingFlare_[0-2])$/.test(poseId) && modelKey === "demon_queen") {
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
      if (this.modelKey === "demon_queen") {
        const frames = await Promise.all(Array.from({ length: 5 }, (_, i) => this.loadSpriteDirect(`dance_${i}`)));
        if (frames.some(frame => !frame)) throw Error("Dance sprites unavailable");
        return 8;
      }
      if(!root.WAIFU_DANCE)throw Error('Reload the extension to load dance playback');
      this.dancePlayer??=new root.WAIFU_DANCE.SpriteDance();
      return this.dancePlayer.prepare(this.modelKey);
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
      this.speechMouthOpen = 0;
      this.speechPlates?.clear();
      this.mouthOpenWeight = 0;
      this.torsoImpact = null;
      this.staffImpactActive = false;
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

    setExpression(name, weight = 1.0) {
      const next = name || "neutral";
      if (next !== "neutral") this.visibleExpression = next;
      this.expressionTransition = {
        start: performance.now(),
        from: this.visibleExpressionWeight || 0
      };
      this.apiExpression = next;
      this.apiExpressionWeight = clamp(Number(weight) || 0, 0, 1);
      if (["blush", "shy", "embarrassed"].includes(this.apiExpression)) {
        this.blushWeight = this.apiExpressionWeight * (this.apiExpression === "blush" ? 1.0 : this.apiExpression === "embarrassed" ? 0.95 : 0.65);
      } else {
        this.blushWeight = 0;
      }
      if (!this.microMotion || this.paused) this.renderFrame(performance.now());
    }

    setMouthOpen(weight = 0) {
      this.mouthOpenWeight = clamp(Number(weight) || 0, 0, 1);
      if (!this.microMotion || this.paused) this.renderFrame(performance.now());
    }

    setConversationMode(enabled) {
      this.conversationMode = enabled;
      if (!enabled) {
        this.speechMouthOpen = 0;
        this.setMouthOpen(0);
      }
    }

    setBlush(weight = 0) {
      this.blushWeight = clamp(Number(weight) || 0, 0, 1);
      if (!this.microMotion || this.paused) this.renderFrame(performance.now());
    }

    playVoiceAction(actionId, options = {}) {
      const dur = (Number(options.duration) || 3.0) * 1000;
      this.voiceAction = {
        name: actionId,
        start: performance.now(),
        until: performance.now() + dur,
        duration: dur,
        provenance: options.provenance || 'contextual',
        intensity: options.intensity ?? 1
      };
      if (actionId === 'wave' && this.modelKey !== 'demon_queen') this.setPose('wave', false);
      else if (['fold_arms', 'turn_away', 'look_back', 'point', 'present'].includes(actionId)) this.setPose('think', false);
      else if (['victory', 'celebrate'].includes(actionId)) this.setPose('celebrate', false);
      return true;
    }

    cancelVoiceAction() {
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
      if (this.microMotion && !this.paused && !this.destroyed) {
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
      return this.microMotion && !this.paused && WALK_FRAMES.every(key => this.sprites.has(key));
    }

    setWalking(active, dirX = 0, speedPx = this.displayHeight * 0.42) {
      const next = active ? 1 : 0;
      if (this.walkTarget !== next) {
        this.deferBlink();
        if (next && this.canWalk()) this.walkAmount = Math.max(this.walkAmount, .13);
      }
      this.walkTarget = next;
      this.targetWalkSpeed = active ? Math.max(0, speedPx) : 0;
      if (active && dirX > 0.5) {
        this.walkDir = 1;
      } else if (active && dirX < -0.5) {
        this.walkDir = -1;
      }
    }

    setDragging(active) {
      this.dragging = active;
      if (active) {
        this.dragDepth = 0;
        this.torsoImpact = null;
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
        this.stopLoop();
      } else if (this.microMotion && !this.destroyed) {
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
    }

    start() {
      if (this.destroyed || this.rafId !== null) return;
      if (!this.microMotion || this.paused) {
        this.renderFrame(performance.now());
        return;
      }
      const tick = (now) => {
        if (this.destroyed || !this.microMotion || this.paused) {
          this.rafId = null;
          return;
        }
        const demonBlink = this.modelKey === "demon_queen" && now < this.blinkUntil;
        const fineMotion = this.conversationMode && (this.voiceAction || this.speechMouthOpen > .02);
        if (now - this.lastFrameTime >= 1000 / (this.behavior?.id === "dance" || this.walkAmount>.01 || demonBlink || fineMotion ? 60 : 30) - 0.5) this.renderFrame(now);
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
      this.speechPlates?.clear();
      this.demonWingSource = null;
      this.demonWingFrames?.clear();
    }

    updateBlinkState(now) {
      if (!this.microMotion || this.dragging || this.walkAmount > 0.12 || this.currentPose !== "idle") {
        return false;
      }
      if (now >= this.nextBlinkAt) {
        this.blinkUntil = now + 135;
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
      if (this.walkAmount > 0.12 && this.canWalk()) {
        const key = WALK_FRAMES[Math.floor(this.walkPhase / (Math.PI * 0.5))];
        return { key, offsetX: 0, offsetY: 0, flipX: this.walkDir > 0, isSipping: false };
      }
      if (this.modelKey === "demon_queen" && this.microMotion && now < this.behavior?.until) {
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
        if (this.behavior.id === "dance") {
          const beat = [0, 2, 1, 4, 0, 3, 1, 4, 0];
          const elapsed = Math.max(0, now - start);
          const key = elapsed < 250 || elapsed >= 7450 ? "idle" :
            `dance_${beat[Math.floor((elapsed - 250) / 400) % beat.length]}`;
          return { key, offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
        }
      }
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
      if (this.currentPose === "wave" && this.microMotion) {
        // Crimson's alternate drawing changes her head/torso, not just the hand.
        // Keep one registered drawing and articulate its raised arm at render time.
        if (this.modelKey === "gothic_red" || this.modelKey === "crimson") {
          return { key: "wave", offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
        }
        const waveBeat = Math.floor((now - this.poseEnteredAt) / 260) % 2;
        if (waveBeat === 1 && this.sprites.has("wave_alt")) {
          return { key: "wave_alt", offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
        }
        return { key: "wave", offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
      }

      // 4) Pixel-locked natural blink while idle
      if (this.currentPose === "idle" && this.updateBlinkState(now) && this.sprites.has("idle_blink")) {
        if (this.modelKey === "demon_queen") {
          const phase = clamp(1 - (this.blinkUntil - now) / 135, 0, 1);
          const blink = Math.sin(phase * Math.PI);
          return { key: "idle", blink, offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
        }
        return { key: "idle_blink", offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
      }

      return { key: this.currentPose, offsetX: 0, offsetY: 0, flipX: false, isSipping: false };
    }

    renderFrame(now) {
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;

      const dt = clamp((now - this.lastFrameTime) * 0.001, 0.001, 0.05);
      this.lastFrameTime = now;
      const mouthSpeed = this.mouthOpenWeight > (this.speechMouthOpen || 0) ? 18 : 12;
      this.speechMouthOpen = (this.speechMouthOpen || 0) +
        (this.mouthOpenWeight - (this.speechMouthOpen || 0)) * (1 - Math.exp(-mouthSpeed * dt));

      // Frame-rate-independent exponential smoothing for liquid 60fps+ feel
      const lerpFactor = 1 - Math.exp(-11 * dt);
      this.lookX += (this.targetLookX - this.lookX) * lerpFactor;
      this.lookY += (this.targetLookY - this.lookY) * lerpFactor;
      const eyeLerp = 1 - Math.exp(-18 * dt);
      this.eyeX += (this.targetEyeX - this.eyeX) * eyeLerp;
      this.eyeY += (this.targetEyeY - this.eyeY) * eyeLerp;
      this.hoverBoost += (this.hoverTarget - this.hoverBoost) * lerpFactor;

      const walkLerp = 1 - Math.exp(-15 * dt);
      this.walkAmount += (this.walkTarget - this.walkAmount) * walkLerp;
      // Hold the last stride as momentum settles, then return to the standing sprite once.
      if (this.microMotion && this.walkTarget) {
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

      const walking = this.walkAmount > .12 && this.canWalk();
      if(!walking && this.behavior?.id==='dance' && this.dancePlayer?.meta && now<this.behavior.until && this.microMotion){
        this.danceWasPlaying=true;
        const duration=this.dancePlayer.meta.duration,blend=root.WAIFU_DANCE.weight((now-this.behavior.start)/1000,duration);
        const idle=this.sprites.get('idle');
        // Do not clear the last complete frame until the next atlas page is ready.
        this.dancePlayer.draw(ctx,this.behavior,now,w*.055,h*.04,w*.89,h*.93,()=>{
          ctx.clearRect(0,0,w,h);
          if(idle && blend<1){ctx.save();ctx.globalAlpha=1-blend;ctx.drawImage(idle,w*.055,h*.04,w*.89,h*.93);ctx.restore();}
        });
        return;
      }else if(this.danceWasPlaying && !walking){this.dancePlayer?.release();this.danceWasPlaying=false;}

      if(!walking&&this.microMotion&&this.behavior?.id==='garden'&&now<this.behavior.until&&this.sprites.has('garden')){
        this.canvas.style.transform='';this.lastCanvasTransform='';
        this.drawGardenFrame(now);return;
      }

      const frame = this.resolveActiveFrame(now);
      const staffImpact = frame.key === "staffStamp_1";
      if (staffImpact && !this.staffImpactActive) this.torsoImpact = { at: now, strength: 1 };
      this.staffImpactActive = staffImpact;
      const activeImg = this.sprites.get(frame.key) || this.sprites.get("idle");
      if (!activeImg) return;
      ctx.clearRect(0, 0, w, h);

      // Rigid articulated character transform anchored at her feet (zero rubber mesh distortion!)
      const padX = w * 0.055;
      const padTop = h * 0.04;
      const padBottom = h * 0.03;
      const sourceAspect = (activeImg.width || 460) / (activeImg.height || 600);
      const drawH = Math.min(h - padTop - padBottom, (w - padX * 2) / sourceAspect);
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
          // Listening and speaking share a stable silhouette. Use a tiny weight shift
          // with the feet anchored instead of the idle, wave, or celebrate bounce.
          targetBodyRot = Math.sin(t * 1.25) * .003;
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

      if(this.microMotion && this.walkAmount<0.1){
        const motion=root.WAIFU_SHARED.behaviorMotion?.(this.behavior,now);
        if(motion){translateX+=motion.x*drawW;translateY+=motion.y*drawH;rotRad+=motion.roll+motion.bend*.15;scaleX*=1-Math.abs(motion.turn)*.12;}
        if (this.modelKey === "demon_queen" && this.behavior?.id === "staffStamp" && frame.key === "staffStamp_1") {
          const impact = clamp((now - this.behavior.start - 460) / 190, 0, 1);
          rotRad += Math.sin(impact * Math.PI) * .025;
        }
        if(this.voiceAction && now < this.voiceAction.until){
          const t=(now-this.voiceAction.start)/1000, dur=Math.max(0.1,this.voiceAction.duration/1000);
          const act=this.voiceAction.name;
          const gestureWeight=Math.sin(Math.PI*clamp(t/dur,0,1)) * this.voiceAction.intensity;
          const accent=this.modelKey==='gothic_red'?1.35:this.modelKey==='demon_queen'?.7:1;
          if(act==='tilt'){
            rotRad+=.032*gestureWeight*accent;
          }else if(act==='lean_in'){
            rotRad-=.026*gestureWeight;
          }else if(act==='chuckle'){
            const pulse=Math.sin(t*9)*gestureWeight*accent;
            rotRad+=pulse*.004;
          }else if(act==='regal_lift'){
            rotRad-=gestureWeight*.018;
          }else if(act==='nod'){
            const nod=Math.sin(Math.PI*clamp(t/dur,0,1))**2;
            rotRad+=nod*.017*accent;
          }else if(act==='head_shake'){
            translateX+=Math.sin(t/dur*Math.PI*4)*gestureWeight*drawW*.006*accent;
          }else if(act==='turn_away'){
            scaleX*=0.86;
            translateX+=(this.modelKey==='gothic_red'?-9:9);
            rotRad+=0.04;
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
            if(phase<.18)translateY+=Math.sin(phase/.18*Math.PI)*drawH*.008;
            else if(phase<.7)translateY-=Math.sin((phase-.18)/.52*Math.PI)*drawH*.065;
            else translateY+=Math.sin((phase-.7)/.3*Math.PI)*drawH*.006;
          }
        }
      }

      const regX = (frame.offsetX / 460) * drawW;
      const regY = (frame.offsetY / 600) * drawH;

      // Walk poses are immutable source drawings: no pixel morphing, perspective
      // bending, squash/stretch or translucent cross-fades during locomotion.
      if (this.walkAmount > .12) { scaleX = 1; scaleY = 1; }
      // Always draw at 100% full opacity so colors never wash out
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.translate(pivotX + translateX + regX, pivotY + translateY + regY);
      ctx.rotate(rotRad);
      ctx.scale(frame.flipX ? -scaleX : scaleX, scaleY);
      const wingFlare = this.voiceAction?.name === "wing_flare" && now < this.voiceAction.until
        ? this.voiceAction : this.behavior?.id === "wingFlare" ? this.behavior : null;
      if (frame.key === "wave" && this.microMotion && (this.modelKey === "gothic_red" || this.modelKey === "crimson")) {
        this.drawCrimsonWave(ctx, activeImg, drawW, drawH, now);
      } else {
        const age = (now - (this.torsoImpact?.at ?? -Infinity)) / 1000;
        const torsoPose = frame.key === "idle" || frame.key === "idle_blink" || staffImpact;
        if (this.microMotion && !this.reducedMotion?.matches && this.modelKey === "demon_queen" &&
            frame.key === "idle" && wingFlare && now < wingFlare.until) {
          this.drawDemonWingFlare(ctx, activeImg, drawW, drawH, now, wingFlare);
        } else if (this.microMotion && !this.reducedMotion?.matches && torsoPose && age >= 0 && age < .38) {
          this.drawTorsoFollowThrough(ctx, activeImg, drawW, drawH, age, this.torsoImpact.strength);
        } else {
          ctx.drawImage(activeImg, -drawW * 0.5, -drawH, drawW, drawH);
        }
      }
      if (frame.blink > 0) this.drawDemonBlink(ctx, drawW, drawH, frame.blink);

      // Expressive 60fps eyeball gaze tracking inside exact pixel-clipped eye sockets
      if (frame.key === "idle" && !frame.blink && this.microMotion && (Math.abs(this.eyeX) > 0.02 || Math.abs(this.eyeY) > 0.02)) {
        const rig = this.getEyeRig(frame.key, activeImg);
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

      if (this.expressionTransition) {
        const t = clamp((now - this.expressionTransition.start) / 155, 0, 1);
        const target = this.apiExpression === "neutral" ? 0 : this.apiExpressionWeight;
        this.visibleExpressionWeight = this.expressionTransition.from +
          (target - this.expressionTransition.from) * t * t * (3 - 2 * t);
      }
      if (frame.key === "idle" && !frame.blink) this.drawVoiceExpression(ctx, drawW, drawH);

      // 2D Cheek Blush Overlay in face coordinate space
      const faceBlush = ["blush", "shy", "embarrassed"].includes(this.visibleExpression)
        ? this.visibleExpressionWeight * (this.visibleExpression === "shy" ? .65 : 1)
        : this.blushWeight;
      if (faceBlush > 0.02 && frame.key === "idle" && this.modelKey !== "demon_queen") {
        const crimson = this.modelKey === "gothic_red" || this.modelKey === "crimson";
        const alpha = clamp(faceBlush * 0.65, 0, 0.7);
        const cheekY = -drawH + ((crimson ? 205 : 159) / 600) * drawH;
        const leftCheekX = -drawW * 0.5 + ((crimson ? 185 : 180) / 460) * drawW;
        const rightCheekX = -drawW * 0.5 + ((crimson ? 275 : 280) / 460) * drawW;
        const rW = (18 / 460) * drawW;
        const rH = (12 / 600) * drawH;
        const color = crimson ? "rgba(225, 45, 75," : "rgba(235, 70, 110,";

        for (const cx of [leftCheekX, rightCheekX]) {
          ctx.save();
          const grad = ctx.createRadialGradient(cx, cheekY, 0, cx, cheekY, rW);
          grad.addColorStop(0, color + alpha + ")");
          grad.addColorStop(0.5, color + (alpha * 0.5) + ")");
          grad.addColorStop(1, color + "0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.ellipse(cx, cheekY, rW, rH, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      if (this.conversationMode || this.speechMouthOpen > .055) {
        this.drawSpeechMouth(ctx, drawW, drawH, frame.key, activeImg);
      }

      ctx.restore();
    }

    drawVoiceExpression(ctx, width, height) {
      const weight = this.visibleExpressionWeight || 0;
      const cue = this.visibleExpression;
      if (weight < .02 || !["mad", "pout", "surprised", "smirk", "proud", "laugh", "smile", "shy"].includes(cue)) return;

      const eyes = RED_EYE_ROIS[this.modelKey] || EYE_ROIS;
      const queen = this.modelKey === "demon_queen";
      const eyeReaction = ["mad", "pout", "surprised", "smirk", "proud"].includes(cue);
      ctx.save();
      ctx.translate(-width / 2, -height);
      ctx.scale(width / 460, height / 600);
      ctx.globalAlpha = weight * .75;
      ctx.strokeStyle = queen ? "#542839" : this.modelKey === "gothic_red" ? "#662c42" : "#77608e";
      ctx.lineWidth = 2.5;
      ctx.lineCap = "round";
      if (eyeReaction) {
        eyes.forEach((eye, i) => {
          const x = eye.x0 + eye.w / 2;
          const y = eye.y0 + (cue === "surprised" ? -1 : 4);
          const slant = cue === "mad" ? (i === 0 ? 6 : -6) : cue === "pout" ? (i === 0 ? -3 : 3) : 0;
          ctx.beginPath();
          ctx.moveTo(x - 9, y - slant);
          ctx.quadraticCurveTo(x, y - (cue === "surprised" ? 7 : 3), x + 9, y + slant);
          ctx.stroke();
        });
      } else if (!queen) {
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
      const resting = pose === "idle" || pose === "idle_blink";
      const target = resting ? art.idle : (pose === "wave" || pose === "wave_alt") ? art.open :
        pose === "celebrate" ? art.victory : null;
      if (!target) return;
      const openness = Math.round(clamp(this.speechMouthOpen, 0, 1) * 12);
      if (resting && !openness) return;

      const cache = this.speechPlates ??= new Map();
      const key = `${pose}:${openness}`;
      let plate = cache.get(key);
      if (!plate) {
        plate = this.createSpeechPlate(art, sprite, target, openness / 12);
        if (!plate) return;
        cache.set(key, plate);
      }
      const [x, y] = target;
      ctx.drawImage(plate,
        (x - art.width / 2 - 230) * width / 460, (y - Math.floor(art.height / 2) - 600) * height / 600,
        art.width * width / 460, art.height * height / 600);
    }

    createSpeechPlate(art, sprite, target, opening) {
      const { width, height } = art;
      const plate = createOffscreenCanvas(width, height);
      const layer = plate?.getContext("2d");
      const closed = this.sprites.get("idle");
      const open = art.open && this.sprites.get("wave");
      if (!layer || !closed || (art.open && !open)) return null;
      const middle = Math.floor(height / 2);

      if (open) {
        const [closedX, closedY] = art.idle;
        layer.drawImage(closed, closedX - width / 2, closedY - middle, width, height, 0, 0, width, height);
        if (opening > 0) {
          const [openX, openY] = art.open;
          const drawnHeight = height * (.33 + opening * .53);
          layer.globalAlpha = Math.min(1, opening * 4);
          layer.drawImage(open, openX - width / 2, openY - middle, width, height,
            0, middle - middle * drawnHeight / height, width, drawnHeight);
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
          const center = width / 2, cornerY = middle + 2;
          const aperture = (opening - .15) * 7;
          const inner = layer.createLinearGradient(0, middle - 2, 0, cornerY + aperture);
          inner.addColorStop(0, "#783e49");
          inner.addColorStop(.5, "#a45b66");
          inner.addColorStop(1, "#d58c91");
          layer.fillStyle = inner;
          layer.beginPath();
          layer.moveTo(center - 8, cornerY);
          layer.quadraticCurveTo(center, middle - 5, center + 8, cornerY);
          layer.quadraticCurveTo(center, middle - 5 + aperture * 2, center - 8, cornerY);
          layer.fill();
        }
      }

      // Taper the skin patch to the original face at every edge.
      layer.globalCompositeOperation = "destination-in";
      for (const [axisX, axisY, extent] of [[width, 0, width], [0, height, height]]) {
        const mask = layer.createLinearGradient(0, 0, axisX, axisY);
        mask.addColorStop(0, "transparent");
        mask.addColorStop(4 / extent, "black");
        mask.addColorStop(1 - 4 / extent, "black");
        mask.addColorStop(1, "transparent");
        layer.fillStyle = mask;
        layer.fillRect(0, 0, width, height);
      }
      return plate;
    }

    drawDemonWingFlare(ctx, sprite, width, height, now, motion) {
      const progress = clamp((now - motion.start) / (motion.until - motion.start), 0, 1);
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

    drawTorsoFollowThrough(ctx, sprite, width, height, age, strength) {
      const armored = this.modelKey === "demon_queen";
      const top = armored ? .48 : this.modelKey === "gothic_red" ? .46 : .41;
      const bottom = armored ? .64 : top + .16;
      const decay = Math.exp(-(armored ? 15 : 10) * age);
      const settle = 1 - clamp((age - .26) / .12, 0, 1);
      const displacement = height * (armored ? .0035 : .007) * strength *
        Math.sin(age * (armored ? 39 : 31)) * decay * settle;
      const left = -width * .5;
      const drawBand = (from, to, startOffset = 0, endOffset = 0) => {
        ctx.drawImage(sprite, 0, from * sprite.height, sprite.width, (to - from) * sprite.height,
          left, (from - 1) * height + startOffset, width, (to - from) * height + endOffset - startOffset);
      };
      drawBand(0, top);
      const bands = 8;
      let offset = 0;
      for (let index = 0; index < bands; index++) {
        const from = index / bands;
        const to = (index + 1) / bands;
        const nextOffset = displacement * Math.sin(Math.PI * to) ** 2;
        drawBand(top + (bottom - top) * from, top + (bottom - top) * to, offset, nextOffset);
        offset = nextOffset;
      }
      drawBand(bottom, 1);
    }

    drawDemonBlink(ctx, width, height, closure) {
      ctx.save();
      ctx.translate(-width * .5, -height);
      ctx.scale(width / 460, height / 600);
      // Mirror the eyelid shape about the nose, keeping the brows and face on the idle sprite.
      for (const side of [1, -1]) {
        ctx.save();
        ctx.translate(220, 0);
        ctx.scale(side, 1);
        ctx.translate(-220, 0);
        ctx.beginPath();
        ctx.moveTo(146, 209);
        ctx.bezierCurveTo(166, 216, 199, 217, 213, 229);
        ctx.bezierCurveTo(211, 249, 183, 256, 164, 245);
        ctx.quadraticCurveTo(150, 235, 146, 209);
        ctx.clip();
        const lidY = 211 + closure * 33;
        const skin = ctx.createLinearGradient(0, 210, 0, 250);
        skin.addColorStop(0, "#eeb5a6");
        skin.addColorStop(1, "#ffdac4");
        ctx.fillStyle = skin;
        ctx.beginPath();
        ctx.moveTo(141, 205);
        ctx.lineTo(216, 205);
        ctx.lineTo(216, lidY - 3);
        ctx.quadraticCurveTo(182, lidY + 21 * closure, 141, lidY - 8);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "#422122";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(151, lidY - 5);
        ctx.quadraticCurveTo(179, lidY + 10 * closure, 210, lidY - 3);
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
      const scale=h*.865/(foot-top),elbow=crimson?[410,712]:[390,707];
      const angle=.07-.12*state.pour-.02*state.lift;
      const rotate=(x,y,a)=>({x:elbow[0]+Math.cos(a)*(x-elbow[0])-Math.sin(a)*(y-elbow[1]),y:elbow[1]+Math.sin(a)*(x-elbow[0])+Math.cos(a)*(y-elbow[1])});
      const nozzle=rotate(crimson?89:98,crimson?970:973,angle),aim=rotate(crimson?89:98,crimson?970:973,-.07);
      const soil={x:Math.max(68,aim.x-15),y:foot-95};
      ctx.clearRect(0,0,w,h);ctx.save();ctx.translate(w*.5-center*scale,h*.944-foot*scale);ctx.scale(scale,scale);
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
      ctx.save();ctx.globalAlpha=1-state.look;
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
      if(state.look>0&&idle){const fit=(foot-top)/558;ctx.save();ctx.globalAlpha=state.look;ctx.drawImage(idle,center-(crimson?226:249)*fit,foot-583*fit,460*fit,600*fit);ctx.restore();}
      ctx.restore();
      this.gardenFrame={nozzle,soil,angle,state,scale};
    }

    drawDemonGarden(now) {
      const { ctx, canvas } = this;
      const elapsed = Math.max(0, (now - this.behavior.start) / 1000);
      const state = root.WAIFU_SHARED.gardenState(elapsed);
      const scale = Math.min(canvas.width * 0.89 / 460, canvas.height * 0.93 / 600);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.translate((canvas.width - 460 * scale) / 2, canvas.height * 0.97 - 600 * scale);
      ctx.scale(scale, scale);
      ctx.save();
      ctx.globalAlpha = 1 - state.look;
      ctx.drawImage(this.sprites.get("garden"), 0, 0);
      ctx.restore();
      const idle = this.sprites.get("idle");
      if (idle && state.look > 0) {
        ctx.globalAlpha = state.look;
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
        ctx.moveTo(65, 245); ctx.lineTo(101, 245);
        ctx.lineTo(111, 239); ctx.lineTo(145, 245);
        ctx.lineTo(158, 278); ctx.lineTo(174, 301);
        ctx.lineTo(179, 332); ctx.lineTo(166, 349);
        ctx.lineTo(139, 341); ctx.lineTo(114, 310);
        ctx.lineTo(65, 292); ctx.closePath();
      };
      ctx.save();
      ctx.translate(-width * 0.5, -height);
      ctx.scale(sx, sy);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, 460, 600); arm(); ctx.clip('evenodd');
      ctx.drawImage(image, 0, 0, 460, 600);
      ctx.restore();
      const elapsed = Math.max(0, (now - this.poseEnteredAt) * 0.001);
      const easeIn = Math.min(1, elapsed / 0.25);
      const angle = Math.sin(elapsed * Math.PI * 2 * 1.5) * 0.045 * easeIn;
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
