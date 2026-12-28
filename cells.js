'use strict';

const Cells = (() => {
  const { $, clamp, fit, fixed, sci, sup, parseNum, readouts, rgba, roundRect } = Lab;
  const F = 96485;
  const RT_F = 8.314 * 298.15 / F;
  const VOL = 0.100;
  const M0 = 10.0;
  const LOW_V = 'The applied voltage is no longer enough to drive the reaction.';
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
    on: false, R: 5, bridge: true, speed: 600, V: 2.0, I: 2.0,
    paused: false, runUntil: null, stopped: '',
    mass: { left: M0, right: M0 }, mol: { left: 0, right: 0 }, t: 0, q: 0,
    practice: false,
    electrons: [], bridgeIons: [], ions: { left: [], right: [] }, sparks: [], phase: 0,
    surf: null, rodE: [], evT: 0,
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
      if (!st.bridge || !st.on || g.E < 0.0005) return out;
      out.I = g.E / st.R;
      return out;
    }
    const out = { g, anode: g.cathode, cathode: g.anode, need: g.E, I: 0 };
    if (st.bridge && st.on && st.V > g.E) out.I = st.I;
    return out;
  }

  // ---------------------------------------------------------------- setup

  function init() {
    const keys = Object.keys(METALS).sort((a, b) => METALS[b].E - METALS[a].E);
    const opts = keys.map((k) => `<option value="${k}">${METALS[k].name} (${k})</option>`).join('');
    $('ceLeft').innerHTML = opts; $('ceRight').innerHTML = opts;
    $('ceLeft').value = st.left; $('ceRight').value = st.right;
    $('ceCL').value = st.iL; $('ceCR').value = st.iR;

    document.querySelectorAll('[data-cmode]').forEach((b) => b.addEventListener('click', () => {
      st.mode = b.dataset.cmode;
      document.querySelectorAll('[data-cmode]').forEach((x) => x.classList.toggle('active', x === b));
      st.on = false;
      $('ceGalvControls').classList.toggle('hidden', st.mode !== 'galvanic');
      $('ceElecControls').classList.toggle('hidden', st.mode !== 'electrolytic');
      $('ceTimed').classList.toggle('hidden', st.mode !== 'electrolytic');
      reset();
    }));
    $('ceLeft').addEventListener('change', () => { st.left = $('ceLeft').value; reset(); });
    $('ceRight').addEventListener('change', () => { st.right = $('ceRight').value; reset(); });
    $('ceCL').addEventListener('input', () => { st.iL = +$('ceCL').value; reset(); });
    $('ceCR').addEventListener('input', () => { st.iR = +$('ceCR').value; reset(); });
    $('ceStandard').addEventListener('click', () => { st.iL = st.iR = 7; $('ceCL').value = 7; $('ceCR').value = 7; reset(); });
    $('ceSwitch').addEventListener('click', toggleSwitch);
    $('cePower').addEventListener('click', toggleSwitch);
    $('ceR').addEventListener('input', () => {
      st.R = +$('ceR').value;
      update();
    });
    const cv = $('ceCanvas');
    const overSwitch = (e) => {
      if (!st.hit) return false;
      const r = cv.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      return Math.abs(x - st.hit.x) < st.hit.w && Math.abs(y - st.hit.y) < 26;
    };
    cv.addEventListener('click', (e) => { if (overSwitch(e)) toggleSwitch(); });
    cv.addEventListener('mousemove', (e) => { cv.style.cursor = overSwitch(e) ? 'pointer' : ''; });
    $('ceBridge').addEventListener('click', () => { st.bridge = !st.bridge; update(); });
    $('ceSpeed').addEventListener('change', () => { st.speed = +$('ceSpeed').value; });
    $('ceV').addEventListener('input', () => {
      st.V = +$('ceV').value;
      if (st.stopped === LOW_V && st.V > galv().E) st.stopped = '';
      update();
    });
    $('ceI').addEventListener('input', () => { st.I = +$('ceI').value; update(); });
    $('ceReset').addEventListener('click', () => { st.on = false; reset(); });
    $('ceRunTimed').addEventListener('click', () => {
      const min = parseNum($('ceRunMin').value);
      if (!(min > 0)) return;
      reset();
      st.runUntil = min * 60;
      st.on = true;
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

  function toggleSwitch() {
    st.on = !st.on;
    update();
  }

  function reset() {
    st.mass = { left: M0, right: M0 };
    st.mol = { left: CONCS[st.iL] * VOL, right: CONCS[st.iR] * VOL };
    st.t = 0; st.q = 0; st.stopped = ''; st.runUntil = null; st.paused = false;
    st.ions = { left: [], right: [] }; st.sparks = []; st.rodE = []; st.evT = 0;
    st.surf = { left: newSurf(), right: newSurf() };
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
      if (st.mode === 'electrolytic' && st.V <= galv().E) { st.stopped = LOW_V; break; }
    }
    if (st.runUntil != null && st.t >= st.runUntil - 1e-6) {
      st.on = false;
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

    $('ceTitle').textContent = elec ? 'Electrolytic cell: a power supply forces a reaction to happen' : 'Galvanic cell: a chemical reaction makes electricity';
    const an = metalOf(c.anode), ca = metalOf(c.cathode);
    $('ceNotation').textContent = `Cell notation: ${st[c.anode]}(s) | ${an.ion}(${fmtC(conc(c.anode))} M) || ${ca.ion}(${fmtC(conc(c.cathode))} M) | ${st[c.cathode]}(s)`;

    for (const [side, k] of [['left', 'L'], ['right', 'R']]) {
      const isA = c.anode === side;
      const m = metalOf(side);
      const d = st.mass[side] - M0;
      $('ceSide' + k).classList.toggle('anode', isA);
      $('ceSide' + k).classList.toggle('cathode', !isA);
      $('ceRole' + k).innerHTML = isA
        ? `Anode · oxidation<small>${m.name} gives up electrons</small>`
        : `Cathode · reduction<small>${m.ion} ions take in electrons</small>`;
      const mass = hide ? `Mass: ${fixed(st.mass[side], 1)} g`
        : `Mass: ${fixed(st.mass[side], 2)} g${Math.abs(d) >= 0.0005 ? ` (${d > 0 ? '+' : '−'}${fixed(Math.abs(d), 3)} g)` : ''}`;
      $('ceRxn' + k).innerHTML = `${isA ? ht.ox : ht.red}<span>${mass}</span>`;
    }
    $('ceOverall').textContent = ht.overall;

    const E0forced = elec ? -g.E0 : g.E0;
    const dG = (-rx.n * F * E0forced) / 1000;
    const I = st.stopped || st.paused ? 0 : c.I;
    const items = [];
    if (!elec) items.push(['Cell voltage', H(`${st.bridge ? fixed(g.E, 2) : '0.00'} V`), true]);
    else items.push(['Voltage needed', H(`${fixed(g.E, 2)} V`), true]);
    items.push(['Current', I > 0 && I < 0.01 ? `${(I * 1000).toFixed(2)} mA` : `${I >= 0.1 || I === 0 ? I.toFixed(2) : I.toFixed(3)} A`]);
    items.push(['Time', timeText(st.t)]);
    readouts($('ceReadouts'), items);

    const extra = elec
      ? [['E°cell (forced rxn)', H(`${sign(-g.E0)} V`)], ['ΔG°', H(`+${fixed(Math.abs(dG), 0)} kJ/mol`)]]
      : [['E°cell', H(`${sign(g.E0)} V`)], ['ΔG°', H(`${fixed(dG, 0)} kJ/mol`)], ['K', H(kText(g.E0, g.n))]];
    extra.push(['n (mol e⁻)', String(rx.n)]);
    extra.push(['Charge passed', `${st.q >= 100 ? fixed(st.q, 0) : fixed(st.q, 1)} C`]);
    readouts($('ceExtra'), extra);

    let status;
    if (!st.bridge) status = 'Without the salt bridge, the circuit is broken and no current flows.';
    else if (st.stopped) status = st.stopped;
    else if (!elec && !st.on) status = 'The switch is off, so the voltmeter just reads the voltage. Turn on the light bulb to let electrons flow.';
    else if (elec && !st.on) status = 'The power supply is off. Set the voltage and current, then turn it on to start the reaction.';
    else if (!elec && c.I === 0) status = 'There is no voltage difference, so no current flows.';
    else if (elec && c.I === 0) status = hide ? 'Raise the voltage until the reaction starts.' : `Raise the voltage above ${fixed(g.E, 2)} V to start the reaction.`;
    else {
      const path = st.left === st.right ? 'from the anode to the cathode' : `from ${an.name.toLowerCase()} to ${ca.name.toLowerCase()}`;
      status = `${st.paused ? 'Paused. ' : ''}Electrons flow ${path}. The anode shrinks and the cathode grows.${st.runUntil ? ` Timed run: ${timeText(st.runUntil)}.` : ''}`;
    }
    $('ceStatus').textContent = status;
    $('ceBridge').textContent = st.bridge ? 'Remove salt bridge' : 'Put salt bridge back';
    $('ceBridge').classList.toggle('on', !st.bridge);
    for (const [id, what] of [['ceSwitch', 'light bulb'], ['cePower', 'power supply']]) {
      const sw = $(id);
      sw.textContent = `Turn ${st.on ? 'off' : 'on'} the ${what}`;
      sw.setAttribute('aria-pressed', String(st.on));
      sw.classList.toggle('primary', !st.on);
      sw.classList.toggle('next-action', !st.on && st.bridge && st.t === 0);
    }
    $('ceROut').textContent = `${st.R} Ω`;
    $('ceVOut').textContent = `${st.V.toFixed(2)} V`;
    if (elec) {
      $('ceVMark').classList.toggle('hidden', hide);
      $('cePush').classList.toggle('hidden', hide);
      const need = clamp(g.E / 4, 0, 1);
      const ok = st.V > g.E;
      $('ceVMark').style.setProperty('--at', need);
      $('cePushCell').style.width = `${need * 100}%`;
      $('cePushLine').style.left = `${need * 100}%`;
      $('cePushSupply').style.width = `${st.V / 4 * 100}%`;
      $('cePushCellV').textContent = `${fixed(g.E, 2)} V`;
      $('cePushSupplyV').textContent = `${st.V.toFixed(2)} V`;
      $('cePush').classList.toggle('ok', ok);
      $('cePushNote').textContent = ok
        ? `Past the red line. The power supply pushes harder than the cell, so it can reverse the reaction.`
        : `Move the voltage past the red line at ${fixed(g.E, 2)} V. Until then, the cell pushes back harder.`;
    }
    $('ceIOut').textContent = `${st.I.toFixed(2)} A`;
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
      html += '<li>The current depends on the cell voltage and the resistance of the circuit: I = E / R. As the cell runs down, E falls, so the current falls too. Real lab cells produce much smaller currents than this model.</li>';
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

  const SEG = 24;
  const HALF = 13;

  function newSurf() {
    const mk = () => Array.from({ length: SEG }, () => 0.6 + Math.random() * 0.8);
    return { w: [mk(), mk()], shown: 0, glow: [new Array(SEG).fill(0), new Array(SEG).fill(0)] };
  }

  // Visual thickness change for the submerged part, exaggerated so small changes are visible.
  function targetDelta(side) {
    const d = (st.mass[side] - M0) / M0;
    if (Math.abs(d) < 1e-6) return 0;
    const mag = Math.min(1, 1.25 * Math.abs(d) ** 0.38);
    return d > 0 ? 20 * mag : -(HALF - 1.5) * mag;
  }

  function segHalf(side, edge, i) {
    const s = st.surf[side];
    const arr = s.w[edge];
    let mean = 0;
    for (let k = 0; k < SEG; k++) mean += arr[k];
    mean /= SEG;
    const local = arr[i] / mean;
    return Math.max(1.2, HALF + s.shown * local);
  }

  function bump(side, edge, i) {
    const s = st.surf[side];
    const arr = s.w[edge];
    for (let k = -2; k <= 2; k++) {
      const j = i + k;
      if (j < 0 || j >= SEG) continue;
      arr[j] += 0.35 * (1 - Math.abs(k) / 3);
    }
    // Keep the profile from drifting too far.
    for (let k = 0; k < SEG; k++) arr[k] = 1 + (arr[k] - 1) * 0.97;
    s.glow[edge][i] = 1;
    s.shown += (targetDelta(side) - s.shown) * 0.5;
  }

  function draw(dt) {
    const { ctx, w, h } = fit($('ceCanvas'));
    ctx.fillStyle = '#12202b';
    ctx.fillRect(0, 0, w, h);
    const c = circuit();
    const elec = st.mode === 'electrolytic';
    const flowing = c.I > 0 && !st.paused && !st.stopped;
    if (st.paused) dt = 0;
    st.phase += dt;

    const bw = Math.min(260, w * 0.34), bh = 190;
    const base = h - 50, top = base - bh, liq = top + 22;
    const X = { left: w * 0.25, right: w * 0.75 };
    const elX = { left: X.left - bw * 0.08, right: X.right + bw * 0.08 };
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
    const sbL = X.left + bw * 0.32, sbR = X.right - bw * 0.32, sbTop = top - 22, sbBot = liq + 46;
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
        const drift = flowing ? (elec ? 0.07 : clamp(0.03 + c.I * 0.12, 0.03, 0.25)) * dt * (p.k === 'K' ? towardCathode : -towardCathode) : 0;
        p.s += drift + (flowing ? 0 : Math.sin(p.j * 2.3) * 0.04 * dt);
        if (p.s > 1) p.s -= 1;
        if (p.s < 0) p.s += 1;
        let [x, y] = polylineAt(sbPath, p.s);
        const lane = p.k === 'K' ? -3.5 : 3.5;
        if (Math.abs(y - sbTop) < 0.5) y += lane; else x += lane;
        ctx.beginPath(); ctx.arc(x, y, 4, 0, 6.283);
        ctx.fillStyle = p.k === 'K' ? '#c18cff' : '#ff9f5a'; ctx.fill();
        ctx.fillStyle = '#10202c'; ctx.font = 'bold 8px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(p.k === 'K' ? '+' : '−', x, y + 3);
      }
      ctx.fillStyle = '#c9d4dc'; ctx.font = '600 13px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('Salt bridge', (sbL + sbR) / 2, sbTop - 16);
      if (flowing) {
        ctx.fillStyle = '#c18cff';
        ctx.fillText(`K⁺ ${c.cathode === 'right' ? '→' : '←'}`, (sbL + sbR) / 2 - 34, sbTop + 26);
        ctx.fillStyle = '#ff9f5a';
        ctx.fillText(`${c.anode === 'left' ? '←' : '→'} NO₃⁻`, (sbL + sbR) / 2 + 34, sbTop + 26);
      }
    } else {
      ctx.fillStyle = '#ffb4a8'; ctx.font = '600 13px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('No salt bridge', (sbL + sbR) / 2, sbTop - 8);
    }

    // electrode surfaces
    const segH = (elBot - liq) / SEG;
    const segY = (i) => liq + (i + 0.5) * segH;
    const segAt = (y) => clamp(Math.floor((y - liq) / segH), 0, SEG - 1);
    const edgeX = (side, edge, i) => elX[side] + (edge ? 1 : -1) * segHalf(side, edge, i);
    for (const side of ['left', 'right']) {
      const s = st.surf[side];
      s.shown += (targetDelta(side) - s.shown) * Math.min(1, dt * (flowing ? 0.6 : 3));
      for (const g of s.glow) for (let i = 0; i < SEG; i++) g[i] = Math.max(0, g[i] - dt * 1.8);
    }

    // paired oxidation / reduction events
    let events = 0;
    if (flowing) {
      const speedK = clamp(Math.log10(st.speed + 1) / 2.8, 0.35, 1.2);
      const rate = elec ? clamp((1.6 + c.I * 1.2) * speedK, 0.6, 4.5) : clamp((0.6 + c.I * 4) * speedK, 0.4, 7);
      st.evT += rate * dt;
      events = Math.floor(st.evT);
      st.evT -= events;
    }

    const drawIon = (p, m) => {
      const r = 6.5 * (p.scale ?? 1);
      ctx.globalAlpha = clamp(p.a, 0, 1);
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.283);
      ctx.fillStyle = m.ionColor; ctx.fill();
      if (p.metal > 0) {
        ctx.globalAlpha = clamp(p.a, 0, 1) * p.metal;
        ctx.fillStyle = rgba(m.metal); ctx.fill();
        ctx.globalAlpha = clamp(p.a, 0, 1);
      }
      if ((p.metal ?? 0) < 0.5) {
        ctx.fillStyle = '#10202c'; ctx.font = 'bold 8px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(m.n === 1 ? '+' : `${m.n}+`, p.x, p.y + 3);
      }
      ctx.globalAlpha = 1;
    };

    // ions in solution
    for (const side of ['left', 'right']) {
      const m = metalOf(side);
      const arr = st.ions[side];
      const want = Math.min(28, Math.round(15 * Math.sqrt(conc(side))));
      const x0 = X[side] - bw / 2 + 9, x1 = X[side] + bw / 2 - 9, y0 = liq + 9, y1 = base - 9;
      const ex = elX[side];
      const inward = side === 'left' ? 1 : 0;
      const spawn = () => {
        const leftN = arr.filter((p) => p.x < ex).length;
        const goLeft = leftN < arr.length / 2;
        const lo = goLeft ? x0 : ex + HALF + 14, hi = goLeft ? ex - HALF - 14 : x1;
        arr.push({ x: lo + Math.random() * (hi - lo), y: y0 + Math.random() * (y1 - y0), vx: 0, vy: 0, a: 0 });
      };
      let free = arr.filter((p) => !p.mode && !p.dead);
      if (!arr.length) { for (let i = 0; i < want; i++) spawn(); free = arr.slice(); }
      else if (free.length < want - 1 && Math.random() < dt * 8) spawn();
      else if (free.length > want + 2 && Math.random() < dt * 6) {
        const far = free.reduce((b, q) => (Math.abs(q.x - ex) > Math.abs(b.x - ex) ? q : b), free[0]);
        far.dead = true;
      }

      for (let e = 0; e < events; e++) {
        const edge = Math.random() < 0.5 ? inward : 1 - inward;
        const i = 1 + ((Math.random() * (SEG - 2)) | 0);
        if (side === c.anode) {
          const dir = edge ? 1 : -1;
          bump(side, edge, i);
          const room = dir > 0 ? x1 - ex : ex - x0;
          const tx = clamp(ex + dir * (HALF + 14 + Math.random() * Math.max(10, room - HALF - 14)), x0, x1);
          arr.push({ x: edgeX(side, edge, i), y: segY(i), vx: 0, vy: 0, a: 1, mode: 'leave', t: 0, metal: 1, tx, ty: clamp(segY(i) + (Math.random() - 0.5) * 80, y0, y1) });
          for (let k = 0; k < m.n; k++) st.rodE.push({ side, y: segY(i) + k * 5, to: elTop, delay: k * 0.08 });
          st.sparks.push({ x: edgeX(side, edge, i), y: segY(i), t: 0, col: '255,155,128' });
        } else {
          const pool = arr.filter((p) => !p.mode && !p.dead);
          if (!pool.length) break;
          const ty = segY(i);
          const p = pool.reduce((b, q) => (Math.hypot(q.x - ex, q.y - ty) < Math.hypot(b.x - ex, b.y - ty) ? q : b), pool[0]);
          p.mode = 'plate'; p.edge = p.x < ex ? 0 : 1; p.i = i; p.t = 0;
          for (let k = 0; k < m.n; k++) st.rodE.push({ side, y: elTop - k * 5, to: ty, delay: k * 0.08 });
        }
      }

      for (const p of arr) {
        if (p.mode === 'plate') {
          const dir = p.edge ? 1 : -1;
          const tx = edgeX(side, p.edge, p.i) + dir * 4, ty = segY(p.i);
          const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
          if (!flowing && !st.paused && !p.land) { p.mode = null; continue; }
          if (p.land || d < 2) {
            if (!p.land) {
              p.land = true; p.t = 0;
              bump(side, p.edge, p.i);
              st.sparks.push({ x: tx, y: ty, t: 0, col: '128,180,255' });
            }
            p.t += dt;
            p.x = edgeX(side, p.edge, p.i) + dir * 2; p.y = ty;
            p.metal = clamp(p.t / 0.25, 0, 1);
            p.scale = 1 - 0.5 * clamp(p.t / 0.4, 0, 1);
            if (p.t > 0.4) { p.dead = true; p.a = 0; }
          } else {
            const v = Math.min(d, (60 + d * 1.5) * dt);
            p.x += dx / d * v; p.y += dy / d * v;
            p.a = Math.min(1, p.a + dt * 3);
          }
          continue;
        }
        if (p.mode === 'leave') {
          p.t += dt;
          p.metal = 1 - clamp(p.t / 0.5, 0, 1);
          const k = Math.min(1, dt * 1.6);
          p.x += (p.tx - p.x) * k; p.y += (p.ty - p.y) * k;
          if (p.t > 1.6) { p.mode = null; p.metal = 0; }
          continue;
        }
        p.vx += (Math.random() - 0.5) * 260 * dt; p.vy += (Math.random() - 0.5) * 260 * dt;
        const damp = Math.exp(-1.8 * dt);
        p.vx *= damp; p.vy *= damp;
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.x < x0) { p.x = x0; p.vx = Math.abs(p.vx); }
        if (p.x > x1) { p.x = x1; p.vx = -Math.abs(p.vx); }
        if (p.y < y0) { p.y = y0; p.vy = Math.abs(p.vy); }
        if (p.y > y1) { p.y = y1; p.vy = -Math.abs(p.vy); }
        if (p.y < elBot + 7) {
          const edge = p.x < ex ? 0 : 1;
          const lim = segHalf(side, edge, segAt(p.y)) + 7;
          if (Math.abs(p.x - ex) < lim) { p.x = ex + (edge ? lim : -lim); p.vx = (edge ? 1 : -1) * Math.abs(p.vx); }
        }
        p.a = p.dead ? p.a - dt * 2.5 : Math.min(1, p.a + dt * 2.5);
      }
      for (const p of arr) if (!p.mode) drawIon(p, m);
      st.ions[side] = arr.filter((p) => !(p.dead && p.a <= 0));
    }

    // electrodes
    for (const side of ['left', 'right']) {
      const m = metalOf(side);
      const ex = elX[side];
      const s = st.surf[side];
      const shade = (k) => rgba(m.metal.map((v) => Math.min(255, v * k)));
      const outline = () => {
        ctx.beginPath();
        ctx.moveTo(ex - HALF, elTop);
        ctx.lineTo(ex - HALF, liq);
        for (let i = 0; i < SEG; i++) ctx.lineTo(edgeX(side, 0, i), segY(i));
        ctx.lineTo(edgeX(side, 0, SEG - 1), elBot);
        ctx.lineTo(edgeX(side, 1, SEG - 1), elBot);
        for (let i = SEG - 1; i >= 0; i--) ctx.lineTo(edgeX(side, 1, i), segY(i));
        ctx.lineTo(ex + HALF, liq);
        ctx.lineTo(ex + HALF, elTop);
        ctx.closePath();
      };
      const grad = ctx.createLinearGradient(ex - HALF - 10, 0, ex + HALF + 10, 0);
      grad.addColorStop(0, shade(0.7));
      grad.addColorStop(0.5, shade(1));
      grad.addColorStop(1, shade(0.62));

      if (s.shown > 0.3) {
        // New metal plated onto the original rod.
        outline();
        ctx.fillStyle = shade(1.25);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.stroke();
        ctx.save();
        outline(); ctx.clip();
        ctx.fillStyle = shade(0.7);
        for (let i = 0; i < SEG; i++) {
          for (const edge of [0, 1]) {
            const hw = segHalf(side, edge, i);
            for (let r = HALF + 2; r < hw; r += 5) {
              ctx.beginPath();
              ctx.arc(ex + (edge ? r : -r), segY(i) + ((i + r) % 2 ? 1.5 : -1.5), 1.4, 0, 6.283);
              ctx.fill();
            }
          }
        }
        ctx.restore();
        ctx.fillStyle = grad;
        ctx.fillRect(ex - HALF, elTop, HALF * 2, elBot - elTop);
      } else {
        outline();
        ctx.fillStyle = grad;
        ctx.fill();
      }

      // Flash where atoms just left or arrived.
      for (const edge of [0, 1]) {
        for (let i = 0; i < SEG; i++) {
          const gl = s.glow[edge][i];
          if (gl <= 0) continue;
          ctx.fillStyle = s.shown >= 0 && side === c.cathode ? `rgba(190,220,255,${gl * 0.8})` : `rgba(255,170,140,${gl * 0.8})`;
          ctx.beginPath(); ctx.arc(edgeX(side, edge, i), segY(i), 3.5, 0, 6.283); ctx.fill();
        }
      }

      // Original size for comparison.
      if (Math.abs(s.shown) > 0.8) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = s.shown > 0 ? 'rgba(16,32,44,0.7)' : 'rgba(230,240,250,0.6)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(ex - HALF, liq); ctx.lineTo(ex - HALF, elBot); ctx.lineTo(ex + HALF, elBot); ctx.lineTo(ex + HALF, liq);
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = '#10202c'; ctx.font = 'bold 12px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(st[side], ex, elTop + 20);
    }

    // Electrons travelling inside the rods.
    for (const e of st.rodE) {
      if (e.delay > 0) { e.delay -= dt; continue; }
      const dir = Math.sign(e.to - e.y);
      e.y += dir * 260 * dt;
      if ((dir > 0 && e.y >= e.to) || (dir < 0 && e.y <= e.to)) e.done = true;
      if (Math.abs(e.y - (elTop + 16)) < 9) continue;
      ctx.beginPath(); ctx.arc(elX[e.side], e.y, 3, 0, 6.283);
      ctx.fillStyle = '#ffe14d'; ctx.fill();
      ctx.strokeStyle = 'rgba(16,32,44,0.6)'; ctx.lineWidth = 1; ctx.stroke();
    }
    st.rodE = st.rodE.filter((e) => !e.done);

    for (const side of ['left', 'right']) {
      for (const p of st.ions[side]) if (p.mode) drawIon(p, metalOf(side));
    }
    for (const s of st.sparks) {
      s.t += dt;
      ctx.strokeStyle = `rgba(${s.col},${Math.max(0, 1 - s.t / 0.6)})`; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(s.x, s.y, 3 + 12 * s.t, 0, 6.283); ctx.stroke();
    }
    st.sparks = st.sparks.filter((s) => s.t < 0.6);

    // wire and device
    const mid = w / 2;
    const span = clamp((elX.right - elX.left) * 0.3, 70, 130);
    const devX = elec ? mid : mid + span * 0.35;
    const swX = mid - span * 0.4;
    const swHalf = 16;
    const wire = [[elX.left, elTop], [elX.left, wireY], [elX.right, wireY], [elX.right, elTop]];
    ctx.strokeStyle = '#c9a26a'; ctx.lineWidth = 3;
    ctx.beginPath(); wire.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();

    if (flowing) {
      const dir = c.anode === 'left' ? 1 : -1;
      const v = elec ? clamp(0.04 + c.I * 0.05, 0.04, 0.3) : clamp(0.025 + c.I * 0.15, 0.025, 0.32);
      st.electrons = st.electrons.map((s) => (s + dir * v * dt + 1) % 1);
    }
    if (flowing || (st.paused && c.I > 0 && !st.stopped)) {
      for (const s of st.electrons) {
        const [x, y] = polylineAt(wire, s);
        if (Math.abs(x - devX) < (elec ? 34 : 20) && y < wireY + 2) continue;
        ctx.beginPath(); ctx.arc(x, y, 6.5, 0, 6.283); ctx.fillStyle = 'rgba(255,225,77,0.22)'; ctx.fill();
        ctx.beginPath(); ctx.arc(x, y, 4, 0, 6.283); ctx.fillStyle = '#ffe14d'; ctx.fill();
        ctx.fillStyle = '#10202c'; ctx.font = 'bold 7px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('−', x, y + 2.5);
      }
      ctx.fillStyle = '#ffe14d'; ctx.font = 'bold 14px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      const edge = elec ? 0 : span;
      const ax = c.anode === 'left' ? (elX.left + mid - edge) / 2 : (elX.right + mid + edge) / 2;
      ctx.fillText(c.anode === 'left' ? 'electrons →' : '← electrons', ax, wireY - 12);
    }

    ctx.fillStyle = '#12202b';
    if (elec) ctx.fillRect(devX - 34, wireY - 26, 68, 52);
    else ctx.fillRect(devX - 18, wireY - 26, 36, 52);
    if (elec) {
      ctx.fillStyle = '#34444f';
      roundRect(ctx, devX - 46, wireY - 22, 92, 44, 6); ctx.fill();
      ctx.fillStyle = '#0e1a12';
      roundRect(ctx, devX - 36, wireY - 15, 72, 30, 4); ctx.fill();
      ctx.fillStyle = st.on ? '#9fe8a8' : '#6f7f8a'; ctx.font = 'bold 12px "Cascadia Mono", Consolas, monospace'; ctx.textAlign = 'center';
      if (st.on) {
        ctx.fillText(`${st.V.toFixed(2)} V`, devX, wireY - 1);
        ctx.font = '10px "Cascadia Mono", Consolas, monospace';
        ctx.fillText(`${(flowing ? c.I : 0).toFixed(2)} A`, devX, wireY + 11);
      } else ctx.fillText('OFF', devX, wireY + 4);
      st.hit = { x: devX, y: wireY, w: 50 };
      const plusLeft = c.anode === 'left';
      ctx.font = 'bold 15px "Segoe UI", sans-serif';
      ctx.fillStyle = '#ff7a7a'; ctx.fillText('+', plusLeft ? devX - 56 : devX + 56, wireY - 6);
      ctx.fillStyle = '#7aa8ff'; ctx.fillText('−', plusLeft ? devX + 56 : devX - 56, wireY - 6);
      ctx.fillStyle = st.on ? '#ffe14d' : '#c9d4dc'; ctx.font = '600 13px "Segoe UI", sans-serif';
      ctx.fillText(st.on ? 'Power supply on' : 'Power supply off', devX, wireY + 38);
    } else {
      // Voltmeter wired in parallel across the switch and bulb.
      const vmY = wireY + 58;
      ctx.strokeStyle = '#8fa3b0'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(mid - span, wireY); ctx.lineTo(mid - span, vmY);
      ctx.lineTo(mid + span, vmY); ctx.lineTo(mid + span, wireY);
      ctx.stroke();
      ctx.fillStyle = '#8fa3b0';
      for (const tx of [mid - span, mid + span]) { ctx.beginPath(); ctx.arc(tx, wireY, 3.5, 0, 6.283); ctx.fill(); }
      ctx.fillStyle = '#34444f';
      roundRect(ctx, mid - 50, vmY - 17, 100, 34, 6); ctx.fill();
      ctx.fillStyle = '#0e1a12';
      roundRect(ctx, mid - 44, vmY - 12, 88, 24, 4); ctx.fill();
      ctx.fillStyle = '#9fe8a8'; ctx.font = 'bold 14px "Cascadia Mono", Consolas, monospace'; ctx.textAlign = 'center';
      const reading = !st.bridge ? '0.000' : st.practice ? '?.???' : fixed(c.E, 3);
      ctx.fillText(`${reading} V`, mid, vmY + 5);
      ctx.fillStyle = '#c9d4dc'; ctx.font = '600 12px "Segoe UI", sans-serif';
      ctx.fillText('Voltmeter', mid, vmY + 31);

      // Switch
      ctx.fillStyle = '#12202b';
      ctx.fillRect(swX - swHalf, wireY - 3, swHalf * 2, 6);
      ctx.strokeStyle = st.on ? '#ffe14d' : '#e8eef2'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(swX - swHalf, wireY);
      if (st.on) ctx.lineTo(swX + swHalf, wireY);
      else ctx.lineTo(swX + swHalf - 4, wireY - 16);
      ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.fillStyle = '#e8eef2';
      for (const px of [swX - swHalf, swX + swHalf]) { ctx.beginPath(); ctx.arc(px, wireY, 4, 0, 6.283); ctx.fill(); }
      ctx.fillStyle = st.on ? '#ffe14d' : '#c9d4dc'; ctx.font = '600 12px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(st.on ? 'Switch on' : 'Switch off', swX, wireY + 20);
      st.hit = { x: (swX + devX) / 2, y: wireY, w: (devX - swX) / 2 + 24 };

      const glow = flowing ? clamp(0.25 + c.I * 0.6, 0, 1) : 0;
      if (glow > 0.01) {
        const gr = ctx.createRadialGradient(devX, wireY, 4, devX, wireY, 50);
        gr.addColorStop(0, `rgba(255,230,140,${0.9 * glow})`); gr.addColorStop(1, 'rgba(255,230,140,0)');
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(devX, wireY, 50, 0, 6.283); ctx.fill();
      }
      ctx.strokeStyle = '#c9a26a'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(devX - 19, wireY); ctx.lineTo(devX - 15, wireY); ctx.moveTo(devX + 15, wireY); ctx.lineTo(devX + 19, wireY); ctx.stroke();
      ctx.strokeStyle = 'rgba(230,240,250,0.8)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(devX, wireY - 4, 16, 0, 6.283); ctx.stroke();
      ctx.strokeStyle = glow > 0.01 ? '#ffd76a' : '#8a7a5a'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(devX - 7, wireY + 6); ctx.lineTo(devX - 5, wireY - 8); ctx.lineTo(devX, wireY - 2); ctx.lineTo(devX + 5, wireY - 8); ctx.lineTo(devX + 7, wireY + 6); ctx.stroke();
      ctx.fillStyle = '#6d7b86'; ctx.fillRect(devX - 7, wireY + 10, 14, 8);
      ctx.fillStyle = '#c9d4dc'; ctx.font = '600 12px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`Light bulb · ${st.R} Ω`, devX, wireY - 25);
    }

    // labels
    for (const side of ['left', 'right']) {
      const m = metalOf(side);
      const isAnode = c.anode === side;
      const pol = elec ? (isAnode ? '+' : '−') : (isAnode ? '−' : '+');
      ctx.textAlign = 'center';
      ctx.font = 'bold 15px "Segoe UI", sans-serif';
      ctx.fillStyle = isAnode ? '#ff9b80' : '#80b4ff';
      ctx.fillText(`${isAnode ? 'Anode' : 'Cathode'} (${pol})`, X[side], base + 20);
      ctx.font = '13px "Segoe UI", sans-serif';
      ctx.fillStyle = '#c9d4dc';
      ctx.fillText(`${fmtC(conc(side))} M ${m.ion}`, X[side], base + 39);
      const sx = elX[side] + (side === 'left' ? -1 : 1) * 30;
      ctx.textAlign = side === 'left' ? 'right' : 'left';
      ctx.fillStyle = '#e8eef2';
      ctx.font = '600 13px "Segoe UI", sans-serif';
      ctx.fillText(m.name, sx, elTop + 16);
      if (flowing) {
        ctx.font = '12px "Segoe UI", sans-serif';
        ctx.fillStyle = isAnode ? '#ff9b80' : '#80b4ff';
        ctx.fillText(isAnode ? 'dissolving' : 'building up', sx, elTop + 33);
      }
    }
  }

  function frame(dt) {
    step(dt);
    draw(dt);
  }

  function show() { update(); }

  const KEEP = ['left', 'right', 'iL', 'iR', 'on', 'R', 'bridge', 'speed', 'V', 'I', 'paused', 'runUntil', 'stopped', 'mass', 'mol', 't', 'q', 'practice'];

  function save() {
    const out = { ansE: $('ceAnsE').value, ansM: $('ceAnsMass').value, runMin: $('ceRunMin').value, fb: $('ceFeedback').innerHTML };
    for (const k of KEEP) out[k] = st[k];
    return out;
  }

  function restore(d) {
    if (!METALS[d.left] || !METALS[d.right]) return;
    for (const k of KEEP) if (d[k] !== undefined) st[k] = d[k];
    st.paused = false;
    $('ceLeft').value = st.left; $('ceRight').value = st.right;
    $('ceCL').value = st.iL; $('ceCR').value = st.iR;
    $('ceCLOut').textContent = `${fmtC(CONCS[st.iL])} M`;
    $('ceCROut').textContent = `${fmtC(CONCS[st.iR])} M`;
    $('ceR').value = st.R; $('ceSpeed').value = String(st.speed);
    $('ceV').value = st.V; $('ceI').value = st.I;
    $('cePractice').checked = st.practice;
    $('cePracticeBox').classList.toggle('hidden', !st.practice);
    $('ceAnsE').value = d.ansE || ''; $('ceAnsMass').value = d.ansM || '';
    $('ceRunMin').value = d.runMin || 30;
    $('ceFeedback').innerHTML = d.fb || '';
    st.ions = { left: [], right: [] };
    for (const side of ['left', 'right']) st.surf[side].shown = targetDelta(side);
    update();
  }

  return { init, frame, show, save, restore };
})();
