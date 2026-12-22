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
  }

  const st = {
    sol: 'blue1', lambda: 500, b: 1,
    calibrated: false, holder: null, Vstock: 4,
    data: [], unkC: 0, diluted: false, unkA: null, unkLambda: null,
    smudge: false, scan: null, scanPts: null, scanLabel: '',
    attempts: 0, solved: false, revealed: false, noise: 0, noiseT: 0,
  };

  // ---------------------------------------------------------------- optics

  const sol = () => SOLS[st.sol];
  const eps = (s, l) => s.eps * s.bands.reduce((sum, [c, w, a]) => sum + a * Math.exp(-0.5 * ((l - c) / w) ** 2), 0) / s.shapeMax;
  const lamp = (l) => 0.25 + 0.75 * Math.exp(-0.5 * ((l - 650) / 170) ** 2);

  function concOf(h) {
    if (!h) return 0;
    if (h.kind === 'std') return sol().stock * st.Vstock / 10;
    if (h.kind === 'unk') return st.unkC;
    return 0;
  }

  function sampleAbs(h, l, b = st.b) {
    if (!h || h.kind === 'blank') return 0;
    return eps(sol(), l) * b * concOf(h) * sol().toM;
  }

  function reading(h, l, noise = 0) {
    if (!h) return null;
    const Atot = sampleAbs(h, l) + A_CUV + (st.smudge && h.kind !== 'blank' ? SMUDGE : 0);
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

    $('spSolution').addEventListener('change', () => { st.sol = $('spSolution').value; resetSolution(); });
    const setL = (v) => { st.lambda = clamp(Math.round(v), LMIN, LMAX); $('spL').value = st.lambda; $('spLNum').value = st.lambda; update(); };
    $('spL').addEventListener('input', () => setL(+$('spL').value));
    $('spLNum').addEventListener('change', () => setL(+$('spLNum').value || 500));
    $('spLDown').addEventListener('click', () => setL(st.lambda - 1));
    $('spLUp').addEventListener('click', () => setL(st.lambda + 1));
    $('spPath').addEventListener('change', () => { st.b = +$('spPath').value; update(); });
    $('spInBlank').addEventListener('click', () => { st.holder = { kind: 'blank' }; update(); });
    $('spInStd').addEventListener('click', () => { st.holder = { kind: 'std' }; update(); });
    $('spInUnk').addEventListener('click', () => { st.holder = { kind: 'unk' }; update(); });
    $('spCalibrate').addEventListener('click', calibrate);
    $('spV').addEventListener('input', () => { st.Vstock = +$('spV').value; update(); });
    $('spRecord').addEventListener('click', record);
    $('spAuto').addEventListener('click', autoStandards);
    $('spClear').addEventListener('click', () => { st.data = []; update(); });
    $('spScan').addEventListener('click', startScan);
    $('spNewUnk').addEventListener('click', newUnknown);
    $('spDiluted').addEventListener('change', () => { st.diluted = $('spDiluted').checked; newUnknown(); });
    $('spSmudge').addEventListener('change', () => { st.smudge = $('spSmudge').checked; update(); });
    $('spCheck').addEventListener('click', check);
    $('spTable').addEventListener('click', (e) => {
      const i = e.target.dataset?.del;
      if (i != null) { st.data.splice(+i, 1); update(); }
    });

    resetSolution();
  }

  function resetSolution() {
    st.data = []; st.scanPts = null; st.scan = null; st.holder = null; st.calibrated = false;
    newUnknown();
  }

  function newUnknown() {
    const s = sol();
    st.unkC = +(s.stock * (0.15 + Math.random() * 0.75)).toFixed(s.dp);
    st.unkA = null; st.unkLambda = null;
    st.attempts = 0; st.solved = false; st.revealed = false;
    $('spAns').value = '';
    $('spFeedback').innerHTML = '';
    if (st.holder?.kind === 'unk') st.holder = null;
    update();
  }

  function calibrate() {
    if (st.holder?.kind !== 'blank') {
      $('spHolderNote').textContent = 'Calibrate with the blank (distilled water) in the holder, not a sample.';
      flashNote();
      return;
    }
    st.calibrated = true;
    update();
  }
  function flashNote() {
    const el = $('spHolderNote');
    el.style.color = '#b3261e';
    setTimeout(() => { el.style.color = ''; }, 1600);
  }

  function record() {
    if (st.holder?.kind !== 'std') {
      $('spHolderNote').textContent = 'Insert a standard first, then record its absorbance.';
      flashNote();
      return;
    }
    const A = reading(st.holder, st.lambda, 0.002 * gauss());
    st.data.push({ V: st.Vstock, C: concOf(st.holder), lambda: st.lambda, b: st.b, A });
    update();
  }

  function autoStandards() {
    for (const V of [2, 4, 6, 8, 10]) {
      st.Vstock = V;
      const h = { kind: 'std' };
      st.data.push({ V, C: concOf(h), lambda: st.lambda, b: st.b, A: reading(h, st.lambda, 0.002 * gauss()) });
    }
    st.Vstock = 4;
    $('spV').value = 4;
    st.holder = { kind: 'std' };
    update();
  }

  function startScan() {
    if (!st.holder) { $('spSpectrumNote').textContent = 'Put a cuvette in the holder first (a standard works best).'; return; }
    const h = { ...st.holder };
    const c = concOf(h);
    st.scanLabel = h.kind === 'blank' ? 'blank' : h.kind === 'unk' ? 'unknown' : `standard, ${fixed(c, sol().dp)} ${sol().unit}`;
    st.scan = { h, l: LMIN, pts: [] };
    st.scanPts = null;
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
    $('spSolutionNote').textContent = `Stock: ${C(s.stock)}. λmax ≈ ${s.lmax} nm. Path length and ε together set the slope of the calibration line.`;
    $('spStockNote').textContent = `Pipette stock (${C(s.stock)}) into a 10.00 mL volumetric flask and fill to the line with water.`;
    $('spVOut').textContent = `${st.Vstock.toFixed(2)} mL`;
    const cStd = s.stock * st.Vstock / 10;
    $('spDilution').innerHTML = `M₁V₁ = M₂V₂ → (${fixed(s.stock, s.dp)})(${st.Vstock.toFixed(2)} mL) = M₂(10.00 mL) → M₂ = <b>${C(cStd)}</b>`;
    $('spConcHead').textContent = `Conc. (${s.unit})`;
    $('spUnkUnit').textContent = `(${s.unit})`;

    const h = st.holder;
    $('spHolderNote').textContent = !h ? 'Holder is empty.'
      : h.kind === 'blank' ? (st.calibrated ? 'Blank inserted. Instrument is calibrated (reads A = 0).' : 'Blank inserted. Press Calibrate to zero the instrument.')
      : h.kind === 'std' ? `Standard inserted: ${C(cStd)}.`
      : 'Unknown inserted.';

    if (h?.kind === 'unk') { st.unkA = reading(h, st.lambda); st.unkLambda = st.lambda; }

    const dil = st.diluted ? ` Before measuring, ${DIL.take.toFixed(2)} mL of the sample was diluted to ${DIL.total.toFixed(2)} mL. Report the concentration of the original sample.` : '';
    $('spUnkInfo').innerHTML = (st.unkA == null ? `An unknown ${s.short} solution. Insert it to measure its absorbance.` : `Measured A = <b>${fixed(st.unkA, 3)}</b> at ${st.unkLambda} nm.`) + dil;

    const rows = st.data.map((p, i) => `<tr><td>${i + 1}</td><td>${p.V.toFixed(2)} mL</td><td>${fixed(p.C, s.dp)}</td><td>${p.lambda}</td><td>${fixed(p.A, 3)}</td><td><button class="del" data-del="${i}" title="Delete">✕</button></td></tr>`);
    $('spTable').innerHTML = rows.join('') || '<tr><td colspan="6" style="text-align:left;color:#5d6b76">No standards yet.</td></tr>';

    const f = regress();
    if (f) {
      const epsFit = f.m / (st.b * s.toM);
      const lam = [...new Set(st.data.map((p) => p.lambda))];
      $('spFit').innerHTML = `Best fit: <b>A = ${f.m.toPrecision(4)}c ${f.b >= 0 ? '+' : '−'} ${fixed(Math.abs(f.b), 4)}</b> (c in ${s.unit}), R² = ${f.r2.toFixed(4)}. ` +
        `Slope = εb, so ε ≈ ${sci(epsFit, 3)} M⁻¹ cm⁻¹ at ${lam.length === 1 ? `${lam[0]} nm` : 'mixed wavelengths'}.`;
    } else $('spFit').textContent = 'Record at least two standards to build the calibration curve.';

    const done = {
      blank: st.calibrated,
      lmax: eps(s, st.lambda) / s.eps >= 0.97,
      stds: st.data.length >= 4,
      unk: st.solved,
    };
    document.querySelectorAll('#spSteps li').forEach((li) => li.classList.toggle('done', !!done[li.dataset.step]));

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
    if (!st.calibrated) coach = h && h.kind !== 'blank' ? 'Not calibrated: this reading includes light lost to the cuvette, the water, and the lamp’s uneven brightness. Insert the blank and press Calibrate.' : 'Step 1: Insert the blank (a cuvette of distilled water) and press Calibrate. This sets A = 0 for everything except the solute.';
    else if (!done.lmax) coach = 'Step 2: Insert a standard and press Scan spectrum, or tune the wavelength until A is largest. At λmax the absorbance is most sensitive to concentration, and small wavelength errors matter least.';
    else if (!done.stds) coach = `Step 3: Set the pipette volume, insert the standard, and press Record A. Repeat for at least 4 standards (${st.data.length} so far).`;
    else if (!done.unk) coach = 'Step 4: Insert the unknown, read its absorbance, and solve your best-fit line for concentration: c = (A − intercept) ÷ slope.';
    else coach = 'Done! Try a new unknown, a different solution, or turn on the fingerprint error and predict its effect.';
    $('spCoach').innerHTML = [coach, ...warn.map((x) => `<span style="color:#b3261e">${x}</span>`)].join('<br>');
  }

  // ---------------------------------------------------------------- drawing

  function drawInstrument() {
    const { ctx, w, h } = Lab.fit($('spInstrument'));
    ctx.fillStyle = '#12202b';
    ctx.fillRect(0, 0, w, h);
    const s = sol();
    const cy = 92;
    const lx = 42, gx = w * 0.19, px = w * 0.33, cx = w * 0.5, dx = w * 0.66, ox = w * 0.71;
    const label = (t, x, y = 184, c = '#9fb0bc') => { ctx.fillStyle = c; ctx.font = '11px "Segoe UI", sans-serif'; ctx.textAlign = 'center'; ctx.fillText(t, x, y); };

    // lamp
    const glow = ctx.createRadialGradient(lx, cy, 2, lx, cy, 34);
    glow.addColorStop(0, 'rgba(255,250,220,1)'); glow.addColorStop(1, 'rgba(255,230,160,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(lx, cy, 34, 0, 6.283); ctx.fill();
    ctx.fillStyle = '#fff6d8'; ctx.beginPath(); ctx.arc(lx, cy, 11, 0, 6.283); ctx.fill();
    label('Light source', lx);
    label('(white light)', lx, 198);

    ctx.strokeStyle = 'rgba(255,255,240,0.8)'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(lx + 12, cy); ctx.lineTo(gx, cy); ctx.stroke();

    // fan of colors from grating to slit plate
    const k = 0.55;
    for (let l = 380; l <= 780; l += 3) {
      const y = cy + (l - st.lambda) * k;
      ctx.strokeStyle = rgba(wlRGB(l), 0.55);
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(gx, cy); ctx.lineTo(px, y); ctx.stroke();
    }
    ctx.save();
    ctx.translate(gx, cy);
    ctx.rotate(-0.25 + (st.lambda - 600) * 0.0015);
    ctx.fillStyle = '#7d8c97'; ctx.fillRect(-4, -24, 8, 48);
    ctx.strokeStyle = '#c9d3da'; ctx.lineWidth = 1;
    for (let i = -22; i <= 22; i += 3) { ctx.beginPath(); ctx.moveTo(-4, i); ctx.lineTo(4, i); ctx.stroke(); }
    ctx.restore();
    label('Diffraction grating', gx);
    label('(monochromator)', gx, 198);

    ctx.fillStyle = '#3a4a56';
    ctx.fillRect(px - 3, 10, 6, cy - 3 - 10);
    ctx.fillRect(px - 3, cy + 3, 6, 160 - cy);
    label('Slit', px);

    // selected beam
    const beam = wlRGB(st.lambda);
    const visible = st.lambda <= 780;
    ctx.lineWidth = 4;
    if (visible) { ctx.strokeStyle = rgba(beam, 1); ctx.shadowColor = rgba(beam, 0.9); ctx.shadowBlur = 10; }
    else { ctx.strokeStyle = 'rgba(160,160,160,0.6)'; ctx.setLineDash([5, 5]); }
    ctx.beginPath(); ctx.moveTo(px + 3, cy); ctx.lineTo(cx - 20, cy); ctx.stroke();
    ctx.shadowBlur = 0; ctx.setLineDash([]);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('I₀', (px + cx) / 2 - 10, cy - 10);
    ctx.font = '11px "Segoe UI", sans-serif'; ctx.fillStyle = '#c9d4dc';
    ctx.fillText(visible ? `${st.lambda} nm` : `${st.lambda} nm (infrared, invisible)`, (px + cx) / 2 - 10, cy + 20);

    // cuvette
    const hd = st.holder;
    const cwid = 22 + st.b * 18;
    const ctop = cy - 40, cbot = cy + 52;
    ctx.fillStyle = '#26343f';
    ctx.fillRect(cx - cwid / 2 - 8, cbot, cwid + 16, 10);
    if (hd) {
      let col = [225, 235, 245];
      if (hd.kind !== 'blank') col = solutionColor(s, concOf(hd));
      ctx.fillStyle = rgba(col, 0.95);
      ctx.fillRect(cx - cwid / 2, ctop + 14, cwid, cbot - ctop - 14);
      ctx.strokeStyle = 'rgba(235,245,255,0.85)'; ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - cwid / 2, ctop, cwid, cbot - ctop);
      if (st.smudge && hd.kind !== 'blank') {
        ctx.fillStyle = 'rgba(200,190,170,0.35)';
        for (const [ox2, oy] of [[-4, 8], [5, -6], [-2, 20]]) { ctx.beginPath(); ctx.ellipse(cx + ox2, cy + oy, 6, 8, 0.4, 0, 6.283); ctx.fill(); }
      }
    } else {
      ctx.strokeStyle = 'rgba(235,245,255,0.35)'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
      ctx.strokeRect(cx - cwid / 2, ctop, cwid, cbot - ctop);
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx - cwid / 2, cbot + 16); ctx.lineTo(cx + cwid / 2, cbot + 16); ctx.stroke();
    label(`b = ${st.b.toFixed(2)} cm`, cx, cbot + 28 > 172 ? 172 : cbot + 28, '#c9d4dc');
    const what = !hd ? 'Holder empty' : hd.kind === 'blank' ? 'Blank (water)' : hd.kind === 'unk' ? 'Unknown' : `Standard ${fixed(concOf(hd), s.dp)} ${s.unit}`;
    label(what, cx, 198, '#ffffff');

    // transmitted beam
    const A = reading(hd, st.lambda, hd ? st.noise : 0);
    const T = hd ? 10 ** -Math.max(0, sampleAbs(hd, st.lambda) + A_CUV + (st.smudge && hd.kind !== 'blank' ? SMUDGE : 0)) : 1;
    if (hd) {
      ctx.lineWidth = 1 + 3 * T;
      if (visible) { ctx.strokeStyle = rgba(beam, clamp(T, 0.04, 1)); ctx.shadowColor = rgba(beam, T); ctx.shadowBlur = 8 * T; }
      else { ctx.strokeStyle = `rgba(160,160,160,${0.6 * T})`; ctx.setLineDash([5, 5]); }
      ctx.beginPath(); ctx.moveTo(cx + cwid / 2, cy); ctx.lineTo(dx - 14, cy); ctx.stroke();
      ctx.shadowBlur = 0; ctx.setLineDash([]);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 12px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('I', (cx + cwid / 2 + dx) / 2, cy - 10);
    }

    // detector
    ctx.fillStyle = '#4a5a66';
    roundRect(ctx, dx - 14, cy - 24, 22, 48, 4); ctx.fill();
    ctx.fillStyle = '#1a242c'; ctx.fillRect(dx - 14, cy - 10, 5, 20);
    label('Detector', dx - 3);

    // display
    const dw = w - ox - 12;
    ctx.fillStyle = '#26343f';
    roundRect(ctx, ox, 14, dw, 160, 10); ctx.fill();
    ctx.fillStyle = '#0e1a12';
    roundRect(ctx, ox + 10, 24, dw - 20, 102, 6); ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7fbf88'; ctx.font = '11px "Segoe UI", sans-serif';
    ctx.fillText('Absorbance', ox + 20, 42);
    ctx.fillText('% Transmittance', ox + 20, 98);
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
    ctx.fillText(st.calibrated ? '● Calibrated' : '● Not calibrated', ox + 12, 144);
    ctx.fillStyle = '#c9d4dc';
    ctx.fillText(`λ = ${st.lambda} nm`, ox + 12, 162);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#9fb0bc';
    ctx.fillText('A = −log T', ox + dw - 12, 144);
    ctx.fillText('T = I / I₀', ox + dw - 12, 162);
  }

  function drawSpectrum(dt) {
    const s = sol();
    if (st.scan) {
      const sc = st.scan;
      const end = Math.min(LMAX, sc.l + 320 * dt);
      for (let l = sc.l; l <= end; l += 1) sc.pts.push([l, reading(sc.h, l, 0.0015 * gauss())]);
      sc.l = end + 1;
      if (sc.l > LMAX) { st.scanPts = sc.pts; st.scan = null; }
    }
    const pts = st.scan ? st.scan.pts : st.scanPts;
    let ymax = 1.2;
    if (pts) ymax = Math.max(ymax, Math.ceil(Math.max(...pts.map((p) => p[1])) * 11) / 10);
    spec.set({ ymax: Math.min(ymax, 3.2), ystep: ymax > 2 ? 0.5 : 0.2 });
    const ctx = spec.begin();
    for (let l = LMIN; l < LMAX; l += 2) {
      ctx.fillStyle = l <= 780 ? rgba(wlRGB(l)) : '#2a1414';
      ctx.fillRect(spec.x(l), spec.B + 1, spec.x(l + 2) - spec.x(l) + 0.5, 5);
    }
    const lc = st.lambda <= 780 ? rgba(wlRGB(st.lambda)) : '#aaa';
    ctx.strokeStyle = lc; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(spec.x(st.lambda), spec.T); ctx.lineTo(spec.x(st.lambda), spec.B); ctx.stroke();
    spec.clip(() => { if (pts) spec.line(pts, '#ffc857', 2); });
    if (st.scanPts) {
      let best = st.scanPts[0];
      for (const p of st.scanPts) if (p[1] > best[1]) best = p;
      spec.dot(best[0], best[1], 4, '#ff7aa8');
      spec.text(`λmax ≈ ${Math.round(best[0])} nm`, spec.x(best[0]) + (best[0] > 700 ? -8 : 8), spec.y(best[1]) - 4, '#ff7aa8', best[0] > 700 ? 'right' : 'left');
      spec.text(`Scan: ${st.scanLabel}`, spec.R - 6, spec.T + 12, '#c9d4dc', 'right');
      $('spSpectrumNote').textContent = st.calibrated
        ? `The solution absorbs most strongly near ${Math.round(best[0])} nm. It looks like the colors it does not absorb (the complementary color).`
        : 'This scan was made without calibrating, so the lamp’s uneven brightness distorts the spectrum. Calibrate with the blank and scan again.';
    }
    const A = reading(st.holder, st.lambda, st.holder ? st.noise : 0);
    if (A != null && A < spec.o.ymax) spec.dot(st.lambda, A, 5, lc, '#fff');
  }

  function drawCalib() {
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
        if (f && st.revealed) {
          const c = (st.unkA - f.b) / f.m;
          calib.guide(c, st.unkA, '#6eaaff');
          calib.dot(c, st.unkA, 5, '#6eaaff', '#fff');
        }
      }
    });
    for (const p of st.data) calib.dot(p.C, p.A, 4.5, '#ffc857', '#12202b');
    if (st.unkA != null) calib.text(`unknown: A = ${fixed(st.unkA, 3)}`, calib.R - 6, calib.y(st.unkA) - 6, '#6eaaff', 'right');
    if (!st.data.length) calib.text('No standards recorded yet', (calib.L + calib.R) / 2, (calib.T + calib.B) / 2, '#9fb0bc', 'center');
  }

  function frame(dt) {
    st.noiseT -= dt;
    if (st.noiseT <= 0) { st.noise = 0.0012 * gauss(); st.noiseT = 0.35; }
    drawInstrument();
    drawSpectrum(dt);
    drawCalib();
  }

  function show() { update(); }

  return { init, frame, show };
})();
