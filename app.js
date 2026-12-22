'use strict';

(() => {
  const sims = { titration: Titration, spectro: Spectro, cells: Cells };
  let active = 'titration';

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      active = tab.dataset.tab;
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
      for (const key of Object.keys(sims)) {
        document.getElementById(`view-${key}`).classList.toggle('hidden', key !== active);
      }
      sims[active].show();
    });
  });

  Object.values(sims).forEach((s) => s.init());
  sims[active].show();

  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    sims[active].frame(dt);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, select, textarea, button')) return;
    sims[active].key?.(e);
  });
})();
