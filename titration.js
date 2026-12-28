'use strict';

const Titration = (() => {
  const { $, clamp, lerp, fit, fixed, sci, parseNum, readouts, Plot, rgba, roundRect } = Lab;
  const Kw = 1.0e-14;
  const N_UNITS = 30;

  const ANALYTES = {
    hcl: { label: 'HCl — strong acid', formula: 'HCl', kind: 'sa' },
    hf: { label: 'HF — weak acid, Ka = 7.2 × 10⁻⁴', formula: 'HF', conj: 'F⁻', kind: 'wa', Ka: 7.2e-4 },
    acetic: { label: 'CH₃COOH — weak acid, Ka = 1.8 × 10⁻⁵', formula: 'CH₃COOH', conj: 'CH₃COO⁻', kind: 'wa', Ka: 1.8e-5 },
    hocl: { label: 'HOCl — weak acid, Ka = 3.0 × 10⁻⁸', formula: 'HOCl', conj: 'OCl⁻', kind: 'wa', Ka: 3.0e-8 },
    mystery: { label: 'HA — unknown weak acid (find Ka)', formula: 'HA', conj: 'A⁻', kind: 'wa', Ka: null, mystery: true },
    naoh: { label: 'NaOH — strong base', formula: 'NaOH', kind: 'sb' },
    nh3: { label: 'NH₃ — weak base, Kb = 1.8 × 10⁻⁵', formula: 'NH₃', conj: 'NH₄⁺', kind: 'wb', Kb: 1.8e-5 },
    ch3nh2: { label: 'CH₃NH₂ — weak base, Kb = 4.4 × 10⁻⁴', formula: 'CH₃NH₂', conj: 'CH₃NH₃⁺', kind: 'wb', Kb: 4.4e-4 },
  };

  const INDICATORS = {
    none: null,
    phenolphthalein: { name: 'Phenolphthalein', lo: 8.2, hi: 10.0, acid: [255, 255, 255, 0], base: [236, 62, 150, 0.85], acidName: 'colorless', baseName: 'pink' },
    bromothymol: { name: 'Bromothymol blue', lo: 6.0, hi: 7.6, acid: [232, 200, 45, 0.8], base: [40, 95, 205, 0.85], acidName: 'yellow', baseName: 'blue' },
    methylred: { name: 'Methyl red', lo: 4.4, hi: 6.2, acid: [222, 45, 55, 0.85], base: [238, 200, 45, 0.8], acidName: 'red', baseName: 'yellow' },
  };

  const BUFFERS = {
    acetic: { kind: 'wa', acid: 'CH₃COOH', base: 'CH₃COO⁻', salt: 'NaCH₃COO', Ka: 1.8e-5 },
    hf: { kind: 'wa', acid: 'HF', base: 'F⁻', salt: 'NaF', Ka: 7.2e-4 },
    nh3: { kind: 'wb', acid: 'NH₄⁺', base: 'NH₃', salt: 'NH₄Cl', Ka: Kw / 1.8e-5 },
  };

  const PT = {
    HA: { r: 12, fill: '#3fa7d6', text: 'HA', h: true },
    A: { r: 12, fill: '#f2a541', text: 'A⁻' },
    B: { r: 12, fill: '#9b7be0', text: 'B' },
    BH: { r: 12, fill: '#e07ba8', text: 'BH⁺', h: true },
    H3O: { r: 8, fill: '#ff5a5a', text: '+' },
    OH: { r: 8, fill: '#5a8cff', text: '−' },
    Na: { r: 5.5, fill: '#9aa6b2', text: '' },
    Cl: { r: 5.5, fill: '#7cc47f', text: '' },
  };

  const st = {
    mode: 'titration',
    analyte: 'acetic', Ca: 0.100, Va: 25, Ct: 0.100, indicator: 'phenolphthalein',
    unknownConc: false, hiddenCa: 0.1, hiddenKa: 1e-5, attempts: 0,
    Vt: 0, nT: 0, pending: 0, flowing: false, flowRate: 1.0, mixedTitrant: false, runCt: null,
    data: [], showTheory: false, spectators: false,
    drops: [], fall: [], dripClock: 0, flash: null, stir: 0, hoverX: null,
    clock: 0, tape: [{ t: 0, Vt: 0, nT: 0, flowing: false }], replay: null, timelineDrag: false,
    zoom: 0, zoomTo: 0,
    buffer: 'acetic', bHA: 0.10, bA: 0.10, bV: 100, addC: 1.00,
    acidmL: 0, basemL: 0, acidMmol: 0, baseMmol: 0, bData: [], showWater: true, bDrops: [], lastAdd: null,
  };

  // ---------------------------------------------------------------- chemistry

  // Solves the charge balance for [H3O+]. weak: [{ C, Ka, base }]; base=false is HA/A⁻, base=true is BH⁺/B.
  function solveH(cat, an, weak) {
    let lo = -16, hi = 1;
    for (let i = 0; i < 70; i++) {
      const mid = (lo + hi) / 2;
      const h = 10 ** mid;
      let f = h + cat - Kw / h - an;
      for (const w of weak) f += w.base ? w.C * h / (h + w.Ka) : -w.C * w.Ka / (w.Ka + h);
      if (f > 0) hi = mid; else lo = mid;
    }
    return 10 ** ((lo + hi) / 2);
  }

  function analyte() {
    const a = ANALYTES[st.analyte];
    let Ka = null;
    if (a.kind === 'wa') Ka = a.mystery ? st.hiddenKa : a.Ka;
    if (a.kind === 'wb') Ka = Kw / a.Kb;
    return { ...a, KaEff: Ka, isAcid: a.kind === 'sa' || a.kind === 'wa', weak: a.kind === 'wa' || a.kind === 'wb' };
  }
  const caEff = () => (st.unknownConc ? st.hiddenCa : st.Ca);
  const veq = () => caEff() * st.Va / st.Ct;
  const live = () => titr(st.Vt, st.nT);
  const tapeEnd = () => (st.tape.length ? st.tape[st.tape.length - 1].t : 0);

  function tapeAt(t) {
    const tape = st.tape;
    if (!tape.length) return { Vt: st.Vt, nT: st.nT, flowing: false };
    if (t <= tape[0].t) return tape[0];
    for (let i = 1; i < tape.length; i++) {
      if (tape[i].t >= t) {
        const a = tape[i - 1], b = tape[i];
        const u = (t - a.t) / Math.max(1e-6, b.t - a.t);
        return { Vt: lerp(a.Vt, b.Vt, u), nT: lerp(a.nT, b.nT, u), flowing: u < 1 ? a.flowing : b.flowing };
      }
    }
    return tape[tape.length - 1];
  }

  function shown() {
    if (st.mode !== 'titration' || !st.replay) return { Vt: st.Vt, nT: st.nT, flowing: st.flowing || st.pending > 0 };
    return tapeAt(st.replay.t);
  }

  function view() {
    const v = shown();
    return { ...titr(v.Vt, v.nT), Vt: v.Vt, nT: v.nT, flowing: v.flowing };
  }
  const practice = () => st.unknownConc || ANALYTES[st.analyte].mystery;

  function titr(Vt, molesT) {
    const a = analyte();
    const Va = st.Va / 1000, V = Vt / 1000, Vtot = Va + V;
    const nA = caEff() * Va, nT = molesT == null ? st.Ct * V : molesT;
    let cat = 0, an = 0, weak = [];
    if (a.kind === 'sa') { an = nA / Vtot; cat = nT / Vtot; }
    if (a.kind === 'wa') { weak = [{ C: nA / Vtot, Ka: a.KaEff, base: false }]; cat = nT / Vtot; }
    if (a.kind === 'sb') { cat = nA / Vtot; an = nT / Vtot; }
    if (a.kind === 'wb') { weak = [{ C: nA / Vtot, Ka: a.KaEff, base: true }]; an = nT / Vtot; }
    const h = solveH(cat, an, weak);
    let frac = null;
    if (a.kind === 'wa') frac = a.KaEff / (a.KaEff + h);
    if (a.kind === 'wb') frac = h / (h + a.KaEff);
    return { h, pH: -Math.log10(h), Vtot, nA, nT, a, frac };
  }

  function buf(acidMmol = st.acidMmol, baseMmol = st.baseMmol, acidVol = st.acidmL, baseVol = st.basemL) {
    const b = BUFFERS[st.buffer];
    const V = (st.bV + acidVol + baseVol) / 1000;
    const nHCl = acidMmol / 1000, nNaOH = baseMmol / 1000;
    const nAcid0 = st.bHA * st.bV / 1000, nBase0 = st.bA * st.bV / 1000;
    const C = (nAcid0 + nBase0) / V;
    let h;
    if (b.kind === 'wa') h = solveH((nBase0 + nNaOH) / V, nHCl / V, [{ C, Ka: b.Ka, base: false }]);
    else h = solveH(nNaOH / V, (nAcid0 + nHCl) / V, [{ C, Ka: b.Ka, base: true }]);
    const fBase = b.Ka / (b.Ka + h);
    const hw = solveH(nNaOH / V, nHCl / V, []);
    return { b, V, h, pH: -Math.log10(h), pHw: -Math.log10(hw), hw, nTot: C * V, nBase: C * V * fBase, nAcid: C * V * (1 - fBase), nHCl, nNaOH, nAcid0, nBase0 };
  }

  // ---------------------------------------------------------------- particles

  const shuffle = (arr) => { for (let i = arr.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };

  class ParticleView {
    constructor(canvas) { this.canvas = canvas; this.ps = []; this.fx = []; this.w = 360; this.h = 300; }
    reset() { this.ps = []; this.fx = []; }
    alive(type) { return this.ps.filter((p) => p.type === type && !p.dying); }
    spawn(type) {
      const r = PT[type].r;
      this.ps.push({
        type, a: 0, dying: false, rot: Math.random() * 6.28,
        x: r + Math.random() * (this.w - 2 * r), y: r + Math.random() * (this.h - 2 * r),
        vx: (Math.random() - 0.5) * 40, vy: (Math.random() - 0.5) * 40,
      });
    }
    convert(from, to, k, note) {
      const c = shuffle(this.alive(from));
      for (let i = 0; i < k && i < c.length; i++) {
        c[i].type = to;
        this.fx.push({ x: c[i].x, y: c[i].y, t: 0, note });
      }
    }
    sync(target, pairs) {
      for (const [a, b, nf, nb] of pairs) {
        const da = (target[a] || 0) - this.alive(a).length;
        const db = (target[b] || 0) - this.alive(b).length;
        if (da < 0 && db > 0) this.convert(a, b, Math.min(-da, db), nf);
        else if (da > 0 && db < 0) this.convert(b, a, Math.min(da, -db), nb);
      }
      for (const type of Object.keys(PT)) {
        const want = target[type] || 0;
        const al = this.alive(type);
        for (let i = al.length; i < want; i++) this.spawn(type);
        if (al.length > want) {
          shuffle(al).slice(0, al.length - want).forEach((p) => {
            p.dying = true;
            if (type === 'H3O' || type === 'OH') this.fx.push({ x: p.x, y: p.y, t: 0, note: 'H₂O' });
          });
        }
      }
    }
    frame(dt) {
      const { ctx, w, h } = fit(this.canvas);
      this.w = w; this.h = h;
      ctx.fillStyle = '#12202b';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(80,140,190,0.06)';
      ctx.fillRect(0, 0, w, h);

      for (const p of this.ps) {
        const r = PT[p.type].r;
        p.vx += (Math.random() - 0.5) * 160 * dt;
        p.vy += (Math.random() - 0.5) * 160 * dt;
        const sp = Math.hypot(p.vx, p.vy), max = r > 10 ? 26 : 40;
        if (sp > max) { p.vx *= max / sp; p.vy *= max / sp; }
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.x < r) { p.x = r; p.vx = Math.abs(p.vx); }
        if (p.x > w - r) { p.x = w - r; p.vx = -Math.abs(p.vx); }
        if (p.y < r) { p.y = r; p.vy = Math.abs(p.vy); }
        if (p.y > h - r) { p.y = h - r; p.vy = -Math.abs(p.vy); }
        p.rot += dt * 0.8;
        p.a = p.dying ? p.a - dt * 2.5 : Math.min(1, p.a + dt * 2.5);
      }
      this.ps = this.ps.filter((p) => !(p.dying && p.a <= 0));

      const order = ['Na', 'Cl', 'OH', 'H3O', 'HA', 'A', 'B', 'BH'];
      for (const type of order) {
        const t = PT[type];
        for (const p of this.ps) {
          if (p.type !== type) continue;
          ctx.globalAlpha = clamp(p.a, 0, 1);
          if (t.h) {
            const hx = p.x + Math.cos(p.rot) * (t.r + 2), hy = p.y + Math.sin(p.rot) * (t.r + 2);
            ctx.beginPath(); ctx.arc(hx, hy, 5, 0, 6.283); ctx.fillStyle = '#f4f4f4'; ctx.fill();
          }
          ctx.beginPath(); ctx.arc(p.x, p.y, t.r, 0, 6.283); ctx.fillStyle = t.fill; ctx.fill();
          if (t.text) {
            ctx.fillStyle = '#10202c';
            ctx.font = `bold ${t.r > 10 ? 10 : 11}px "Segoe UI", sans-serif`;
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(t.text, p.x, p.y + 0.5);
          }
        }
      }
      ctx.globalAlpha = 1;
      ctx.textBaseline = 'alphabetic';

      for (const f of this.fx) {
        f.t += dt;
        const k = f.t / 0.9;
        ctx.strokeStyle = `rgba(255,255,255,${0.8 * (1 - k)})`;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(f.x, f.y, 10 + 16 * k, 0, 6.283); ctx.stroke();
        if (f.note) {
          ctx.fillStyle = `rgba(255,255,255,${0.9 * (1 - k)})`;
          ctx.font = '11px "Segoe UI", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(f.note, f.x, f.y - 18 - 10 * k);
        }
      }
      this.fx = this.fx.filter((f) => f.t < 0.9);
    }
  }

  // ---------------------------------------------------------------- colors

  const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const WATER = [200, 225, 245, 0.42];

  function indicatorColor(pH) {
    const ind = INDICATORS[st.indicator];
    if (!ind) return WATER;
    const f = smooth((pH - ind.lo) / (ind.hi - ind.lo));
    const c = ind.acid.map((v, i) => lerp(v, ind.base[i], f));
    return [lerp(WATER[0], c[0], c[3]), lerp(WATER[1], c[1], c[3]), lerp(WATER[2], c[2], c[3]), lerp(WATER[3], 0.85, c[3])];
  }

  const UNIVERSAL = [[0, [190, 20, 35]], [3, [232, 70, 40]], [4, [245, 130, 40]], [5, [245, 190, 50]], [6, [215, 220, 60]], [7, [80, 175, 80]], [8, [40, 150, 150]], [9, [45, 95, 195]], [10, [90, 60, 175]], [12, [115, 40, 145]], [14, [85, 25, 105]]];
  function universal(pH) {
    pH = clamp(pH, 0, 14);
    for (let i = 1; i < UNIVERSAL.length; i++) {
      const [p1, c1] = UNIVERSAL[i];
      const [p0, c0] = UNIVERSAL[i - 1];
      if (pH <= p1) { const t = (pH - p0) / (p1 - p0); return c0.map((v, j) => lerp(v, c1[j], t)); }
    }
    return UNIVERSAL[UNIVERSAL.length - 1][1];
  }

  // ---------------------------------------------------------------- DOM refs and state

  let pv, pvB, chart, bchart;
  let theory = null;

  function init() {
    pv = new ParticleView($('tiParticles'));
    pvB = new ParticleView($('tiBuretteParticles'));
    chart = new Plot($('tiChart'), { ymin: 0, ymax: 14, ystep: 2, xlabel: 'Volume of titrant added (mL)', ylabel: 'pH' });
    bchart = new Plot($('tiChart'), { ymin: 0, ymax: 14, ystep: 2, xlabel: '', ylabel: 'pH' });

    const sel = $('tiAnalyte');
    sel.innerHTML = `<optgroup label="Acids (titrated with NaOH)">${['hcl', 'hf', 'acetic', 'hocl', 'mystery'].map(opt).join('')}</optgroup>` +
      `<optgroup label="Bases (titrated with HCl)">${['naoh', 'nh3', 'ch3nh2'].map(opt).join('')}</optgroup>`;
    sel.value = st.analyte;
    function opt(k) { return `<option value="${k}">${ANALYTES[k].label}</option>`; }

    document.querySelectorAll('[data-timode]').forEach((b) => b.addEventListener('click', () => {
      st.mode = b.dataset.timode;
      document.querySelectorAll('[data-timode]').forEach((x) => x.classList.toggle('active', x === b));
      $('tiTitrationControls').classList.toggle('hidden', st.mode !== 'titration');
      $('tiBufferControls').classList.toggle('hidden', st.mode !== 'buffer');
      $('tiTheoryWrap').classList.toggle('hidden', st.mode !== 'titration' || practice());
      pv.reset();
      pvB.reset();
      updateParticleLayout();
      $('tiReplay').classList.toggle('hidden', st.mode !== 'titration');
      $('buCustomAdd').classList.toggle('hidden', st.mode !== 'buffer');
      $('tiZoom').classList.toggle('hidden', st.mode !== 'titration');
      if (st.mode === 'buffer') resetBuffer(); else resetRun();
    }));

    sel.addEventListener('change', () => {
      st.analyte = sel.value;
      if (ANALYTES[st.analyte].mystery) newUnknown(false);
      if (!analyte().isAcid && st.indicator === 'phenolphthalein') { /* keep student's choice */ }
      configure();
    });
    $('tiCa').addEventListener('input', () => { st.Ca = +$('tiCa').value; configure(); });
    $('tiVa').addEventListener('change', () => { st.Va = +$('tiVa').value; configure(); });
    $('tiCt').addEventListener('input', changeTitrant);
    $('tiUnknown').addEventListener('change', () => { st.unknownConc = $('tiUnknown').checked; if (st.unknownConc) newUnknown(false); configure(); });
    $('tiIndicator').addEventListener('change', () => { st.indicator = $('tiIndicator').value; updateText(); });
    $('tiSpectators').addEventListener('change', () => { st.spectators = $('tiSpectators').checked; });
    $('tiTheory').addEventListener('change', () => { st.showTheory = $('tiTheory').checked; });
    $('tiFlow').addEventListener('change', applyFlow);
    $('tiFlowOther').addEventListener('input', applyFlow);
    $('tiReset').addEventListener('click', resetRun);
    $('tiStopcock').addEventListener('click', () => {
      goLive();
      if (st.Vt < 50) st.flowing = !st.flowing;
      updateStopcock();
    });
    document.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => { goLive(); add(+b.dataset.add); }));
    $('tiPlay').addEventListener('click', togglePlay);
    $('tiLive').addEventListener('click', goLive);
    $('tiZoom').addEventListener('click', toggleZoom);
    $('tiTimeline').addEventListener('pointerdown', () => { st.timelineDrag = true; });
    $('tiTimeline').addEventListener('pointerup', () => { st.timelineDrag = false; });
    $('tiTimeline').addEventListener('input', scrubTimeline);
    $('tiCheck').addEventListener('click', checkAnswers);
    $('tiNewUnknown').addEventListener('click', () => newUnknown(true));

    $('buSystem').addEventListener('change', () => { st.buffer = $('buSystem').value; resetBuffer(); });
    $('buHA').addEventListener('input', () => { st.bHA = +$('buHA').value; resetBuffer(); });
    $('buA').addEventListener('input', () => { st.bA = +$('buA').value; resetBuffer(); });
    $('buAddC').addEventListener('input', () => {
      st.addC = +$('buAddC').value;
      $('buAddCOut').textContent = `${st.addC.toFixed(2)} M`;
      updateText();
    });
    $('buWater').addEventListener('change', () => { st.showWater = $('buWater').checked; updateParticleLayout(); });
    $('buReset').addEventListener('click', resetBuffer);
    document.querySelectorAll('[data-bu]').forEach((b) => b.addEventListener('click', () => addBuffer(b.dataset.bu, +b.dataset.ml)));
    $('buAddAcid').addEventListener('click', () => addCustomBuffer('acid', 'buAmount'));
    $('buAddBase').addEventListener('click', () => addCustomBuffer('base', 'buAmount'));
    $('buAddAcidSide').addEventListener('click', () => addCustomBuffer('acid', 'buAmountSide'));
    $('buAddBaseSide').addEventListener('click', () => addCustomBuffer('base', 'buAmountSide'));
    $('buAmount').addEventListener('input', () => { $('buAmountSide').value = $('buAmount').value; });
    $('buAmountSide').addEventListener('input', () => { $('buAmount').value = $('buAmountSide').value; });

    const cv = $('tiChart');
    cv.addEventListener('mousemove', (e) => { const r = cv.getBoundingClientRect(); st.hoverX = e.clientX - r.left; });
    cv.addEventListener('mouseleave', () => { st.hoverX = null; });

    configure();
  }

  function newUnknown(reset) {
    st.hiddenCa = Math.round((0.06 + Math.random() * 0.12) * 1000) / 1000;
    st.hiddenKa = 10 ** -(3.6 + Math.random() * 3.0);
    st.hiddenKa = Number(st.hiddenKa.toPrecision(2));
    st.attempts = 0;
    $('tiFeedback').innerHTML = '';
    ['tiAnsVeq', 'tiAnsCa', 'tiAnsKa'].forEach((id) => { $(id).value = ''; });
    if (reset) configure();
  }

  function configure() {
    const a = analyte();
    $('tiCaOut').textContent = `${st.Ca.toFixed(3)} M`;
    $('tiCtOut').textContent = `${st.Ct.toFixed(3)} M`;
    $('tiTitrantName').textContent = a.isAcid ? 'NaOH' : 'HCl';
    $('tiCaWrap').classList.toggle('hidden', st.unknownConc);
    $('tiPractice').classList.toggle('hidden', !practice());
    $('tiAnsKaWrap').classList.toggle('hidden', !a.mystery);
    $('tiAnsCa').closest('label').classList.toggle('hidden', !st.unknownConc);
    $('tiTheoryWrap').classList.toggle('hidden', practice());
    if (practice()) { st.showTheory = false; $('tiTheory').checked = false; }
    resetRun();
  }

  function resetRun() {
    st.Vt = 0; st.nT = 0; st.pending = 0; st.flowing = false; st.mixedTitrant = false; st.runCt = null;
    st.drops = []; st.fall = []; st.dripClock = 0; st.flash = null;
    st.clock = 0; st.tape = [{ t: 0, Vt: 0, nT: 0, flowing: false }]; st.replay = null;
    st.zoom = 0; st.zoomTo = 0;
    st.data = [[0, titr(0, 0).pH]];
    theory = null;
    pv.reset();
    $('tiCtWarn').classList.add('hidden');
    updateStopcock();
    updateText();
    updateReplayUi();
  }

  function pushTape() {
    const last = st.tape[st.tape.length - 1];
    const flowing = st.flowing || st.pending > 0;
    if (last && Math.abs(last.Vt - st.Vt) < 1e-6 && st.clock - last.t < 0.05 && last.flowing === flowing) return;
    st.tape.push({ t: st.clock, Vt: st.Vt, nT: st.nT, flowing });
  }

  function goLive() {
    if (!st.replay) return;
    st.replay = null;
    updateText();
    updateReplayUi();
  }

  function togglePlay() {
    if (st.flowing || st.pending > 0 || st.drops.length) {
      st.flowing = false;
      st.pending = 0;
      st.drops = [];
      updateStopcock();
      updateReplayUi();
      return;
    }
    if (tapeEnd() <= 0) return;
    if (!st.replay) st.replay = { t: 0, playing: true };
    else if (st.replay.playing) st.replay.playing = false;
    else {
      if (st.replay.t >= tapeEnd() - 1e-4) st.replay.t = 0;
      st.replay.playing = true;
    }
    updateText();
    updateReplayUi();
  }

  function scrubTimeline() {
    if (tapeEnd() <= 0) return;
    if (st.flowing) { st.flowing = false; updateStopcock(); }
    st.pending = 0;
    st.drops = [];
    const t = (+$('tiTimeline').value / 1000) * tapeEnd();
    st.replay = { t, playing: false };
    updateText();
    updateReplayUi();
  }

  function toggleZoom() {
    st.zoomTo = st.zoomTo > 0.5 ? 0 : 1;
    $('tiZoom').setAttribute('aria-pressed', st.zoomTo ? 'true' : 'false');
    $('tiZoom').textContent = st.zoomTo > 0.5 ? '⌕−' : '⌕+';
    $('tiZoom').title = st.zoomTo > 0.5 ? 'Zoom out' : 'Zoom in on the burette';
  }

  function updateReplayUi() {
    const ready = tapeEnd() > 0 && st.tape.length > 1;
    $('tiPlay').disabled = !ready && !st.flowing && st.pending <= 0;
    $('tiTimeline').disabled = !ready;
    $('tiLive').disabled = !st.replay;
    if (!st.timelineDrag) {
      const end = tapeEnd();
      const t = st.replay ? st.replay.t : end;
      $('tiTimeline').value = end > 0 ? String(Math.round((1000 * t) / end)) : '1000';
    }
    const playing = (st.replay && st.replay.playing) || st.flowing || st.pending > 0;
    $('tiPlay').textContent = playing ? 'Pause' : 'Play';
    if (!ready) $('tiReplayNote').textContent = 'Add titrant, then stop and play the titration back.';
    else if (st.replay) $('tiReplayNote').textContent = `Replay ${st.replay.t.toFixed(1)} s · ${fixed(shown().Vt, 2)} mL`;
    else $('tiReplayNote').textContent = 'Stopped. Play or drag to watch the titration again.';
  }

  function uniformTitrant() {
    if (st.mixedTitrant) return false;
    if (st.Vt <= 1e-9 || st.runCt == null) return true;
    return Math.abs(st.Ct - st.runCt) < 1e-9;
  }

  function changeTitrant() {
    const next = +$('tiCt').value;
    if (next === st.Ct) return;
    st.Ct = next;
    $('tiCtOut').textContent = `${st.Ct.toFixed(3)} M`;
    theory = null;
    const started = st.Vt > 1e-9 || st.pending > 0 || st.drops.length > 0;
    if (started && !uniformTitrant()) {
      $('tiCtWarn').textContent = st.mixedTitrant
        ? 'This titration already used more than one burette concentration, so putting the slider back does not make it a single-concentration run. The titration was not reset.'
        : 'Burette concentration changed. This titration was not reset. Titrant already in the flask stays as it was; anything added from now on uses the new concentration.';
      $('tiCtWarn').classList.remove('hidden');
    } else {
      $('tiCtWarn').classList.add('hidden');
    }
    updateText();
  }

  function addVolume(dv) {
    dv = Math.min(dv, 50 - st.Vt);
    if (dv <= 1e-12) return;
    if (st.Vt <= 1e-12 || st.runCt == null) st.runCt = st.Ct;
    else if (Math.abs(st.Ct - st.runCt) > 1e-9) st.mixedTitrant = true;
    st.Vt += dv;
    st.nT += st.Ct * dv / 1000;
    record();
  }

  function applyFlow() {
    const choice = $('tiFlow').value;
    const other = choice === 'other';
    $('tiFlowOtherWrap').classList.toggle('hidden', !other);
    if (!other) {
      st.flowRate = +choice;
      return;
    }
    const typed = +$('tiFlowOther').value;
    st.flowRate = Number.isFinite(typed) ? clamp(typed, 0.05, 5) : 0.5;
  }

  function updateStopcock() {
    const b = $('tiStopcock');
    b.textContent = st.flowing ? 'Close stopcock' : 'Open stopcock';
    b.classList.toggle('on', st.flowing);
  }

  function add(mL) {
    if (st.mode !== 'titration') return;
    goLive();
    const room = 50 - st.Vt - st.pending - st.drops.reduce((s, d) => s + d.vol, 0);
    if (room <= 1e-9) return;
    if (mL <= 0.051) st.drops.push({ y: 0, v: 0, vol: Math.min(mL, room) });
    else st.pending += Math.min(mL, room);
  }

  function key(e) {
    if (e.code === 'Space') { e.preventDefault(); if (st.mode === 'titration') { goLive(); add(0.05); } }
  }

  // ---------------------------------------------------------------- buffer mode

  function resetBuffer() {
    st.acidmL = 0; st.basemL = 0; st.acidMmol = 0; st.baseMmol = 0; st.bDrops = []; st.lastAdd = null;
    $('buAddCOut').textContent = `${st.addC.toFixed(2)} M`;
    const b = BUFFERS[st.buffer];
    $('buHAOut').textContent = `${st.bHA.toFixed(2)} M`;
    $('buAOut').textContent = `${st.bA.toFixed(2)} M`;
    $('buHALabel').textContent = `[${b.acid}]${b.kind === 'wb' ? ` from ${b.salt}` : ''}`;
    $('buALabel').textContent = `[${b.base}]${b.kind === 'wa' ? ` from ${b.salt}` : ''}`;
    const s = buf(0, 0);
    st.bData = [[0, s.pH, s.pHw]];
    pv.reset();
    updateText();
  }

  function updateParticleLayout() {
    const buffer = st.mode === 'buffer';
    const showSecond = !buffer || st.showWater;
    $('tiParticleSplit').classList.toggle('single', !showSecond);
    $('tiBuretteParticlesWrap').classList.toggle('hidden', !showSecond);
    $('tiFlaskParticleLabel').textContent = buffer ? 'Buffer beaker' : 'In the flask';
    $('tiBuretteParticleLabel').textContent = buffer ? 'Pure water beaker' : 'In the burette';
    $('tiBuretteParticles').setAttribute('aria-label', buffer ? 'Particle view of the pure water beaker' : 'Particle view of the burette');
  }

  function addCustomBuffer(which, inputId) {
    const mL = +$(inputId).value;
    if (!Number.isFinite(mL) || mL <= 0) return;
    addBuffer(which, Math.min(mL, 25));
  }

  function addBuffer(which, mL) {
    const mmol = st.addC * mL;
    if (which === 'acid') { st.acidmL += mL; st.acidMmol += mmol; }
    else { st.basemL += mL; st.baseMmol += mmol; }
    st.lastAdd = which;
    st.bDrops.push({ y: 0, v: 0, which });
    const s = buf();
    st.bData.push([st.baseMmol - st.acidMmol, s.pH, s.pHw]);
    updateText();
  }

  // ---------------------------------------------------------------- text, readouts, explanation

  const ph = (x) => fixed(x, 2);
  const mmol = (x) => `${fixed(x * 1000, 2)} mmol`;

  function regionInfo(s) {
    const a = s.a, V = shown().Vt, Ve = veq();
    const near = Math.abs(s.nT - s.nA) <= Math.max(caEff() * st.Va * 0.002, st.Ct * 0.00003);
    const beforeEq = s.nT < s.nA - 1e-12;
    const halfEq = Math.abs(s.nT - s.nA / 2) <= Math.max(s.nA * 0.01, st.Ct * 0.00003);
    if (practice()) {
      if (V === 0) return 'Practice: titrate, then use the curve to find the equivalence point.';
      return 'Practice: locate the steepest part of the curve (equivalence) and the half-equivalence point.';
    }
    if (a.kind === 'sa' || a.kind === 'sb') {
      const ex = a.kind === 'sa' ? 'H₃O⁺' : 'OH⁻';
      const other = a.kind === 'sa' ? 'OH⁻' : 'H₃O⁺';
      if (V === 0) return `Start: strong ${a.kind === 'sa' ? 'acid' : 'base'} is 100% ionized, so ${a.kind === 'sa' ? 'pH = −log[HCl]' : 'pOH = −log[NaOH]'}.`;
      if (near) return 'Equivalence point: mol titrant = mol analyte. Only Na⁺, Cl⁻, and water remain, so pH = 7.00.';
      if (beforeEq) return `Before equivalence: leftover ${ex} sets the pH.`;
      return `After equivalence: excess ${other} from the burette sets the pH.`;
    }
    const acid = a.kind === 'wa';
    const HA = acid ? 'HA' : 'BH⁺', A = acid ? 'A⁻' : 'B';
    if (V === 0) return acid ? 'Start: weak acid only. Very little ionizes: HA + H₂O ⇌ H₃O⁺ + A⁻.' : 'Start: weak base only. Very little reacts: B + H₂O ⇌ BH⁺ + OH⁻.';
    if (halfEq) return `Half-equivalence point: [${HA}] = [${A}], so pH = pKa${acid ? '' : ' of BH⁺'}.`;
    if (near) return acid ? 'Equivalence point: all HA is now A⁻, a weak base, so pH > 7.' : 'Equivalence point: all B is now BH⁺, a weak acid, so pH < 7.';
    if (beforeEq) return `Buffer region: both ${HA} and ${A} are present, so the pH changes slowly.`;
    return `After equivalence: excess ${acid ? 'OH⁻' : 'H₃O⁺'} from the burette sets the pH.`;
  }

  function updateText() {
    if (st.mode === 'buffer') return updateBufferText();
    const s = view(), a = s.a;
    const titrant = a.isAcid ? 'NaOH' : 'HCl';
    const cTxt = st.unknownConc ? '?' : caEff().toFixed(3);
    $('tiTitle').textContent = `Titrate ${st.Va.toFixed(2)} mL of ${cTxt} M ${a.formula} with ${st.Ct.toFixed(3)} M ${titrant}`;
    const rx = {
      sa: 'Net ionic: H₃O⁺(aq) + OH⁻(aq) → 2 H₂O(l)',
      wa: `Net ionic: ${a.formula}(aq) + OH⁻(aq) → ${a.conj}(aq) + H₂O(l)`,
      sb: 'Net ionic: OH⁻(aq) + H₃O⁺(aq) → 2 H₂O(l)',
      wb: `Net ionic: ${a.formula}(aq) + H₃O⁺(aq) → ${a.conj}(aq) + H₂O(l)`,
    };
    $('tiReaction').textContent = rx[a.kind];
    $('tiRegion').textContent = regionInfo(s);
    $('tiFlaskTitle').textContent = 'Burette and flask';
    $('tiFlaskHint').textContent = st.indicator === 'none' ? 'No indicator' : INDICATORS[st.indicator].name;
    $('tiChartTitle').textContent = 'pH versus volume of titrant';

    const ind = INDICATORS[st.indicator];
    let note = '';
    if (ind) {
      const Ve = veq();
      const p1 = titr(Math.max(0, Ve - 0.1)).pH, p2 = titr(Math.min(50, Ve + 0.1)).pH;
      const mid = (ind.lo + ind.hi) / 2;
      const good = mid >= Math.min(p1, p2) && mid <= Math.max(p1, p2);
      const eqTxt = practice() ? 'the equivalence pH' : `the equivalence pH (${ph(titr(Ve).pH)})`;
      note = `${ind.name} turns from ${a.isAcid ? ind.acidName : ind.baseName} to ${a.isAcid ? ind.baseName : ind.acidName} between pH ${ind.lo.toFixed(1)} and ${ind.hi.toFixed(1)}. ` +
        (good ? `Good choice: its range sits inside the steep jump around ${eqTxt}.` : `Poor choice: its range misses the steep jump around ${eqTxt}, so the endpoint would not match the equivalence point.`);
    } else note = 'Without an indicator, find the equivalence point from the steepest part of the pH curve.';
    $('tiIndicatorNote').textContent = note;

    const items = [
      ['Titrant added', `${fixed(s.Vt, 2)} mL`, true],
      ['pH', ph(s.pH), true],
      ['[H₃O⁺]', `${sci(s.h, 2)} M`],
      ['[OH⁻]', `${sci(Kw / s.h, 2)} M`],
      [`${titrant} added`, mmol(s.nT)],
    ];
    if (!st.unknownConc) items.push([`${a.formula} at start`, mmol(s.nA)]);
    if (!st.unknownConc && uniformTitrant()) items.push(['Equivalence volume', `${fixed(veq(), 2)} mL`]);
    if (!uniformTitrant()) items.push(['Equivalence volume', 'Concentration changed']);
    if (a.weak && !a.mystery) items.push([a.kind === 'wa' ? 'pKa' : 'pKa of BH⁺', fixed(-Math.log10(a.KaEff), 2)]);
    if (a.weak && s.Vt > 0 && !practice() && s.frac > 0 && s.frac < 1) {
      const ratio = s.frac / (1 - s.frac);
      items.push([a.kind === 'wa' ? '[A⁻]/[HA]' : '[B]/[BH⁺]', a.kind === 'wa' ? sci(ratio, 3) : sci(1 / ratio, 3)]);
    }
    items.push(['Total volume', `${fixed(s.Vtot * 1000, 2)} mL`]);
    readouts($('tiReadouts'), items);

    $('tiChartNote').textContent = practice()
      ? 'Hover over the curve to read values. Equivalence: mol titrant = mol analyte. Half-equivalence: pH = pKa.'
      : 'Hover over the curve to read values. The shaded band is the indicator’s color-change range.';
    updateLegend(s);
    explain(s);
  }

  function explain(s) {
    const a = s.a, V = s.Vt, Ve = veq(), Vt = s.Vtot;
    const nA = s.nA, nT = s.nT;
    const titrant = a.isAcid ? 'OH⁻' : 'H₃O⁺';
    let html = '<h2>Show the math (AP method)</h2><ul>';
    if (!uniformTitrant()) html += '<li>The burette concentration is not the same for every addition, so the moles of titrant are the running total, not one concentration times the volume.</li>';
    if (practice()) {
      html += `<li>At the equivalence point, mol ${titrant} added = mol analyte: <span class="calc">C<sub>a</sub>V<sub>a</sub> = C<sub>t</sub>V<sub>eq</sub></span>.</li>`;
      html += `<li>So <span class="calc">C<sub>a</sub> = (${st.Ct.toFixed(3)} M)(V<sub>eq</sub>) / ${st.Va.toFixed(2)} mL</span>.</li>`;
      if (a.mystery) html += '<li>At half the equivalence volume, [HA] = [A⁻], so <span class="calc">pH = pKa</span> and <span class="calc">Ka = 10<sup>−pKa</sup></span>.</li>';
      html += '<li>The equivalence point is the middle of the steepest part of the curve, not where pH = 7 (unless both are strong).</li>';
      $('tiExplain').innerHTML = html + '</ul>';
      return;
    }
    const mm = (x) => `${fixed(x * 1000, 3)} mmol`;
    const M = (x) => sci(x, 3);
    const near = Math.abs(nT - nA) <= Math.max(nA * 0.002, st.Ct * 0.00003);
    const beforeEq = nT < nA - 1e-12;

    if (a.kind === 'sa' || a.kind === 'sb') {
      const acid = a.kind === 'sa';
      if (V === 0) html += `<li>${acid ? '[H₃O⁺]' : '[OH⁻]'} = ${caEff().toFixed(3)} M → ${acid ? 'pH' : 'pOH'} = −log(${caEff().toFixed(3)}) = ${ph(-Math.log10(caEff()))}${acid ? '' : ` → pH = 14.00 − ${ph(-Math.log10(caEff()))} = ${ph(14 + Math.log10(caEff()))}`}</li>`;
      else if (near) html += `<li>mol ${titrant} = mol ${a.formula} = ${mm(nA)}. Neither is left over and Na⁺ and Cl⁻ do not react with water, so pH = 7.00.</li>`;
      else if (beforeEq) {
        const ex = (nA - nT) / Vt;
        html += `<li>Excess ${acid ? 'H₃O⁺' : 'OH⁻'} = ${mm(nA)} − ${mm(nT)} = ${mm(nA - nT)}</li>`;
        html += `<li>Concentration = ${mm(nA - nT)} ÷ ${fixed(Vt * 1000, 2)} mL = ${M(ex)} M → ${acid ? 'pH' : 'pOH'} = ${ph(-Math.log10(ex))}${acid ? '' : ` → pH = ${ph(14 + Math.log10(ex))}`}</li>`;
      } else {
        const ex = (nT - nA) / Vt;
        html += `<li>Excess ${titrant} = ${mm(nT)} − ${mm(nA)} = ${mm(nT - nA)}</li>`;
        html += `<li>Concentration = ${M(ex)} M → ${acid ? 'pOH' : 'pH'} = ${ph(-Math.log10(ex))}${acid ? ` → pH = ${ph(14 + Math.log10(ex))}` : ''}</li>`;
      }
      html += '<li>Strong + strong: the equivalence point is at pH 7.00, and the jump is large, so many indicators work.</li>';
    } else {
      const acid = a.kind === 'wa';
      const Ka = a.KaEff, pKa = -Math.log10(Ka), Kb = Kw / Ka;
      const HA = acid ? a.formula : a.conj, A = acid ? a.conj : a.formula;
      if (V === 0) {
        const C = caEff();
        const K = acid ? Ka : Kb;
        const x = Math.sqrt(K * C);
        html += `<li>ICE table with x small: <span class="calc">x = √(${acid ? 'Ka' : 'Kb'} · C) = √(${sci(K, 2)} × ${C.toFixed(3)}) = ${M(x)} M</span> = ${acid ? '[H₃O⁺]' : '[OH⁻]'}</li>`;
        html += `<li>${acid ? 'pH' : 'pOH'} = ${ph(-Math.log10(x))}${acid ? '' : `, so pH = ${ph(14 + Math.log10(x))}`}. Percent ionized = ${fixed(100 * x / C, 2)}% (under 5%, so the approximation is fine).</li>`;
      } else if (near) {
        const C = nA / Vt;
        const K = acid ? Kb : Ka;
        const x = Math.sqrt(K * C);
        html += `<li>All ${mm(nA)} ${acid ? 'HA' : 'B'} became ${A}: [${A}] = ${mm(nA)} ÷ ${fixed(Vt * 1000, 2)} mL = ${M(C)} M</li>`;
        html += `<li>${A} is a weak ${acid ? 'base' : 'acid'}: <span class="calc">${acid ? 'Kb' : 'Ka'} = Kw / ${acid ? 'Ka' : 'Kb'} = ${sci(K, 2)}</span>, so ${acid ? '[OH⁻]' : '[H₃O⁺]'} = √(${sci(K, 2)} × ${M(C)}) = ${M(x)} M</li>`;
        html += `<li>pH = ${ph(acid ? 14 + Math.log10(x) : -Math.log10(x))} (${acid ? 'basic' : 'acidic'} at equivalence)</li>`;
      } else if (beforeEq) {
        const left = nA - nT, made = nT;
        html += `<li>Reaction goes to completion: ${a.formula} left = ${mm(nA)} − ${mm(nT)} = ${mm(left)}; ${a.conj} formed = ${mm(made)}</li>`;
        const ratio = acid ? made / left : left / made;
        html += `<li>Henderson–Hasselbalch: <span class="calc">pH = pKa + log([${A}]/[${HA}]) = ${ph(pKa)} + log(${fixed((acid ? made : left) * 1000, 3)} / ${fixed((acid ? left : made) * 1000, 3)}) = ${ph(pKa + Math.log10(ratio))}</span></li>`;
        html += '<li>Moles can be used in the ratio because both species share the same volume.</li>';
      } else {
        const ex = (nT - nA) / Vt;
        html += `<li>Excess ${titrant} = ${mm(nT - nA)} in ${fixed(Vt * 1000, 2)} mL = ${M(ex)} M. Strong ${acid ? 'base' : 'acid'} excess controls the pH.</li>`;
        html += `<li>pH = ${ph(acid ? 14 + Math.log10(ex) : -Math.log10(ex))}</li>`;
      }
    }
    $('tiExplain').innerHTML = html + '</ul>';
  }

  function updateLegend(s) {
    const a = s.a;
    const items = [];
    const sw = (t, label) => items.push(`<span><span class="sw" style="background:${PT[t].fill}"></span>${label}</span>`);
    if (a.kind === 'sa') { sw('H3O', 'H₃O⁺'); sw('Cl', 'Cl⁻'); }
    if (a.kind === 'wa') { sw('HA', `${a.formula}${a.mystery ? '' : ' (HA)'}`); sw('A', `${a.conj}${a.mystery ? '' : ' (A⁻)'}`); sw('H3O', 'H₃O⁺'); }
    if (a.kind === 'sb') { sw('OH', 'OH⁻'); sw('Na', 'Na⁺'); }
    if (a.kind === 'wb') { sw('B', `${a.formula} (B)`); sw('BH', `${a.conj} (BH⁺)`); sw('OH', 'OH⁻'); }
    if (a.isAcid) sw('OH', 'OH⁻ (excess)'); else sw('H3O', 'H₃O⁺ (excess)');
    if (st.spectators) sw(a.isAcid ? 'Na' : 'Cl', a.isAcid ? 'Na⁺ (spectator)' : 'Cl⁻ (spectator)');
    const unique = [...new Set(items)];
    $('tiLegend').innerHTML = unique.join('') + (st.unknownConc ? '' : `<span>Each particle ≈ ${fixed(s.nA * 1000 / N_UNITS, 3)} mmol</span>`);
    updateBuretteLegend();

    const wrap = $('tiRatioWrap');
    wrap.classList.toggle('hidden', !a.weak);
    if (a.weak) {
      const fBase = a.kind === 'wa' ? s.frac : 1 - s.frac;
      setRatio(1 - fBase, a.kind === 'wa' ? a.formula : a.conj, a.kind === 'wa' ? PT.HA.fill : PT.BH.fill,
        a.kind === 'wa' ? a.conj : a.formula, a.kind === 'wa' ? PT.A.fill : PT.B.fill);
    }
  }

  function updateBuretteLegend() {
    const acid = analyte().isAcid;
    const name = acid ? 'NaOH' : 'HCl';
    const items = [];
    const sw = (t, label) => items.push(`<span><span class="sw" style="background:${PT[t].fill}"></span>${label}</span>`);
    if (acid) { sw('OH', 'OH⁻'); sw('Na', 'Na⁺'); }
    else { sw('H3O', 'H₃O⁺'); sw('Cl', 'Cl⁻'); }
    $('tiBuretteParticleLabel').textContent = `In the burette · ${st.Ct.toFixed(3)} M ${name}`;
    $('tiBuretteLegend').innerHTML = items.join('') + '<span>More particles means a higher concentration</span>';
  }

  function setRatio(fAcid, acidLabel, acidColor, baseLabel, baseColor) {
    $('tiRatioA').style.width = `${100 * fAcid}%`;
    $('tiRatioA').style.background = acidColor;
    $('tiRatioB').style.width = `${100 * (1 - fAcid)}%`;
    $('tiRatioB').style.background = baseColor;
    $('tiRatioALabel').textContent = `${acidLabel} ${fixed(100 * fAcid, 1)}%`;
    $('tiRatioBLabel').textContent = `${baseLabel} ${fixed(100 * (1 - fAcid), 1)}%`;
  }

  function updateBufferText() {
    const s = buf(), s0 = buf(0, 0), b = s.b;
    const pKa = -Math.log10(b.Ka);
    $('tiTitle').textContent = `Buffer challenge: ${b.acid} / ${b.base}`;
    $('tiReaction').textContent = `Goal: add the same strong acid or base to both beakers. A working buffer changes pH much less than pure water.`;
    $('tiFlaskTitle').textContent = 'Two beakers, same addition';
    $('tiFlaskHint').textContent = 'Universal indicator shows pH as color';
    $('tiChartTitle').textContent = 'pH after adding acid or base';
    $('tiChartNote').textContent = 'Left side: HCl added. Right side: NaOH added. Yellow is the buffer. Blue is pure water. The dashed lines show what would happen if you kept adding. The vertical marks are where the buffer runs out.';
    $('buAddHint').textContent = `0.50 mL of ${st.addC.toFixed(2)} M is ${fixed(st.addC * 0.5, 2)} mmol. The same volume goes into the buffer and the pure water.`;
    updateParticleLayout();

    const isBuffer = st.bHA > 0 && st.bA > 0;
    const fBase = s.nTot > 0 ? s.nBase / s.nTot : 0;
    const dBuf = s.pH - s0.pH, dWater = s.pHw - s0.pHw;
    let region;
    if (!isBuffer) region = 'This is not a buffer yet. A buffer needs both the weak acid and its conjugate base.';
    else if (!st.acidMmol && !st.baseMmol) region = 'Start by adding a little HCl or NaOH. Compare the two pH readings. The buffer should barely move.';
    else if (fBase < 0.05) region = `The ${b.base} is used up, so the buffer cannot absorb more HCl. Its pH is now falling quickly.`;
    else if (fBase > 0.95) region = `The ${b.acid} is used up, so the buffer cannot absorb more NaOH. Its pH is now rising quickly.`;
    else if (st.acidMmol && st.baseMmol) region = `You have added both HCl and NaOH. They cancel, so the graph uses the leftover amount. Buffer pH changed by ${ph(Math.abs(dBuf))}. Water pH changed by ${ph(Math.abs(dWater))}.`;
    else region = `You added ${fixed(st.lastAdd === 'acid' ? st.acidMmol : st.baseMmol, 2)} mmol ${st.lastAdd === 'acid' ? 'HCl' : 'NaOH'}. Buffer pH changed by ${ph(Math.abs(dBuf))} (now ${ph(s.pH)}). Water pH changed by ${ph(Math.abs(dWater))} (now ${ph(s.pHw)}).`;
    $('tiRegion').textContent = region;

    $('buDesign').textContent = isBuffer
      ? `pH = pKa + log([${b.base}]/[${b.acid}]) = ${ph(pKa)} + log(${st.bA.toFixed(2)}/${st.bHA.toFixed(2)}) = ${ph(pKa + Math.log10(st.bA / st.bHA))}. A buffer resists pH change best when the ratio is near 1 and concentrations are high.`
      : 'Set both concentrations above zero to make a buffer.';

    const nBase = s.nBase, nAcid = s.nAcid;
    readouts($('tiReadouts'), [
      ['Buffer pH', ph(s.pH), true],
      ['Water pH', st.showWater ? ph(s.pHw) : '—', true],
      ['Buffer pH change', `${dBuf >= 0 ? '+' : ''}${ph(dBuf)}`],
      ['Water pH change', st.showWater ? `${dWater >= 0 ? '+' : ''}${ph(dWater)}` : '—'],
      [`${b.acid} left`, mmol(nAcid)],
      [`${b.base} left`, mmol(nBase)],
      ['HCl added', `${fixed(st.acidMmol, 2)} mmol`],
      ['NaOH added', `${fixed(st.baseMmol, 2)} mmol`],
    ]);

    let html = '<h2>What just happened</h2><ul>';
    html += `<li>The buffer starts with ${fixed(s.nAcid0 * 1000, 1)} mmol ${b.acid} and ${fixed(s.nBase0 * 1000, 1)} mmol ${b.base}.</li>`;
    html += `<li>Added HCl is absorbed by ${b.base}: ${b.base} + H₃O⁺ → ${b.acid} + H₂O. Added NaOH is absorbed by ${b.acid}: ${b.acid} + OH⁻ → ${b.base} + H₂O.</li>`;
    if (st.acidMmol || st.baseMmol) {
      const net = st.baseMmol - st.acidMmol;
      const a1 = s.nAcid0 * 1000 - net, b1 = s.nBase0 * 1000 + net;
      if (a1 > 0 && b1 > 0) {
        html += `<li>After the reaction, ${fixed(a1, 1)} mmol ${b.acid} and ${fixed(b1, 1)} mmol ${b.base} remain. Both are still present, so the pH stays close to the start.</li>`;
        html += `<li><span class="calc">pH = ${ph(pKa)} + log(${fixed(b1, 1)} / ${fixed(a1, 1)}) = ${ph(pKa + Math.log10(b1 / a1))}</span></li>`;
      } else {
        html += `<li>The added ${net >= 0 ? 'NaOH' : 'HCl'} used up the ${net >= 0 ? b.acid : b.base}. The leftover strong ${net >= 0 ? 'base' : 'acid'} now sets the pH, so the buffer is no longer protecting the solution.</li>`;
      }
    } else {
      html += `<li>Nothing has been added yet. The particle view is the buffer beaker.</li>`;
    }
    html += `<li>Pure water has nothing to absorb the added acid or base, so its pH jumps. Here the buffer pH changed by ${ph(Math.abs(dBuf))} and the water pH changed by ${st.showWater ? ph(Math.abs(dWater)) : '—'}.</li>`;
    html += `<li>The buffer runs out after about ${fixed(s.nBase0 * 1000, 1)} mmol HCl or ${fixed(s.nAcid0 * 1000, 1)} mmol NaOH, because that is how much of each partner it started with.</li>`;
    $('tiExplain').innerHTML = html + '</ul>';

    const items = [];
    const sw = (t, label) => items.push(`<span><span class="sw" style="background:${PT[t].fill}"></span>${label}</span>`);
    if (b.kind === 'wa') { sw('HA', b.acid); sw('A', b.base); } else { sw('BH', b.acid); sw('B', b.base); }
    sw('H3O', 'H₃O⁺'); sw('OH', 'OH⁻');
    $('tiLegend').innerHTML = items.join('') + (s.nTot > 0 ? `<span>Each particle ≈ ${fixed(s.nTot * 1000 / N_UNITS, 2)} mmol</span>` : '');
    const waterItems = [];
    const swW = (t, label) => waterItems.push(`<span><span class="sw" style="background:${PT[t].fill}"></span>${label}</span>`);
    swW('H3O', 'H₃O⁺'); swW('OH', 'OH⁻'); swW('Cl', 'Cl⁻'); swW('Na', 'Na⁺');
    $('tiBuretteLegend').innerHTML = waterItems.join('') + '<span>Each particle ≈ 0.05 mmol. Pure water starts with almost none of these.</span>';
    $('tiRatioWrap').classList.toggle('hidden', s.nTot <= 0);
    if (s.nTot > 0) setRatio(1 - fBase, b.acid, b.kind === 'wa' ? PT.HA.fill : PT.BH.fill, b.base, b.kind === 'wa' ? PT.A.fill : PT.B.fill);
  }

  function checkAnswers() {
    const a = analyte();
    const Ve = veq();
    const fb = [];
    let allGood = true;
    const vAns = parseNum($('tiAnsVeq').value);
    if (isFinite(vAns)) {
      const ok = Math.abs(vAns - Ve) <= Math.max(0.15, 0.01 * Ve);
      allGood &&= ok;
      fb.push(ok ? '<span class="good">Equivalence volume ✓</span>' : `<span class="bad">Equivalence volume ✗</span> Look for the middle of the vertical jump${st.Vt < Ve + 2 ? ' (titrate past it first)' : ''}.`);
    } else { allGood = false; fb.push('Enter the equivalence volume you read from your curve.'); }

    if (st.unknownConc) {
      const cAns = parseNum($('tiAnsCa').value);
      if (isFinite(cAns)) {
        const ok = Math.abs(cAns - caEff()) / caEff() <= 0.02;
        allGood &&= ok;
        const fromV = isFinite(vAns) ? st.Ct * vAns / st.Va : NaN;
        if (ok) fb.push('<span class="good">Concentration ✓</span>');
        else if (isFinite(fromV) && Math.abs(cAns - fromV) / fromV < 0.02) fb.push('<span class="bad">Concentration ✗</span> Your math matches your V<sub>eq</sub>, so fix the volume first.');
        else fb.push(`<span class="bad">Concentration ✗</span> Use C<sub>a</sub> = C<sub>t</sub>V<sub>eq</sub> / V<sub>a</sub> = (${st.Ct.toFixed(3)})(V<sub>eq</sub>) / ${st.Va.toFixed(2)}.`);
      } else { allGood = false; fb.push('Enter the analyte concentration.'); }
    }

    if (a.mystery) {
      const kAns = parseNum($('tiAnsKa').value);
      if (isFinite(kAns) && kAns > 0) {
        const ok = Math.abs(Math.log10(kAns) - Math.log10(a.KaEff)) <= 0.12;
        allGood &&= ok;
        if (ok) fb.push('<span class="good">Ka ✓</span>');
        else if (kAns > 1 && Math.abs(kAns + Math.log10(a.KaEff)) < 0.15) fb.push('<span class="bad">Ka ✗</span> That is the pKa. Ka = 10<sup>−pKa</sup>.');
        else fb.push('<span class="bad">Ka ✗</span> Read the pH at half of V<sub>eq</sub>; that pH equals pKa.');
      } else { allGood = false; fb.push('Enter Ka (for example 1.8e-5).'); }
    }

    st.attempts += 1;
    if (allGood) fb.push('Nice work. Press “New unknown” for another one.');
    if (allGood || st.attempts >= 3) {
      const parts = [`V<sub>eq</sub> = ${fixed(Ve, 2)} mL`];
      if (st.unknownConc) parts.push(`C = ${caEff().toFixed(4)} M`);
      if (a.mystery) parts.push(`Ka = ${sci(a.KaEff, 2)} (pKa ${fixed(-Math.log10(a.KaEff), 2)})`);
      fb.push(`Actual values: ${parts.join(', ')}.`);
    }
    $('tiFeedback').innerHTML = fb.map((x) => `<div>${x}</div>`).join('');
  }

  // ---------------------------------------------------------------- simulation step

  function step(dt) {
    if (st.mode !== 'titration') return;
    if (st.replay) {
      if (st.replay.playing) {
        st.replay.t += dt;
        if (st.replay.t >= tapeEnd()) {
          st.replay.t = tapeEnd();
          st.replay.playing = false;
        }
        updateText();
      }
      return;
    }
    if (st.flowing || st.pending > 0 || st.drops.length) st.clock += dt;
    let dv = 0;
    if (st.pending > 0) { const d = Math.min(st.pending, 3 * dt); st.pending -= d; dv += d; }
    if (st.flowing) dv += st.flowRate * dt;
    dv = Math.min(dv, 50 - st.Vt);
    if (dv > 0) {
      addVolume(dv);
      st.flash = { t: 1, x: (Math.random() - 0.5) * 30 };
    }
    if (st.Vt >= 50 - 1e-9 && st.flowing) { st.flowing = false; updateStopcock(); }
  }

  function record() {
    const s = live();
    st.data.push([st.Vt, s.pH]);
    pushTape();
    updateText();
  }

  // ---------------------------------------------------------------- drawing

  function drawFlask(dt) {
    const { ctx, w, h } = fit($('tiFlask'));
    ctx.fillStyle = '#12202b';
    ctx.fillRect(0, 0, w, h);
    const s = view();
    const bx = clamp(w * 0.36, 120, w - 200);
    const tubeX = bx - 14, tubeW = 16;
    const gTop = 20, yb = h * 0.42, gBot = yb - 12;
    const tipY = yb + 26;
    const neckTop = tipY - 8, neckBot = neckTop + 24, base = h - 28;
    const neckHW = 17, baseHW = Math.min(112, bx - 8);

    // burette. The reading is the bottom of the meniscus.
    st.zoom += (st.zoomTo - st.zoom) * Math.min(1, dt * 7);
    if (Math.abs(st.zoomTo - st.zoom) < 0.002) st.zoom = st.zoomTo;
    const ease = st.zoom * st.zoom * (3 - 2 * st.zoom);
    const lvl = gTop + (s.Vt / 50) * (gBot - gTop);
    const focusX = tubeX + tubeW / 2;
    const focusY = lvl;
    ctx.save();
    ctx.translate(lerp(0, w * 0.46, ease), lerp(0, h * 0.46, ease));
    ctx.scale(lerp(1, 3.4, ease), lerp(1, 3.4, ease));
    ctx.translate(-lerp(0, focusX, ease), -lerp(0, focusY, ease));
    const bob = s.flowing ? Math.sin(st.stir * 1.3) * 0.45 : 0;
    const meniscus = Math.min(4.4, Math.max(1.2, lvl - gTop));
    ctx.fillStyle = 'rgba(190,215,235,0.38)';
    ctx.beginPath();
    ctx.moveTo(tubeX + 0.6, lvl - meniscus + bob);
    ctx.quadraticCurveTo(tubeX + tubeW / 2, lvl + meniscus + bob, tubeX + tubeW - 0.6, lvl - meniscus + bob);
    ctx.lineTo(tubeX + tubeW - 0.6, yb);
    ctx.lineTo(tubeX + 0.6, yb);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(236, 246, 255, 0.95)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(tubeX + 0.6, lvl - meniscus + bob);
    ctx.quadraticCurveTo(tubeX + tubeW / 2, lvl + meniscus + bob, tubeX + tubeW - 0.6, lvl - meniscus + bob);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(230,240,250,0.7)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(tubeX + 0.5, 8.5, tubeW, yb - 8);
    ctx.font = '9px "Segoe UI", sans-serif';
    ctx.textAlign = 'right';
    for (let v = 0; v <= 50; v++) {
      const y = gTop + (v / 50) * (gBot - gTop);
      const major = v % 5 === 0;
      ctx.strokeStyle = major ? 'rgba(255,255,255,0.7)' : 'rgba(255,255,255,0.3)';
      ctx.beginPath(); ctx.moveTo(tubeX, y + 0.5); ctx.lineTo(tubeX + (major ? 7 : 4), y + 0.5); ctx.stroke();
      if (v % 10 === 0) { ctx.fillStyle = '#b8c6d0'; ctx.fillText(String(v), tubeX - 3, y + 3); }
    }
    // stopcock + tip
    ctx.fillStyle = '#6d7b86';
    ctx.fillRect(tubeX + 3, yb, tubeW - 6, 10);
    ctx.save();
    ctx.translate(tubeX + tubeW / 2, yb + 5);
    ctx.fillStyle = s.flowing ? '#2fbf9b' : '#d9534f';
    if (s.flowing) ctx.fillRect(-14, -2.5, 28, 5); else ctx.fillRect(-2.5, -9, 5, 18);
    ctx.restore();
    ctx.strokeStyle = 'rgba(230,240,250,0.7)';
    ctx.beginPath();
    ctx.moveTo(tubeX + 5, yb + 10); ctx.lineTo(tubeX + 6, tipY); ctx.moveTo(tubeX + tubeW - 5, yb + 10); ctx.lineTo(tubeX + tubeW - 6, tipY);
    ctx.stroke();
    const tipX = tubeX + tubeW / 2;

    // flask path
    const flask = () => {
      ctx.beginPath();
      ctx.moveTo(bx - neckHW, neckTop);
      ctx.lineTo(bx - neckHW, neckBot);
      ctx.lineTo(bx - baseHW, base - 8);
      ctx.quadraticCurveTo(bx - baseHW, base, bx - baseHW + 10, base);
      ctx.lineTo(bx + baseHW - 10, base);
      ctx.quadraticCurveTo(bx + baseHW, base, bx + baseHW, base - 8);
      ctx.lineTo(bx + neckHW, neckBot);
      ctx.lineTo(bx + neckHW, neckTop);
    };
    const Vtot = s.Vtot * 1000;
    const maxDepth = base - neckBot - 4;
    const level = base - Math.max(30, clamp(Vtot / 115, 0, 1) * maxDepth);
    const col = indicatorColor(s.pH);
    ctx.save();
    flask(); ctx.closePath(); ctx.clip();
    ctx.fillStyle = rgba(col, col[3]);
    ctx.fillRect(bx - baseHW - 2, level, baseHW * 2 + 4, base - level + 2);
    if (!st.replay && st.flash && st.indicator !== 'none') {
      const f = st.flash;
      const local = s.pH + (s.a.isAcid ? 1.6 : -1.6);
      const lc = indicatorColor(local);
      const g = ctx.createRadialGradient(tipX + f.x, level + 14, 2, tipX + f.x, level + 14, 40);
      g.addColorStop(0, rgba(lc, lc[3] * f.t));
      g.addColorStop(1, rgba(lc, 0));
      ctx.fillStyle = g;
      ctx.fillRect(tipX + f.x - 45, level, 90, 60);
      f.t -= dt * 1.4;
      f.x += dt * 30;
      if (f.t <= 0) st.flash = null;
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(230,240,250,0.75)';
    ctx.lineWidth = 1.5;
    flask(); ctx.stroke();

    // stir bar and plate
    st.stir += dt * 9;
    const sw = Math.abs(Math.cos(st.stir)) * 22 + 6;
    ctx.fillStyle = '#e8eef2';
    roundRect(ctx, bx - sw / 2, base - 8, sw, 5, 2.5); ctx.fill();
    ctx.fillStyle = '#3a4a56';
    roundRect(ctx, bx - baseHW - 14, base + 2, baseHW * 2 + 28, h - base - 6, 4); ctx.fill();
    ctx.fillStyle = '#9fb0bc';
    ctx.font = '10px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('stir plate', bx, base + 16);

    // stream / drops
    const replaying = !!st.replay;
    const slowDrip = !replaying && st.flowing && st.flowRate < 0.45 && st.pending <= 0;
    const streaming = replaying ? s.flowing : ((st.flowing && !slowDrip) || st.pending > 0);
    if (slowDrip) {
      st.dripClock += dt;
      const gap = 0.05 / Math.max(st.flowRate, 0.05);
      if (st.dripClock >= gap) {
        st.dripClock = 0;
        st.fall.push({ y: 0, v: 30 });
      }
      const hang = clamp(st.dripClock / gap, 0, 1);
      drawDrop(ctx, tipX, tipY + 3 + hang * 5, 1.6 + hang * 1.6, 2.2 + hang * 2.2);
    } else st.dripClock = 0;
    if (streaming) drawStream(ctx, tipX, tipY, level, st.pending > 0 ? 3 : st.flowRate);
    const falling = replaying ? [] : st.drops.concat(st.fall);
    for (const d of falling) {
      d.v += 980 * dt;
      d.y += d.v * dt;
      const y = tipY + d.y;
      if (y < level - 1) drawDrop(ctx, tipX, y, 2.4, 3.8);
      if (y >= level) {
        d.done = true;
        drawSplash(ctx, tipX, level);
        if (d.vol) {
          addVolume(d.vol);
          st.flash = { t: 1, x: 0 };
        }
      }
    }
    st.drops = st.drops.filter((d) => !d.done);
    st.fall = st.fall.filter((d) => !d.done);

    // pH probe and meter. The tip stays in the liquid, above the stir bar and the flask floor.
    const px = bx + 8;
    const probeFloor = base - 16;
    const probeTip = Math.min(Math.max(level + 10, level + 6), probeFloor);
    const probeTop = neckTop - 46;
    ctx.fillStyle = '#c9d3da';
    ctx.fillRect(px - 2, probeTop, 4, Math.max(8, probeTip - probeTop));
    ctx.beginPath();
    ctx.arc(px, probeTip, 4, 0, 6.283);
    ctx.fill();
    ctx.strokeStyle = '#7d8c97';
    ctx.lineWidth = 2;
    const mx = w - 128, my = 14;
    ctx.beginPath(); ctx.moveTo(px, neckTop - 46); ctx.bezierCurveTo(px, my + 20, mx - 40, my + 70, mx, my + 40); ctx.stroke();
    ctx.fillStyle = '#26343f';
    roundRect(ctx, mx, my, 116, 66, 8); ctx.fill();
    ctx.fillStyle = '#0e1a12';
    roundRect(ctx, mx + 8, my + 18, 100, 40, 5); ctx.fill();
    ctx.fillStyle = '#9fe8a8';
    ctx.font = 'bold 24px "Cascadia Mono", Consolas, monospace'; ctx.textAlign = 'right';
    ctx.fillText(ph(s.pH), mx + 100, my + 47);
    ctx.font = '10px "Segoe UI", sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = '#b8c6d0';
    ctx.fillText('pH meter', mx + 8, my + 13);

    ctx.fillStyle = '#b8c6d0';
    ctx.fillText('Burette reading', mx, my + 88);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px "Cascadia Mono", Consolas, monospace';
    ctx.fillText(`${fixed(s.Vt, 2)} mL`, mx, my + 108);
    ctx.font = '10px "Segoe UI", sans-serif'; ctx.fillStyle = '#b8c6d0';
    ctx.fillText(`${fixed(50 - s.Vt, 2)} mL left`, mx, my + 123);
    if (s.Vt >= 50 - 1e-6) { ctx.fillStyle = '#ffb4a8'; ctx.fillText('Burette empty — refill', mx, my + 139); }
    ctx.restore();

    if (ease > 0.55) {
      ctx.fillStyle = 'rgba(18, 32, 43, 0.82)';
      roundRect(ctx, 12, h - 52, 250, 40, 8); ctx.fill();
      ctx.fillStyle = '#e7f2f8';
      ctx.font = '12px "Segoe UI", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`Read the bottom of the meniscus: ${fixed(s.Vt, 2)} mL`, 22, h - 34);
      ctx.fillStyle = '#b8c6d0';
      ctx.fillText(`${fixed(50 - s.Vt, 2)} mL still in the burette`, 22, h - 18);
    }

    const zoomBtn = $('tiZoom');
    zoomBtn.classList.remove('hidden');
    if (ease > 0.35) {
      zoomBtn.style.left = 'auto';
      zoomBtn.style.right = '10px';
      zoomBtn.style.top = '10px';
    } else {
      zoomBtn.style.right = 'auto';
      zoomBtn.style.left = `${((tubeX + tubeW + 8) / w) * 100}%`;
      zoomBtn.style.top = '10px';
    }
  }

  function drawDrop(ctx, x, y, rx, ry) {
    ctx.fillStyle = 'rgba(214, 232, 246, 0.92)';
    ctx.beginPath();
    ctx.moveTo(x, y - ry);
    ctx.bezierCurveTo(x + rx, y - ry * 0.15, x + rx, y + ry * 0.55, x, y + ry);
    ctx.bezierCurveTo(x - rx, y + ry * 0.55, x - rx, y - ry * 0.15, x, y - ry);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.ellipse(x - rx * 0.28, y - ry * 0.15, rx * 0.28, ry * 0.22, 0, 0, 6.283);
    ctx.fill();
  }

  function drawSplash(ctx, x, level) {
    ctx.strokeStyle = 'rgba(220, 236, 248, 0.8)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(x, level + 1, 7, 2.2, 0, 0, 6.283);
    ctx.stroke();
  }

  function drawStream(ctx, tipX, tipY, level, rate) {
    const span = Math.max(8, level - tipY);
    const topW = 1.6 + clamp(rate, 0.4, 5) * 0.55;
    const botW = topW * 0.72;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(tipX - topW, tipY);
    for (let i = 1; i <= 12; i++) {
      const u = i / 12;
      const y = tipY + span * u;
      const wobble = Math.sin(st.stir * 1.7 + u * 9) * 0.45;
      const half = lerp(topW, botW, u);
      ctx.lineTo(tipX - half + wobble, y);
    }
    for (let i = 12; i >= 0; i--) {
      const u = i / 12;
      const y = tipY + span * u;
      const wobble = Math.sin(st.stir * 1.7 + u * 9) * 0.45;
      const half = lerp(topW, botW, u);
      ctx.lineTo(tipX + half + wobble, y);
    }
    ctx.closePath();
    const g = ctx.createLinearGradient(tipX - topW, 0, tipX + topW, 0);
    g.addColorStop(0, 'rgba(150, 190, 220, 0.25)');
    g.addColorStop(0.45, 'rgba(226, 240, 250, 0.92)');
    g.addColorStop(1, 'rgba(150, 190, 220, 0.3)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= 12; i++) {
      const u = i / 12;
      const y = tipY + span * u;
      const x = tipX - 0.3 + Math.sin(st.stir * 1.7 + u * 9) * 0.35;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    for (let i = 0; i < 7; i++) {
      const u = ((st.stir * 0.55 + i / 7) % 1);
      const y = tipY + span * u;
      ctx.fillRect(tipX - 0.45, y, 0.9, 6);
    }
    ctx.restore();
    const pulse = 5.5 + Math.sin(st.stir * 2.2) * 1.2;
    ctx.strokeStyle = 'rgba(214, 232, 246, 0.75)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.ellipse(tipX, level + 1, pulse, 2.1, 0, 0, Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(tipX, level + 1, pulse + 4, 3.2, 0, 0, Math.PI);
    ctx.strokeStyle = 'rgba(214, 232, 246, 0.35)';
    ctx.stroke();
  }

  function drawBeakers(dt) {
    const { ctx, w, h } = fit($('tiFlask'));
    ctx.fillStyle = '#12202b';
    ctx.fillRect(0, 0, w, h);
    const s = buf();
    const cols = st.showWater ? [[w * 0.28, 'Buffer (100 mL)', s.pH], [w * 0.72, 'Pure water (100 mL)', s.pHw]] : [[w * 0.5, 'Buffer (100 mL)', s.pH]];
    const bw = Math.min(130, w * 0.36), bh = 130, base = h - 34;
    for (const [cx, label, p] of cols) {
      const c = universal(p);
      const top = base - bh;
      const lvl = top + 30;
      ctx.fillStyle = rgba(c, 0.75);
      ctx.fillRect(cx - bw / 2, lvl, bw, base - lvl);
      ctx.strokeStyle = 'rgba(230,240,250,0.75)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(cx - bw / 2 - 4, top); ctx.lineTo(cx - bw / 2, top + 4); ctx.lineTo(cx - bw / 2, base); ctx.lineTo(cx + bw / 2, base); ctx.lineTo(cx + bw / 2, top + 4); ctx.lineTo(cx + bw / 2 + 4, top); ctx.stroke();
      ctx.fillStyle = '#26343f';
      roundRect(ctx, cx - 54, 18, 108, 52, 7); ctx.fill();
      ctx.fillStyle = '#9fe8a8';
      ctx.font = 'bold 20px "Cascadia Mono", Consolas, monospace'; ctx.textAlign = 'center';
      ctx.fillText(ph(p), cx, 50);
      const startP = label.startsWith('Buffer') ? buf(0, 0).pH : buf(0, 0).pHw;
      const delta = p - startP;
      ctx.fillStyle = '#b8c6d0';
      ctx.font = '10px "Segoe UI", sans-serif';
      ctx.fillText(`change ${delta >= 0 ? '+' : ''}${ph(delta)}`, cx, 62);
      ctx.font = '11px "Segoe UI", sans-serif';
      ctx.fillText(label, cx, 14);
      for (const d of st.bDrops) {
        const y = 80 + d.y;
        if (y < lvl) {
          ctx.fillStyle = d.which === 'acid' ? '#ff8a8a' : '#8ab0ff';
          ctx.beginPath(); ctx.ellipse(cx, y, 3, 4, 0, 0, 6.283); ctx.fill();
        }
      }
    }
    for (const d of st.bDrops) { d.v += 700 * dt; d.y += d.v * dt; }
    st.bDrops = st.bDrops.filter((d) => d.y < 140);

    const scale = [0, 2, 4, 6, 8, 10, 12, 14];
    const sw = Math.min(w - 24, 220), sx = (w - sw) / 2, sy = h - 12;
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = rgba(universal((i / 59) * 14));
      ctx.fillRect(sx + (i / 60) * sw, sy - 6, sw / 60 + 1, 6);
    }
    ctx.font = '9px "Segoe UI", sans-serif'; ctx.fillStyle = '#b8c6d0'; ctx.textAlign = 'center';
    scale.forEach((v) => ctx.fillText(String(v), sx + (v / 14) * sw, sy + 9));
  }

  function syncParticles() {
    if (st.mode === 'titration') {
      const s = view(), a = s.a;
      const unit = s.nA / N_UNITS;
      const cap = (x) => Math.min(60, Math.round(x));
      const t = {};
      const nH = s.h * s.Vtot / unit, nOH = (Kw / s.h) * s.Vtot / unit;
      if (a.kind === 'sa') { t.H3O = cap(nH); t.Cl = N_UNITS; t.OH = cap(nOH); if (st.spectators) t.Na = cap(s.nT / unit); }
      if (a.kind === 'sb') { t.OH = cap(nOH); t.Na = N_UNITS; t.H3O = cap(nH); if (st.spectators) t.Cl = cap(s.nT / unit); }
      if (a.kind === 'wa') {
        t.A = Math.round(N_UNITS * s.frac); t.HA = N_UNITS - t.A;
        t.H3O = cap(nH); t.OH = cap(nOH);
        if (st.spectators) t.Na = cap(s.nT / unit);
      }
      if (a.kind === 'wb') {
        t.BH = Math.round(N_UNITS * s.frac); t.B = N_UNITS - t.BH;
        t.H3O = cap(nH); t.OH = cap(nOH);
        if (st.spectators) t.Cl = cap(s.nT / unit);
      }
      pv.sync(t, [['HA', 'A', '+OH⁻ → H₂O', '+H₃O⁺'], ['B', 'BH', '+H₃O⁺', '+OH⁻ → H₂O']]);
    } else {
      const s = buf(), b = s.b;
      const t = {};
      if (s.nTot > 0) {
        const unit = s.nTot / N_UNITS;
        const nb = Math.round(N_UNITS * s.nBase / s.nTot);
        if (b.kind === 'wa') { t.A = nb; t.HA = N_UNITS - nb; } else { t.B = nb; t.BH = N_UNITS - nb; }
        t.H3O = Math.min(60, Math.round(s.h * s.V / unit));
        t.OH = Math.min(60, Math.round((Kw / s.h) * s.V / unit));
      }
      pv.sync(t, [['A', 'HA', '+H₃O⁺', '+OH⁻ → H₂O'], ['B', 'BH', '+H₃O⁺', '+OH⁻ → H₂O']]);
    }
  }

  function syncWater() {
    const s = buf();
    const unit = 0.00005;
    const nH = s.hw * s.V;
    const nOH = (Kw / s.hw) * s.V;
    const count = (moles) => Math.min(40, Math.round(moles / unit));
    pvB.sync({
      H3O: count(nH),
      OH: count(nOH),
      Cl: count(st.acidMmol / 1000),
      Na: count(st.baseMmol / 1000),
    }, []);
  }

  function syncBurette() {
    const n = Math.max(6, Math.round(st.Ct / 0.2 * 28));
    const t = analyte().isAcid ? { OH: n, Na: n } : { H3O: n, Cl: n };
    pvB.sync(t, []);
  }

  function drawChart() {
    if (st.mode === 'buffer') return drawBufferChart();
    const a = analyte();
    const Ve = veq();
    let xmax = practice() ? 50 : clamp(Math.ceil((2 * Ve) / 5) * 5, 10, 50);
    const viewVt = shown().Vt;
    if (st.Vt > xmax) xmax = 50;
    chart.set({ xmin: 0, xmax, xstep: xmax > 30 ? 5 : xmax > 12 ? 2 : 1 });
    const ctx = chart.begin();

    const ind = INDICATORS[st.indicator];
    chart.clip(() => {
      if (ind) {
        const c = ind.base;
        ctx.fillStyle = rgba(c, 0.13);
        ctx.fillRect(chart.L, chart.y(ind.hi), chart.R - chart.L, chart.y(ind.lo) - chart.y(ind.hi));
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(chart.L, chart.y(7)); ctx.lineTo(chart.R, chart.y(7)); ctx.stroke();
      ctx.setLineDash([]);

      if (!practice() && a.weak && viewVt > 0.1 * Ve) {
        ctx.fillStyle = 'rgba(47,191,155,0.08)';
        const x1 = chart.x(0.1 * Ve), x2 = chart.x(Math.min(viewVt, 0.9 * Ve));
        ctx.fillRect(x1, chart.T, x2 - x1, chart.B - chart.T);
      }

      if (st.showTheory && uniformTitrant()) {
        if (!theory || theory.xmax !== xmax) {
          const pts = [];
          for (let i = 0; i <= 400; i++) { const v = (i / 400) * xmax; pts.push([v, titr(v).pH]); }
          theory = { xmax, pts };
        }
        chart.line(theory.pts, 'rgba(255,255,255,0.28)', 1.5, [5, 4]);
      }
      const curve = st.replay ? st.data.filter((p) => p[0] <= viewVt + 1e-6) : st.data.slice();
      if (st.replay) {
        const vs = view();
        if (!curve.length || curve[curve.length - 1][0] < viewVt - 1e-4) curve.push([viewVt, vs.pH]);
      }
      chart.line(curve, '#ffc857', 2.5);
    });
    const cur = st.replay ? [viewVt, view().pH] : st.data[st.data.length - 1];
    chart.dot(cur[0], cur[1], 4.5, '#ffc857', '#12202b');

    if (!practice() && uniformTitrant()) {
      if (a.weak && viewVt >= Ve / 2) {
        const p = titr(Ve / 2).pH;
        chart.dot(Ve / 2, p, 4, '#2fbf9b');
        chart.guide(Ve / 2, p, '#2fbf9b', `½ equivalence: pH ${ph(p)} ≈ pKa${a.kind === 'wb' ? ' of BH⁺' : ''} (${ph(-Math.log10(a.KaEff))})`);
      }
      if (viewVt >= Ve) {
        const p = titr(Ve).pH;
        chart.dot(Ve, p, 4, '#ff7aa8');
        chart.guide(Ve, p, '#ff7aa8', `Equivalence: ${fixed(Ve, 2)} mL, pH ${ph(p)}`, a.isAcid ? 'right' : 'left');
      }
    }
    if (uniformTitrant() && a.weak && viewVt > 0.1 * Ve && viewVt < 0.9 * Ve && !practice()) chart.text('buffer region', chart.x(0.1 * Ve) + 4, chart.T + 14, '#7fdcc4');

    if (st.hoverX != null && st.hoverX > chart.L && st.hoverX < chart.R && st.data.length > 1) {
      const xv = chart.xInv(st.hoverX);
      let best = null;
      for (const p of st.data) if (!best || Math.abs(p[0] - xv) < Math.abs(best[0] - xv)) best = p;
      if (best && Math.abs(chart.x(best[0]) - st.hoverX) < 30) {
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.beginPath(); ctx.moveTo(chart.x(best[0]), chart.T); ctx.lineTo(chart.x(best[0]), chart.B); ctx.stroke();
        chart.dot(best[0], best[1], 4, '#fff');
        const right = chart.x(best[0]) > (chart.L + chart.R) / 2;
        chart.text(`${fixed(best[0], 2)} mL, pH ${ph(best[1])}`, chart.x(best[0]) + (right ? -8 : 8), chart.y(best[1]) + (best[1] > 11 ? 18 : -10), '#fff', right ? 'right' : 'left');
      }
    }
  }

  function drawBufferChart() {
    const s0 = buf(0, 0);
    const span = Math.max(5, Math.ceil((Math.max(s0.nAcid0, s0.nBase0) * 1000 * 1.6) / 5) * 5);
    const reach = Math.max(span, Math.ceil(Math.max(st.acidMmol, st.baseMmol) / 5) * 5);
    bchart.set({ xmin: -reach, xmax: reach, xstep: Lab.niceStep(2 * reach, 8), xlabel: 'mmol added', xfmt: (v) => String(Math.abs(v)) });
    const ctx = bchart.begin();
    const mid = bchart.x(0);
    ctx.fillStyle = 'rgba(255, 120, 120, 0.08)';
    ctx.fillRect(bchart.L, bchart.T, mid - bchart.L, bchart.B - bchart.T);
    ctx.fillStyle = 'rgba(120, 170, 255, 0.08)';
    ctx.fillRect(mid, bchart.T, bchart.R - mid, bchart.B - bchart.T);
    bchart.clip(() => {
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath(); ctx.moveTo(mid, bchart.T); ctx.lineTo(mid, bchart.B); ctx.stroke();
      const capAcid = s0.nBase0 * 1000, capBase = s0.nAcid0 * 1000;
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      if (capAcid > 0 && capAcid < reach) {
        ctx.beginPath(); ctx.moveTo(bchart.x(-capAcid), bchart.T); ctx.lineTo(bchart.x(-capAcid), bchart.B); ctx.stroke();
      }
      if (capBase > 0 && capBase < reach) {
        ctx.beginPath(); ctx.moveTo(bchart.x(capBase), bchart.T); ctx.lineTo(bchart.x(capBase), bchart.B); ctx.stroke();
      }
      ctx.setLineDash([]);
      const pred = [], predW = [];
      for (let i = 0; i <= 300; i++) {
        const x = -reach + (2 * reach * i) / 300;
        const s = x < 0 ? buf(-x, 0, -x / st.addC, 0) : buf(0, x, 0, x / st.addC);
        pred.push([x, s.pH]); predW.push([x, s.pHw]);
      }
      bchart.line(pred, 'rgba(255,200,87,0.35)', 1.5, [5, 4]);
      if (st.showWater) bchart.line(predW, 'rgba(110,170,255,0.3)', 1.5, [5, 4]);
      const pts = st.bData.map((d) => [d[0], d[1]]);
      const ptsW = st.bData.map((d) => [d[0], d[2]]);
      if (st.showWater) { bchart.line(ptsW, '#6eaaff', 2.5); ptsW.forEach((p) => bchart.dot(p[0], p[1], 3.5, '#6eaaff')); }
      bchart.line(pts, '#ffc857', 2.5);
      pts.forEach((p) => bchart.dot(p[0], p[1], 3.5, '#ffc857'));
    });
    bchart.text('Add HCl', bchart.L + 8, bchart.T + 16, '#ffb4a8');
    bchart.text('Add NaOH', bchart.R - 8, bchart.T + 16, '#b7d4ff', 'right');
    bchart.text('Buffer', bchart.R - 8, bchart.B - 28, '#ffc857', 'right', 'bold 15px "Segoe UI", sans-serif');
    if (st.showWater) bchart.text('Pure water', bchart.R - 8, bchart.B - 8, '#6eaaff', 'right', 'bold 15px "Segoe UI", sans-serif');
    if (s0.nBase0 > 0) bchart.text('buffer runs out', bchart.x(-s0.nBase0 * 1000), bchart.T + 32, 'rgba(255,255,255,0.7)', 'center');
    if (s0.nAcid0 > 0) bchart.text('buffer runs out', bchart.x(s0.nAcid0 * 1000), bchart.T + 32, 'rgba(255,255,255,0.7)', 'center');
    const now = buf();
    const xNow = st.baseMmol - st.acidMmol;
    bchart.text(`now ${ph(now.pH)}`, bchart.x(xNow), bchart.y(now.pH) - 10, '#ffc857', xNow > 0 ? 'right' : 'left');
  }

  function frame(dt) {
    step(dt);
    if (st.mode === 'titration') {
      drawFlask(dt);
      updateReplayUi();
    } else {
      $('tiZoom').classList.add('hidden');
      drawBeakers(dt);
    }
    syncParticles();
    pv.frame(dt);
    if (st.mode === 'titration') {
      syncBurette();
      pvB.frame(dt);
    } else if (st.showWater) {
      syncWater();
      pvB.frame(dt);
    }
    drawChart();
  }

  function show() { updateText(); }

  const SETUP = ['analyte', 'Ca', 'Va', 'Ct', 'indicator', 'unknownConc', 'hiddenCa', 'hiddenKa', 'attempts', 'showTheory', 'spectators',
    'buffer', 'bHA', 'bA', 'addC', 'showWater'];
  const RUN = ['Vt', 'nT', 'mixedTitrant', 'runCt', 'data', 'clock', 'tape', 'acidmL', 'basemL', 'acidMmol', 'baseMmol', 'bData', 'lastAdd'];
  const FIELDS = ['tiFlow', 'tiFlowOther', 'buAmount', 'tiAnsVeq', 'tiAnsCa', 'tiAnsKa'];

  function save() {
    const out = { fields: {}, fb: $('tiFeedback').innerHTML, warn: $('tiCtWarn').classList.contains('hidden') ? '' : $('tiCtWarn').textContent };
    for (const k of [...SETUP, ...RUN]) out[k] = st[k];
    for (const id of FIELDS) out.fields[id] = $(id).value;
    const extra = st.pending + st.drops.reduce((s, d) => s + d.vol, 0);
    if (extra > 0) out.extra = extra;
    return out;
  }

  function restore(d) {
    if (!ANALYTES[d.analyte] || !BUFFERS[d.buffer] || !(d.indicator in INDICATORS)) return;
    for (const k of SETUP) if (d[k] !== undefined) st[k] = d[k];
    $('tiAnalyte').value = st.analyte;
    $('tiCa').value = st.Ca; $('tiVa').value = String(st.Va); $('tiCt').value = st.Ct;
    $('tiIndicator').value = st.indicator;
    $('tiUnknown').checked = st.unknownConc;
    $('tiTheory').checked = st.showTheory;
    $('tiSpectators').checked = st.spectators;
    $('buSystem').value = st.buffer;
    $('buHA').value = st.bHA; $('buA').value = st.bA; $('buAddC').value = st.addC;
    $('buWater').checked = st.showWater;
    for (const id of FIELDS) if (d.fields?.[id] != null) $(id).value = d.fields[id];
    $('buAmountSide').value = $('buAmount').value;
    applyFlow();
    configure();
    resetBuffer();
    $('tiTheoryWrap').classList.toggle('hidden', st.mode !== 'titration' || practice());
    for (const k of RUN) if (d[k] !== undefined) st[k] = d[k];
    if (!st.bData.length) resetBuffer();
    if (d.extra > 0) addVolume(d.extra);
    $('tiFeedback').innerHTML = d.fb || '';
    if (d.warn) { $('tiCtWarn').textContent = d.warn; $('tiCtWarn').classList.remove('hidden'); }
    updateParticleLayout();
    updateText();
    updateReplayUi();
  }

  return { init, frame, show, key, save, restore };
})();
