'use strict';

const Spectro = (() => {
  const { $, clamp, fixed, sci, parseNum, Plot, rgba, roundRect } = Lab;
  const LMIN = 380, LMAX = 850;
  const A_CUV = 0.045;
  const STRAY = 0.002;
  const SMUDGE = 0.06;
  const DIL = { take: 2.0, total: 10.0 };

  // bands: [center nm, width nm, relative height]. eps is the molar absorptivity at λmax (M⁻¹ cm⁻¹).
  const SOLS = {
    blue1: { name: 'Blue #1 dye (Brilliant Blue FCF)', short: 'Blue #1', unit: 'µM', toM: 1e-6, dp: 2, stock: 8.0, eps: 1.30e5, bands: [[631, 26, 1], [585, 20, 0.24], [410, 30, 0.06]] },
    red40: { name: 'Red #40 dye (Allura Red AC)', short: 'Red #40', unit: 'µM', toM: 1e-6, dp: 2, stock: 40.0, eps: 2.59e4, bands: [[504, 40, 1], [430, 28, 0.12]] },
    yellow5: { name: 'Yellow #5 dye (tartrazine)', short: 'Yellow #5', unit: 'µM', toM: 1e-6, dp: 2, stock: 40.0, eps: 2.70e4, bands: [[427, 38, 1]] },
    kmno4: { name: 'Potassium permanganate, KMnO₄', short: 'KMnO₄', unit: 'mM', toM: 1e-3, dp: 3, stock: 0.5, eps: 2.40e3, bands: [[506, 9, 0.6], [524, 10, 1], [545, 10, 0.82], [565, 10, 0.4], [522, 38, 0.3]] },
    cuso4: { name: 'Copper(II) sulfate, CuSO₄', short: 'CuSO₄', unit: 'M', toM: 1, dp: 4, stock: 0.1, eps: 12.0, bands: [[810, 105, 1]] },
    co: { name: 'Cobalt(II) nitrate, Co(NO₃)₂', short: 'Co(NO₃)₂', unit: 'M', toM: 1, dp: 4, stock: 0.2, eps: 4.8, bands: [[515, 30, 1], [470, 22, 0.3]] },
    ni: { name: 'Nickel(II) nitrate, Ni(NO₃)₂', short: 'Ni(NO₃)₂', unit: 'M', toM: 1, dp: 4, stock: 0.2, eps: 5.2, bands: [[395, 22, 1], [720, 45, 0.4], [656, 30, 0.22]] },
  };

  for (const s of Object.values(SOLS)) {
    let best = 0, bl = LMIN;
    for (let l = LMIN; l <= LMAX; l += 0.5) {
      const v = s.bands.reduce((sum, [c, w, a]) => sum + a * Math.exp(-0.5 * ((l - c) / w) ** 2), 0);
      if (v > best) { best = v; bl = l; }
    }
    s.shapeMax = best;
    s.lmax = Math.round(bl);
    const v = [];
    for (let l = LMIN; l <= LMAX; l++) v.push(s.bands.reduce((sum, [c, w, a]) => sum + a * Math.exp(-0.5 * ((l - c) / w) ** 2), 0) / best);
    s.minor = [];
    for (let i = 1; i < v.length - 1; i++) {
      if (v[i] < 0.2 || v[i] <= v[i - 1] || v[i] < v[i + 1] || Math.abs(LMIN + i - s.lmax) < 20) continue;
      let dip = 1;
      for (let j = Math.min(i, s.lmax - LMIN); j <= Math.max(i, s.lmax - LMIN); j++) dip = Math.min(dip, v[j]);
      if (v[i] - dip > 0.05) s.minor.push(LMIN + i);
    }
  }

  const fresh = (mode) => ({
    mode, sol: 'blue1', lambda: 500, b: 1,
    calibrated: mode === 'explore', holder: mode === 'explore' ? { kind: 'free' } : null, Vstock: 4, frac: 0.5,
    data: [], unkC: 0, diluted: false, unkA: null, unkLambda: null,
    smudge: false, scan: null, trace: null, foundPeak: false, baseline: false, swap: null,
    attempts: 0, solved: false, revealed: false, noise: 0, noiseT: 0,
  });
  const modes = { explore: fresh('explore'), challenge: fresh('challenge') };
  let st = modes.explore;
  const exploring = () => st.mode === 'explore';

  // ---------------------------------------------------------------- optics

  const sol = () => SOLS[st.sol];
  const eps = (s, l) => s.eps * s.bands.reduce((sum, [c, w, a]) => sum + a * Math.exp(-0.5 * ((l - c) / w) ** 2), 0) / s.shapeMax;
  const lamp = (l) => 0.25 + 0.75 * Math.exp(-0.5 * ((l - 650) / 170) ** 2);

  function concOf(h) {
    if (!h) return 0;
    if (h.kind === 'std') return sol().stock * st.Vstock / 10;
    if (h.kind === 'unk') return st.unkC;
    if (h.kind === 'free') return sol().stock * st.frac;
    return 0;
  }

  function sampleAbs(h, l, b = st.b) {
    if (!h || h.kind === 'blank') return 0;
    return eps(sol(), l) * b * concOf(h) * sol().toM;
  }

  function reading(h, l, noise = 0) {
    if (!h) return null;
    return readingAt(h.kind, concOf(h), l, noise);
  }

  function readingAt(kind, C, l, noise = 0) {
    const A0 = kind === 'blank' ? 0 : eps(sol(), l) * st.b * C * sol().toM;
    if (kind === 'free') return A0;
    const Atot = A0 + A_CUV + (st.smudge && kind !== 'blank' ? SMUDGE : 0);
    const I = lamp(l) * (10 ** -Atot + STRAY);
    const Iref = st.calibrated ? lamp(l) * (10 ** -A_CUV + STRAY) : 1;
    return -Math.log10(I / Iref) + noise;
  }

  function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  // CIE 1931 colour-matching functions, multi-lobe Gaussian fit (Wyman, Sloan & Shirley 2013).
  function g(x, mu, s1, s2) { const t = (x - mu) / (x < mu ? s1 : s2); return Math.exp(-0.5 * t * t); }
  function cmf(l) {
    return [
      1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2),
      0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1),
      1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8),
    ];
  }
  function xyzToLinear([X, Y, Z]) {
    return [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.2040 * Y + 1.0570 * Z];
  }
  const gamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  const WHITE = (() => {
    const s = [0, 0, 0];
    for (let l = 380; l <= 780; l += 5) { const c = cmf(l); s[0] += c[0]; s[1] += c[1]; s[2] += c[2]; }
    return xyzToLinear(s);
  })();
  const colorCache = new Map();
  function solutionColor(s, cUnits) {
    const key = `${st.sol}|${cUnits.toFixed(5)}`;
    if (colorCache.has(key)) return colorCache.get(key);
    const xyz = [0, 0, 0];
    for (let l = 380; l <= 780; l += 5) {
      const T = 10 ** -(eps(s, l) * 1.0 * cUnits * s.toM);
      const c = cmf(l);
      xyz[0] += T * c[0]; xyz[1] += T * c[1]; xyz[2] += T * c[2];
    }
    const lin = xyzToLinear(xyz).map((v, i) => clamp(v / WHITE[i], 0, 1));
    const out = lin.map((v) => 255 * gamma(v));
    if (colorCache.size > 500) colorCache.clear();
    colorCache.set(key, out);
    return out;
  }

  function wlRGB(l) {
    let r = 0, gg = 0, b = 0;
    if (l < 440) { r = -(l - 440) / 60; b = 1; }
    else if (l < 490) { gg = (l - 440) / 50; b = 1; }
    else if (l < 510) { gg = 1; b = -(l - 510) / 20; }
    else if (l < 580) { r = (l - 510) / 70; gg = 1; }
    else if (l < 645) { r = 1; gg = -(l - 645) / 65; }
    else r = 1;
    let f = 1;
    if (l < 420) f = 0.3 + 0.7 * (l - 380) / 40;
    else if (l > 700) f = Math.max(0, 0.3 + 0.7 * (780 - l) / 80);
    if (l > 780) f = 0;
    return [r, gg, b].map((c) => 255 * (c * f) ** 0.8);
  }

  // ---------------------------------------------------------------- setup

  let spec, calib;

  function init() {
    spec = new Plot($('spSpectrum'), { xmin: LMIN, xmax: LMAX, xstep: 50, ymin: 0, ymax: 1.4, xlabel: 'Wavelength (nm)', ylabel: 'Absorbance', padB: 44 });
    calib = new Plot($('spCalib'), { xmin: 0, xmax: 10, ymin: 0, ymax: 1.4, xlabel: 'Concentration', ylabel: 'Absorbance' });
    $('spSolution').innerHTML = Object.entries(SOLS).map(([k, s]) => `<option value="${k}">${s.name}</option>`).join('');
    $('spSolution').value = st.sol;

    document.querySelectorAll('[data-spmode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.spmode)));
    $('spC').addEventListener('input', () => { st.frac = +$('spC').value / 100; update(); });
    $('spB').addEventListener('input', () => { st.b = +$('spB').value; update(); });
    $('spExploreReset').addEventListener('click', () => {
      modes.explore = fresh('explore');
      st = modes.explore;
      syncControls();
      update();
    });
    $('spChallengeReset').addEventListener('click', () => {
      modes.challenge = fresh('challenge');
      st = modes.challenge;
      resetSolution();
      syncControls();
      update();
    });
    const cc = $('spCalib');
    let cdrag = false;
    const concFromPointer = (e) => {
      const r = cc.getBoundingClientRect();
      const pct = clamp(Math.round(100 * calib.xInv(e.clientX - r.left) / sol().stock), 0, 100);
      st.frac = pct / 100;
      $('spC').value = pct;
      update();
    };
    cc.addEventListener('pointerdown', (e) => {
      if (!exploring() || !beerReady()) return;
      cdrag = true;
      cc.setPointerCapture(e.pointerId);
      concFromPointer(e);
    });
    cc.addEventListener('pointermove', (e) => { if (cdrag) concFromPointer(e); });
    cc.addEventListener('pointerup', () => { cdrag = false; });
    cc.addEventListener('pointercancel', () => { cdrag = false; });

    $('spSolution').addEventListener('change', () => {
      if (exploring()) st.swap = { t: 0, old: { kind: 'free', C: concOf(st.holder), sol: st.sol } };
      st.sol = $('spSolution').value;
      resetSolution();
    });
    $('spL').addEventListener('input', () => setL(+$('spL').value));
    $('spLNum').addEventListener('change', () => setL(+$('spLNum').value || 500));
    $('spLDown').addEventListener('click', () => setL(st.lambda - 1));
    $('spLUp').addEventListener('click', () => setL(st.lambda + 1));
    $('spPath').addEventListener('change', () => { st.b = +$('spPath').value; update(); });
    $('spInBlank').addEventListener('click', () => insert('blank'));
    $('spInStd').addEventListener('click', () => insert('std'));
    $('spInUnk').addEventListener('click', () => insert('unk'));

    const cv = $('spSpectrum');
    let dragging = false;
    const fromPointer = (e) => {
      const r = cv.getBoundingClientRect();
      setL(spec.xInv(e.clientX - r.left));
    };
    cv.addEventListener('pointerdown', (e) => {
      dragging = true;
      cv.setPointerCapture(e.pointerId);
      fromPointer(e);
    });
    cv.addEventListener('pointermove', (e) => { if (dragging) fromPointer(e); });
    const stopDrag = () => { dragging = false; };
    cv.addEventListener('pointerup', stopDrag);
    cv.addEventListener('pointercancel', stopDrag);
    $('spClearTrace').addEventListener('click', () => { stopScan(); st.trace = null; update(); });
    $('spToPeak').addEventListener('click', () => { if (st.trace?.peak) setL(st.trace.peak); });
    initTour();
    $('spCalibrate').addEventListener('click', calibrate);
    $('spV').addEventListener('input', () => { st.Vstock = +$('spV').value; update(); });
    $('spPresets').addEventListener('click', (e) => {
      const v = e.target.dataset?.v;
      if (v == null) return;
      st.Vstock = +v;
      $('spV').value = v;
      update();
    });
    $('spRecord').addEventListener('click', record);
    $('spAuto').addEventListener('click', autoStandards);
    $('spClear').addEventListener('click', () => { st.data = []; update(); });
    $('spExRecord').addEventListener('click', () => { stopScan(); recordFree(st.frac); update(); });
    $('spExAuto').addEventListener('click', () => {
      stopScan();
      for (const f of [0.2, 0.4, 0.6, 0.8, 1]) recordFree(f);
      update();
    });
    $('spExPresets').addEventListener('click', (e) => {
      const v = e.target.dataset?.v;
      if (v == null) return;
      st.frac = +v / 100;
      $('spC').value = v;
      update();
    });
    $('spExTable').addEventListener('click', (e) => {
      const i = e.target.dataset?.del;
      if (i != null) { st.data.splice(+i, 1); update(); }
    });
    $('spScan').addEventListener('click', startScan);
    $('spScanCta').addEventListener('click', startScan);
    $('spNewUnk').addEventListener('click', newUnknown);
    $('spDiluted').addEventListener('change', () => { st.diluted = $('spDiluted').checked; newUnknown(); });
    $('spSmudge').addEventListener('change', () => { st.smudge = $('spSmudge').checked; update(); });
    $('spCheck').addEventListener('click', check);
    $('spTable').addEventListener('click', (e) => {
      const i = e.target.dataset?.del;
      if (i != null) { st.data.splice(+i, 1); update(); }
    });

    st = modes.challenge;
    resetSolution();
    st = modes.explore;
    syncControls();
    update();
  }

  function setMode(mode) {
    if (st.mode === mode) return;
    endTour();
    stopScan();
    st.swap = null;
    st = modes[mode];
    syncControls();
    update();
    offerTour();
  }

  function syncControls() {
    $('view-spectro').dataset.mode = st.mode;
    document.querySelectorAll('[data-spmode]').forEach((b) => b.classList.toggle('active', b.dataset.spmode === st.mode));
    $('spSolution').value = st.sol;
    showL(st.lambda);
    if (exploring()) {
      $('spC').value = Math.round(st.frac * 100);
      $('spB').value = st.b;
    } else {
      $('spPath').value = String(st.b);
      $('spV').value = st.Vstock;
      $('spDiluted').checked = st.diluted;
      $('spSmudge').checked = st.smudge;
    }
    $('spCalibTitle').textContent = exploring() ? 'Absorbance versus concentration' : 'Calibration curve';
    $('spClear').classList.remove('hidden');
    $('spCalib').setAttribute('aria-label', $('spCalibTitle').textContent);
  }

  function showL(v) {
    st.lambda = clamp(Math.round(v), LMIN, LMAX);
    $('spL').value = st.lambda;
    $('spLNum').value = st.lambda;
  }

  function setL(v) {
    stopScan();
    const from = st.lambda;
    showL(v);
    traceRange(from, st.lambda);
    update();
  }

  function insert(kind) {
    stopScan();
    const old = st.holder;
    if (!old || old.kind !== kind) {
      st.swap = { t: 0, old: old ? { kind: old.kind, C: concOf(old) } : null };
    }
    st.holder = { kind };
    if (kind !== 'blank' && st.trace) rememberSample();
    if (kind === 'unk') {
      const lams = new Set(st.data.map((p) => p.lambda));
      if (lams.size === 1) showL([...lams][0]);
    }
    update();
    if (kind === 'unk' && tour.i < 0) {
      // Let the cuvette swap play before moving down to the answer box.
      setTimeout(() => { if (!exploring() && st.holder?.kind === 'unk' && tour.i < 0) goToAnswer(); }, 900);
    }
  }

  function goToAnswer() {
    const card = $('spUnkCard');
    card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (st.unkA != null && regress() && !st.solved) $('spAns').focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- spectrum tracing

  const NPTS = LMAX - LMIN + 1;

  function rememberSample() {
    st.trace.kind = st.holder.kind;
    st.trace.C = concOf(st.holder);
  }

  function traceRange(a, b) {
    const h = st.holder;
    if (!h || h.kind === 'blank') return;
    if (!st.trace) st.trace = { seen: new Uint8Array(NPTS), count: 0, complete: false, peak: null };
    const t = st.trace;
    rememberSample();
    const lo = Math.min(a, b), hi = Math.max(a, b);
    for (let l = lo; l <= hi; l++) {
      const i = l - LMIN;
      if (!t.seen[i]) { t.seen[i] = 1; t.count++; }
    }
    if (!t.complete && t.count >= NPTS - 12) {
      t.seen.fill(1);
      t.count = NPTS;
      t.complete = true;
    }
  }

  function stopScan() {
    if (!st.scan) return;
    const sc = st.scan;
    st.scan = null;
    showL(sc.back);
    if (sc.blank) { st.calibrated = true; st.baseline = true; }
  }

  function resetSolution() {
    stopScan();
    if (exploring()) { st.trace = null; st.data = []; update(); return; }
    st.data = []; st.trace = null; st.holder = null; st.foundPeak = false; st.swap = null;
    if (Math.abs(st.lambda - sol().lmax) < 40) showL(sol().lmax < 600 ? 650 : 450);
    newUnknown();
  }

  function newUnknown() {
    const s = sol();
    st.unkC = +(s.stock * (0.15 + Math.random() * 0.75)).toFixed(s.dp);
    st.unkA = null; st.unkLambda = null;
    st.attempts = 0; st.solved = false; st.revealed = false;
    $('spAns').value = '';
    $('spFeedback').innerHTML = '';
    if (st.holder?.kind === 'unk') { stopScan(); st.holder = null; }
    if (st.trace?.kind === 'unk') st.trace.C = st.unkC;
    update();
  }

  function calibrate() {
    if (st.scan?.blank) return;
    if (st.holder?.kind !== 'blank') {
      $('spHolderNote').textContent = 'Put the blank (pure water) in first, then calibrate.';
      flashNote();
      return;
    }
    stopScan();
    st.scan = { l: LMIN, back: st.lambda, blank: true };
    showL(LMIN);
    update();
    if (tour.i >= 0) $('spSpectrumCard').scrollIntoView({ block: 'nearest' });
  }
  function flashNote() {
    const el = $('spHolderNote');
    el.style.color = 'var(--bad)';
    setTimeout(() => { el.style.color = ''; }, 1600);
  }

  function record() {
    if (st.holder?.kind !== 'std') {
      $('spHolderNote').textContent = 'Put the standard in first, then record its absorbance.';
      flashNote();
      return;
    }
    stopScan();
    const A = reading(st.holder, st.lambda, 0.002 * gauss());
    st.data.push({ V: st.Vstock, C: concOf(st.holder), lambda: st.lambda, b: st.b, A });
    update();
  }

  function recordFree(frac) {
    const C = sol().stock * frac;
    const V = Math.round(frac * 100);
    const A = readingAt('free', C, st.lambda);
    if (st.data.some((p) => p.V === V && p.lambda === st.lambda && p.b === st.b)) return;
    st.data.push({ V, C, lambda: st.lambda, b: st.b, A });
  }

  function autoStandards() {
    stopScan();
    for (const V of [2, 4, 6, 8, 10]) {
      st.Vstock = V;
      const h = { kind: 'std' };
      st.data.push({ V, C: concOf(h), lambda: st.lambda, b: st.b, A: reading(h, st.lambda, 0.002 * gauss()) });
    }
    st.Vstock = 4;
    $('spV').value = 4;
    insert('std');
  }

  function startScan() {
    if (st.scan) { stopScan(); update(); return; }
    if (!st.holder || st.holder.kind === 'blank') {
      $('spHolderNote').textContent = 'Put the standard in first to scan its spectrum.';
      flashNote();
      return;
    }
    st.scan = { l: LMIN, back: st.lambda, had: !!st.trace };
    showL(LMIN);
    traceRange(LMIN, LMIN);
    update();
  }

  function regress() {
    const pts = st.data;
    if (pts.length < 2) return null;
    const n = pts.length;
    const mx = pts.reduce((s, p) => s + p.C, 0) / n;
    const my = pts.reduce((s, p) => s + p.A, 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    for (const p of pts) { sxy += (p.C - mx) * (p.A - my); sxx += (p.C - mx) ** 2; syy += (p.A - my) ** 2; }
    if (sxx === 0) return null;
    const m = sxy / sxx, b = my - m * mx;
    const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy);
    return { m, b, r2 };
  }

  function check() {
    const s = sol();
    const ans = parseNum($('spAns').value);
    const f = regress();
    const factor = st.diluted ? DIL.total / DIL.take : 1;
    const trueOrig = st.unkC * factor;
    const fb = [];
    if (!f) { $('spFeedback').innerHTML = 'Record at least two standards so you have a calibration line.'; return; }
    if (st.unkA == null) { $('spFeedback').innerHTML = 'Insert the unknown to measure its absorbance first.'; return; }
    if (!isFinite(ans)) { $('spFeedback').innerHTML = `Enter a concentration in ${s.unit}.`; return; }
    const fromLine = ((st.unkA - f.b) / f.m) * factor;
    const close = (x, y) => Math.abs(x - y) / Math.abs(y) <= 0.03;
    st.attempts += 1;
    if (close(ans, trueOrig) || close(ans, fromLine)) {
      st.solved = true;
      fb.push('<span class="good">Correct.</span>');
      if (!close(ans, trueOrig)) fb.push('Your answer matches your calibration line, but the true value differs. Check your lab technique (blank, wavelength, cuvette) for systematic error.');
    } else if (st.diluted && (close(ans, fromLine / factor) || close(ans, trueOrig / factor))) {
      fb.push(`<span class="bad">Not quite.</span> That is the concentration in the cuvette. The sample was diluted ${DIL.take.toFixed(2)} mL → ${DIL.total.toFixed(2)} mL, so multiply by ${factor}.`);
    } else if (close(ans, st.unkA * f.m + f.b)) {
      fb.push('<span class="bad">Not quite.</span> Solve the line for c: c = (A − intercept) ÷ slope.');
    } else {
      fb.push('<span class="bad">Not quite.</span> Use your best-fit line: c = (A − intercept) ÷ slope' + (st.diluted ? ', then account for the dilution.' : '.'));
    }
    if (st.solved || st.attempts >= 2) {
      st.revealed = true;
      fb.push(`<span class="calc">c = (${fixed(st.unkA, 3)} − ${fixed(f.b, 4)}) ÷ ${f.m.toPrecision(4)} = ${fixed(fromLine / factor, s.dp)} ${s.unit}</span>` +
        (st.diluted ? `<br><span class="calc">original = ${fixed(fromLine / factor, s.dp)} × (${DIL.total.toFixed(2)} / ${DIL.take.toFixed(2)}) = ${fixed(fromLine, s.dp)} ${s.unit}</span>` : ''));
      fb.push(`Actual concentration: ${fixed(trueOrig, s.dp)} ${s.unit}.`);
    }
    $('spFeedback').innerHTML = fb.map((x) => `<div>${x}</div>`).join('');
    update();
  }

  // ---------------------------------------------------------------- text

  function update() {
    const s = sol();
    const C = (x) => `${fixed(x, s.dp)} ${s.unit}`;
    const t = st.trace;
    if (t && st.holder && st.holder.kind !== 'blank') rememberSample();
    if (t?.complete) {
      let best = -Infinity;
      for (let l = LMIN; l <= LMAX; l++) {
        const v = readingAt(t.kind, t.C > 0 ? t.C : s.stock, l);
        if (v > best) { best = v; t.peak = l; }
      }
    }
    $('spSwatch').style.background = rgba(solutionColor(s, s.stock));
    $('spSwatchText').textContent = `${s.short} solution`;
    $('spSolutionNote').textContent = t?.complete && st.calibrated
      ? `λmax ≈ ${t.peak} nm.`
      : 'Trace its spectrum to find where it absorbs most.';
    $('spScan').textContent = st.scan ? 'Stop scan' : 'Auto-scan';
    $('spToPeak').classList.toggle('hidden', !t?.complete);
    $('spClearTrace').disabled = !t;
    const cta = (exploring() || st.holder?.kind === 'std') && !t && !st.scan && st.calibrated;
    $('spScanCta').classList.toggle('hidden', !cta);
    if (exploring()) { updateExplore(); return; }
    const cStd = s.stock * st.Vstock / 10;
    $('spVOut').textContent = C(cStd);
    const recorded = new Set(st.data.map((p) => p.V));
    $('spPresets').innerHTML = [2, 4, 6, 8, 10].map((v) => {
      const cls = [v === st.Vstock ? 'on' : '', recorded.has(v) ? 'rec' : ''].join(' ');
      return `<button type="button" class="${cls}" data-v="${v}" title="${C(s.stock * v / 10)}${recorded.has(v) ? ' (recorded)' : ''}">${+((s.stock * v / 10).toFixed(s.dp))}</button>`;
    }).join('');
    $('spDilution').textContent = recorded.size >= 4 ? `${recorded.size} concentrations recorded.`
      : recorded.has(st.Vstock) ? 'You already recorded this concentration. Pick another one.'
      : `Higher concentration means higher absorbance. ${recorded.size} of 4 recorded.`;
    $('spConcHead').textContent = `Conc. (${s.unit})`;
    $('spUnkUnit').textContent = `(${s.unit})`;

    const h = st.holder;
    $('spHolderNote').textContent = !h ? 'Click a cuvette to put it in the holder.'
      : st.scan?.blank ? 'Scanning the blank at every wavelength…'
      : h.kind === 'blank' ? (st.calibrated ? 'Blank is in. The instrument is calibrated (A = 0).' : 'Blank is in. Now press Calibrate.')
      : h.kind === 'std' ? `Standard is in: ${C(cStd)}.`
      : 'Unknown is in.';
    $('spInBlank').classList.toggle('on', h?.kind === 'blank');
    $('spInStd').classList.toggle('on', h?.kind === 'std');
    $('spInUnk').classList.toggle('on', h?.kind === 'unk');
    $('spTubeBlank').style.setProperty('--fill', rgba([220, 235, 245]));
    $('spTubeStd').style.setProperty('--fill', rgba(solutionColor(s, cStd)));
    $('spTubeUnk').style.setProperty('--fill', rgba(solutionColor(s, st.unkC)));
    $('spStdDesc').textContent = C(cStd);
    $('spCalibrate').textContent = st.scan?.blank ? 'Calibrating…' : st.calibrated ? 'Calibrated ✓' : 'Calibrate (set A = 0)';
    $('spCalibrate').classList.toggle('primary', !st.calibrated);
    if (h?.kind === 'unk' && !st.scan) { st.unkA = reading(h, st.lambda); st.unkLambda = st.lambda; }

    const dil = st.diluted ? ` Before measuring, ${DIL.take.toFixed(2)} mL of the sample was diluted to ${DIL.total.toFixed(2)} mL. Report the concentration of the original sample.` : '';
    $('spUnkInfo').innerHTML = (st.unkA == null ? `This is a ${s.short} solution with a hidden concentration. Put the <b>Unknown</b> cuvette in the holder to measure how much light it absorbs.` : `The unknown absorbs <b>A = ${fixed(st.unkA, 3)}</b> at ${st.unkLambda} nm.`) + dil;

    const rows = st.data.map((p, i) => `<tr><td>${i + 1}</td><td>${fixed(p.C, s.dp)}</td><td>${p.lambda}</td><td>${fixed(p.A, 3)}</td><td><button class="del" data-del="${i}" title="Delete">✕</button></td></tr>`);
    $('spTable').innerHTML = rows.join('') || '<tr><td colspan="5" style="text-align:left;color:var(--muted)">No standards yet.</td></tr>';

    const f = regress();
    if (f) {
      const epsFit = f.m / (st.b * s.toM);
      const lam = [...new Set(st.data.map((p) => p.lambda))];
      $('spFit').innerHTML = `Best fit: <b>A = ${f.m.toPrecision(4)}c ${f.b >= 0 ? '+' : '−'} ${fixed(Math.abs(f.b), 4)}</b> (c in ${s.unit}), R² = ${f.r2.toFixed(4)}. ` +
        `Slope = εb, so ε ≈ ${sci(epsFit, 3)} M⁻¹ cm⁻¹ at ${lam.length === 1 ? `${lam[0]} nm` : 'mixed wavelengths'}.`;
    } else $('spFit').textContent = 'Each recorded standard adds a point here. Record at least two to draw the calibration line.';

    const how = $('spUnkHow');
    how.classList.toggle('hidden', st.unkA == null);
    if (st.unkA != null) {
      if (!f) how.innerHTML = '<li>You need a calibration line first. Go back and record at least 4 standards.</li>';
      else {
        const A = fixed(st.unkA, 3), b = fixed(f.b, 4), m = f.m.toPrecision(4);
        how.innerHTML = `<li>Your standards gave this line: <span class="calc">A = ${m}c ${f.b >= 0 ? '+' : '−'} ${fixed(Math.abs(f.b), 4)}</span></li>
          <li>On the calibration curve, follow the blue dashed line to where it crosses your green line. The concentration is directly below that point.</li>
          <li>Calculate that concentration: <span class="calc">c = (A − intercept) ÷ slope</span><span class="calc">c = (${A} − ${f.b < 0 ? `(${b})` : b}) ÷ ${m}</span></li>
          ${st.diluted ? `<li>The sample was diluted first, so multiply your result by ${DIL.total / DIL.take}.</li>` : ''}
          <li>Type your answer below and press <b>Check</b>.</li>`;
      }
    }
    $('spUnkCard').classList.toggle('attn', st.unkA != null && !!f && !st.solved);

    const done = progress();
    const order = ['blank', 'lmax', 'stds', 'unk'];
    const current = order.find((k) => !done[k]);
    document.querySelectorAll('#spSteps li').forEach((li) => {
      li.classList.toggle('done', !!done[li.dataset.step]);
      li.classList.toggle('current', li.dataset.step === current);
    });

    const sample = h && h.kind !== 'blank';
    let next = null;
    const offPeak = !st.scan && !atPeak(st.lambda) && !st.data.length;
    if (st.scan) next = null;
    else if (current === 'blank') next = h?.kind === 'blank' ? 'spCalibrate' : 'spInBlank';
    else if (current === 'lmax') next = !sample ? 'spInStd' : cta ? null : 'spL';
    else if (current === 'stds') next = offPeak && t?.complete ? 'spToPeak' : h?.kind === 'std' ? 'spRecord' : 'spInStd';
    else if (current === 'unk') next = st.unkA == null ? 'spInUnk' : 'spAns';
    document.querySelectorAll('#view-spectro .next-action').forEach((el) => el.classList.remove('next-action'));
    if (next) $(next).classList.add('next-action');

    updateSpectrumNote();

    const A = reading(h, st.lambda);
    const warn = [];
    const lamSet = new Set(st.data.map((p) => p.lambda));
    const bSet = new Set(st.data.map((p) => p.b));
    if (lamSet.size > 1) warn.push('Your standards were measured at different wavelengths. Clear the data and measure all of them at one wavelength.');
    else if (lamSet.size === 1 && !lamSet.has(st.lambda)) warn.push(`Your standards were measured at ${[...lamSet][0]} nm but the instrument is now at ${st.lambda} nm. Measure the unknown at the same wavelength.`);
    if (bSet.size > 1 || (bSet.size === 1 && !bSet.has(st.b))) warn.push('The path length changed after recording. All measurements must use the same cuvette size.');
    if (A != null && A > 1.5) warn.push('A is above about 1.5: so little light reaches the detector that readings become unreliable and Beer’s law deviates. Dilute the sample.');
    if (st.smudge && h && h.kind !== 'blank') warn.push('Fingerprints scatter light, so this reading is too high. If only the unknown’s cuvette is smudged, the calculated concentration will be too high.');

    let coach;
    if (st.scan?.ret != null) coach = st.scan.blank ? `<b>Scan finished.</b> Returning to ${st.scan.back} nm.` : `<b>Scan finished.</b> Moving to λ<sub>max</sub> at ${st.scan.back} nm.`;
    else if (st.scan?.blank) coach = '<b>Step 1:</b> Calibrating. The instrument is scanning the blank across every wavelength and setting each one to A = 0.';
    else if (st.scan) coach = '<b>Scanning:</b> The instrument is measuring how much light the sample absorbs at every wavelength.';
    else if (current === 'blank') {
      coach = sample ? '<b>Step 1:</b> The instrument is not calibrated, so this reading also includes light lost to the cuvette and the lamp. Put in the <b>Blank</b> and press <b>Calibrate</b>.'
        : h?.kind === 'blank' ? '<b>Step 1:</b> Press <b>Calibrate</b> to set this water reading to A = 0.'
        : '<b>Step 1:</b> Click the <b>Blank</b> cuvette below the instrument. It holds pure water and sets the zero point.';
    } else if (current === 'lmax') {
      coach = !sample ? '<b>Step 2:</b> Click the <b>Standard</b> cuvette to put a colored sample in the holder.'
        : cta ? '<b>Step 2:</b> Press <b>Scan through the wavelengths</b> on the absorbance spectrum, or drag the wavelength slider yourself. The highest point is λ<sub>max</sub>.'
        : '<b>Step 2:</b> Drag the wavelength slider from left to right to trace the absorbance spectrum. The highest point is λ<sub>max</sub>.';
    } else if (current === 'stds') {
      coach = offPeak && t?.complete ? `<b>Step 3:</b> You found λ<sub>max</sub> near <b>${t.peak} nm</b>. Press <b>Go to λmax</b> before recording your standards.`
        : h?.kind === 'std'
        ? `<b>Step 3:</b> Pick a concentration under <b>Measure standards</b>, then press <b>Record absorbance</b>. Use a different concentration each time (${recorded.size} of 4 recorded).`
        : `<b>Step 3:</b> Put the <b>Standard</b> in and record at least 4 different concentrations (${recorded.size} of 4 recorded).`;
    } else if (current === 'unk') {
      coach = st.unkA == null ? '<b>Step 4:</b> Click the <b>Unknown</b> cuvette to measure its absorbance.'
        : `<b>Step 4:</b> The unknown’s absorbance is <b>${fixed(st.unkA, 3)}</b>. Use your calibration line to turn that into a concentration. The steps and the answer box are in <b>Unknown sample</b> at the bottom of the page. <button type="button" class="btn btn-small primary" id="spGoAnswer">Take me there</button>`;
    } else coach = '<b>Done!</b> Try a new unknown, a different solution, or turn on the fingerprint error and predict its effect.';
    $('spCoach').innerHTML = coach + warn.map((x) => `<div class="warn">${x}</div>`).join('');
    $('spGoAnswer')?.addEventListener('click', goToAnswer);
    refreshTour();
  }

  function atPeak(l) {
    const s = sol();
    return Math.abs(l - s.lmax) <= 10 || eps(s, l) / s.eps >= 0.9;
  }

  function progress() {
    const sample = st.holder && st.holder.kind !== 'blank';
    if (st.trace?.complete || (sample && !st.scan && atPeak(st.lambda))) st.foundPeak = true;
    return {
      blank: st.calibrated,
      lmax: st.foundPeak,
      stds: new Set(st.data.map((p) => p.V)).size >= 4,
      unk: st.solved,
    };
  }

  function updateExplore() {
    const s = sol();
    const c = concOf(st.holder);
    const e = eps(s, st.lambda);
    const A = reading(st.holder, st.lambda);
    const T = 10 ** -A;
    const cTxt = `${fixed(c, s.dp)} ${s.unit}`;
    document.querySelectorAll('#view-spectro .next-action').forEach((el) => el.classList.remove('next-action'));
    $('spCOut').textContent = cTxt;
    $('spBOut').textContent = `${st.b.toFixed(2)} cm`;
    $('spSwatch').style.background = rgba(solutionColor(s, c));
    $('spSwatchText').textContent = `${s.short} at ${cTxt}`;
    $('spSolutionNote').textContent = st.trace?.complete
      ? `λmax ≈ ${st.trace.peak} nm.`
      : 'Trace its spectrum to find where it absorbs most.';
    const pct = Math.round(st.frac * 100);
    const now = st.scan ? st.scan.back : st.lambda;
    const here = st.data.filter((p) => p.lambda === now && p.b === st.b);
    const recorded = new Set(here.map((p) => p.V));
    $('spExPresets').innerHTML = [20, 40, 60, 80, 100].map((v) => {
      const cv = s.stock * v / 100;
      const cls = [v === pct ? 'on' : '', recorded.has(v) ? 'rec' : ''].join(' ');
      return `<button type="button" class="${cls}" data-v="${v}" title="${fixed(cv, s.dp)} ${s.unit}${recorded.has(v) ? ' (recorded)' : ''}">${+cv.toFixed(s.dp)}</button>`;
    }).join('');
    $('spExRecord').disabled = recorded.has(pct);
    $('spExRecord').textContent = recorded.has(pct) ? 'Recorded ✓' : 'Record absorbance';
    $('spClear').classList.toggle('hidden', !st.data.length);
    $('spCalibTitle').textContent = st.data.length ? 'Your calibration curve' : 'Absorbance versus concentration';
    $('spExploreRow').classList.toggle('solo', !st.data.length);
    $('spExTableCard').classList.toggle('hidden', !st.data.length);
    $('spExConcHead').textContent = `Conc. (${s.unit})`;
    $('spExTable').innerHTML = st.data.map((p, i) => `<tr><td>${i + 1}</td><td>${fixed(p.C, s.dp)}</td><td>${p.lambda}</td><td>${p.b.toFixed(2)}</td><td>${fixed(p.A, 3)}</td><td><button class="del" data-del="${i}" title="Delete">✕</button></td></tr>`).join('');

    const f = regress();
    const lams = [...new Set(st.data.map((p) => p.lambda))];
    const bs = [...new Set(st.data.map((p) => p.b))];
    let fit;
    if (!beerReady()) fit = 'Once you scan, this graph shows how absorbance changes with concentration at your chosen wavelength.';
    else if (!st.data.length) fit = `At ${now} nm, absorbance rises in a straight line with concentration. Drag across this graph to change the concentration.`;
    else if (!f) fit = 'Point recorded. Change the concentration and record again to draw your calibration line.';
    else {
      const ib = Math.abs(f.b) < 5e-5 ? 0 : f.b;
      fit = `Best fit: <b>A = ${f.m.toPrecision(4)}c ${ib >= 0 ? '+' : '−'} ${fixed(Math.abs(ib), 4)}</b> (c in ${s.unit}), R² = ${f.r2.toFixed(4)}.`;
      if (lams.length === 1 && bs.length === 1) fit += ` Slope = εb, so ε ≈ ${sci(f.m / (bs[0] * s.toM), 3)} M⁻¹ cm⁻¹ at ${lams[0]} nm.`;
    }
    if (lams.length > 1 || bs.length > 1) fit += '<span class="warn">These points use different wavelengths or cuvette widths. A calibration curve needs both to stay the same.</span>';
    else if (st.data.length && (lams[0] !== now || bs[0] !== st.b)) fit += `<span class="warn">Your points were recorded at ${lams[0]} nm with b = ${bs[0].toFixed(2)} cm. Go back to those settings or clear the data.</span>`;
    $('spFit').innerHTML = fit;
    Lab.readouts($('spReadouts'), [
      ['Absorbance (A)', fixed(A, 3), true],
      ['Light through (T)', `${fixed(100 * T, 1)}%`],
      ['Wavelength', `${st.lambda} nm`],
      ['ε at this wavelength', `${sci(e, 3)} M⁻¹ cm⁻¹`],
      ['Path length (b)', `${st.b.toFixed(2)} cm`],
      ['Concentration (c)', cTxt],
    ]);
    $('spExplain').innerHTML = `<h2>Show the math</h2>
      <div class="calc">A = εbc = (${sci(e, 3)} M⁻¹ cm⁻¹)(${st.b.toFixed(2)} cm)(${sci(c * s.toM, 3)} M) = ${fixed(A, 3)}</div>
      <div class="calc">T = 10<sup>−A</sup> = ${fixed(T, 3)}, so ${fixed(100 * T, 1)}% of the light gets through.</div>`;
    updateSpectrumNote();
    refreshTour();
  }

  function updateSpectrumNote() {
    const t = st.trace;
    const sample = st.holder && st.holder.kind !== 'blank';
    let msg;
    if (st.scan?.blank) msg = 'Scanning the blank. The white line is the zero baseline for pure water.';
    else if (!t && st.baseline && !exploring() && !sample) msg = 'The white line is the blank’s zero baseline. Put the Standard in to measure its spectrum.';
    else if (exploring() && st.scan?.ret != null) msg = `Scan finished. Moving to λmax at ${st.scan.back} nm.`;
    else if (exploring() && st.scan) msg = 'Scanning. The instrument is measuring how much light the solution absorbs at every wavelength.';
    else if (!t) msg = exploring() ? 'Press the scan button to trace the whole spectrum, or drag the wavelength slider yourself.'
      : sample ? 'Drag the wavelength slider, or drag across this graph, to trace the spectrum.' : 'Put the Standard in the holder, then move the wavelength to trace the spectrum.';
    else if (!t.complete) msg = exploring() ? `${Math.round(100 * t.count / NPTS)}% traced. Press Auto-scan to finish, or keep moving the wavelength from 380 to 850 nm.`
      : `${Math.round(100 * t.count / NPTS)}% traced. Keep moving the wavelength across the whole range from 380 to 850 nm.`;
    else if (!st.calibrated) msg = 'This spectrum was measured without calibrating, so the lamp’s uneven brightness distorts it. Calibrate with the blank.';
    else {
      const minor = sol().minor;
      const extra = minor.length ? ` It also has ${minor.length > 1 ? 'smaller peaks' : 'a smaller peak'} near ${minor.map((l) => `${l} nm`).join(' and ')}.` : '';
      msg = `The solution absorbs most strongly near ${t.peak} nm.${extra} The color you see is the light it lets through. You can still move the wavelength yourself.`;
    }
    $('spSpectrumNote').textContent = msg;
  }

  // ---------------------------------------------------------------- drawing

  function drawInstrument() {
    const { ctx, w, h } = Lab.fit($('spInstrument'));
    ctx.fillStyle = '#12202b';
    ctx.fillRect(0, 0, w, h);
    const s = sol();
    const cy = 92;
    const lx = 42, gx = w * 0.19, px = w * 0.33, cx = w * 0.5, dx = w * 0.66, ox = w * 0.71;
    const label = (t, x, y = 190, c = '#e7f2f8', bold = true) => { ctx.fillStyle = c; ctx.font = `${bold ? '600 ' : ''}12px "Segoe UI", sans-serif`; ctx.textAlign = 'center'; ctx.fillText(t, x, y); };
    const sub = (t, x) => label(t, x, 206, '#9fb0bc', false);

    // lamp
    const glow = ctx.createRadialGradient(lx, cy, 2, lx, cy, 34);
    glow.addColorStop(0, 'rgba(255,250,220,1)'); glow.addColorStop(1, 'rgba(255,230,160,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(lx, cy, 34, 0, 6.283); ctx.fill();
    ctx.fillStyle = '#fff6d8'; ctx.beginPath(); ctx.arc(lx, cy, 11, 0, 6.283); ctx.fill();
    label('Light source', lx + 6);
    sub('white light', lx + 6);

    ctx.strokeStyle = 'rgba(255,255,240,0.8)'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(lx + 12, cy); ctx.lineTo(gx, cy); ctx.stroke();

    // fan of colors from grating to slit plate
    const k = 0.55;
    ctx.save();
    ctx.beginPath(); ctx.rect(gx, 10, px - gx, 155); ctx.clip();
    for (let l = 380; l <= 780; l += 3) {
      const y = cy + (l - st.lambda) * k;
      ctx.strokeStyle = rgba(wlRGB(l), 0.55);
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(gx, cy); ctx.lineTo(px, y); ctx.stroke();
    }
    ctx.restore();
    ctx.save();
    ctx.translate(gx, cy);
    ctx.rotate(-0.25 + (st.lambda - 600) * 0.0015);
    ctx.fillStyle = '#7d8c97'; ctx.fillRect(-4, -24, 8, 48);
    ctx.strokeStyle = '#c9d3da'; ctx.lineWidth = 1;
    for (let i = -22; i <= 22; i += 3) { ctx.beginPath(); ctx.moveTo(-4, i); ctx.lineTo(4, i); ctx.stroke(); }
    ctx.restore();
    label('Grating', gx);
    sub('splits the colors', gx);

    ctx.fillStyle = '#3a4a56';
    ctx.fillRect(px - 3, 10, 6, cy - 3 - 10);
    ctx.fillRect(px - 3, cy + 3, 6, 160 - cy);
    label('Slit', px);
    sub('picks one color', px);

    // selected beam
    const beam = wlRGB(st.lambda);
    const visible = st.lambda <= 780;
    ctx.lineWidth = 4;
    if (visible) { ctx.strokeStyle = rgba(beam, 1); ctx.shadowColor = rgba(beam, 0.9); ctx.shadowBlur = 10; }
    else { ctx.strokeStyle = 'rgba(160,160,160,0.6)'; ctx.setLineDash([5, 5]); }
    ctx.beginPath(); ctx.moveTo(px + 3, cy); ctx.lineTo(cx - 20, cy); ctx.stroke();
    ctx.shadowBlur = 0; ctx.setLineDash([]);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('I₀ (light in)', (px + cx) / 2 - 10, cy - 10);
    ctx.font = '11px "Segoe UI", sans-serif'; ctx.fillStyle = '#c9d4dc';
    ctx.fillText(visible ? `${st.lambda} nm` : `${st.lambda} nm (infrared, invisible)`, (px + cx) / 2 - 10, cy + 20);

    // cuvette
    const hd = st.holder;
    const cwid = 22 + st.b * 18;
    const ctop = cy - 40, cbot = cy + 52;
    ctx.fillStyle = '#3a4a56';
    ctx.fillRect(cx - cwid / 2 - 8, cbot, cwid + 16, 10);
    ctx.fillRect(cx - cwid / 2 - 8, cbot - 22, 6, 22);
    ctx.fillRect(cx + cwid / 2 + 2, cbot - 22, 6, 22);
    const cuvette = (kind, C, dx0, dy0, alpha, cs = s) => {
      const col = kind === 'blank' ? [225, 235, 245] : solutionColor(cs, C);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(dx0, dy0);
      ctx.fillStyle = rgba(col, 0.95);
      ctx.fillRect(cx - cwid / 2, ctop + 14, cwid, cbot - ctop - 14);
      ctx.strokeStyle = 'rgba(235,245,255,0.85)'; ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - cwid / 2, ctop, cwid, cbot - ctop);
      if (st.smudge && kind !== 'blank') {
        ctx.fillStyle = 'rgba(200,190,170,0.35)';
        for (const [ox2, oy] of [[-4, 8], [5, -6], [-2, 20]]) { ctx.beginPath(); ctx.ellipse(cx + ox2, cy + oy, 6, 8, 0.4, 0, 6.283); ctx.fill(); }
      }
      ctx.restore();
    };
    const sw = st.swap;
    if (hd && sw) {
      const ease = (x) => x * x * (3 - 2 * x);
      const outT = sw.old ? 0.4 : 0;
      if (sw.old && sw.t < outT) {
        const p = ease(sw.t / outT);
        cuvette(sw.old.kind, sw.old.C, -30 * p, -110 * p, 1 - p, sw.old.sol ? SOLS[sw.old.sol] : s);
      } else {
        const p = ease(clamp((sw.t - outT) / 0.45, 0, 1));
        cuvette(hd.kind, concOf(hd), 30 * (1 - p), -110 * (1 - p), p);
      }
    } else if (hd) {
      cuvette(hd.kind, concOf(hd), 0, 0, 1);
    } else {
      ctx.strokeStyle = 'rgba(255,200,87,0.8)'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - cwid / 2, ctop, cwid, cbot - ctop);
      ctx.setLineDash([]);
      label('Put a cuvette here', cx, ctop - 10, '#ffc857');
    }
    if (hd && !sw) label(`Cuvette · b = ${st.b.toFixed(2)} cm`, cx, ctop - 10, '#c9d4dc', false);
    const what = !hd ? 'Holder empty' : hd.kind === 'blank' ? 'Blank (water)' : hd.kind === 'unk' ? 'Unknown'
      : `${hd.kind === 'free' ? s.short : 'Standard'} ${fixed(concOf(hd), s.dp)} ${s.unit}`;
    if (sw) {
      const removing = sw.old && sw.t < 0.4;
      const name = (k) => (k === 'blank' ? 'blank' : k === 'unk' ? 'unknown' : 'standard');
      if (exploring()) label(removing ? `Taking out ${SOLS[sw.old.sol].short}…` : `Putting in ${s.short}…`, cx, 190, '#ffc857');
      else label(removing ? `Taking out the ${name(sw.old.kind)}…` : `Putting in the ${name(hd.kind)}…`, cx, 190, '#ffc857');
    } else {
      label(what, cx, 190, hd ? '#ffffff' : '#ffc857');
      sub(!hd ? 'choose one below' : hd.kind === 'blank' ? 'the zero reference' : 'absorbs some light', cx);
    }

    // transmitted beam
    const A = sw ? null : st.scan?.blank ? 0 : reading(hd, st.lambda, hd ? st.noise : 0);
    const T = hd ? 10 ** -Math.max(0, sampleAbs(hd, st.lambda) + (exploring() ? 0 : A_CUV) + (st.smudge && hd.kind !== 'blank' ? SMUDGE : 0)) : 1;
    if (hd && !sw) {
      ctx.lineWidth = 1 + 3 * T;
      if (visible) { ctx.strokeStyle = rgba(beam, clamp(T, 0.04, 1)); ctx.shadowColor = rgba(beam, T); ctx.shadowBlur = 8 * T; }
      else { ctx.strokeStyle = `rgba(160,160,160,${0.6 * T})`; ctx.setLineDash([5, 5]); }
      ctx.beginPath(); ctx.moveTo(cx + cwid / 2, cy); ctx.lineTo(dx - 14, cy); ctx.stroke();
      ctx.shadowBlur = 0; ctx.setLineDash([]);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 12px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('I (light out)', (cx + cwid / 2 + dx) / 2, cy - 10);
    }

    // detector
    ctx.fillStyle = '#4a5a66';
    roundRect(ctx, dx - 14, cy - 24, 22, 48, 4); ctx.fill();
    ctx.fillStyle = '#1a242c'; ctx.fillRect(dx - 14, cy - 10, 5, 20);
    label('Detector', dx - 3);
    sub('measures light', dx - 3);

    // display
    const dw = w - ox - 12;
    ctx.fillStyle = '#26343f';
    roundRect(ctx, ox, 14, dw, 160, 10); ctx.fill();
    ctx.fillStyle = '#0e1a12';
    roundRect(ctx, ox + 10, 24, dw - 20, 102, 6); ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7fbf88'; ctx.font = '11px "Segoe UI", sans-serif';
    ctx.fillText('Absorbance (light absorbed)', ox + 20, 42);
    ctx.fillText('% Transmittance (light through)', ox + 20, 98);
    ctx.fillStyle = '#9fe8a8';
    ctx.font = 'bold 28px "Cascadia Mono", Consolas, monospace';
    let aTxt = '-----', tTxt = '-----';
    if (A != null) {
      aTxt = A > 3 ? 'OVER' : fixed(A, 3);
      tTxt = fixed(clamp(100 * 10 ** -A, 0, 150), 1);
    }
    ctx.fillText(aTxt, ox + 20, 74);
    ctx.font = 'bold 16px "Cascadia Mono", Consolas, monospace';
    ctx.fillText(tTxt, ox + 20, 118);
    ctx.font = '11px "Segoe UI", sans-serif';
    ctx.fillStyle = st.calibrated ? '#9fe8a8' : '#ffb4a8';
    ctx.fillText(st.scan?.blank ? '● Calibrating…' : st.calibrated ? '● Calibrated' : '● Not calibrated', ox + 12, 144);
    ctx.fillStyle = '#c9d4dc';
    ctx.fillText(`λ = ${st.lambda} nm`, ox + 12, 162);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#9fb0bc';
    ctx.fillText('A = −log T', ox + dw - 12, 144);
    ctx.fillText('T = I / I₀', ox + dw - 12, 162);
  }

  function drawSpectrum(dt) {
    const s = sol();
    if (st.scan?.ret != null) {
      const sc = st.scan;
      sc.ret = Math.min(1, sc.ret + dt / sc.retDur);
      const e = sc.ret < 0.5 ? 4 * sc.ret ** 3 : 1 - (-2 * sc.ret + 2) ** 3 / 2;
      showL(LMAX + (sc.back - LMAX) * e);
      if (sc.ret >= 1) { stopScan(); update(); }
      else if (exploring()) updateExplore();
    } else if (st.scan) {
      const sc = st.scan;
      const from = Math.floor(sc.l);
      sc.l = Math.min(LMAX, sc.l + 240 * dt);
      const to = Math.floor(sc.l);
      showL(to);
      if (!sc.blank) {
        const wasComplete = st.trace?.complete;
        traceRange(from, to);
        if (!wasComplete && st.trace.complete) update();
        else if (exploring()) updateExplore();
        else updateSpectrumNote();
      }
      if (sc.l >= LMAX) {
        if (sc.blank) { st.calibrated = true; st.baseline = true; }
        else if (st.trace?.peak) sc.back = st.trace.peak;
        sc.ret = 0;
        sc.retDur = 0.5 + 0.7 * (LMAX - sc.back) / (LMAX - LMIN);
        update();
      }
    }
    const t = st.trace;
    const blanking = !!st.scan?.blank;
    const idle = !t && !blanking;
    const A = st.swap || idle ? null : blanking ? 0 : reading(st.holder, st.lambda, st.holder ? st.noise : 0);
    const segs = [];
    let top = A ?? 0;
    if (t) {
      let seg = null;
      for (let i = 0; i < NPTS; i++) {
        if (!t.seen[i]) { seg = null; continue; }
        const l = LMIN + i;
        const v = readingAt(t.kind, t.C, l);
        if (v > top) top = v;
        if (!seg) { seg = []; segs.push(seg); }
        seg.push([l, v]);
      }
    }
    const ymax = Math.max(1.2, Math.ceil(top * 11) / 10);
    spec.set({ ymax: Math.min(ymax, 3.2), ystep: ymax > 2 ? 0.5 : 0.2 });
    const ctx = spec.begin();
    for (let l = LMIN; l < LMAX; l += 2) {
      ctx.fillStyle = l <= 780 ? rgba(wlRGB(l)) : '#2a1414';
      ctx.fillRect(spec.x(l), spec.B + 1, spec.x(l + 2) - spec.x(l) + 0.5, 5);
    }
    const lc = st.lambda <= 780 ? rgba(wlRGB(st.lambda)) : '#aaa';
    spec.clip(() => {
      if (!exploring() && (blanking || (st.baseline && !t))) {
        ctx.save();
        ctx.strokeStyle = 'rgba(230,240,250,0.9)'; ctx.lineWidth = 2.5; ctx.setLineDash([6, 4]);
        ctx.beginPath(); ctx.moveTo(spec.L, spec.B - 2); ctx.lineTo(spec.x(blanking && st.scan.ret == null ? st.lambda : LMAX), spec.B - 2); ctx.stroke();
        ctx.restore();
      }
      for (const seg of segs) {
        if (seg.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(spec.x(seg[0][0]), spec.B);
        for (const [l, v] of seg) ctx.lineTo(spec.x(l), spec.y(v));
        ctx.lineTo(spec.x(seg[seg.length - 1][0]), spec.B);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,200,87,0.14)';
        ctx.fill();
        spec.line(seg, '#ffc857', 2.5);
      }
    });
    if (!idle) {
      ctx.strokeStyle = lc; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(spec.x(st.lambda), spec.T); ctx.lineTo(spec.x(st.lambda), spec.B); ctx.stroke();
    }

    const big = '13px "Segoe UI", sans-serif';
    if (t) {
      const who = t.kind === 'unk' ? 'Unknown' : `${t.kind === 'free' ? s.short : 'Standard'} ${fixed(t.C, s.dp)} ${s.unit}`;
      spec.text(`Yellow line: ${who}`, spec.R - 6, spec.T + 14, '#ffc857', 'right', big);
      if (t.complete && t.peak) {
        const pv = readingAt(t.kind, t.C, t.peak);
        const left = t.peak > 680;
        spec.dot(t.peak, pv, 4.5, '#ff7aa8', '#fff');
        spec.text(`λmax ≈ ${t.peak} nm`, spec.x(t.peak) + (left ? -9 : 9), Math.max(spec.T + 34, spec.y(pv) - 6), '#ff7aa8', left ? 'right' : 'left', big);
        if (st.calibrated) s.minor.forEach((l, i) => {
          const mv = readingAt(t.kind, t.C, l);
          const lf = l > 680;
          spec.dot(l, mv, 4, '#c9a7ff', '#fff');
          spec.text(`λ${i + 2} ≈ ${l} nm`, spec.x(l) + (lf ? -9 : 9), Math.max(spec.T + 34, spec.y(mv) - 8), '#c9a7ff', lf ? 'right' : 'left', big);
        });
      }
    } else if ($('spScanCta').classList.contains('hidden')) {
      const msg = blanking ? 'Recording the blank’s zero baseline'
        : st.holder && st.holder.kind !== 'blank' ? 'Move the wavelength to trace the spectrum' : 'Put the Standard in to start tracing';
      spec.text(msg, (spec.L + spec.R) / 2, spec.T + 22, '#c9d4dc', 'center', big);
    }
    if (A != null) {
      const shown = Math.min(A, spec.o.ymax);
      spec.dot(st.lambda, shown, 6, lc, '#fff');
      const left = st.lambda > 680;
      spec.text(`A = ${fixed(A, 3)} at ${st.lambda} nm`, spec.x(st.lambda) + (left ? -10 : 10), Math.min(spec.B - 8, spec.y(shown) + 18), '#ffffff', left ? 'right' : 'left', big);
    }
  }

  const beerReady = () => st.data.length > 0 || (!!st.trace && !(st.scan && st.scan.ret == null && !st.scan.had));

  function drawBeer() {
    const s = sol();
    if (!beerReady()) {
      calib.set({ xmin: 0, xmax: s.stock * 1.05, xstep: null, ymax: 1.2, ystep: 0.2, xlabel: `Concentration (${s.unit})`, xfmt: null });
      calib.begin();
      calib.text('Scan the spectrum to see this graph', (calib.L + calib.R) / 2, (calib.T + calib.B) / 2, '#c9d4dc', 'center', '13px "Segoe UI", sans-serif');
      return;
    }
    const c = concOf(st.holder);
    const lam = st.scan ? st.scan.back : st.lambda;
    const top = readingAt('free', s.stock, lam);
    const ymax = Math.max(1.2, Math.ceil(Math.max(top, ...st.data.map((p) => p.A)) * 11) / 10);
    calib.set({ xmin: 0, xmax: s.stock * 1.05, xstep: null, ymax: Math.min(ymax, 3.2), ystep: ymax > 2 ? 0.5 : 0.2, xlabel: `Concentration (${s.unit})`, xfmt: null });
    calib.begin();
    const A = readingAt('free', c, lam);
    const f = regress();
    calib.clip(() => {
      calib.line([[0, 0], [s.stock, top]], st.data.length ? 'rgba(127,220,196,0.25)' : 'rgba(127,220,196,0.9)', 2.5);
      if (f) calib.line([[0, f.b], [s.stock * 1.05, f.b + f.m * s.stock * 1.05]], 'rgba(127,220,196,0.95)', 2);
      calib.guide(c, A, 'rgba(255,200,87,0.7)');
      for (const p of st.data) calib.dot(p.C, p.A, 5, '#6eaaff', '#12202b');
    });
    calib.dot(c, Math.min(A, calib.o.ymax), 6, '#ffc857', '#fff');
    const left = c > s.stock * 0.6;
    calib.text(`A = ${fixed(A, 3)}`, calib.x(c) + (left ? -10 : 10), Math.max(calib.T + 34, calib.y(Math.min(A, calib.o.ymax)) - 8), '#ffffff', left ? 'right' : 'left', '13px "Segoe UI", sans-serif');
    calib.text(`At ${lam} nm, b = ${st.b.toFixed(2)} cm`, calib.L + 8, calib.T + 14, '#7fdcc4', 'left', '13px "Segoe UI", sans-serif');
  }

  function drawCalib() {
    if (exploring()) { drawBeer(); return; }
    const s = sol();
    const ys = st.data.map((p) => p.A);
    if (st.unkA != null) ys.push(st.unkA);
    const ymax = Math.max(1.2, Math.ceil(Math.max(0, ...ys) * 11) / 10);
    calib.set({ xmin: 0, xmax: s.stock * 1.05, xstep: null, ymax: Math.min(ymax, 3.2), ystep: ymax > 2 ? 0.5 : 0.2, xlabel: `Concentration (${s.unit})`, xfmt: null });
    const ctx = calib.begin();
    const f = regress();
    calib.clip(() => {
      if (f) calib.line([[0, f.b], [s.stock * 1.05, f.b + f.m * s.stock * 1.05]], 'rgba(127,220,196,0.85)', 1.5);
      if (st.unkA != null) {
        ctx.strokeStyle = '#6eaaff'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(calib.L, calib.y(st.unkA)); ctx.lineTo(calib.R, calib.y(st.unkA)); ctx.stroke();
        ctx.setLineDash([]);
        if (f) {
          const c = (st.unkA - f.b) / f.m;
          calib.guide(c, st.unkA, '#6eaaff');
          calib.dot(c, st.unkA, 5, '#6eaaff', '#fff');
        }
      }
    });
    for (const p of st.data) calib.dot(p.C, p.A, 4.5, '#ffc857', '#12202b');
    if (st.unkA != null) calib.text(`unknown: A = ${fixed(st.unkA, 3)}`, calib.R - 6, calib.y(st.unkA) - 6, '#6eaaff', 'right', '13px "Segoe UI", sans-serif');
    if (st.unkA != null && f) {
      const c = (st.unkA - f.b) / f.m;
      if (c >= 0 && c <= calib.o.xmax) {
        const label = st.revealed ? `c = ${fixed(c, s.dp)} ${s.unit}` : 'c = ?';
        calib.text(label, calib.x(c) + (c > s.stock * 0.7 ? -8 : 8), calib.B - 8, '#6eaaff', c > s.stock * 0.7 ? 'right' : 'left', '13px "Segoe UI", sans-serif');
      }
    }
    if (!st.data.length) calib.text('No standards recorded yet', (calib.L + calib.R) / 2, (calib.T + calib.B) / 2, '#c9d4dc', 'center', '13px "Segoe UI", sans-serif');
  }

  // ---------------------------------------------------------------- tutorial

  const TOUR_KEYS = { explore: 'apchem.spectroTour', challenge: 'apchem.spectroChallengeTour' };
  const tour = { i: -1, asked: {}, wasDone: false, timer: 0 };
  const EXPLORE_TOUR = [
    { target: 'spIntro', title: 'What this lab is for',
      text: 'A spectrophotometer shines light through a colored solution and measures how much of that light is absorbed. Here you can change anything and watch what happens.' },
    { target: 'spInstrument', title: 'Follow the light',
      text: 'White light is split into colors, and the slit lets just one color through. That light passes through the cuvette, and the detector measures how much comes out the other side.' },
    { target: 'spSolGroup', title: 'Pick a solution',
      text: 'Choose a colored solution. Each one absorbs different colors of light.' },
    { target: 'spSpectrumCard', also: 'spWaveGroup', title: 'Trace the spectrum',
      text: 'As the wavelength changes, the yellow line on the absorbance spectrum is drawn behind the dot. The highest point is λmax, where the solution absorbs most.',
      task: 'Press the scan button on the graph, or drag the slider across the whole range.', done: () => !st.scan && !!st.trace?.complete },
    { target: 'spConcGroup', also: 'spCalibCard', title: 'Change the concentration',
      text: 'Adding more solute raises the absorbance. The graph on the right shows that straight-line relationship.' },
    { target: 'spWidthGroup', also: 'spInstrument', title: 'Change the cuvette width',
      text: 'A wider cuvette gives light a longer path through the solution, so more light is absorbed.' },
    { target: 'spModes', title: 'Try the challenge',
      text: 'When you are ready, switch to Find the unknown to use Beer’s law on a sample with an unknown concentration.' },
  ];
  let TOUR = EXPLORE_TOUR;
  const CHALLENGE_TOUR = [
    { target: 'spIntro', title: 'What this lab is for',
      text: 'A spectrophotometer shines light through a colored solution. The more concentrated the solution, the more light it absorbs. You will use that to find the concentration of an unknown sample.' },
    { target: 'spSolGroup', title: 'Pick a solution',
      text: 'Choose which colored solution to study. You can leave the default for now.' },
    { target: 'spInstrument', title: 'Follow the light',
      text: 'White light is split into colors, and the slit lets just one color through. That light passes through the cuvette, and the detector measures how much comes out the other side.' },
    { target: 'spInBlank', title: 'Put in the blank',
      text: 'A cuvette is the small clear container that holds your sample. The blank is a cuvette of pure water.',
      task: 'Click the Blank cuvette.', done: () => st.holder?.kind === 'blank' || st.calibrated },
    { target: 'spCalibrate', also: () => (st.scan?.blank ? 'spSpectrumCard' : st.holder?.kind === 'blank' || st.calibrated ? null : 'spInBlank'), title: 'Calibrate',
      text: 'Calibrating scans the blank across every wavelength and sets pure water to zero absorbance. After this, the reading comes from the colored solute.',
      task: 'Press Calibrate.', done: () => st.calibrated },
    { target: 'spInStd', title: 'Put in a standard',
      text: 'A standard is a solution whose concentration you know.',
      task: 'Click the Standard cuvette.', done: () => st.holder?.kind === 'std' },
    { target: 'spSpectrumCard', also: 'spWaveGroup', title: 'Find λmax',
      text: 'Scan the standard across every wavelength. The highest point is λmax, where the solution absorbs most. After the scan, you can still move the slider yourself.',
      task: 'Press the scan button on the graph, or drag the slider across the whole range.', done: () => !st.scan && !!st.trace?.complete },
    { target: 'spStdGroup', also: () => (st.holder?.kind === 'std' ? 'spCalibCard' : 'spInStd'), title: 'Measure your standards',
      text: 'Pick a known concentration and record how much light it absorbs. Then pick a different concentration and record again. Keep the wavelength the same for every standard.',
      task: 'Record at least 4 standards, or press Record 5 for me.', done: () => progress().stds },
    { target: 'spCalibCard', title: 'Read the calibration curve',
      text: 'Each standard is a yellow point. The line through them shows how absorbance grows with concentration.' },
    { target: 'spInUnk', title: 'Measure the unknown',
      text: 'Now measure the sample whose concentration you do not know, at the same wavelength.',
      task: 'Click the Unknown cuvette.', done: () => st.unkA != null },
    { target: 'spUnkCard', also: 'spCalibCard', title: 'Calculate the concentration',
      text: 'The instrument only measures absorbance. Follow the numbered steps in this box to turn that absorbance into a concentration, then type your answer and press Check.' },
  ];

  function initTour() {
    $('spTourOpen').addEventListener('click', () => startTour());
    $('spTourStart').addEventListener('click', () => startTour());
    $('spTourSkip').addEventListener('click', () => { rememberTour(); $('spTourPrompt').classList.add('hidden'); });
    $('spTourClose').addEventListener('click', endTour);
    $('spTourBack').addEventListener('click', () => goTour(tour.i - 1));
    $('spTourNext').addEventListener('click', () => (tour.i >= TOUR.length - 1 ? endTour() : goTour(tour.i + 1)));
    const follow = () => { if (tour.i >= 0) placeTour(true); };
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || $('view-spectro').classList.contains('hidden')) return;
      if (!$('spTourPrompt').classList.contains('hidden')) { rememberTour(); $('spTourPrompt').classList.add('hidden'); }
      else if (tour.i >= 0) endTour();
    });
  }

  function rememberTour() { try { localStorage.setItem(TOUR_KEYS[st.mode], '1'); } catch { /* storage unavailable */ } }
  function tourSeen() { try { return !!localStorage.getItem(TOUR_KEYS[st.mode]); } catch { return false; } }

  function offerTour() {
    if ($('view-spectro').classList.contains('hidden') || tour.asked[st.mode] || tourSeen()) return;
    tour.asked[st.mode] = true;
    $('spTourPromptTitle').textContent = exploring()
      ? 'Do you know how to use this spectrophotometer?'
      : 'Do you know how to find the unknown?';
    $('spTourPromptText').textContent = exploring()
      ? 'A short guided tutorial can show you how the spectrophotometer works.'
      : 'A short guided tutorial can walk you through this challenge one step at a time.';
    $('spTourPrompt').classList.remove('hidden');
    $('spTourStart').focus();
  }

  function startTour() {
    rememberTour();
    TOUR = exploring() ? EXPLORE_TOUR : CHALLENGE_TOUR;
    $('spTourPrompt').classList.add('hidden');
    $('spTour').classList.remove('hidden');
    $('spDim').classList.remove('hidden');
    goTour(0);
  }

  function clearTourTarget() {
    clearTimeout(tour.timer);
    document.querySelectorAll('.tour-target').forEach((el) => el.classList.remove('tour-target'));
  }

  function endTour() {
    clearTourTarget();
    tour.i = -1;
    $('spTour').classList.add('hidden');
    $('spDim').classList.add('hidden');
  }

  function tourTargets() {
    const step = TOUR[tour.i];
    const also = typeof step.also === 'function' ? step.also() : step.also;
    return [step.target, also].filter(Boolean).map($);
  }

  function goTour(i) {
    if (i < 0 || i >= TOUR.length) return;
    const first = tour.i < 0;
    clearTourTarget();
    tour.i = i;
    const step = TOUR[i];
    const el = $(step.target);
    const targets = tourTargets();
    tour.placing = true;
    // Bring the main target on screen, or its partner when the main target sits in the sticky sidebar.
    const anchor = el.closest('.controls') && targets[1] ? targets[1] : el;
    anchor.scrollIntoView({ block: 'center' });
    if (anchor !== el) el.scrollIntoView({ block: 'nearest' });
    $('spTourCount').textContent = `Tutorial · ${i + 1} of ${TOUR.length}`;
    $('spTourTitle').textContent = step.title;
    $('spTourText').textContent = step.text;
    $('spTourBack').disabled = i === 0;
    $('spTourNext').textContent = i === TOUR.length - 1 ? 'Finish' : 'Next';
    tour.wasDone = !!step.done?.();
    refreshTour();
    tour.placing = false;
    placeTour(first);
  }

  function placeTour(instant) {
    if (tour.i < 0 || tour.placing) return;
    const targets = tourTargets();
    document.querySelectorAll('.tour-target').forEach((el) => { if (!targets.includes(el)) el.classList.remove('tour-target'); });
    targets.forEach((el) => el.classList.add('tour-target'));

    const pad = 6;
    const rects = targets.map((el) => {
      const r = el.getBoundingClientRect();
      return { l: r.left - pad, t: r.top - pad, r: r.right + pad, b: r.bottom + pad };
    });
    const svgRects = rects.map((r) => `<rect x="${r.l}" y="${r.t}" width="${r.r - r.l}" height="${r.b - r.t}" rx="12" />`).join('');
    $('spDimHoles').innerHTML = svgRects;
    $('spDimRings').innerHTML = svgRects;

    const box = $('spTour');
    const bw = box.offsetWidth, bh = box.offsetHeight;
    const vw = window.innerWidth, vh = window.innerHeight;
    const gap = 14, m = 10;
    const a = rects[0];
    const cx = (a.l + a.r) / 2, cy = (a.t + a.b) / 2;
    const fx = (x) => clamp(x, m, Math.max(m, vw - bw - m));
    const fy = (y) => clamp(y, m, Math.max(m, vh - bh - m));
    const options = [
      { side: 'below', x: fx(cx - bw / 2), y: a.b + gap },
      { side: 'above', x: fx(cx - bw / 2), y: a.t - gap - bh },
      { side: 'left', x: a.l - gap - bw, y: fy(cy - bh / 2) },
      { side: 'right', x: a.r + gap, y: fy(cy - bh / 2) },
    ];
    const overlap = (o) => rects.reduce((sum, r) => {
      const ox = Math.max(0, Math.min(o.x + bw, r.r) - Math.max(o.x, r.l));
      const oy = Math.max(0, Math.min(o.y + bh, r.b) - Math.max(o.y, r.t));
      return sum + ox * oy;
    }, 0);
    const fits = (o) => o.x >= m && o.y >= m && o.x + bw <= vw - m && o.y + bh <= vh - m;
    let pick = options.find((o) => fits(o) && overlap(o) === 0);
    if (!pick) {
      // Not enough room beside the target: sit inside its least crowded corner.
      const corners = [
        { x: fx(a.r - bw - 12), y: fy(a.b - bh - 12) },
        { x: fx(a.l + 12), y: fy(a.b - bh - 12) },
        { x: fx(a.r - bw - 12), y: fy(a.t + 12) },
        { x: fx(a.l + 12), y: fy(a.t + 12) },
      ].map((o) => ({ ...o, side: 'none' }));
      const all = [...options.map((o) => ({ side: 'none', x: fx(o.x), y: fy(o.y) })), ...corners];
      pick = all.reduce((best, o) => (overlap(o) < overlap(best) ? o : best));
    }
    box.classList.toggle('instant', !!instant);
    box.style.left = `${Math.round(pick.x)}px`;
    box.style.top = `${Math.round(pick.y)}px`;
    box.dataset.side = pick.side;
    const vertical = pick.side === 'below' || pick.side === 'above';
    const arrow = vertical ? clamp(cx - pick.x - 7, 14, bw - 28) : clamp(cy - pick.y - 7, 14, bh - 28);
    box.style.setProperty('--arrow', `${Math.round(arrow)}px`);
  }

  function refreshTour() {
    if (tour.i < 0) return;
    const step = TOUR[tour.i];
    const task = $('spTourTask');
    task.classList.toggle('hidden', !step.task);
    if (!step.task) { placeTour(true); return; }
    const ok = step.done();
    task.classList.toggle('ok', ok);
    task.textContent = ok ? '✓ Done.' : `Try it: ${step.task}`;
    placeTour(true);
    if (ok && !tour.wasDone) {
      tour.wasDone = true;
      const at = tour.i;
      clearTimeout(tour.timer);
      tour.timer = setTimeout(() => { if (tour.i === at) goTour(at + 1); }, 900);
    }
  }

  function frame(dt) {
    st.noiseT -= dt;
    if (st.noiseT <= 0) { st.noise = 0.0012 * gauss(); st.noiseT = 0.35; }
    if (st.swap) {
      st.swap.t += dt;
      if (st.swap.t >= (st.swap.old ? 0.85 : 0.45)) st.swap = null;
    }
    drawInstrument();
    drawSpectrum(dt);
    drawCalib();
  }

  function show() {
    update();
    offerTour();
  }

  function save() {
    const out = { ans: $('spAns').value, fb: $('spFeedback').innerHTML };
    for (const [k, m] of Object.entries(modes)) {
      const { scan, swap, noise, noiseT, trace, ...rest } = m;
      out[k] = { ...rest, lambda: scan ? scan.back : m.lambda };
      if (scan?.blank) { out[k].calibrated = true; out[k].baseline = true; }
      out[k].trace = trace ? { ...trace, seen: Array.from(trace.seen).join('') } : null;
    }
    return out;
  }

  function restore(d) {
    for (const k of Object.keys(modes)) {
      const s = d[k];
      if (!s || !SOLS[s.sol]) continue;
      const m = Object.assign(fresh(k), s, { mode: k, scan: null, swap: null, trace: null });
      if (s.trace && s.trace.seen?.length === NPTS) {
        const seen = Uint8Array.from(s.trace.seen, Number);
        m.trace = { ...s.trace, seen, count: seen.reduce((a, b) => a + b, 0) };
      }
      modes[k] = m;
    }
    $('spAns').value = d.ans || '';
    $('spFeedback').innerHTML = d.fb || '';
    st = modes[st.mode];
    syncControls();
    update();
  }

  return { init, frame, show, save, restore };
})();
