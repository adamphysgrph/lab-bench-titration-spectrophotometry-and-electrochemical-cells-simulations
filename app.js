'use strict';

(() => {
  const sims = { titration: Titration, spectro: Spectro, cells: Cells };
  const modeAttrs = ['timode', 'spmode', 'cmode'];
  const load = (k) => { try { return localStorage.getItem(`apchem.${k}`); } catch { return null; } };
  const save = (k, v) => { try { localStorage.setItem(`apchem.${k}`, v); } catch { /* storage unavailable */ } };

  const saved = load('tab');
  let active = sims[saved] ? saved : 'titration';

  function activate(key) {
    active = key;
    save('tab', key);
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === key));
    for (const k of Object.keys(sims)) {
      document.getElementById(`view-${k}`).classList.toggle('hidden', k !== key);
    }
    sims[key].show();
  }

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => activate(tab.dataset.tab));
  });

  Object.values(sims).forEach((s) => s.init());

  for (const attr of modeAttrs) {
    const buttons = [...document.querySelectorAll(`[data-${attr}]`)];
    const want = load(attr);
    const target = buttons.find((b) => b.dataset[attr] === want);
    if (target && !target.classList.contains('active')) target.click();
    buttons.forEach((b) => b.addEventListener('click', () => save(attr, b.dataset[attr])));
  }
  let savedState = null;
  try { savedState = JSON.parse(load('state') || 'null'); } catch { savedState = null; }
  if (savedState) {
    for (const [k, s] of Object.entries(sims)) {
      if (!savedState[k]) continue;
      try { s.restore(savedState[k]); } catch (err) { console.warn(`Could not restore ${k}`, err); }
    }
  }
  activate(active);

  let wiping = false;
  const persist = () => {
    if (wiping) return;
    const out = {};
    for (const [k, s] of Object.entries(sims)) out[k] = s.save();
    save('state', JSON.stringify(out));
  };
  setInterval(persist, 1000);
  window.addEventListener('pagehide', persist);
  document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); });
  document.getElementById('resetAll').addEventListener('click', () => {
    if (!confirm('Reset all three labs to their starting settings?')) return;
    wiping = true;
    try { localStorage.removeItem('apchem.state'); } catch { /* storage unavailable */ }
    location.reload();
  });

  const toggle = document.getElementById('themeToggle');
  const syncTheme = () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    toggle.textContent = dark ? 'Light mode' : 'Dark mode';
    toggle.setAttribute('aria-pressed', String(dark));
  };
  toggle.addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme !== 'dark';
    if (dark) document.documentElement.dataset.theme = 'dark';
    else delete document.documentElement.dataset.theme;
    save('theme', dark ? 'dark' : 'light');
    syncTheme();
  });
  syncTheme();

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
