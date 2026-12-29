(function (root) {
  "use strict";

  const VOICE_CATALOG_VERSION = 1;

  const EXPRESSIONS = {
    neutral: { id: "neutral", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 },
    smile: { id: "smile", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 },
    blush: { id: "blush", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0, hasBlush: true },
    shy: { id: "shy", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0, hasBlush: true },
    smirk: { id: "smirk", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 },
    laugh: { id: "laugh", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 },
    surprised: { id: "surprised", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 },
    confused: { id: "confused", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 },
    thinking: { id: "thinking", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 },
    mad: { id: "mad", sheetLabel: "mock_mad", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 },
    pout: { id: "pout", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 },
    ignore: { id: "ignore", kind: "reaction", triggers: ["contextual", "explicit"], defaultDuration: 3.0, maxDuration: 6.0, keepsListening: true, cancelOnUserSpeech: true },
    eye_roll: { id: "eye_roll", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 },
    wink: { id: "wink", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 },
    embarrassed: { id: "embarrassed", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0, hasBlush: true },
    proud: { id: "proud", kind: "expression", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 6.0 }
  };

  const GESTURES = {
    tilt: { id: "tilt", kind: "gesture", triggers: ["contextual"], defaultDuration: 1.8 },
    lean_in: { id: "lean_in", kind: "gesture", triggers: ["contextual"], defaultDuration: 1.8 },
    chuckle: { id: "chuckle", kind: "gesture", triggers: ["contextual"], defaultDuration: 1.6 },
    regal_lift: { id: "regal_lift", kind: "gesture", triggers: ["contextual"], defaultDuration: 1.8 },
    wing_flare: { id: "wing_flare", kind: "gesture", triggers: ["explicit"], defaultDuration: 2.1 },
    nod: { id: "nod", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 2.2, maxDuration: 5.0 },
    head_shake: { id: "head_shake", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 2.2, maxDuration: 5.0 },
    wave: { id: "wave", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 3.0, maxDuration: 5.0 },
    fold_arms: { id: "fold_arms", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 3.2, maxDuration: 5.0 },
    turn_away: { id: "turn_away", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 2.8, maxDuration: 5.0 },
    look_back: { id: "look_back", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 3.0, maxDuration: 5.0 },
    point: { id: "point", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 2.6, maxDuration: 5.0 },
    victory: { id: "victory", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 2.8, maxDuration: 5.0 },
    present: { id: "present", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 2.8, maxDuration: 5.0 },
    impatient: { id: "impatient", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 2.6, maxDuration: 5.0 },
    reassure: { id: "reassure", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 2.8, maxDuration: 5.0 },
    clap: { id: "clap", kind: "gesture", triggers: ["contextual", "explicit"], defaultDuration: 2.5, maxDuration: 5.0 },
    staff_slam: { id: "staff_slam", kind: "gesture", triggers: ["explicit"], defaultDuration: 2.3, maxDuration: 5.0 },
    heart_pose: { id: "heart_pose", kind: "gesture", triggers: ["explicit"], defaultDuration: 3.2, maxDuration: 6.0 }
  };

  const PHYSICAL_ACTIONS = {
    dance: { id: "dance", kind: "physical", triggers: ["explicit"], defaultDuration: 11, maxDuration: 30 },
    garden: { id: "garden", kind: "physical", triggers: ["explicit"], defaultDuration: 16, maxDuration: 16 },
    walk: { id: "walk", kind: "physical", triggers: ["explicit"], defaultDuration: 8, maxDuration: 12 },
    bow: { id: "bow", kind: "gesture", triggers: ["explicit"], defaultDuration: 3.2, maxDuration: 6.0 },
    stretch: { id: "stretch", kind: "gesture", triggers: ["explicit"], defaultDuration: 3.8, maxDuration: 6.0 },
    jump: { id: "jump", kind: "physical", triggers: ["explicit"], defaultDuration: 3.2, maxDuration: 12.0, maxRepetitions: 2, requiresAuthoredEntryExit: true },
    pushup: { id: "pushup", kind: "physical", triggers: ["explicit"], defaultDuration: 6.5, maxDuration: 12.0, maxRepetitions: 3, requiresAuthoredEntryExit: true },
    twerk: {
      id: "twerk",
      kind: "physical",
      triggers: ["explicit"],
      defaultDuration: 3.5,
      maxDuration: 12.0,
      maxRepetitions: 3,
      requiresAuthoredEntryExit: true,
      visualReferenceStatus: "text-only; storyboard generation was rejected",
      supported: false
    }
  };

  const ALL_ACTIONS = Object.assign({}, EXPRESSIONS, GESTURES, PHYSICAL_ACTIONS);

  // Per-renderer and per-character availability
  const AVAILABILITY = {
    "3d": {
      seraphina: {
        expressions: Object.fromEntries(Object.keys(EXPRESSIONS).map(k => [k, true])),
        gestures: Object.fromEntries(Object.keys(GESTURES).map(k => [k, true])),
        physical: { bow: true, stretch: true, jump: true, pushup: true, twerk: false }
      },
      gothic_red: {
        expressions: Object.fromEntries(Object.keys(EXPRESSIONS).map(k => [k, true])),
        gestures: Object.fromEntries(Object.keys(GESTURES).map(k => [k, true])),
        physical: { bow: true, stretch: true, jump: true, pushup: true, twerk: false }
      }
    },
    "2d": {
      demon_queen: {
        expressions: Object.fromEntries(Object.keys(EXPRESSIONS).map(k => [k, true])),
        gestures: Object.fromEntries(Object.keys(GESTURES).map(k => [k, true])),
        physical: { bow:true, stretch:true, jump:true, dance:true, garden:true, walk:true }
      },
      seraphina: {
        expressions: Object.fromEntries(Object.keys(EXPRESSIONS).map(k => [k, true])),
        gestures: Object.fromEntries(Object.keys(GESTURES).map(k => [k, true])),
        physical: { bow: true, stretch: true, jump: true, pushup: false, twerk: false, dance:true, garden:true, walk:true }
      },
      gothic_red: {
        expressions: Object.fromEntries(Object.keys(EXPRESSIONS).map(k => [k, true])),
        gestures: Object.fromEntries(Object.keys(GESTURES).map(k => [k, true])),
        physical: { bow: true, stretch: true, jump: true, pushup: false, twerk: false, dance:true, garden:true, walk:true }
      }
    }
  };

  class VoiceActionController {
    constructor() {
      this.voiceSessionActive = false;
      this.activeCharacter = "seraphina";
      this.activeRenderer = "3d";
      this.currentExpression = null;
      this.currentAction = null;
      this.lastTriggerTimes = new Map();
      this.cooldownSeconds = 6.0;
    }

    setVoiceSessionActive(active, character = "seraphina", renderer = "3d") {
      this.voiceSessionActive = Boolean(active);
      this.activeCharacter = character === "demon_queen" ? character : (character === "gothic_red" || character === "crimson") ? "gothic_red" : "seraphina";
      this.activeRenderer = renderer === "2d" ? "2d" : "3d";
      if (!this.voiceSessionActive) {
        this.reset();
      }
    }

    reset() {
      this.currentExpression = null;
      this.currentAction = null;
    }

    isActionSupported(actionId, renderer = this.activeRenderer, character = this.activeCharacter) {
      const charKey = character === "demon_queen" ? character : (character === "gothic_red" || character === "crimson") ? "gothic_red" : "seraphina";
      if ((actionId === "wing_flare" || actionId === "regal_lift") && charKey !== "demon_queen") return false;
      const rendKey = renderer === "2d" ? "2d" : "3d";
      const authoredOnly = { impatient: ["gothic_red", "demon_queen"], reassure: ["seraphina"], clap: ["gothic_red"], staff_slam: ["demon_queen"] };
      if (Object.hasOwn(authoredOnly, actionId)) return rendKey === "2d" && !!root.WAIFU_REACTIONS && authoredOnly[actionId].includes(charKey);
      const pool = AVAILABILITY[rendKey]?.[charKey];
      if (!pool) return false;
      if (EXPRESSIONS[actionId]) return pool.expressions[actionId] === true;
      if (GESTURES[actionId]) return pool.gestures[actionId] === true;
      if (PHYSICAL_ACTIONS[actionId]) return pool.physical[actionId] === true;
      return false;
    }

    validate(request) {
      if (!this.voiceSessionActive) {
        return { ok: false, error: "Action rejected: Voice session is not active" };
      }
      if (!request || typeof request !== "object") {
        return { ok: false, error: "Invalid action payload" };
      }

      const actionId = request.action || request.id || null;
      const expressionId = request.expression || (EXPRESSIONS[actionId] ? actionId : null);
      const provenance = request.provenance || request.trigger || "contextual";

      // Must have either a valid expression or a valid action
      if (!actionId && !expressionId) {
        return { ok: false, error: "Missing action or expression ID" };
      }

      let validatedAction = null;
      if (actionId) {
        const spec = ALL_ACTIONS[actionId];
        if (!Object.hasOwn(ALL_ACTIONS, actionId)) {
          return { ok: false, error: `Unknown action ID: ${actionId}` };
        }

        // Trigger provenance enforcement
        if (spec.triggers && !spec.triggers.includes(provenance)) {
          if (spec.triggers.length === 1 && spec.triggers[0] === "explicit" && provenance !== "explicit") {
            return { ok: false, error: `Action '${actionId}' requires explicit user request; cannot trigger contextually` };
          }
        }

        // Support check
        if (!this.isActionSupported(actionId)) {
          return {
            ok: false,
            unsupported: true,
            actionId,
            renderer: this.activeRenderer,
            character: this.activeCharacter,
            error: `Action '${actionId}' is unsupported on ${this.activeRenderer} for ${this.activeCharacter}`
          };
        }

        // Cooldown check for contextual reactions
        // Voice turns already have a one-cue limit, even for consecutive short replies.
        if (provenance === "contextual" && !request.voiceTurn) {
          const now = Date.now();
          const last = this.lastTriggerTimes.get(actionId) || 0;
          if (now - last < this.cooldownSeconds * 1000) {
            return { ok: false, cooldown: true, error: `Action '${actionId}' is on cooldown` };
          }
        }

        const intensity = Math.max(0.1, Math.min(1.0, Number(request.intensity) || 0.9));
        const maxDur = spec.maxDuration || 6.0;
        const duration = Math.max(0.5, Math.min(maxDur, Number(request.duration) || spec.defaultDuration || 3.0));
        const maxReps = spec.maxRepetitions || 1;
        const repetitions = Math.max(1, Math.min(maxReps, Math.floor(Number(request.repetitions) || 1)));

        validatedAction = {
          id: actionId,
          kind: spec.kind,
          provenance,
          intensity,
          duration,
          repetitions,
          requiresAuthoredEntryExit: Boolean(spec.requiresAuthoredEntryExit),
          cancelOnUserSpeech: Boolean(spec.cancelOnUserSpeech),
          keepsListening: Boolean(spec.keepsListening)
        };
      }

      let validatedExpression = null;
      if (expressionId) {
        const exprSpec = EXPRESSIONS[expressionId];
        if (!Object.hasOwn(EXPRESSIONS, expressionId) || !this.isActionSupported(expressionId)) {
          return { ok: false, error: `Unknown expression ID: ${expressionId}` };
        }
        const exprIntensity = Math.max(0.1, Math.min(1.0, Number(request.expressionWeight ?? request.intensity) || 0.85));
        const exprDuration = Math.max(0.5, Math.min(exprSpec.maxDuration, Number(request.expressionDuration ?? request.duration) || exprSpec.defaultDuration));
        validatedExpression = {
          id: expressionId,
          intensity: exprIntensity,
          duration: exprDuration,
          hasBlush: Boolean(exprSpec.hasBlush)
        };
      }

      return {
        ok: true,
        action: validatedAction,
        expression: validatedExpression
      };
    }

    recordTrigger(actionId) {
      if (actionId) {
        this.lastTriggerTimes.set(actionId, Date.now());
      }
    }
  }

  root.WAIFU_VOICE_ACTIONS = {
    VOICE_CATALOG_VERSION,
    EXPRESSIONS,
    GESTURES,
    PHYSICAL_ACTIONS,
    ALL_ACTIONS,
    AVAILABILITY,
    VoiceActionController
  };
})(typeof globalThis !== "undefined" ? globalThis : window);

