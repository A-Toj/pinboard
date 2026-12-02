// Board engine: document model, camera, physics and rendering.
// Shared verbatim by the editor and by exported HTML files, so it has no dependencies.
(function (global) {
  'use strict';

  const HAND = '"Segoe Print","Bradley Hand","Chalkboard SE","Comic Sans MS",cursive';
  const SURFACE = '#f7f8f7';
  const STEP = 1 / 240;
  const TYPES = ['stroke', 'rect', 'ellipse', 'arrow', 'text', 'note', 'polaroid', 'tape'];
  const LINK = /https?:\/\/[^\s<>"']+/g;
  const reduced = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

  // ---- Document validation: boards may come from other people ----
  function sanitize(raw) {
    if (!raw || raw.format !== 'pinboard' || !Array.isArray(raw.items)) throw new Error('This is not a board file.');
    const num = (v, d, lo = -1e7, hi = 1e7) => (Number.isFinite(v) ? clamp(v, lo, hi) : d);
    const str = (v, n = 20000) => (typeof v === 'string' ? v.slice(0, n) : '');
    const col = (v, d) => (/^#[0-9a-f]{6}$/i.test(v) ? v : d);
    const assets = {};
    for (const [k, v] of Object.entries(raw.assets || {})) {
      if (/^[a-z0-9]{1,40}$/.test(k) && typeof v === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) assets[k] = v;
    }
    const items = [];
    for (const r of raw.items) {
      if (!r || !TYPES.includes(r.type)) continue;
      const it = { id: uid(), type: r.type, x: num(r.x, 0), y: num(r.y, 0), color: col(r.color, '#1d2433') };
      if (r.type === 'stroke') {
        if (!Array.isArray(r.pts) || r.pts.length < 2) continue;
        it.pts = r.pts.slice(0, 200000).map(v => num(v, 0));
        if (it.pts.length % 2) it.pts.pop();
        it.size = num(r.size, 4, 0.1, 400);
      } else if (r.type === 'arrow') {
        it.dx = num(r.dx, 50); it.dy = num(r.dy, 0); it.size = num(r.size, 4, 0.1, 400);
      } else if (r.type === 'text') {
        it.text = str(r.text); it.fs = num(r.fs, 28, 1, 2000);
      } else if (r.type === 'tape') {
        it.text = str(r.text, 120); it.fs = num(r.fs, 30, 4, 600); it.rot = num(r.rot, 0, -0.5, 0.5);
      } else {
        it.w = num(r.w, 160, 4, 1e5); it.h = num(r.h, 160, 4, 1e5);
        if (r.type === 'note') it.text = str(r.text);
        else if (r.type === 'polaroid') {
          if (!assets[r.asset]) continue;
          it.asset = r.asset; it.ar = num(r.ar, 1, 0.1, 10); it.rest = num(r.rest, 0, -1, 1); it.text = str(r.text, 200);
          it.back = str(r.back, 2000); it.flipped = r.flipped === true;
        } else it.size = num(r.size, 4, 0.1, 400);
      }
      items.push(it);
    }
    return { format: 'pinboard', version: 1, items, assets };
  }

  // ---- Geometry ----
  function polaroidSize(w, ar) {
    const m = w * 0.065, iw = w - m * 2, ih = iw / clamp(ar, 0.75, 1.4);
    return { m, iw, ih, h: m + ih + w * 0.21, top: w * 0.055 };
  }
  const mctx = document.createElement('canvas').getContext('2d');
  function wrap(text, font, maxW) {
    mctx.font = font;
    const out = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (let word of para.split(' ')) {
        const tryLine = line ? line + ' ' + word : word;
        if (mctx.measureText(tryLine).width <= maxW) { line = tryLine; continue; }
        if (line) out.push(line);
        while (word.length > 1 && mctx.measureText(word).width > maxW) {
          let n = word.length;
          while (n > 1 && mctx.measureText(word.slice(0, n)).width > maxW) n--;
          out.push(word.slice(0, n)); word = word.slice(n);
        }
        line = word;
      }
      out.push(line);
    }
    return out;
  }
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? clamp(((px - ax) * dx + (py - ay) * dy) / l, 0, 1) : 0;
    return Math.hypot(px - ax - dx * t, py - ay - dy * t);
  }

  // Blurred shadow drawn once, then stretched. Far cheaper than shadowBlur every frame.
  const shadowTile = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    g.shadowColor = '#141c2c'; g.shadowBlur = 24; g.shadowOffsetX = 500; g.fillStyle = '#000';
    g.fillRect(-500 + 28, 28, 72, 72);
    return c;
  })();
  function shadow(g, x, y, w, h, alpha, spread) {
    const px = w * 28 / 72 * spread, py = h * 28 / 72 * spread;
    g.globalAlpha = alpha;
    g.drawImage(shadowTile, x - px, y - py, w + px * 2, h + py * 2);
    g.globalAlpha = 1;
  }

  class Board {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.items = []; this.assets = {}; this.images = new Map(); this.rts = new Map();
      this.cam = { x: 0, y: 0, z: 1, tz: 1, vx: 0, vy: 0, anchor: null, fly: null, driven: false };
      this.keys = { x: 0, y: 0 };
      this.follow = null; // returns the world point a locked camera should sit on, or null
      this.editing = null; this.overlay = null; this.onFrame = null;
      this.running = false; this.last = 0; this.acc = 0;
      this.frame = this.frame.bind(this);
      const resize = () => {
        this.dpr = global.devicePixelRatio || 1;
        this.W = canvas.clientWidth; this.H = canvas.clientHeight;
        canvas.width = Math.max(1, Math.round(this.W * this.dpr)); canvas.height = Math.max(1, Math.round(this.H * this.dpr));
        this.wake();
      };
      new ResizeObserver(resize).observe(canvas); resize();
    }

    load(doc) {
      this.items = doc.items; this.assets = doc.assets; this.rts.clear(); this.images.clear();
      this.wake();
    }
    toDoc() {
      const used = new Set(this.items.filter(i => i.type === 'polaroid').map(i => i.asset)), assets = {};
      for (const k of used) assets[k] = this.assets[k];
      const round = (k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
      return JSON.parse(JSON.stringify({ format: 'pinboard', version: 1, items: this.items, assets }, round));
    }

    // Runtime (unsaved) physics state for an item
    rt(it) {
      let r = this.rts.get(it.id);
      if (!r) {
        r = { ang: it.rest || 0, av: 0, vx: 0, vy: 0, drag: null, lift: 0, liftV: 0, liftT: 0, pop: 1, popV: 0, path: null, lines: null, key: '', flip: it.flipped ? 1 : 0, flipV: 0 };
        this.rts.set(it.id, r);
      }
      return r;
    }
    popIn(it) { const r = this.rt(it); if (!reduced) { r.pop = 0.6; if (it.type === 'polaroid') r.av = 2.5 * (Math.random() < 0.5 ? -1 : 1); } this.wake(); }

    image(id) {
      let e = this.images.get(id);
      if (!e) {
        e = { mips: null }; this.images.set(id, e);
        const im = new Image();
        e.ready = new Promise(res => {
          im.onload = () => {
            // Pre-scaled copies, so zoomed-out boards never resample full-size photos.
            const mips = []; let w = im.naturalWidth, h = im.naturalHeight, src = im;
            while (w >= 1 && h >= 1) {
              const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h);
              const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
              mips.push(c); src = c;
              if (w < 100 || h < 100) break;
              w /= 2; h /= 2;
            }
            e.mips = mips; if (this.onImage) this.onImage(); this.wake(); res();
          };
          im.onerror = () => res();
        });
        im.src = this.assets[id];
      }
      return e;
    }
    ready() { return Promise.all(this.items.filter(i => i.type === 'polaroid').map(i => this.image(i.asset).ready)); }

    toWorld(sx, sy) { return { x: (sx - this.W / 2) / this.cam.z + this.cam.x, y: (sy - this.H / 2) / this.cam.z + this.cam.y }; }
    toScreen(x, y) { return { x: (x - this.cam.x) * this.cam.z + this.W / 2, y: (y - this.cam.y) * this.cam.z + this.H / 2 }; }

    // ---- Camera ----
    panBy(dsx, dsy) { const c = this.cam; this.settleZoom(); c.fly = null; c.vx = c.vy = 0; c.x -= dsx / c.z; c.y -= dsy / c.z; this.wake(); }
    jumpTo(x, y) { const c = this.cam; this.settleZoom(); c.fly = null; c.vx = c.vy = 0; c.x = x; c.y = y; this.wake(); }
    settleZoom() { const c = this.cam; c.anchor = null; c.tz = c.z; }
    fling(vsx, vsy) { if (reduced) return; const c = this.cam; c.driven = false; c.vx = -vsx / c.z; c.vy = -vsy / c.z; this.wake(); }
    zoomAt(sx, sy, factor) {
      const c = this.cam, w = this.toWorld(sx, sy);
      c.fly = null; c.tz = clamp(c.tz * factor, 0.05, 12); c.anchor = { sx, sy, wx: w.x, wy: w.y }; this.wake();
    }
    zoomNow(sx, sy, factor) {
      const c = this.cam, w = this.toWorld(sx, sy);
      c.fly = null; c.anchor = null; c.z = c.tz = clamp(c.z * factor, 0.05, 12);
      c.x = w.x - (sx - this.W / 2) / c.z; c.y = w.y - (sy - this.H / 2) / c.z; this.wake();
    }
    fit(instant) {
      const b = this.contentBounds();
      const t = b ? { x: (b.x + b.X) / 2, y: (b.y + b.Y) / 2, z: clamp(Math.min(this.W / (b.X - b.x + 120), this.H / (b.Y - b.y + 200)), 0.05, 1.5) } : { x: 0, y: 0, z: 1 };
      const c = this.cam; c.anchor = null; c.vx = c.vy = 0;
      if (instant || reduced) { c.x = t.x; c.y = t.y; c.z = c.tz = t.z; c.fly = null; } else c.fly = t;
      this.wake();
    }
    stepCamera(dt) {
      const c = this.cam, follow = this.follow && this.follow(); let busy = false;
      if (c.fly) {
        const k = 1 - Math.exp(-9 * dt), f = c.fly;
        c.x += (f.x - c.x) * k; c.y += (f.y - c.y) * k; c.z = c.tz = c.z * Math.pow(f.z / c.z, k);
        if (Math.hypot(f.x - c.x, f.y - c.y) * c.z < 0.3 && Math.abs(Math.log(f.z / c.z)) < 0.001) { c.x = f.x; c.y = f.y; c.z = c.tz = f.z; c.fly = null; }
        busy = true;
      } else if (follow) {
        c.z *= Math.pow(c.tz / c.z, 1 - Math.exp(-18 * dt));
        if (Math.abs(Math.log(c.tz / c.z)) < 0.0005) c.z = c.tz;
        c.anchor = null; c.vx = c.vy = 0;
        const k = reduced ? 1 : 1 - Math.exp(-16 * dt);
        c.x += (follow.x - c.x) * k; c.y += (follow.y - c.y) * k;
        if (Math.hypot(follow.x - c.x, follow.y - c.y) * c.z < 0.2) { c.x = follow.x; c.y = follow.y; busy = c.z !== c.tz; } else busy = true;
        return busy;
      } else if (c.anchor) {
        c.z *= Math.pow(c.tz / c.z, 1 - Math.exp(-18 * dt));
        if (Math.abs(Math.log(c.tz / c.z)) < 0.0005) c.z = c.tz;
        const a = c.anchor;
        c.x = a.wx - (a.sx - this.W / 2) / c.z; c.y = a.wy - (a.sy - this.H / 2) / c.z;
        if (c.z === c.tz) c.anchor = null;
        busy = true;
      }
      if (this.keys.x || this.keys.y) {
        const n = Math.hypot(this.keys.x, this.keys.y), max = 1500 / c.z, k = 1 - Math.exp(-30 * dt); // constant speed, crisp start
        c.driven = true;
        c.fly = null; this.settleZoom();
        c.vx += (this.keys.x / n * max - c.vx) * k; c.vy += (this.keys.y / n * max - c.vy) * k; busy = true;
      } else { const f = Math.exp((c.driven ? -30 : -5) * dt); c.vx *= f; c.vy *= f; }
      if (Math.hypot(c.vx, c.vy) * c.z > 4) {
        c.x += c.vx * dt; c.y += c.vy * dt; busy = true;
        if (c.anchor) { c.anchor.wx += c.vx * dt; c.anchor.wy += c.vy * dt; }
      } else c.vx = c.vy = 0;
      return busy;
    }

    // ---- Physics: pins follow the pointer on a spring; hanging things swing from them ----
    stepItem(it, r, dt) {
      const ovx = r.vx;
      if (r.drag) {
        r.vx += ((r.drag.x - it.x) * 1600 - r.vx * 72) * dt;
        r.vy += ((r.drag.y - it.y) * 1600 - r.vy * 72) * dt;
        it.x += r.vx * dt; it.y += r.vy * dt;
      } else if (r.vx || r.vy) {
        const f = Math.exp(-7 * dt); r.vx *= f; r.vy *= f;
        it.x += r.vx * dt; it.y += r.vy * dt;
        if (Math.hypot(r.vx, r.vy) < 3) r.vx = r.vy = 0;
      }
      if (it.type === 'polaroid') {
        const L = it.h * 0.6, ax = clamp((r.vx - ovx) / dt, -14000, 14000);
        r.av += ((reduced ? 0 : ax / L * Math.cos(r.ang)) - 2300 / Math.max(L, 40) * Math.sin(r.ang - it.rest) - r.av * 1.9) * dt;
        r.ang += r.av * dt;
        if (Math.abs(r.ang) > 1.25) { r.ang = clamp(r.ang, -1.25, 1.25); r.av *= -0.3; }
        // Turning the card over: a slightly springy half turn about the pin
        const ft = it.flipped ? 1 : 0;
        if (reduced) { r.flip = ft; r.flipV = 0; } else { r.flipV += ((ft - r.flip) * 170 - r.flipV * 20) * dt; r.flip += r.flipV * dt; }
      } else if (it.type === 'note') {
        const target = reduced ? 0 : clamp(r.vx * 0.00012, -0.16, 0.16);
        r.av += ((target - r.ang) * 260 - r.av * 20) * dt; r.ang += r.av * dt;
      }
      r.liftV += ((r.liftT - r.lift) * 420 - r.liftV * 24) * dt; r.lift += r.liftV * dt;
      r.popV += ((1 - r.pop) * 380 - r.popV * 20) * dt; r.pop += r.popV * dt;
    }
    stepItems(dt) {
      this.acc = Math.min(this.acc + dt, 0.05);
      const steps = Math.floor(this.acc / STEP); this.acc -= steps * STEP;
      let busy = false;
      for (const it of this.items) {
        const r = this.rts.get(it.id); if (!r) continue;
        const rest = it.type === 'polaroid' ? it.rest : 0, ft = it.flipped ? 1 : 0;
        if (Math.abs(r.flip - ft) < 0.001 && Math.abs(r.flipV) < 0.01) { r.flip = ft; r.flipV = 0; } else if (it.type === 'polaroid') { busy = true; for (let i = 0; i < steps; i++) this.stepItem(it, r, STEP); continue; }
        if (!r.drag && !r.vx && !r.vy && Math.abs(r.ang - rest) < 0.0006 && Math.abs(r.av) < 0.004 && Math.abs(r.lift - r.liftT) < 0.002 && Math.abs(r.liftV) < 0.01 && Math.abs(r.pop - 1) < 0.001 && Math.abs(r.popV) < 0.01) {
          r.ang = rest; r.av = 0; r.lift = r.liftT; r.liftV = 0; r.pop = 1; r.popV = 0; continue;
        }
        busy = true;
        for (let i = 0; i < steps; i++) this.stepItem(it, r, STEP);
      }
      return busy;
    }
    // A pointer sweeping across a hanging photo pushes it
    brush(wx, wy) {
      const t = performance.now(), l = this.lastBrush, dx = l && t - l.t < 100 ? wx - l.x : 0;
      this.lastBrush = { x: wx, t };
      if (reduced || !dx) return;
      const it = this.hit(wx, wy, i => i.type === 'polaroid'); if (!it) return;
      this.nudge(it, dx, wy);
    }
    nudge(it, dx, wy) {
      const r = this.rt(it), lever = clamp((wy - it.y) / it.h, 0, 1);
      r.av = clamp(r.av - clamp(dx * this.cam.z, -40, 40) * 0.035 * lever, -7, 7); this.wake();
    }

    // ---- Loop: runs at display rate, sleeps when nothing moves ----
    wake() { this.dirty = true; if (!this.running) { this.running = true; this.last = 0; requestAnimationFrame(this.frame); } }
    frame(t) {
      const dt = this.last ? Math.min((t - this.last) / 1000, 0.05) : 1 / 60; this.last = t;
      this.dirty = false;
      const a = this.stepCamera(dt), b = this.itemsBusy = this.stepItems(dt);
      const t0 = performance.now();
      this.render();
      this.cost = performance.now() - t0;
      if (this.onFrame) this.onFrame();
      if (a || b || this.dirty) requestAnimationFrame(this.frame); else this.running = false;
    }

    // ---- Bounds and hit testing ----
    bounds(it) {
      if (it.type === 'stroke') {
        const r = this.rt(it);
        if (!r.bb) {
          let x = 1e9, y = 1e9, X = -1e9, Y = -1e9; const p = it.pts;
          for (let i = 0; i < p.length; i += 2) { if (p[i] < x) x = p[i]; if (p[i] > X) X = p[i]; if (p[i + 1] < y) y = p[i + 1]; if (p[i + 1] > Y) Y = p[i + 1]; }
          const s = it.size / 2; r.bb = { x: x - s, y: y - s, X: X + s, Y: Y + s };
        }
        return { x: it.x + r.bb.x, y: it.y + r.bb.y, X: it.x + r.bb.X, Y: it.y + r.bb.Y };
      }
      if (it.type === 'arrow') { const s = it.size * 3; return { x: Math.min(it.x, it.x + it.dx) - s, y: Math.min(it.y, it.y + it.dy) - s, X: Math.max(it.x, it.x + it.dx) + s, Y: Math.max(it.y, it.y + it.dy) + s }; }
      if (it.type === 'text') { const l = this.textLines(it); return { x: it.x, y: it.y, X: it.x + l.w, Y: it.y + l.lines.length * it.fs * 1.4 }; }
      if (it.type === 'tape') {
        const t = this.tapeSize(it), c = Math.cos(it.rot), s = Math.sin(it.rot), b = { x: 1e9, y: 1e9, X: -1e9, Y: -1e9 };
        for (const [lx, ly] of [[-t.w / 2, -t.h / 2], [t.w / 2, -t.h / 2], [-t.w / 2, t.h / 2], [t.w / 2, t.h / 2]]) {
          const x = it.x + lx * c - ly * s, y = it.y + lx * s + ly * c;
          b.x = Math.min(b.x, x); b.X = Math.max(b.X, x); b.y = Math.min(b.y, y); b.Y = Math.max(b.Y, y);
        }
        return b;
      }
      if (it.type === 'polaroid') {
        const a = this.rt(it).ang, c = Math.cos(a), s = Math.sin(a), top = -it.w * 0.055, b = { x: 1e9, y: 1e9, X: -1e9, Y: -1e9 };
        for (const [lx, ly] of [[-it.w / 2, top], [it.w / 2, top], [-it.w / 2, top + it.h], [it.w / 2, top + it.h]]) {
          const x = it.x + lx * c - ly * s, y = it.y + lx * s + ly * c;
          b.x = Math.min(b.x, x); b.X = Math.max(b.X, x); b.y = Math.min(b.y, y); b.Y = Math.max(b.Y, y);
        }
        return b;
      }
      return { x: it.x, y: it.y, X: it.x + it.w, Y: it.y + it.h };
    }
    contentBounds(list) {
      const items = list || this.items; if (!items.length) return null;
      const b = { x: 1e9, y: 1e9, X: -1e9, Y: -1e9 };
      for (const it of items) { const q = this.bounds(it); b.x = Math.min(b.x, q.x); b.y = Math.min(b.y, q.y); b.X = Math.max(b.X, q.X); b.Y = Math.max(b.Y, q.Y); }
      return b;
    }
    textLines(it) {
      const r = this.rt(it), key = it.text + it.fs;
      if (r.key !== key) {
        r.key = key; mctx.font = it.fs + 'px ' + HAND;
        const lines = it.text.split('\n');
        r.lines = { lines, w: Math.max(10, ...lines.map(l => mctx.measureText(l).width)) };
      }
      return r.lines;
    }
    tapeSize(it) {
      const r = this.rt(it), key = 'tape' + it.text + it.fs;
      if (r.key !== key) { r.key = key; mctx.font = it.fs + 'px ' + HAND; r.tw = mctx.measureText(it.text || 'Title').width; }
      return { w: r.tw + it.fs * 1.8, h: it.fs * 1.55 };
    }
    // The URL under a point on a polaroid's back, if the card is showing its back
    linkAt(it, wx, wy) {
      const r = this.rt(it);
      if (it.type !== 'polaroid' || !it.flipped || r.flip < 0.9 || !r.links) return null;
      const l = this.local(it, wx, wy), sc = r.pop * (1 + r.lift * 0.05), x = l.x / sc, y = l.y / sc;
      const hit = r.links.find(q => x >= q.x - 2 && x <= q.x + q.w + 2 && y >= q.y - q.h / 2 - 2 && y <= q.y + q.h / 2 + 2);
      return hit ? hit.url : null;
    }
    local(it, wx, wy) {
      const a = it.type === 'tape' ? it.rot : this.rt(it).ang, dx = wx - it.x, dy = wy - it.y, c = Math.cos(a), s = Math.sin(a);
      return { x: dx * c + dy * s, y: -dx * s + dy * c };
    }
    hitItem(it, x, y, pad) {
      const b = this.bounds(it);
      if (x < b.x - pad || x > b.X + pad || y < b.y - pad || y > b.Y + pad) return false;
      if (it.type === 'tape') { const l = this.local(it, x, y), t = this.tapeSize(it); return Math.abs(l.x) <= t.w / 2 + pad && Math.abs(l.y) <= t.h / 2 + pad; }
      if (it.type === 'polaroid') { const l = this.local(it, x, y), top = -it.w * 0.055; return Math.abs(l.x) <= it.w / 2 && l.y >= top - 8 && l.y <= top + it.h; }
      if (it.type === 'stroke') {
        const p = it.pts, d = it.size / 2 + pad, lx = x - it.x, ly = y - it.y;
        if (p.length === 2) return Math.hypot(lx - p[0], ly - p[1]) <= d;
        for (let i = 0; i + 3 < p.length; i += 2) if (segDist(lx, ly, p[i], p[i + 1], p[i + 2], p[i + 3]) <= d) return true;
        return false;
      }
      if (it.type === 'arrow') return segDist(x, y, it.x, it.y, it.x + it.dx, it.y + it.dy) <= it.size + pad;
      if (it.type === 'rect') return Math.min(x - b.x, b.X - x, y - b.y, b.Y - y) <= it.size + pad;
      if (it.type === 'ellipse') {
        const rx = it.w / 2, ry = it.h / 2, q = Math.hypot((x - it.x - rx) / rx, (y - it.y - ry) / ry);
        return Math.abs(q - 1) * Math.min(rx, ry) <= it.size + pad;
      }
      return true;
    }
    hit(x, y, filter) {
      const pad = 6 / this.cam.z;
      for (let i = this.items.length - 1; i >= 0; i--) { const it = this.items[i]; if ((!filter || filter(it)) && this.hitItem(it, x, y, pad)) return it; }
      return null;
    }

    // ---- Rendering ----
    render() {
      const g = this.ctx, c = this.cam, d = this.dpr;
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = SURFACE; g.fillRect(0, 0, this.canvas.width, this.canvas.height);
      this.drawGrid(g);
      const k = c.z * d;
      g.setTransform(k, 0, 0, k, (this.W / 2 - c.x * c.z) * d, (this.H / 2 - c.y * c.z) * d);
      const m = 60 / c.z, vx = c.x - this.W / 2 / c.z - m, vy = c.y - this.H / 2 / c.z - m, vX = c.x + this.W / 2 / c.z + m, vY = c.y + this.H / 2 / c.z + m;
      for (const it of this.items) {
        const b = this.bounds(it);
        if (b.X < vx || b.x > vX || b.Y < vy || b.y > vY) continue;
        this.drawItem(g, it, k);
      }
      if (this.overlay) this.overlay(g, c.z);
    }
    drawGrid(g) {
      const c = this.cam, d = this.dpr; let step = 32 * c.z;
      while (step < 22) step *= 2;
      while (step > 70) step /= 2;
      const s = Math.max(1, Math.round(step * d));
      if (this.gridS !== s) {
        this.gridS = s;
        const t = document.createElement('canvas'); t.width = t.height = s;
        const q = t.getContext('2d'); q.fillStyle = '#d3d8da'; q.beginPath(); q.arc(s / 2, s / 2, 1.1 * d, 0, 7); q.fill();
        this.grid = g.createPattern(t, 'repeat');
      }
      const f = step * d / s;
      const ox = (((this.W / 2 - c.x * c.z) * d) % (s * f)), oy = (((this.H / 2 - c.y * c.z) * d) % (s * f));
      g.setTransform(f, 0, 0, f, ox, oy); g.fillStyle = this.grid;
      g.fillRect(-s * 2, -s * 2, this.canvas.width / f + s * 4, this.canvas.height / f + s * 4);
    }
    drawItem(g, it, k) {
      const r = this.rt(it);
      g.save();
      g.translate(it.x, it.y);
      if (it.type === 'polaroid') this.drawPolaroid(g, it, r, k);
      else {
        const sc = r.pop * (1 + r.lift * 0.025);
        if (sc !== 1 || (it.type === 'note' && r.ang)) {
          const b = this.bounds(it), cx = (b.x + b.X) / 2 - it.x, cy = (b.y + b.Y) / 2 - it.y;
          g.translate(cx, cy); if (it.type === 'note') g.rotate(r.ang); g.scale(sc, sc); g.translate(-cx, -cy);
        }
        g.strokeStyle = g.fillStyle = it.color; g.lineWidth = it.size || 1; g.lineCap = g.lineJoin = 'round';
        this['draw_' + it.type](g, it, r);
      }
      g.restore();
    }
    draw_stroke(g, it, r) {
      const p = it.pts;
      if (!r.path || r.n !== p.length) {
        const P = r.path = new Path2D(); r.n = p.length;
        P.moveTo(p[0], p[1]);
        if (p.length === 2) P.lineTo(p[0] + 0.01, p[1]);
        for (let i = 2; i + 3 < p.length; i += 2) P.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
        if (p.length > 2) P.lineTo(p[p.length - 2], p[p.length - 1]);
      }
      g.stroke(r.path);
    }
    draw_rect(g, it) { g.beginPath(); g.roundRect(0, 0, it.w, it.h, Math.min(10, it.w / 4, it.h / 4)); g.stroke(); }
    draw_ellipse(g, it) { g.beginPath(); g.ellipse(it.w / 2, it.h / 2, it.w / 2, it.h / 2, 0, 0, 7); g.stroke(); }
    draw_arrow(g, it) {
      const a = Math.atan2(it.dy, it.dx), h = Math.min(10 + it.size * 2.5, Math.hypot(it.dx, it.dy) * 0.6);
      g.beginPath(); g.moveTo(0, 0); g.lineTo(it.dx, it.dy);
      for (const s of [-0.5, 0.5]) { g.moveTo(it.dx, it.dy); g.lineTo(it.dx - Math.cos(a + s) * h, it.dy - Math.sin(a + s) * h); }
      g.stroke();
    }
    draw_text(g, it) {
      if (this.editing === it.id) return;
      g.font = it.fs + 'px ' + HAND; g.textBaseline = 'middle';
      this.textLines(it).lines.forEach((l, i) => g.fillText(l, 0, (i + 0.5) * it.fs * 1.4));
    }
    // Washi tape: a translucent strip with torn ends, used as a title
    draw_tape(g, it, r) {
      const t = this.tapeSize(it), w = t.w, h = t.h, n = 7;
      g.rotate(it.rot);
      g.fillStyle = 'rgba(20,28,44,.14)'; g.fillRect(-w / 2 + 2, -h / 2 + 3, w, h);
      g.beginPath(); g.moveTo(-w / 2, -h / 2); g.lineTo(w / 2, -h / 2);
      for (let i = 1; i <= n; i++) g.lineTo(w / 2 + (i % 2 ? -h * 0.07 : 0), -h / 2 + h * i / n);
      g.lineTo(-w / 2, h / 2);
      for (let i = n - 1; i >= 0; i--) g.lineTo(-w / 2 + (i % 2 ? h * 0.07 : 0), -h / 2 + h * i / n);
      g.closePath();
      g.globalAlpha = 0.86; g.fillStyle = it.color; g.fill();
      g.globalAlpha = 0.16; g.fillStyle = '#ffffff';
      for (let x = -w / 2 + h * 0.3; x < w / 2; x += h * 0.55) g.fillRect(x, -h / 2, h * 0.16, h);
      g.globalAlpha = 1;
      if (this.editing === it.id) return;
      g.fillStyle = it.text ? '#1d2433' : 'rgba(29,36,51,.4)'; g.font = it.fs + 'px ' + HAND; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(it.text || 'Title', 0, h * 0.04);
    }
    noteFont(it) { return clamp(it.w * 0.11, 8, 60); }
    draw_note(g, it, r) {
      shadow(g, 2, 6 + r.lift * 14, it.w - 4, it.h - 4, 0.3 - r.lift * 0.1, 0.35 + r.lift * 0.4);
      g.fillStyle = it.color; g.fillRect(0, 0, it.w, it.h);
      if (this.editing === it.id) return;
      const fs = this.noteFont(it), key = it.text + '|' + it.w;
      if (r.key !== key) { r.key = key; r.lines = wrap(it.text, fs + 'px ' + HAND, it.w * 0.84); }
      g.beginPath(); g.rect(0, 0, it.w, it.h); g.clip();
      g.fillStyle = '#1d2433'; g.font = fs + 'px ' + HAND; g.textBaseline = 'middle';
      r.lines.forEach((l, i) => g.fillText(l, it.w * 0.08, it.w * 0.08 + (i + 0.5) * fs * 1.4));
    }
    drawPolaroid(g, it, r, k) {
      const w = it.w, s = polaroidSize(w, it.ar), lift = r.lift, sc = r.pop * (1 + lift * 0.05);
      // Flipping turns the card about its vertical axis: squash it, then show the other side
      const turn = Math.cos(r.flip * Math.PI), sx = Math.max(Math.abs(turn), 0.02), back = r.flip > 0.5;
      g.scale(sc, sc);
      g.save();
      // Light comes from above, so the shadow stays below the card however it swings
      g.translate(w * 0.012, w * (0.035 + lift * 0.09)); g.rotate(r.ang); g.scale(sx, 1);
      shadow(g, -w / 2, -s.top, w, s.h, 0.42 - lift * 0.14, 0.28 + lift * 0.4);
      g.restore();
      g.save(); g.rotate(r.ang); g.scale(sx, 1);
      g.fillStyle = back ? '#f6f1e6' : '#fdfcf8'; g.beginPath(); g.roundRect(-w / 2, -s.top, w, s.h, w * 0.012); g.fill();
      g.lineWidth = w * 0.004; g.strokeStyle = '#dedbd2'; g.stroke();
      if (back) this.drawBack(g, it, r, s);
      else {
        const x = -s.iw / 2, y = -s.top + s.m, im = this.image(it.asset);
        g.fillStyle = '#2b2f36'; g.fillRect(x, y, s.iw, s.ih);
        if (im.mips) {
          let m = im.mips[0]; const need = s.iw * k;
          for (const q of im.mips) if (q.width >= need) m = q; else break;
          const f = Math.max(s.iw / m.width, s.ih / m.height), sw = s.iw / f, sh = s.ih / f;
          g.drawImage(m, (m.width - sw) / 2, (m.height - sh) / 2, sw, sh, x, y, s.iw, s.ih);
        }
        if (it.text && this.editing !== it.id) {
          let fs = w * 0.085; g.font = fs + 'px ' + HAND;
          const tw = g.measureText(it.text).width; if (tw > s.iw) { fs *= s.iw / tw; g.font = fs + 'px ' + HAND; }
          g.fillStyle = '#1d2433'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText(it.text, 0, y + s.ih + w * 0.1);
        }
      }
      g.restore();
      const pr = w * 0.032;
      g.fillStyle = 'rgba(20,28,44,.28)'; g.beginPath(); g.ellipse(pr * 0.35, pr * 0.75, pr, pr * 0.8, 0, 0, 7); g.fill();
      g.fillStyle = it.color; g.beginPath(); g.arc(0, 0, pr, 0, 7); g.fill();
      g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.arc(-pr * 0.3, -pr * 0.35, pr * 0.32, 0, 7); g.fill();
    }

    backFont(it) { return it.w * 0.07; }
    // Lays out the back's words; links become their own tokens with click areas (r.links)
    layoutBack(it, r, s) {
      const text = it.back || '', key = text + '|' + it.w + '|' + it.ar;
      if (r.backKey === key) return;
      r.backKey = key;
      const fs = this.backFont(it), lh = fs * 1.38, maxW = it.w - s.m * 2.4, x0 = -maxW / 2, top = -s.top + s.m * 1.3 + fs * 0.7;
      mctx.font = fs + 'px ' + HAND;
      const words = [], links = [];
      for (const [pi, para] of text.split('\n').entries()) {
        if (pi) words.push({ br: true });
        for (const raw of para.split(' ')) {
          if (!raw) continue;
          LINK.lastIndex = 0; const isUrl = LINK.test(raw) && /^https?:\/\//.test(raw);
          let label = isUrl ? raw.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') : raw;
          while (mctx.measureText(label).width > maxW && label.length > 4) label = label.slice(0, -2).replace(/\u2026?$/, '\u2026');
          words.push({ text: label, url: isUrl ? raw.replace(/[.,;:!?)\]]+$/, '') : null, w: mctx.measureText(label).width });
        }
      }
      const space = mctx.measureText(' ').width, out = [];
      let x = x0, y = top;
      for (const wd of words) {
        if (wd.br) { x = x0; y += lh; continue; }
        if (x > x0 && x + wd.w > x0 + maxW) { x = x0; y += lh; }
        out.push({ ...wd, x, y });
        if (wd.url) links.push({ url: wd.url, x, y, w: wd.w, h: fs });
        x += wd.w + space;
      }
      r.backWords = out; r.links = links; r.backFs = fs; r.backBottom = -s.top + s.h - s.m;
    }
    drawBack(g, it, r, s) {
      this.layoutBack(it, r, s);
      // faint ruled lines, like the back of a print
      g.strokeStyle = 'rgba(29,36,51,.07)'; g.lineWidth = it.w * 0.003;
      for (let y = -s.top + s.m * 1.3 + r.backFs * 1.25; y < r.backBottom; y += r.backFs * 1.38) { g.beginPath(); g.moveTo(-it.w / 2 + s.m, y); g.lineTo(it.w / 2 - s.m, y); g.stroke(); }
      if (this.editing === it.id + ':back') return;
      g.textBaseline = 'middle'; g.textAlign = 'left'; g.font = r.backFs + 'px ' + HAND;
      g.save(); g.beginPath(); g.rect(-it.w / 2, -s.top, it.w, s.h - s.m * 0.5); g.clip();
      if (!it.back && this.hints) {
        g.fillStyle = 'rgba(29,36,51,.38)'; g.textAlign = 'center';
        g.fillText('Double-click to write', 0, -s.top + s.h * 0.45);
      }
      for (const wd of r.backWords) {
        g.fillStyle = wd.url ? '#1f5fd0' : '#1d2433';
        g.fillText(wd.text, wd.x, wd.y);
        if (wd.url) g.fillRect(wd.x, wd.y + r.backFs * 0.42, wd.w, Math.max(1, r.backFs * 0.06));
      }
      g.restore();
    }

    async snapshot(maxSide) {
      await this.ready();
      const b = this.contentBounds() || { x: -200, y: -150, X: 200, Y: 150 }, pad = 60;
      const w = b.X - b.x + pad * 2, h = b.Y - b.y + pad * 2, k = Math.min(2, maxSide / Math.max(w, h));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext('2d'); g.fillStyle = SURFACE; g.fillRect(0, 0, c.width, c.height);
      g.setTransform(k, 0, 0, k, (pad - b.x) * k, (pad - b.y) * k);
      for (const it of this.items) this.drawItem(g, it, k);
      return c;
    }
  }

  // Pointer velocity from the last ~80ms, for throwing
  class Velocity {
    constructor() { this.s = []; }
    add(x, y) { const t = performance.now(); this.s.push([t, x, y]); while (this.s.length > 2 && t - this.s[0][0] > 80) this.s.shift(); }
    get() {
      const t = performance.now(), s = this.s.filter(p => t - p[0] < 100); if (s.length < 2) return { x: 0, y: 0 };
      const a = s[0], b = s[s.length - 1], d = Math.max((b[0] - a[0]) / 1000, 0.008); return { x: (b[1] - a[1]) / d, y: (b[2] - a[2]) / d };
    }
  }

  global.PB = { Board, Velocity, sanitize, polaroidSize, uid, clamp, HAND, reduced };
})(window);
