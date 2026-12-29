(function(root){
 'use strict';
 function encodePCM(samples){const bytes=new Uint8Array(samples.length*2),view=new DataView(bytes.buffer);for(let i=0;i<samples.length;i++){const v=Math.max(-1,Math.min(1,samples[i]));view.setInt16(i*2,Math.round(v*(v<0?32768:32767)),true);}let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary);}
 function decodePCM(data){const raw=atob(data);if(raw.length%2)throw Error('Invalid audio');const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0)),view=new DataView(bytes.buffer),out=new Float32Array(bytes.length/2);for(let i=0;i<out.length;i++)out[i]=view.getInt16(i*2,true)/32768;return out;}
 // Track speech landmarks on the playback clock, across arbitrary PCM packets.
 // A pause or an abrupt increase in energy can mark a reveal. The model still
 // chooses the emotion. Volume alone cannot distinguish laughter from speech.
 function speechTiming() {
   let onset, accent, quiet = 0, baseline = 0;
   let count = 0, energy = 0, start;
   function add(samples, rate, at) {
     if (accent !== undefined) return;
     const windowSize = Math.round(rate * .02);
     for (let i = 0; i < samples.length; i++) {
       if (!count) start = at + i / rate;
       energy += samples[i] * samples[i];
       if (++count < windowSize) continue;
       const level = Math.sqrt(energy / count);
       count = energy = 0;
       if (level < .012) {
         quiet += .02;
         continue;
       }
       if (onset === undefined) {
         onset = start;
         baseline = level;
       } else if (start - onset >= .16 && level >= .028 &&
           (quiet >= .12 || level > baseline * 2.2)) {
         accent = start;
         break;
       }
       quiet = 0;
       baseline += (level - baseline) * .15;
     }
   }
   function target(emphasis, until, complete) {
     if (onset === undefined || !emphasis) return onset;
     if (accent !== undefined) return accent;
     // A pause alone cannot predict when the next word will arrive.
     if (!complete && quiet >= .12) return;
     if (complete || until - onset >= .55) return onset;
   }
   return { add, target };
 }
 // Audio-derived jaw opening. A soft knee keeps quiet syllables visible and
 // leaves headroom for accents. Unvoiced consonants need less jaw travel.
 function speechOpening(samples) {
   if (!samples.length) return 0;
   let energy=0, changes=0;
   for(let i=0;i<samples.length;i++){
     const v=samples[i];
     energy+=v*v;
     if(i && (v<0)!==(samples[i-1]<0))changes++;
   }
   return openingFromLevel(Math.sqrt(energy/samples.length),changes/samples.length);
 }
 function openingFromLevel(rms, crossingRate) {
   const level=Math.max(0,rms-.009);
   return Math.min(1,1.2*level/(level+.052))*(1-Math.min(.55,crossingRate*1.65));
 }
 // Sample across packet boundaries. A clipped window at the end of a packet
 // used to let a few samples (even a single zero crossing) close the lips.
 // The next 40 ms are already in the playback queue. A gently tapered window
 // lets the lips start forming the next syllable just ahead of the sound.
 function playbackOpening(frames, now) {
   const first = frames[0];
   if (!first || now < first.startAt || now >= first.end) return 0;
   const rate = first.rate, size = Math.round(rate * .04);
   let energy = 0, weight = 0, changes = 0, last = 0, count = 0;
   for (let k = 0; k < frames.length && count < size; k++) {
     const part = frames[k];
     if (part.track !== first.track || part.rate !== rate ||
         (k && Math.abs(part.startAt - frames[k-1].end) > 1/rate)) break;
     const start = k ? 0 : Math.max(0,Math.floor((now - first.startAt) * rate));
     for (let i = start; i < part.pcm.length && count < size; i++, count++) {
       const v = part.pcm[i], w = 1 - Math.abs(count * 2 / size - 1) * .86;
       energy += v * v * w;
       weight += w;
       if (count && (v < 0) !== (last < 0)) changes += w;
       last = v;
     }
   }
   if (!weight) return 0;
   return openingFromLevel(Math.sqrt(energy / Math.max(weight, size * .3)), changes / weight);
 }
 root.WAIFU_VOICE_AUDIO={encodePCM,decodePCM,speechTiming,speechOpening,playbackOpening};
})(globalThis);
