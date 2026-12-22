'use strict';

const Cells = (() => {
  const { $, clamp, fit, fixed, sci, sup, parseNum, readouts, rgba, roundRect } = Lab;
  const F = 96485;
  const RT_F = 8.314 * 298.15 / F;
  const VOL = 0.100;
  const R_LOAD = 10;
  const M0 = 10.0;
  const CONCS = [0.001, 0.005, 0.010, 0.050, 0.10, 0.25, 0.50, 1.00, 1.50, 2.00];

  const METALS = {
    Ag: { name: 'Silver', ion: 'Ag⁺', n: 1, E: 0.80, M: 107.87, salt: 'AgNO₃', metal: [205, 210, 216], ionColor: '#e8e8e8', tint: null },
    Cu: { name: 'Copper', ion: 'Cu²⁺', n: 2, E: 0.34, M: 63.55, salt: 'Cu(NO₃)₂', metal: [200, 114, 63], ionColor: '#4aa0ff', tint: [40, 120, 230] },
    Pb: { name: 'Lead', ion: 'Pb²⁺', n: 2, E: -0.13, M: 207.2, salt: 'Pb(NO₃)₂', metal: [110, 116, 124], ionColor: '#c8c8d8', tint: null },
    Sn: { name: 'Tin', ion: 'Sn²⁺', n: 2, E: -0.14, M: 118.71, salt: 'Sn(NO₃)₂', metal: [185, 189, 193], ionColor: '#d8d0c0', tint: null },
    Ni: { name: 'Nickel', ion: 'Ni²⁺', n: 2, E: -0.25, M: 58.69, salt: 'Ni(NO₃)₂', metal: [169, 165, 151], ionColor: '#5fd07a', tint: [60, 180, 90] },
    Fe: { name: 'Iron', ion: 'Fe²⁺', n: 2, E: -0.44, M: 55.85, salt: 'Fe(NO₃)₂', metal: [126, 130, 135], ionColor: '#b8d890', tint: [150, 190, 110] },
    Zn: { name: 'Zinc', ion: 'Zn²⁺', n: 2, E: -0.76, M: 65.38, salt: 'Zn(NO₃)₂', metal: [154, 166, 176], ionColor: '#d0d8e0', tint: null },
    Al: { name: 'Aluminum', ion: 'Al³⁺', n: 3, E: -1.66, M: 26.98, salt: 'Al(NO₃)₃', metal: [211, 215, 219], ionColor: '#f0f0f0', tint: null },
    Mg: { name: 'Magnesium', ion: 'Mg²⁺', n: 2, E: -2.37, M: 24.31, salt: 'Mg(NO₃)₂', metal: [226, 228, 230], ionColor: '#f4f4f4', tint: null },
  };

  const st = {
    mode: 'galvanic', left: 'Zn', right: 'Cu', iL: 7, iR: 7,
    device: 'voltmeter', bridge: true, speed: 600, V: 2.0, I: 2.0,
    paused: false, runUntil: null, stopped: '',
    mass: { left: M0, right: M0 }, mol: { left: 0, right: 0 }, t: 0, q: 0,
    practice: false,
    electrons: [], bridgeIons: [], ions: { left: [], right: [] }, sparks: [], phase: 0,
  };

  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const lcm = (a, b) => (a * b) / gcd(a, b);
  const metalOf = (side) => METALS[st[side]];
  const conc = (side) => st.mol[side] / VOL;
  const other = (side) => (side === 'left' ? 'right' : 'left');
  const fmtC = (c) => (c >= 0.095 ? c.toFixed(2) : c >= 0.0095 ? c.toFixed(3) : c >= 0.00095 ? c.toFixed(4) : sci(c, 2));
  const coef = (k) => (k === 1 ? '' : String(k));

  // ---------------------------------------------------------------- electrochemistry

  function cellFor(anSide) {
    const caSide = other(anSide);
    const an = metalOf(anSide), ca = metalOf(caSide);
    const n = lcm(an.n, ca.n);
    const E0 = ca.E - an.E;
    const Q = Math.max(conc(anSide), 1e-9) ** (n / an.n) / Math.max(conc(caSide), 1e-9) ** (n / ca.n);
    return { anode: anSide, cathode: caSide, an, ca, n, E0, Q, E: E0 - (RT_F / n) * Math.log(Q) };
  }

  // Orientation of the spontaneous (galvanic) reaction at the current concentrations.
  function galv() {
    const lr = cellFor('left');
    return lr.E >= 0 ? lr : cellFor('right');
  }

  function circuit() {
    const g = galv();
    if (st.mode === 'galvanic') {
      const out = { g, anode: g.anode, cathode: g.cathode, E: g.E, I: 0 };
      if (!st.bridge || st.device === 'voltmeter' || g.E < 0.0005) return out;
      out.I = g.E / R_LOAD;
      return out;
    }
    const out = { g, anode: g.cathode, cathode: g.anode, need: g.E, I: 0 };
    if (st.bridge && st.V > g.E) out.I = st.I;
    return out;
  }

  // ---------------------------------------------------------------- setup

  function init() {
    const keys = Object.keys(METALS).sort((a, b) => METALS[b].E - METALS[a].E);
    const opts = keys.map((k) => `<option value="${k}">${METALS[k].name} (${k}) in ${METALS[k].salt}</option>`).join('');
    $('ceLeft').innerHTML = opts; $('ceRight').innerHTML = opts;
    $('ceLeft').value = st.left; $('ceRight').value = st.right;
    $('ceCL').value = st.iL; $('ceCR').value = st.iR;

    document.querySelectorAll('[data-cmode]').forEach((b) => b.addEventListener('click', () => {
      st.mode = b.dataset.cmode;
      document.querySelectorAll('[data-cmode]').forEach((x) => x.classList.toggle('active', x === b));
      $('ceGalvControls').classList.toggle('hidden', st.mode !== 'galvanic');
      $('ceElecControls').classList.toggle('hidden', st.mode !== 'electrolytic');
      reset();
    }));
    $('ceLeft').addEventListener('change', () => { st.left = $('ceLeft').value; reset(); });
    $('ceRight').addEventListener('change', () => { st.right = $('ceRight').value; reset(); });
    $('ceCL').addEventListener('input', () => { st.iL = +$('ceCL').value; reset(); });
    $('ceCR').addEventListener('input', () => { st.iR = +$('ceCR').value; reset(); });
    $('ceStandard').addEventListener('click', () => { st.iL = st.iR = 7; $('ceCL').value = 7; $('ceCR').value = 7; reset(); });
    document.querySelectorAll('[data-device]').forEach((b) => b.addEventListener('click', () => {
      st.device = b.dataset.device;
      document.querySelectorAll('[data-device]').forEach((x) => x.classList.toggle('active', x === b));
      st.stopped = st.stopped && st.device === 'bulb' ? st.stopped : '';
      update();
    }));
    $('ceBridge').addEventListener('change', () => { st.bridge = $('ceBridge').checked; update(); });
    $('ceSpeed').addEventListener('change', () => { st.speed = +$('ceSpeed').value; });
    $('ceV').addEventListener('input', () => { st.V = +$('ceV').value; update(); });
    $('ceI').addEventListener('input', () => { st.I = +$('ceI').value; update(); });
    $('cePause').addEventListener('click', () => { st.paused = !st.paused; update(); });
    $('ceReset').addEventListener('click', reset);
    $('ceRunTimed').addEventListener('click', () => {
      const min = parseNum($('ceRunMin').value);
      if (!(min > 0)) return;
      reset();
      st.runUntil = min * 60;
      st.paused = false;
      update();
    });
    $('cePractice').addEventListener('change', () => {
      st.practice = $('cePractice').checked;
      $('cePracticeBox').classList.toggle('hidden', !st.practice);
      $('ceFeedback').innerHTML = '';
      update();
    });
    $('ceCheck').addEventListener('click', check);
    reset();
  }

  function reset() {
    st.mass = { left: M0, right: M0 };
    st.mol = { left: CONCS[st.iL] * VOL, right: CONCS[st.iR] * VOL };
    st.t = 0; st.q = 0; st.stopped = ''; st.runUntil = null; st.paused = false;
    st.ions = { left: [], right: [] }; st.sparks = [];
    $('ceCLOut').textContent = `${fmtC(CONCS[st.iL])} M`;
    $('ceCROut').textContent = `${fmtC(CONCS[st.iR])} M`;
    $('ceFeedback').innerHTML = '';
    initBridge();
    update();
  }

  function initBridge() {
    st.bridgeIons = [];
    for (let i = 0; i < 16; i++) st.bridgeIons.push({ s: Math.random(), k: i % 2 ? 'K' : 'NO3', j: Math.random() * 6 });
    st.electrons = [];
    for (let i = 0; i < 16; i++) st.electrons.push(i / 16);
  }

  // ---------------------------------------------------------------- simulation

  function step(dt) {
    if (st.paused || st.stopped) return;
    let remaining = dt * st.speed;
    if (st.runUntil != null) remaining = Math.min(remaining, st.runUntil - st.t);
    let iter = 0, changed = false;
    while (remaining > 1e-9 && iter++ < 400) {
      const c = circuit();
      if (!c.I) break;
      const an = metalOf(c.anode), ca = metalOf(c.cathode);
      let used = remaining;
      let molE = c.I * used / F;
      const cap = 0.01 * ca.n * st.mol[c.cathode] + 1e-12;
      if (molE > cap) { molE = cap; used = molE * F / c.I; }
      const anodeAvail = (st.mass[c.anode] / an.M) * an.n;
      let gone = false;
      if (molE >= anodeAvail) { molE = anodeAvail; used = molE * F / c.I; gone = true; }
      st.mass[c.anode] -= (molE / an.n) * an.M;
      st.mol[c.anode] += molE / an.n;
      st.mass[c.cathode] += (molE / ca.n) * ca.M;
      st.mol[c.cathode] = Math.max(0, st.mol[c.cathode] - molE / ca.n);
      st.t += used; st.q += c.I * used; remaining -= used;
      changed = true;
      if (gone) { st.stopped = `The ${an.name.toLowerCase()} anode has completely dissolved.`; break; }
      if (conc(c.cathode) < 1e-4) {
        st.stopped = st.mode === 'galvanic'
          ? `The cell is dead: almost all the ${ca.ion} has been reduced.`
          : `Electrolysis stopped: almost no ${ca.ion} is left to reduce.`;
        break;
      }
      if (st.mode === 'galvanic' && galv().E < 0.0005) { st.stopped = 'The cell is dead: E = 0 because Q has reached K (equilibrium).'; break; }
      if (st.mode === 'electrolytic' && st.V <= galv().E) { st.stopped = 'The applied voltage is no longer enough to drive the reaction.'; break; }
    }
    if (st.runUntil != null && st.t >= st.runUntil - 1e-6) {
      st.paused = true;
      st.stopped = `Timed run finished: ${fixed(st.runUntil / 60, 1)} min.`;
      st.runUntil = null;
      changed = true;
    }
    if (changed) update();
  }

  // ---------------------------------------------------------------- text

  function halfText(c) {
    const { an, ca, n } = c;
    const ka = n / an.n, kc = n / ca.n;
    const same = st.left === st.right;
    const ox = `${coef(ka)}${st[c.anode]}(s) → ${coef(ka)}${an.ion}(aq) + ${n}e⁻`;
    const red = `${coef(kc)}${ca.ion}(aq) + ${n}e⁻ → ${coef(kc)}${st[c.cathode]}(s)`;
    const overall = same
      ? `Net: ${ca.ion}(aq, ${fmtC(conc(c.cathode))} M) → ${an.ion}(aq, ${fmtC(conc(c.anode))} M)`
      : `Overall: ${coef(ka)}${st[c.anode]}(s) + ${coef(kc)}${ca.ion}(aq) → ${coef(ka)}${an.ion}(aq) + ${coef(kc)}${st[c.cathode]}(s)`;
    return { ox, red, overall };
  }

  function kText(E0, n) {
    const log = (n * E0) / (2.303 * RT_F);
    if (Math.abs(log) < 3) return sci(10 ** log, 2);
    const e = Math.floor(log);
    return `${(10 ** (log - e)).toFixed(1)} × 10${sup(e)}`;
  }

  function update() {
    const c = circuit();
    const g = c.g;
    const elec = st.mode === 'electrolytic';
    const rx = elec ? { ...cellFor(c.anode) } : g;
    const ht = halfText(rx);
    const hide = st.practice;
    const sign = (x) => `${x >= 0 ? '+' : '−'}${fixed(Math.abs(x), 2)}`;
    const H = (x) => (hide ? '?' : x);

    $('ceTitle').textContent = elec ? 'Electrolytic cell: electrical energy forces a nonspontaneous reaction' : 'Galvanic cell: a spontaneous reaction produces electrical energy';
    const an = metalOf(c.anode), ca = metalOf(c.cathode);
    $('ceNotation').textContent = `Cell notation: ${st[c.anode]}(s) | ${an.ion}(${fmtC(conc(c.anode))} M) || ${ca.ion}(${fmtC(conc(c.cathode))} M) | ${st[c.cathode]}(s)`;
    $('ceHalf').innerHTML =
      `<div class="lbl ox">Anode (${elec ? '+' : '−'}) · oxidation · ${c.anode} side</div><div class="lbl red">Cathode (${elec ? '−' : '+'}) · reduction · ${c.cathode} side</div>` +
      `<div class="ox">${ht.ox}</div><div class="red">${ht.red}</div><div class="overall">${ht.overall}</div>`;

    const E0forced = elec ? -g.E0 : g.E0;
    const dG = (-rx.n * F * E0forced) / 1000;
    const masses = ['left', 'right'].map((s) => {
      const d = st.mass[s] - M0;
      return [`${st[s]} electrode (${s})`, hide ? `${fixed(st.mass[s], 1)} g` : `${fixed(st.mass[s], 3)} g (${d >= 0 ? '+' : '−'}${fixed(Math.abs(d), 3)})`];
    });
    const items = [];
    if (!elec) {
      items.push(['E°cell', H(`${sign(g.E0)} V`), true]);
      items.push([st.device === 'voltmeter' ? 'Voltmeter reads' : 'Cell voltage', H(`${st.bridge ? fixed(g.E, 3) : '0.000'} V`), true]);
      items.push(['ΔG°', H(`${fixed(dG, 0)} kJ/mol`)]);
      items.push(['K', H(kText(g.E0, g.n))]);
    } else {
      items.push(['E°cell (forced rxn)', H(`${sign(-g.E0)} V`), true]);
      items.push(['Minimum voltage', H(`${fixed(g.E, 2)} V`), true]);
      items.push(['ΔG°', H(`+${fixed(Math.abs(dG), 0)} kJ/mol`)]);
      items.push(['Applied', `${st.V.toFixed(2)} V`]);
    }
    items.push(['n (mol e⁻ per rxn)', String(rx.n)]);
    const I = st.stopped || st.paused ? 0 : c.I;
    items.push(['Current', `${I >= 0.1 || I === 0 ? I.toFixed(2) : I.toFixed(3)} A`]);
    items.push(['Time', timeText(st.t)]);
    items.push(['Charge passed', `${st.q >= 100 ? fixed(st.q, 0) : fixed(st.q, 1)} C`]);
    items.push(...masses);
    items.push([`[${metalOf('left').ion}] (left)`, `${fmtC(conc('left'))} M`]);
    items.push([`[${metalOf('right').ion}] (right)`, `${fmtC(conc('right'))} M`]);
    readouts($('ceReadouts'), items);

    let status;
    if (!st.bridge) status = 'Salt bridge removed: the circuit is open. Charge would build up in each beaker, so no current flows and the voltmeter reads 0.';
    else if (st.stopped) status = st.stopped;
    else if (!elec && st.device === 'voltmeter') status = 'A voltmeter draws almost no current, so it measures the cell potential without any reaction happening. Switch to the light bulb to let current flow.';
    else if (!elec && c.I === 0) status = 'No driving force: E = 0, so no current flows.';
    else if (elec && c.I === 0) status = `The applied ${st.V.toFixed(2)} V is not enough. The power supply must exceed ${fixed(g.E, 2)} V to force this reaction.`;
    else status = `${st.paused ? 'Paused. ' : ''}Current is flowing: the ${st[c.anode]} anode loses mass and the ${st[c.cathode]} cathode gains mass.${st.runUntil ? ` Timed run: ${timeText(st.runUntil)}.` : ''}`;
    $('ceStatus').textContent = status;
    $('cePause').textContent = st.paused ? 'Resume' : 'Pause';
    $('ceVOut').textContent = `${st.V.toFixed(2)} V`;
    $('ceIOut').textContent = `${st.I.toFixed(2)} A`;
    $('ceDeviceNote').textContent = st.device === 'voltmeter' ? 'Measures voltage; no current flows.' : `Current = E / R with a ${R_LOAD} Ω bulb.`;
    $('ceAnsMassLabel').firstChild.textContent = `Mass change of the cathode, ${st[c.cathode]} (g)`;
    $('ceAnsE').closest('label').firstChild.textContent = elec ? 'Minimum voltage needed (V)' : 'E°cell (V)';

    explain(c, rx);
    table(c);
  }

  function timeText(t) {
    if (t < 60) return `${fixed(t, 1)} s`;
    if (t < 3600) return `${fixed(t / 60, 1)} min`;
    return `${fixed(t / 3600, 2)} h`;
  }

  function explain(c, rx) {
    const g = c.g, elec = st.mode === 'electrolytic';
    const an = metalOf(c.anode), ca = metalOf(c.cathode);
    const same = st.left === st.right;
    const hide = st.practice;
    let html = `<h2>${elec ? 'How the electrolytic cell works' : 'How the galvanic cell works'}</h2><ul>`;
    if (!elec) {
      if (same) {
        html += `<li>Both half-cells use ${an.name.toLowerCase()}, so E°cell = 0. This is a <b>concentration cell</b>: the dilute side is the anode, and the reaction runs until both concentrations are equal.</li>`;
      } else {
        html += `<li>The half-reaction with the higher E° is reduced (cathode): ${ca.ion}/${st[c.cathode]} (${ca.E >= 0 ? '+' : '−'}${fixed(Math.abs(ca.E), 2)} V). The lower one is oxidized (anode): ${st[c.anode]} (${an.E >= 0 ? '+' : '−'}${fixed(Math.abs(an.E), 2)} V).</li>`;
        html += hide ? '<li>E°cell = E°cathode − E°anode. Do not multiply E° by the coefficients.</li>'
          : `<li><span class="calc">E°cell = E°cathode − E°anode = ${fixed(ca.E, 2)} − (${fixed(an.E, 2)}) = ${fixed(g.E0, 2)} V</span>. Do not multiply E° by the coefficients, even when balancing electrons.</li>`;
        html += hide ? '<li>E°cell &gt; 0 means ΔG° = −nFE° &lt; 0 and K &gt; 1.</li>'
          : `<li>E°cell &gt; 0, so <span class="calc">ΔG° = −nFE° = −(${rx.n})(96,485)(${fixed(g.E0, 2)}) = ${fixed(-rx.n * F * g.E0 / 1000, 0)} kJ/mol</span>: thermodynamically favorable, K &gt; 1.</li>`;
      }
      html += `<li>Electrons flow through the wire from the anode (${st[c.anode]}) to the cathode (${st[c.cathode]}). In the salt bridge, NO₃⁻ moves toward the anode and K⁺ toward the cathode to keep both solutions neutral.</li>`;
      const std = Math.abs(conc('left') - 1) < 1e-9 && Math.abs(conc('right') - 1) < 1e-9;
      if (!std || st.t > 0) {
        const Q = g.Q;
        html += `<li>Q = ${sci(Q, 2)}. ${Q < 1 ? 'Q &lt; 1, so E is greater than E°.' : Q > 1 ? 'Q &gt; 1, so E is less than E°.' : 'Q = 1, so E = E°.'} As the cell runs, Q rises toward K and E falls toward 0 (a dead battery).</li>`;
      }
    } else {
      html += `<li>The spontaneous direction would oxidize ${st[c.cathode]} and reduce ${an.ion}${same ? '' : ` (E°cell = +${fixed(g.E0, 2)} V)`}. The power supply pushes electrons the other way, forcing the reverse reaction${same ? '' : ` with E°cell = −${fixed(g.E0, 2)} V and ΔG° &gt; 0`}.</li>`;
      html += `<li>The supply must provide more than ${hide ? '|E°cell|' : `${fixed(g.E, 2)} V`}. In an electrolytic cell the anode is <b>positive</b> and the cathode is <b>negative</b>, but oxidation still happens at the anode and reduction at the cathode.</li>`;
      if (same) html += '<li>Same metal on both sides works like <b>electroplating</b>: metal dissolves from the anode and plates onto the cathode.</li>';
    }
    const molE = st.q / F;
    if (hide) {
      html += '<li>Mass from current: <span class="calc">q = I·t → mol e⁻ = q / 96,485 → mol metal = mol e⁻ / n → grams = mol × molar mass</span></li>';
    } else if (st.q > 0) {
      html += `<li><span class="calc">mol e⁻ = q / F = ${fixed(st.q, 0)} C ÷ 96,485 C/mol = ${sci(molE, 3)} mol</span>${elec ? ` (q = I·t = ${st.I.toFixed(2)} A × ${fixed(st.t, 0)} s)` : ''}</li>`;
      html += `<li><span class="calc">Cathode: ${sci(molE, 3)} mol e⁻ ÷ ${ca.n} = ${sci(molE / ca.n, 3)} mol ${st[c.cathode]} × ${ca.M} g/mol = +${fixed(molE / ca.n * ca.M, 3)} g</span></li>`;
      html += `<li><span class="calc">Anode: ${sci(molE, 3)} mol e⁻ ÷ ${an.n} = ${sci(molE / an.n, 3)} mol ${st[c.anode]} × ${an.M} g/mol = −${fixed(molE / an.n * an.M, 3)} g</span></li>`;
    } else {
      html += '<li>Let current flow to see the mass calculation: q = I·t, then mol e⁻ = q / F (F = 96,485 C/mol).</li>';
    }
    $('ceExplain').innerHTML = html + '</ul>';
  }

  function table(c) {
    const keys = Object.keys(METALS).sort((a, b) => METALS[b].E - METALS[a].E);
    $('ceTable').querySelector('tbody').innerHTML = keys.map((k) => {
      const m = METALS[k];
      const isA = st[c.anode] === k, isC = st[c.cathode] === k;
      const cls = isA && isC ? 'cathode' : isA ? 'anode' : isC ? 'cathode' : '';
      const tag = isA && isC ? 'BOTH' : isA ? 'ANODE' : isC ? 'CATHODE' : '';
      return `<tr class="${cls}"><td>${m.ion}(aq) + ${m.n === 1 ? '' : m.n}e⁻ → ${k}(s)${tag ? `<span class="tag">${tag}</span>` : ''}</td><td>${m.E >= 0 ? '+' : '−'}${fixed(Math.abs(m.E), 2)}</td></tr>`;
    }).join('');
  }

  function check() {
    const c = circuit();
    const g = c.g;
    const fb = [];
    const eAns = parseNum($('ceAnsE').value);
    if (isFinite(eAns)) {
      const target = st.mode === 'galvanic' ? g.E0 : g.E;
      const ok = Math.abs(eAns - target) <= 0.015 || (st.mode === 'electrolytic' && Math.abs(eAns - g.E0) <= 0.015);
      if (ok) fb.push(`<span class="good">${st.mode === 'galvanic' ? 'E°cell' : 'Voltage'} ✓</span> (${fixed(target, 2)} V)`);
      else if (Math.abs(eAns + target) <= 0.015) fb.push('<span class="bad">Sign ✗</span> A galvanic cell always has a positive E°cell. Subtract anode from cathode.');
      else if (Math.abs(eAns - (g.ca.E + g.an.E)) <= 0.015) fb.push('<span class="bad">✗</span> You added the potentials. Use E°cathode − E°anode.');
      else fb.push('<span class="bad">✗</span> Find each E° in the table; the higher one is the cathode.');
    }
    const mAns = parseNum($('ceAnsMass').value);
    if (isFinite(mAns)) {
      const actual = st.mass[c.cathode] - M0;
      if (st.q === 0) fb.push('Run the cell first, then predict the mass change.');
      else {
        const ok = Math.abs(mAns - actual) <= Math.max(0.002, 0.02 * Math.abs(actual));
        if (ok) fb.push(`<span class="good">Mass ✓</span> (${fixed(actual, 3)} g)`);
        else {
          const ca = metalOf(c.cathode);
          const molE = st.q / F;
          const wrongN = molE * ca.M;
          if (ca.n > 1 && Math.abs(mAns - wrongN) <= 0.02 * wrongN) fb.push(`<span class="bad">Mass ✗</span> Remember to divide mol e⁻ by ${ca.n} (${ca.ion} needs ${ca.n} electrons).`);
          else if (Math.abs(mAns - actual * 60) <= 0.03 * Math.abs(actual * 60) || Math.abs(mAns * 60 - actual) <= 0.03 * Math.abs(actual)) fb.push('<span class="bad">Mass ✗</span> Check your time units: t must be in seconds.');
          else fb.push('<span class="bad">Mass ✗</span> q = I·t (seconds) → mol e⁻ = q / 96,485 → ÷ n → × molar mass.');
        }
      }
    }
    if (!fb.length) fb.push('Enter a prediction first.');
    $('ceFeedback').innerHTML = fb.map((x) => `<div>${x}</div>`).join('');
  }

  // ---------------------------------------------------------------- drawing

  function polylineAt(pts, s) {
    let total = 0;
    const seg = [];
    for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(d); total += d; }
    let target = clamp(s, 0, 1) * total;
    for (let i = 0; i < seg.length; i++) {
      if (target <= seg[i]) { const t = target / seg[i]; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t]; }
      target -= seg[i];
    }
    return pts[pts.length - 1];
  }

  function draw(dt) {
    const { ctx, w, h } = fit($('ceCanvas'));
    ctx.fillStyle = '#12202b';
    ctx.fillRect(0, 0, w, h);
    const c = circuit();
    const elec = st.mode === 'electrolytic';
    const flowing = c.I > 0 && !st.paused && !st.stopped;
    st.phase += dt;

    const bw = Math.min(220, w * 0.32), bh = 170;
    const base = h - 46, top = base - bh, liq = top + 24;
    const X = { left: w * 0.25, right: w * 0.75 };
    const elX = { left: X.left - bw * 0.18, right: X.right + bw * 0.18 };
    const elTop = top - 64, elBot = base - 30;
    const wireY = 40;

    // beakers and solutions
    for (const side of ['left', 'right']) {
      const m = metalOf(side);
      const cx = X[side];
      const cc = conc(side);
      if (m.tint) ctx.fillStyle = rgba(m.tint, 0.04 + 0.55 * (1 - 10 ** (-0.6 * cc)));
      else ctx.fillStyle = 'rgba(190,215,235,0.16)';
      ctx.fillRect(cx - bw / 2, liq, bw, base - liq);
      ctx.strokeStyle = 'rgba(230,240,250,0.75)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx - bw / 2 - 5, top); ctx.lineTo(cx - bw / 2, top + 5); ctx.lineTo(cx - bw / 2, base);
      ctx.lineTo(cx + bw / 2, base); ctx.lineTo(cx + bw / 2, top + 5); ctx.lineTo(cx + bw / 2 + 5, top);
      ctx.stroke();
    }

    // salt bridge
    const sbL = X.left + bw * 0.26, sbR = X.right - bw * 0.26, sbTop = top - 22, sbBot = liq + 46;
    const sbPath = [[sbL, sbBot], [sbL, sbTop], [sbR, sbTop], [sbR, sbBot]];
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); sbPath.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (st.bridge) {
      ctx.strokeStyle = 'rgba(230,240,250,0.65)'; ctx.lineWidth = 20; ctx.stroke();
      ctx.strokeStyle = '#2a3e4c'; ctx.lineWidth = 16; ctx.stroke();
      ctx.strokeStyle = 'rgba(200,220,235,0.25)'; ctx.lineWidth = 16; ctx.stroke();
    } else {
      ctx.setLineDash([5, 6]); ctx.strokeStyle = 'rgba(230,240,250,0.3)'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.lineCap = 'butt';
    if (st.bridge) {
      const towardCathode = c.cathode === 'right' ? 1 : -1;
      for (const p of st.bridgeIons) {
        p.j += dt;
        const drift = flowing ? 0.06 * dt * (p.k === 'K' ? towardCathode : -towardCathode) : 0;
        p.s += drift + Math.sin(p.j * 2.3) * 0.0015;
        if (p.s > 1) p.s -= 1;
        if (p.s < 0) p.s += 1;
        const [x, y] = polylineAt(sbPath, p.s);
        ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 6.283);
        ctx.fillStyle = p.k === 'K' ? '#c18cff' : '#ff9f5a'; ctx.fill();
        ctx.fillStyle = '#10202c'; ctx.font = 'bold 8px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(p.k === 'K' ? '+' : '−', x, y + 3);
      }
      ctx.fillStyle = '#9fb0bc'; ctx.font = '11px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('salt bridge (KNO₃)', (sbL + sbR) / 2, sbTop - 14);
      if (flowing) {
        ctx.fillStyle = '#c18cff';
        ctx.fillText(`K⁺ ${c.cathode === 'right' ? '→' : '←'}`, (sbL + sbR) / 2 - 34, sbTop + 26);
        ctx.fillStyle = '#ff9f5a';
        ctx.fillText(`${c.anode === 'left' ? '←' : '→'} NO₃⁻`, (sbL + sbR) / 2 + 34, sbTop + 26);
      }
    } else {
      ctx.fillStyle = '#ffb4a8'; ctx.font = '11px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('salt bridge removed: open circuit', (sbL + sbR) / 2, sbTop - 6);
    }

    // ions in solution
    for (const side of ['left', 'right']) {
      const m = metalOf(side);
      const arr = st.ions[side];
      const want = Math.min(22, Math.round(14 * Math.sqrt(conc(side))));
      const x0 = X[side] - bw / 2 + 8, x1 = X[side] + bw / 2 - 8, y0 = liq + 8, y1 = base - 8;
      const ex = elX[side];
      const spawnAt = (atElectrode) => {
        const dir = side === 'left' ? 1 : -1;
        arr.push(atElectrode
          ? { x: ex + dir * 16, y: y0 + Math.random() * (y1 - y0), vx: 0, vy: 0, a: 0, tx: clamp(ex + dir * (40 + Math.random() * (bw * 0.6)), x0 + 10, x1 - 10) }
          : { x: x0 + Math.random() * (x1 - x0), y: y0 + Math.random() * (y1 - y0), vx: 0, vy: 0, a: 0 });
      };
      const free = arr.filter((p) => !p.plate && !p.dead);
      if (free.length < want - 1) spawnAt(false);
      if (free.length > want + 1) {
        const settled = free.filter((p) => p.tx == null);
        const pool = settled.length ? settled : free;
        pool[(Math.random() * pool.length) | 0].dead = true;
      }

      if (flowing) {
        const rate = clamp(c.I * 4, 0.6, 5);
        if (side === c.anode && Math.random() < rate * dt) spawnAt(true);
        if (side === c.cathode && Math.random() < rate * dt && free.length) {
          const p = free.reduce((best, q) => (Math.abs(q.x - ex) < Math.abs(best.x - ex) ? q : best), free[0]);
          p.plate = true;
        }
      }
      for (const p of arr) {
        if (p.plate) {
          const tx = ex + (side === 'left' ? 12 : -12);
          p.x += (tx - p.x) * Math.min(1, dt * 4);
          if (Math.abs(p.x - tx) < 3) { p.dead = true; st.sparks.push({ x: tx, y: p.y, t: 0 }); }
        } else {
          p.vx += (Math.random() - 0.5) * 120 * dt; p.vy += (Math.random() - 0.5) * 120 * dt;
          p.vx *= 0.97; p.vy *= 0.97;
          p.x += p.vx * dt; p.y += p.vy * dt;
          if (p.tx != null) {
            p.x += (p.tx - p.x) * Math.min(1, dt * 1.5);
            if (Math.abs(p.tx - p.x) < 4) p.tx = null;
          }
          if (p.x < x0) { p.x = x0; p.vx = Math.abs(p.vx); }
          if (p.x > x1) { p.x = x1; p.vx = -Math.abs(p.vx); }
          if (p.y < y0) { p.y = y0; p.vy = Math.abs(p.vy); }
          if (p.y > y1) { p.y = y1; p.vy = -Math.abs(p.vy); }
          if (Math.abs(p.x - ex) < 16) p.x = ex + (p.x < ex ? -16 : 16);
        }
        p.a = p.dead ? p.a - dt * 4 : Math.min(1, p.a + dt * 3);
        ctx.globalAlpha = clamp(p.a, 0, 1);
        ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, 6.283);
        ctx.fillStyle = m.ionColor; ctx.fill();
        ctx.fillStyle = '#10202c'; ctx.font = 'bold 8px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('+'.repeat(m.n), p.x, p.y + 3);
      }
      ctx.globalAlpha = 1;
      st.ions[side] = arr.filter((p) => !(p.dead && p.a <= 0));
    }

    // electrodes
    for (const side of ['left', 'right']) {
      const m = metalOf(side);
      const ew = clamp(24 * (st.mass[side] / M0), 3, 46);
      const ex = elX[side];
      const grad = ctx.createLinearGradient(ex - ew / 2, 0, ex + ew / 2, 0);
      grad.addColorStop(0, rgba(m.metal.map((v) => v * 0.7)));
      grad.addColorStop(0.5, rgba(m.metal));
      grad.addColorStop(1, rgba(m.metal.map((v) => v * 0.6)));
      ctx.fillStyle = grad;
      ctx.fillRect(ex - ew / 2, elTop, ew, elBot - elTop);
      ctx.fillStyle = '#10202c'; ctx.font = 'bold 12px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(st[side], ex, elTop + 20);
    }
    for (const s of st.sparks) {
      s.t += dt;
      ctx.strokeStyle = `rgba(255,240,180,${1 - s.t / 0.5})`; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(s.x, s.y, 3 + 10 * s.t, 0, 6.283); ctx.stroke();
    }
    st.sparks = st.sparks.filter((s) => s.t < 0.5);

    // wire and device
    const devX = w / 2;
    const wire = [[elX.left, elTop], [elX.left, wireY], [elX.right, wireY], [elX.right, elTop]];
    ctx.strokeStyle = '#c9a26a'; ctx.lineWidth = 3;
    ctx.beginPath(); wire.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();

    if (flowing) {
      const dir = c.anode === 'left' ? 1 : -1;
      const v = clamp(0.04 + c.I * 0.05, 0.04, 0.3);
      st.electrons = st.electrons.map((s) => (s + dir * v * dt + 1) % 1);
    }
    if (flowing) {
      for (const s of st.electrons) {
        const [x, y] = polylineAt(wire, s);
        if (Math.abs(x - devX) < 34 && y < wireY + 2) continue;
        ctx.beginPath(); ctx.arc(x, y, 4, 0, 6.283); ctx.fillStyle = '#ffe14d'; ctx.fill();
        ctx.fillStyle = '#10202c'; ctx.font = 'bold 7px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('−', x, y + 2.5);
      }
      ctx.fillStyle = '#ffe14d'; ctx.font = 'bold 12px "Segoe UI", sans-serif';
      const ax = c.anode === 'left' ? (elX.left + devX) / 2 : (elX.right + devX) / 2;
      ctx.fillText(c.anode === 'left' ? 'e⁻ →' : '← e⁻', ax, wireY - 10);
    }

    ctx.fillStyle = '#12202b';
    ctx.fillRect(devX - 34, wireY - 26, 68, 52);
    if (elec) {
      ctx.fillStyle = '#34444f';
      roundRect(ctx, devX - 46, wireY - 22, 92, 44, 6); ctx.fill();
      ctx.fillStyle = '#0e1a12';
      roundRect(ctx, devX - 36, wireY - 15, 72, 30, 4); ctx.fill();
      ctx.fillStyle = '#9fe8a8'; ctx.font = 'bold 12px "Cascadia Mono", Consolas, monospace'; ctx.textAlign = 'center';
      ctx.fillText(`${st.V.toFixed(2)} V`, devX, wireY - 1);
      ctx.font = '10px "Cascadia Mono", Consolas, monospace';
      ctx.fillText(`${(flowing ? c.I : 0).toFixed(2)} A`, devX, wireY + 11);
      const plusLeft = c.anode === 'left';
      ctx.font = 'bold 15px "Segoe UI", sans-serif';
      ctx.fillStyle = '#ff7a7a'; ctx.fillText('+', plusLeft ? devX - 56 : devX + 56, wireY - 6);
      ctx.fillStyle = '#7aa8ff'; ctx.fillText('−', plusLeft ? devX + 56 : devX - 56, wireY - 6);
      ctx.fillStyle = '#9fb0bc'; ctx.font = '11px "Segoe UI", sans-serif';
      ctx.fillText('power supply', devX, wireY + 36);
    } else if (st.device === 'voltmeter') {
      ctx.fillStyle = '#34444f';
      roundRect(ctx, devX - 40, wireY - 22, 80, 44, 6); ctx.fill();
      ctx.fillStyle = '#0e1a12';
      roundRect(ctx, devX - 32, wireY - 15, 64, 30, 4); ctx.fill();
      ctx.fillStyle = '#9fe8a8'; ctx.font = 'bold 14px "Cascadia Mono", Consolas, monospace'; ctx.textAlign = 'center';
      const reading = !st.bridge ? '0.000' : st.practice ? '?.???' : fixed(c.E, 3);
      ctx.fillText(`${reading} V`, devX, wireY + 5);
      ctx.fillStyle = '#9fb0bc'; ctx.font = '11px "Segoe UI", sans-serif';
      ctx.fillText('voltmeter', devX, wireY + 36);
    } else {
      const glow = flowing ? clamp(c.I * c.E * 12, 0, 1) : 0;
      if (glow > 0.01) {
        const gr = ctx.createRadialGradient(devX, wireY, 4, devX, wireY, 50);
        gr.addColorStop(0, `rgba(255,230,140,${0.9 * glow})`); gr.addColorStop(1, 'rgba(255,230,140,0)');
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(devX, wireY, 50, 0, 6.283); ctx.fill();
      }
      ctx.strokeStyle = 'rgba(230,240,250,0.8)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(devX, wireY - 4, 16, 0, 6.283); ctx.stroke();
      ctx.strokeStyle = glow > 0.01 ? '#ffd76a' : '#8a7a5a'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(devX - 7, wireY + 6); ctx.lineTo(devX - 5, wireY - 8); ctx.lineTo(devX, wireY - 2); ctx.lineTo(devX + 5, wireY - 8); ctx.lineTo(devX + 7, wireY + 6); ctx.stroke();
      ctx.fillStyle = '#6d7b86'; ctx.fillRect(devX - 7, wireY + 10, 14, 8);
      ctx.fillStyle = '#9fb0bc'; ctx.font = '11px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('light bulb', devX, wireY + 36);
    }

    // labels
    for (const side of ['left', 'right']) {
      const m = metalOf(side);
      const isAnode = c.anode === side;
      const pol = elec ? (isAnode ? '+' : '−') : (isAnode ? '−' : '+');
      ctx.textAlign = 'center';
      ctx.font = 'bold 12px "Segoe UI", sans-serif';
      ctx.fillStyle = isAnode ? '#ff9b80' : '#80b4ff';
      ctx.fillText(`${isAnode ? 'ANODE' : 'CATHODE'} (${pol}) · ${isAnode ? 'oxidation' : 'reduction'}`, X[side], base + 17);
      ctx.font = '11px "Segoe UI", sans-serif';
      ctx.fillStyle = '#c9d4dc';
      ctx.fillText(`${fmtC(conc(side))} M ${m.salt}`, X[side], base + 33);
      const sx = elX[side] + (side === 'left' ? -1 : 1) * 30;
      ctx.textAlign = side === 'left' ? 'right' : 'left';
      ctx.fillStyle = '#e8eef2';
      ctx.fillText(st.practice ? `${fixed(st.mass[side], 1)} g` : `${fixed(st.mass[side], 2)} g`, sx, elTop + 14);
    }
    ctx.textAlign = 'left'; ctx.fillStyle = '#7f909c'; ctx.font = '10px "Segoe UI", sans-serif';
    ctx.fillText(`${metalOf('left').ion} and ${metalOf('right').ion} shown; NO₃⁻ spectator ions and water not shown. Electrode widths are exaggerated.`, 10, h - 4);
  }

  function frame(dt) {
    step(dt);
    draw(dt);
  }

  function show() { update(); }

  return { init, frame, show };
})();
