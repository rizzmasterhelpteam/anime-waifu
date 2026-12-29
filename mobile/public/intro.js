(() => {
  const intro = document.querySelector('#buddy-intro');
  const start = performance.now();
  const stage = intro.firstElementChild;
  for (let i = 0; i < 36; i++) {
    const star = document.createElement('i');
    star.style.cssText = `left:${3+i*37%94}%;top:${4+i*31%92}%;width:${i%6===0?4:1+i%2}%;animation-delay:-${i%8*.2}s`;
    stage.append(star);
  }
  const canvas = intro.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const idle = new Image(), blink = new Image();
  idle.src = '/assets/sprites/idle.webp';
  blink.src = '/assets/sprites/idle_blink.webp';
  async function loadGreeting() {
    const manifest = await fetch('/assets/reaction-motion/seraphina/reaction.json');
    const meta = await manifest.json();
    const clip = meta.clips.greeting;
    const response = await fetch('/' + clip.path);
    if (!response.ok) throw Error('Missing greeting');
    // The launch wave shares its artwork with the in-room greeting.
    const sheet = clip.video
      ? await MobileDanceVideo.decodeMotion(meta, clip, await response.arrayBuffer())
      : await createImageBitmap(await response.blob());
    return { sheet, columns: clip.columns, frameWidth: meta.width, frameHeight: meta.height };
  }
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    loadGreeting().then(playGreeting).catch(() => {});
  }
  function playGreeting({ sheet, columns, frameWidth, frameHeight }) {
    if (!intro.isConnected) {
      sheet.close();
      return;
    }
    const { width, height } = canvas;
    ctx.imageSmoothingQuality = 'high';
    const frame = (n) => {
      ctx.clearRect(0, 0, width, height);
      if (n < 0 && !blink.naturalWidth) n = 0;
      if (n < 0) ctx.drawImage(blink, 0, 0, width, height);
      else if (n === 0 && idle.naturalWidth) ctx.drawImage(idle, 0, 0, width, height);
      else ctx.drawImage(sheet, n % columns * frameWidth, Math.floor(n / columns) * frameHeight,
        frameWidth, frameHeight, 0, 0, width, height);
    };
    canvas.style.background = 'none';
    const frames = [0,0,-1,-1,0,1,2,3,4,5,6,7,8,9,10,11,12,12,11,10,9,8,8,9,10,11,12];
    const waveStart = Math.max(start + 600, performance.now());
    let index = -1;
    let previous;
    function wave(now) {
      if (!intro.isConnected) {
        sheet.close();
        return;
      }
      // Startup work can block a paint. Catch up without skipping the blink
      // or jumping directly to the raised hand.
      const target = Math.max(0, Math.floor((now-waveStart)/75));
      index = Math.min(index + 1, target, frames.length - 1);
      const next = frames[index];
      if (next !== previous) frame(next);
      previous = next;
      if (index < frames.length-1) requestAnimationFrame(wave);
      else sheet.close();
    }
    requestAnimationFrame(wave);
  }
  const timeout = setTimeout(() => {
    const retry = document.createElement('button');
    retry.style.cssText = 'position:absolute;bottom:3%;left:25%;width:50%;padding:12px;border-radius:32px;background:#422788;color:white';
    retry.textContent = 'Taking too long? Retry';
    retry.onclick = () => location.reload();
    intro.append(retry);
  }, 12000);
  window.addEventListener('buddy-ready', (event) => {
    clearTimeout(timeout);
    setTimeout(() => {
      intro.classList.add('leave');
      setTimeout(() => intro.remove(), 330);
    }, event.detail?.immediate ? 0 : Math.max(0, 3670 - (performance.now()-start)));
  }, {once:true});
})();
