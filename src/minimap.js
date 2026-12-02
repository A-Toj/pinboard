// Overview of the whole board. Press or drag on it to put the camera exactly there.
(function () {
  'use strict';
  const MIN_W = 2600, MIN_H = 1700, PAD = 0.12, REDRAW_MS = 100;

  class Minimap {
    // isBusy(): items are being edited, so keep the scale steady. onHold(held): pressed or released.
    constructor(board, canvas, { isBusy, canStart, onHold }) {
      this.board = board; this.canvas = canvas; this.isBusy = isBusy;
      this.g = canvas.getContext('2d'); this.layer = document.createElement('canvas');
      this.view = null; this.dirty = true; this.last = 0; this.held = false;
      const jump = e => {
        const r = canvas.getBoundingClientRect();
        const w = this.toWorld(PB.clamp(e.clientX - r.left, 0, r.width), PB.clamp(e.clientY - r.top, 0, r.height));
        board.jumpTo(w.x, w.y);
      };
      canvas.addEventListener('mousedown', e => e.preventDefault());
      canvas.addEventListener('contextmenu', e => e.preventDefault());
      canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0 || this.held || !this.view || !canStart()) return;
        canvas.setPointerCapture(e.pointerId); this.held = true; onHold(true); jump(e);
      });
      canvas.addEventListener('pointermove', e => { if (this.held) jump(e); });
      const end = () => { if (this.held) { this.held = false; onHold(false); board.wake(); } };
      canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end); canvas.addEventListener('lostpointercapture', end);
      canvas.addEventListener('wheel', e => {
        e.preventDefault(); board.zoomAt(board.W / 2, board.H / 2, Math.exp(-PB.clamp(e.deltaY, -240, 240) * 0.0016));
      }, { passive: false });
    }
    invalidate() { this.dirty = true; }
    toWorld(mx, my) { const v = this.view; return { x: v.x + (mx - v.w / 2) / v.s, y: v.y + (my - v.h / 2) / v.s }; }
    toMap(x, y) { const v = this.view; return { x: (x - v.x) * v.s + v.w / 2, y: (y - v.y) * v.s + v.h / 2 }; }

    // Scale depends on content only, so the map never shifts just because the camera moved.
    layout(w, h) {
      const b = this.board.contentBounds() || { x: 0, y: 0, X: 0, Y: 0 };
      const bw = Math.max(MIN_W, (b.X - b.x) * (1 + PAD * 2)), bh = Math.max(MIN_H, (b.Y - b.y) * (1 + PAD * 2));
      this.view = { x: (b.x + b.X) / 2, y: (b.y + b.Y) / 2, s: Math.min(w / bw, h / bh), w, h };
    }

    draw() {
      const { board, canvas, g } = this, w = canvas.clientWidth, h = canvas.clientHeight, d = board.dpr;
      if (!w || !h) return;
      const W = Math.round(w * d), H = Math.round(h * d);
      if (canvas.width !== W || canvas.height !== H || !this.view) { canvas.width = this.layer.width = W; canvas.height = this.layer.height = H; this.view = null; this.dirty = true; }
      const moving = this.isBusy() || board.itemsBusy, now = performance.now();
      if (moving) this.dirty = true;
      if (this.dirty && (!moving || !this.view || now - this.last > REDRAW_MS)) {
        if (!this.view || !(this.held || this.isBusy())) this.layout(w, h);
        this.drawItems(d); this.last = now; this.dirty = moving;
      }
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.drawImage(this.layer, 0, 0);
      this.drawView(d, w, h);
    }

    drawItems(d) {
      const { board, view: v } = this, g = this.layer.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.layer.width, this.layer.height);
      const k = v.s * d;
      g.setTransform(k, 0, 0, k, (v.w / 2 - v.x * v.s) * d, (v.h / 2 - v.y * v.s) * d);
      g.lineCap = g.lineJoin = 'round';
      const thin = 1.1 / v.s;
      for (const it of board.items) {
        g.strokeStyle = g.fillStyle = it.color; g.lineWidth = Math.max(it.size || 0, thin);
        if (it.type === 'stroke') { // a few points per stroke is all that shows at this scale
          const p = it.pts, step = Math.max(1, Math.ceil(p.length / 2 / 24)) * 2;
          g.beginPath(); g.moveTo(it.x + p[0], it.y + p[1]);
          for (let i = step; i < p.length; i += step) g.lineTo(it.x + p[i], it.y + p[i + 1]);
          g.lineTo(it.x + p[p.length - 2], it.y + p[p.length - 1]); g.stroke();
        } else if (it.type === 'rect') g.strokeRect(it.x, it.y, it.w, it.h);
        else if (it.type === 'ellipse') { g.beginPath(); g.ellipse(it.x + it.w / 2, it.y + it.h / 2, it.w / 2, it.h / 2, 0, 0, 7); g.stroke(); }
        else if (it.type === 'arrow') { g.beginPath(); g.moveTo(it.x, it.y); g.lineTo(it.x + it.dx, it.y + it.dy); g.stroke(); }
        else if (it.type === 'note') { g.fillRect(it.x, it.y, it.w, it.h); }
        else if (it.type === 'text') {
          const t = board.textLines(it);
          g.globalAlpha = 0.6; t.lines.forEach((l, i) => { if (l.trim()) g.fillRect(it.x, it.y + (i + 0.4) * it.fs * 1.4, t.w * Math.min(1, l.length / Math.max(1, ...t.lines.map(q => q.length))), Math.max(it.fs * 0.3, thin)); }); g.globalAlpha = 1;
        } else if (it.type === 'tape') {
          const t = board.tapeSize(it);
          g.save(); g.translate(it.x, it.y); g.rotate(it.rot); g.globalAlpha = 0.85; g.fillRect(-t.w / 2, -t.h / 2, t.w, t.h); g.restore();
        } else {
          const s = PB.polaroidSize(it.w, it.ar), x = it.x - it.w / 2, y = it.y - s.top, im = board.image(it.asset);
          g.fillStyle = '#c3c9cf'; g.fillRect(x - thin * 0.6, y - thin * 0.6, it.w + thin * 1.2, s.h + thin * 1.2);
          g.fillStyle = it.flipped ? '#f6f1e6' : '#fdfcf8'; g.fillRect(x, y, it.w, s.h);
          if (im.mips && !it.flipped) g.drawImage(im.mips[im.mips.length - 1], it.x - s.iw / 2, y + s.m, s.iw, s.ih);
        }
      }
    }

    drawView(d, w, h) {
      const { board, g } = this, c = board.cam, v = this.view;
      g.setTransform(d, 0, 0, d, 0, 0);
      const a = this.toMap(c.x, c.y), rw = Math.max(6, board.W / c.z * v.s), rh = Math.max(5, board.H / c.z * v.s);
      const x = a.x - rw / 2, y = a.y - rh / 2;
      // Dim everything the camera can't see
      g.fillStyle = 'rgba(29,36,51,.07)'; g.beginPath(); g.rect(0, 0, w, h); g.rect(x, y, rw, rh); g.fill('evenodd');
      g.strokeStyle = '#1d2433'; g.lineWidth = 2; g.strokeRect(x, y, rw, rh);
      if (a.x < 0 || a.y < 0 || a.x > w || a.y > h) { // off the map: point toward the camera
        const px = PB.clamp(a.x, 10, w - 10), py = PB.clamp(a.y, 10, h - 10);
        g.save(); g.translate(px, py); g.rotate(Math.atan2(a.y - py, a.x - px));
        g.fillStyle = '#1f5fd0'; g.beginPath(); g.moveTo(8, 0); g.lineTo(-5, -6); g.lineTo(-5, 6); g.fill(); g.restore();
      }
    }
  }
  PB.Minimap = Minimap;
})();
