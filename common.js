'use strict';

const Lab = (() => {
  const BG = '#12202b';
  const GRID = 'rgba(255,255,255,0.07)';
  const AXIS = 'rgba(255,255,255,0.45)';
  const TEXT = '#b8c6d0';

  const $ = (id) => document.getElementById(id);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, t) => a + (b - a) * t;

  function fit(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const W = Math.max(1, Math.round(w * dpr));
    const H = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  const SUP = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
  const sup = (n) => String(n).split('').map((c) => SUP[c] || c).join('');

  function fixed(x, d) {
    if (!isFinite(x)) return '—';
    const r = x.toFixed(d);
    return /^-0\.?0*$/.test(r) ? r.slice(1) : r;
  }

  function sci(x, sig = 2) {
    if (!isFinite(x)) return '—';
    if (x === 0) return '0';
    let e = Math.floor(Math.log10(Math.abs(x)));
    let m = x / 10 ** e;
    if (Math.abs(+m.toFixed(sig - 1)) >= 10) { e += 1; m /= 10; }
    if (e >= -2 && e <= 3) return x.toFixed(Math.max(0, sig - 1 - e));
    return `${m.toFixed(sig - 1)} × 10${sup(e)}`;
  }

  function parseNum(str) {
    if (str == null) return NaN;
    const s = String(str).trim()
      .replace(/\s+/g, '')
      .replace(/[×x]10\^?/i, 'e')
      .replace(/\*10\^?/, 'e')
      .replace(/⁻/g, '-')
      .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c));
    if (s === '') return NaN;
    return Number(s);
  }

  function readouts(el, items) {
    el.innerHTML = items.map(([label, value, key]) =>
      `<div class="stat${key ? ' key' : ''}"><span>${label}</span><strong>${value}</strong></div>`).join('');
  }

  function niceStep(range, target = 6) {
    const raw = range / target;
    const p = 10 ** Math.floor(Math.log10(raw));
    const f = raw / p;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  }

  class Plot {
    constructor(canvas, opts) {
      this.canvas = canvas;
      this.o = Object.assign({
        padL: 46, padR: 14, padT: 12, padB: 36,
        xmin: 0, xmax: 1, ymin: 0, ymax: 1,
        xstep: null, ystep: null,
        xlabel: '', ylabel: '',
        xfmt: null, yfmt: null,
      }, opts);
    }
    set(o) { Object.assign(this.o, o); }
    begin() {
      const { ctx, w, h } = fit(this.canvas);
      this.ctx = ctx; this.w = w; this.h = h;
      this.L = this.o.padL; this.R = w - this.o.padR;
      this.T = this.o.padT; this.B = h - this.o.padB;
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, w, h);
      this.axes();
      return ctx;
    }
    x(v) { const o = this.o; return this.L + (v - o.xmin) / (o.xmax - o.xmin) * (this.R - this.L); }
    y(v) { const o = this.o; return this.B - (v - o.ymin) / (o.ymax - o.ymin) * (this.B - this.T); }
    xInv(px) { const o = this.o; return o.xmin + (px - this.L) / (this.R - this.L) * (o.xmax - o.xmin); }
    ticks(min, max, step) {
      const out = [];
      const start = Math.ceil(min / step - 1e-9);
      for (let i = start; i * step <= max + step * 1e-6; i++) out.push(+(i * step).toPrecision(10));
      return out;
    }
    axes() {
      const { ctx, o } = this;
      const xs = o.xstep || niceStep(o.xmax - o.xmin);
      const ys = o.ystep || niceStep(o.ymax - o.ymin, 5);
      const xd = Math.max(0, -Math.floor(Math.log10(xs) + 1e-9));
      const yd = Math.max(0, -Math.floor(Math.log10(ys) + 1e-9));
      const xf = o.xfmt || ((v) => v.toFixed(xd));
      const yf = o.yfmt || ((v) => v.toFixed(yd));
      ctx.font = '11px "Segoe UI", sans-serif';
      ctx.lineWidth = 1;
      ctx.textBaseline = 'alphabetic';
      for (const v of this.ticks(o.xmin, o.xmax, xs)) {
        const px = Math.round(this.x(v)) + 0.5;
        ctx.strokeStyle = GRID;
        ctx.beginPath(); ctx.moveTo(px, this.T); ctx.lineTo(px, this.B); ctx.stroke();
        ctx.fillStyle = TEXT; ctx.textAlign = 'center';
        ctx.fillText(xf(v), px, this.B + 14);
      }
      for (const v of this.ticks(o.ymin, o.ymax, ys)) {
        const py = Math.round(this.y(v)) + 0.5;
        ctx.strokeStyle = GRID;
        ctx.beginPath(); ctx.moveTo(this.L, py); ctx.lineTo(this.R, py); ctx.stroke();
        ctx.fillStyle = TEXT; ctx.textAlign = 'right';
        ctx.fillText(yf(v), this.L - 6, py + 4);
      }
      ctx.strokeStyle = AXIS;
      ctx.beginPath();
      ctx.moveTo(this.L + 0.5, this.T); ctx.lineTo(this.L + 0.5, this.B + 0.5); ctx.lineTo(this.R, this.B + 0.5);
      ctx.stroke();
      ctx.fillStyle = TEXT;
      ctx.textAlign = 'center';
      ctx.fillText(o.xlabel, (this.L + this.R) / 2, this.B + 30);
      ctx.save();
      ctx.translate(12, (this.T + this.B) / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(o.ylabel, 0, 0);
      ctx.restore();
    }
    clip(fn) {
      const { ctx } = this;
      ctx.save();
      ctx.beginPath();
      ctx.rect(this.L, this.T - 2, this.R - this.L, this.B - this.T + 4);
      ctx.clip();
      fn(ctx);
      ctx.restore();
    }
    line(pts, color, width = 2, dash = null) {
      if (pts.length < 2) return;
      const { ctx } = this;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineJoin = 'round';
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath();
      pts.forEach(([a, b], i) => (i ? ctx.lineTo(this.x(a), this.y(b)) : ctx.moveTo(this.x(a), this.y(b))));
      ctx.stroke();
      ctx.restore();
    }
    dot(a, b, r, fill, stroke) {
      const { ctx } = this;
      ctx.beginPath();
      ctx.arc(this.x(a), this.y(b), r, 0, Math.PI * 2);
      ctx.fillStyle = fill; ctx.fill();
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
    }
    guide(a, b, color, label, align = 'left') {
      const { ctx } = this;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(this.x(a), this.B); ctx.lineTo(this.x(a), this.y(b)); ctx.lineTo(this.L, this.y(b));
      ctx.stroke();
      ctx.restore();
      if (label) this.text(label, this.x(a) + (align === 'left' ? 6 : -6), this.y(b) - 6, color, align);
    }
    text(str, px, py, color = TEXT, align = 'left', font = '11px "Segoe UI", sans-serif') {
      const { ctx } = this;
      ctx.font = font;
      ctx.textAlign = align;
      ctx.fillStyle = 'rgba(18,32,43,0.85)';
      const w = ctx.measureText(str).width;
      const size = parseInt(font, 10) || 11;
      const x0 = align === 'left' ? px - 2 : align === 'right' ? px - w - 2 : px - w / 2 - 2;
      ctx.fillRect(x0, py - size, w + 4, size + 4);
      ctx.fillStyle = color;
      ctx.fillText(str, px, py);
    }
  }

  function rgba(c, a = 1) { return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`; }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  return { $, clamp, lerp, fit, sup, fixed, sci, parseNum, readouts, niceStep, Plot, rgba, roundRect, BG, TEXT };
})();
