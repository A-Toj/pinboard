// Runs inside exported HTML files: pan, zoom and swing the photos, but no editing.
(function () {
  'use strict';
  const canvas = document.getElementById('board'), board = new PB.Board(canvas);
  try { board.load(PB.sanitize(JSON.parse(document.getElementById('data').textContent))); }
  catch (e) { document.getElementById('msg').textContent = 'This board could not be opened.'; return; }
  board.fit(true);
  document.getElementById('tip').hidden = !board.items.some(i => i.type === 'polaroid');
  const mapEl = document.getElementById('map');
  const map = new PB.Minimap(board, mapEl, { isBusy: () => false, canStart: () => !ptrs.size, onHold: () => {} });
  board.onImage = () => map.invalidate();
  board.onFrame = () => map.draw();
  window.__map = map;
  window.__board = board;

  const ptrs = new Map(); let vel = null, held = null, pinch = null, moved = false, press = null;
  const mid = () => { const [a, b] = [...ptrs.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) { pinch = mid(); held = null; return; }
    const w = board.toWorld(e.clientX, e.clientY);
    held = board.hit(w.x, w.y, i => i.type === 'polaroid'); moved = false; press = { x: e.clientX, y: e.clientY, link: held && board.linkAt(held, w.x, w.y) };
    board.cam.vx = board.cam.vy = 0;
    vel = new PB.Velocity(); vel.add(e.clientX, e.clientY);
  });
  canvas.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId), w = board.toWorld(e.clientX, e.clientY);
    if (!p) {
      if (e.pointerType === 'mouse') {
        board.brush(w.x, w.y);
        const over = board.hit(w.x, w.y, i => i.type === 'polaroid');
        canvas.style.cursor = over ? 'pointer' : '';
      }
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (ptrs.size === 2) { const m = mid(); board.panBy(m.x - pinch.x, m.y - pinch.y); board.zoomNow(m.x, m.y, m.d / pinch.d); pinch = m; return; }
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 5) moved = true;
    if (held) { board.nudge(held, dx / board.cam.z, w.y); return; }
    board.panBy(dx, dy); if (vel) vel.add(e.clientX, e.clientY);
  });
  const up = e => {
    if (!ptrs.delete(e.pointerId)) return;
    // A click (not a drag) on a photo: open the link under it, or flip the photo over
    if (!ptrs.size && !pinch && !moved && held && e.type === 'pointerup') {
      if (press.link) window.open(press.link, '_blank', 'noopener');
      else { held.flipped = !held.flipped; board.rt(held).flipV += held.flipped ? 2 : -2; board.wake(); }
    }
    if (!ptrs.size && !held && !pinch && moved && vel) { const v = vel.get(); board.fling(v.x, v.y); }
    if (!ptrs.size) { pinch = null; held = null; } else vel = null;
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', e => { e.preventDefault(); board.zoomAt(e.clientX, e.clientY, Math.exp(-PB.clamp(e.deltaY, -240, 240) * 0.0016)); }, { passive: false });
  canvas.addEventListener('dblclick', () => board.fit());
  document.getElementById('fit').onclick = () => board.fit();
  const down = new Set();
  const keys = () => {
    const has = (...k) => (k.some(x => down.has(x)) ? 1 : 0);
    board.keys = { x: has('KeyD', 'ArrowRight') - has('KeyA', 'ArrowLeft'), y: has('KeyS', 'ArrowDown') - has('KeyW', 'ArrowUp') }; board.wake();
  };
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') board.zoomAt(board.W / 2, board.H / 2, 1.3);
    else if (e.key === '-') board.zoomAt(board.W / 2, board.H / 2, 1 / 1.3);
    else if (e.key === '0') board.fit();
    else if (e.key.toLowerCase() === 'm') { if (!e.repeat && !map.held) { mapEl.classList.toggle('off'); map.invalidate(); board.wake(); } }
    else { down.add(e.code); keys(); }
  });
  addEventListener('keyup', e => { down.delete(e.code); keys(); });
  addEventListener('blur', () => { down.clear(); keys(); });
})();
