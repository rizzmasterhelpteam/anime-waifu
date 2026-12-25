(() => {
  const intro = document.querySelector('#buddy-intro');
  const start = performance.now();
  const stage = intro.firstElementChild;
  for (let i = 0; i < 25; i++) {
    const star = document.createElement('i');
    star.style.cssText = `left:${3+i*37%94}%;top:${4+i*31%92}%;width:${i%6===0?4:1+i%2}%;animation-delay:-${Math.random()}s`;
    stage.append(star);
  }
  const canvas = intro.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const sheet = new Image(), blink = new Image();
  blink.src = '/assets/sprites/idle_blink.webp';
  sheet.src = '/assets/reaction-motion/seraphina/reaction-greeting.webp';
  const frame = (n) => {
    ctx.clearRect(0, 0, 345, 450);
    if (n < 0 && !blink.naturalWidth) n = 0;
    if (n < 0) ctx.drawImage(blink, 0, 0, 345, 450);
    else ctx.drawImage(sheet, n%4*345, Math.floor(n/4)*450, 345, 450, 0, 0, 345, 450);
  };
  sheet.decode().then(() => {
    if (!intro.isConnected) return;
    canvas.style.background = 'none';
    const frames = [0,0,-1,-1,0,1,2,3,4,5,6,7,8,9,10,11,12,12,11,10,9,8,8,9,10,11,12];
    let previous = -1;
    function wave(now) {
      if (!intro.isConnected) return;
      const index = Math.max(0, Math.floor((now-start-600)/75));
      const next = frames[Math.min(index, frames.length-1)];
      if (next !== previous) frame(next);
      previous = next;
      if (index < frames.length-1) requestAnimationFrame(wave);
    }
    requestAnimationFrame(wave);
  }).catch(() => {});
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
