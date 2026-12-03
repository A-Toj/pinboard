(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const canvas = $('board'), board = new PB.Board(canvas);
  const svg = p => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
  const TOOLS = [
    ['select', 'Select', 'V', '<path d="M6 3l12 9-5.5 1L9.5 19z"/>'],
    ['pan', 'Pan', 'H', '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>'],
    ['pen', 'Marker', 'P', '<path d="M4 20l1-5L16 4l4 4L9 19z"/>'],
    ['eraser', 'Eraser', 'E', '<path d="M8 20h12M5 14l9-9 6 6-8 9H9z"/>'],
    ['rect', 'Rectangle', 'R', '<rect x="4" y="6" width="16" height="12" rx="2"/>'],
    ['ellipse', 'Ellipse', 'O', '<ellipse cx="12" cy="12" rx="9" ry="7"/>'],
    ['arrow', 'Arrow', 'L', '<path d="M5 19L19 5M10 5h9v9"/>'],
    ['text', 'Text', 'T', '<path d="M5 6h14M12 6v13"/>'],
    ['note', 'Sticky note', 'N', '<path d="M4 4h16v11l-5 5H4zM20 15h-5v5"/>'],
    ['polaroid', 'Hang a photo', 'I', '<rect x="5" y="4" width="14" height="17" rx="1"/><path d="M8 7h8v8H8z"/><circle cx="12" cy="3" r="1"/>'],
    ['tape', 'Tape title', 'G', '<path d="M4 8h16l-1.2 2 1.2 2-1.2 2 1.2 2H4l1.2-2L4 12l1.2-2z"/>']
  ];
  const TAPES = ['#f4d35e', '#9fd3ea', '#f5a9b8', '#a9d8a1', '#f8b878', '#cbb8f0'];
  const TAPE_FS = [22, 30, 44];
  const INKS = ['#1d2433', '#1f5fd0', '#d3352f', '#1a8f57', '#e2832b', '#8a4fc4'];
  const NOTES = ['#ffe58a', '#bfe0ff', '#ffc9c4', '#c5ecd0', '#ffd7a8', '#e0cffa'];
  const SIZES = [3, 6, 12];
  let tool = 'select', ink = 0, size = 1, sel = new Set(), act = null, space = false, editor = null, seenZoom = '';
  let locked = false, focus = [], followAt = 0, ptr = null;

  // ---- History ----
  let undoS = [], redoS = [], dirty = false;
  // Point arrays are never mutated after a stroke ends, so shallow copies are enough.
  const snap = () => board.items.map(i => ({ ...i }));
  const mark = d => { dirty = d; desktop.setDirty(d); };
  function commit(before) { undoS.push(before); if (undoS.length > 200) undoS.shift(); redoS = []; mark(true); refresh(); }
  function restore(from, to) {
    if (!from.length) return;
    endEdit(); to.push(snap());
    const old = board.rts; board.rts = new Map(); board.items = from.pop();
    for (const it of board.items) { // keep swing state, drop anything size-dependent
      const o = old.get(it.id); if (o) { const r = board.rt(it); r.ang = o.ang; r.av = o.av; }
    }
    sel = new Set([...sel].filter(id => board.items.some(i => i.id === id)));
    mark(true); refresh(); board.wake();
  }
  const undo = () => restore(undoS, redoS), redo = () => restore(redoS, undoS);
  const selected = () => board.items.filter(i => sel.has(i.id));
  const stop = () => { for (const r of board.rts.values()) { r.vx = r.vy = 0; } };

  const map = new PB.Minimap(board, $('map'), {
    isBusy: () => !!act,
    canStart: () => { endEdit(); return !act; },
    onHold: held => { if (held && document.activeElement) document.activeElement.blur(); steer(); }
  });
  board.onImage = () => map.invalidate();

  // ---- Interface ----
  function build() {
    $('bar').innerHTML = TOOLS.map(([id, n, k, p]) => `<button data-t="${id}" title="${n} (${k})" aria-label="${n}">${svg(p)}</button>`).join('');
    $('bar').onclick = e => { const b = e.target.closest('button'); if (b) setTool(b.dataset.t); };
    $('opts').innerHTML = INKS.map((c, i) => `<button class="sw" data-i="${i}" style="--c:${c}" aria-label="Color ${i + 1}"><i></i></button>`).join('') + '<span class="sep"></span>' +
      SIZES.map((s, i) => `<button class="sz" data-s="${i}" aria-label="Size ${i + 1}"><i style="width:${4 + i * 5}px;height:${4 + i * 5}px"></i></button>`).join('') +
      '<span class="sep flip-only"></span><button id="flipBtn" class="flip-only" title="Flip the photo over (F)">Flip</button>';
    $('opts').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'flipBtn') return flip();
      if (b.dataset.i) { ink = +b.dataset.i; restyle(it => { it.color = it.type === 'note' ? NOTES[ink] : it.type === 'tape' ? TAPES[ink] : INKS[ink]; }); }
      else { size = +b.dataset.s; restyle(it => { if (it.size) it.size = SIZES[size]; if (it.type === 'text') it.fs = [20, 32, 56][size]; if (it.type === 'tape') it.fs = TAPE_FS[size]; const r = board.rt(it); r.bb = null; }); }
      refresh();
    };
    $('undo').innerHTML = svg('<path d="M9 7L4 12l5 5M4 12h10a6 6 0 016 6"/>'); $('redo').innerHTML = svg('<path d="M15 7l5 5-5 5M20 12H10a6 6 0 00-6 6"/>');
    $('undo').onclick = undo; $('redo').onclick = redo; $('fit').onclick = fit; $('lock').onclick = () => { if (!act) setLock(!locked); }; $('share').onclick = () => run('export-html');
    $('file').onchange = async e => { const f = [...e.target.files]; e.target.value = ''; await hang(f, board.cam.x, board.cam.y - 100); };
  }
  // ---- Camera: edge scrolling, lock (Y) and hold-Space centering ----
  const EDGE = 12, DWELL = 90;
  // The camera's subject is whatever was selected last
  function trackFocus() {
    if (!sel.size) return;
    const ids = [...sel];
    if (ids.length === focus.length && ids.every(i => focus.includes(i))) return;
    focus = ids; followAt = performance.now() + 350; // leave time for a double-click before gliding away
    setTimeout(() => board.wake(), 360);
  }
  function subject() {
    let n = 0, x = 0, y = 0;
    for (const it of board.items) {
      if (!focus.includes(it.id)) continue;
      n++;
      if (it.type === 'polaroid') { x += it.x; y += it.y + it.h * 0.45; } // steady point, so the view doesn't sway with the swing
      else { const b = board.bounds(it); x += (b.x + b.X) / 2; y += (b.y + b.Y) / 2; }
    }
    return n ? { x: x / n, y: y / n } : null;
  }
  function ensureSubject() {
    if (subject()) return true;
    let best = null, bd = Infinity;
    for (const it of board.items) {
      const b = board.bounds(it), d = Math.hypot((b.x + b.X) / 2 - board.cam.x, (b.y + b.Y) / 2 - board.cam.y);
      if (d < bd) { bd = d; best = it; }
    }
    focus = best ? [best.id] : [];
    return !!best;
  }
  // While something is being dragged or typed the camera waits, so the cursor never chases its own target.
  board.follow = () => (act || editor || map.held || !(space || (locked && performance.now() >= followAt)) ? null : subject());
  function setLock(on, quiet) {
    if (on && !ensureSubject()) { toast('Add something to the board to lock onto'); return; }
    locked = on; followAt = 0; board.cam.fly = null; board.settleZoom();
    $('lock').innerHTML = svg(on ? '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>' : '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 017.5-2"/>');
    $('lock').setAttribute('aria-pressed', on);
    if (!quiet) toast(on ? 'Camera locked' : 'Camera unlocked');
    steer();
  }
  function fit() { if (locked) setLock(false); board.fit(); }
  function edge() {
    if (!ptr || editor || map.held || !document.hasFocus() || (locked && !(act && act.drag))) return [0, 0];
    if (act && !(act.drag || act.marquee || act.shape)) return [0, 0];
    const x = ptr.x <= EDGE ? -1 : ptr.x >= innerWidth - 1 - EDGE ? 1 : 0, y = ptr.y <= EDGE ? -1 : ptr.y >= innerHeight - 1 - EDGE ? 1 : 0;
    if (!x && !y) { ptr.since = 0; return [0, 0]; }
    if (!ptr.since) { ptr.since = performance.now(); setTimeout(steer, DWELL + 5); } // ignore a quick pass on the way to the menu
    return performance.now() - ptr.since >= DWELL ? [x, y] : [0, 0];
  }
  function steer() {
    const [ex, ey] = edge(), still = editor || map.held || (locked && !act);
    const x = still ? 0 : PB.clamp(ex + has('KeyD', 'ArrowRight') - has('KeyA', 'ArrowLeft'), -1, 1);
    const y = still ? 0 : PB.clamp(ey + has('KeyS', 'ArrowDown') - has('KeyW', 'ArrowUp'), -1, 1);
    if (x !== board.keys.x || y !== board.keys.y) { board.keys = { x, y }; board.wake(); }
  }
  function track(e) { ptr = { x: e.clientX, y: e.clientY, shift: e.shiftKey, since: ptr ? ptr.since : 0 }; steer(); }
  addEventListener('pointermove', track); addEventListener('pointerdown', track);
  addEventListener('pointerup', () => steer());
  document.documentElement.addEventListener('pointerleave', () => { if (!act) { ptr = null; steer(); } });

  function restyle(fn) { const s = selected(); if (!s.length) return; const b = snap(); s.forEach(fn); commit(b); board.wake(); }
  function refresh() {
    trackFocus(); map.invalidate();
    for (const b of $('bar').children) b.setAttribute('aria-pressed', b.dataset.t === tool);
    for (const b of $('opts').querySelectorAll('button')) b.setAttribute('aria-pressed', b.dataset.i ? +b.dataset.i === ink : +b.dataset.s === size);
    $('undo').disabled = !undoS.length; $('redo').disabled = !redoS.length;
    $('hint').style.opacity = board.items.length || act || editor ? 0 : 1;
    const hasPhoto = selected().some(i => i.type === 'polaroid');
    for (const el of $('opts').querySelectorAll('.flip-only')) el.style.display = hasPhoto ? '' : 'none';
    $('opts').style.visibility = ['pan', 'eraser'].includes(tool) || (tool === 'select' && !sel.size) ? 'hidden' : 'visible';
  }
  function setTool(t) {
    endEdit();
    if (t === 'polaroid') { openPicker(); return; }
    tool = t; if (t !== 'select') sel.clear(); cursor(); refresh(); board.wake();
  }
  function cursor(over) { canvas.style.cursor = act && act.pan ? 'grabbing' : tool === 'pan' ? 'grab' : tool === 'select' ? (over ? 'grab' : 'default') : tool === 'text' ? 'text' : 'crosshair'; }
  let toastT; function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600); }

  // ---- Photos ----
  async function hang(files, x, y) {
    const canvases = [];
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      try {
        const bmp = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
        const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
        canvases.push(c);
      } catch (e) { toast(`Couldn't read ${f.name || 'that image'}`); }
    }
    return hangCanvases(canvases, x, y);
  }
  // Turns pictures into polaroids. Each becomes a JPEG inside the board, so boards stay one file.
  async function hangCanvases(canvases, x, y) {
    const made = [];
    for (const c of canvases) {
      {
        const asset = PB.uid(); board.assets[asset] = c.toDataURL('image/jpeg', 0.88);
        const w = 220, ar = c.width / c.height;
        made.push({ id: PB.uid(), type: 'polaroid', x: x + made.length * 250, y, w, h: PB.polaroidSize(w, ar).h, ar, asset, text: '', back: '', flipped: false, color: INKS[[2, 1, 3, 4][(board.items.length + made.length) % 4]], rest: (Math.random() - 0.5) * 0.12 });
      }
    }
    if (!made.length) return;
    await new Promise(r => { const ids = made.map(m => board.image(m.asset).ready); Promise.all(ids).then(r); });
    const before = snap(); board.items.push(...made); made.forEach(m => board.popIn(m));
    sel = new Set(made.map(m => m.id)); tool = 'select'; commit(before); cursor();
  }
  // ---- Photo picker: your own photo, or one from the built-in library ----
  let thumbs = false;
  function openPicker() {
    endEdit();
    if (!thumbs) {
      thumbs = true;
      for (const [i, scene] of PB.library.entries()) {
        const b = document.createElement('button'); b.dataset.scene = i; b.setAttribute('aria-label', 'Hang ' + scene.name);
        b.append(scene.paint(280), scene.name); $('library').append(b);
      }
    }
    $('picker').showModal(); $('ownPhoto').focus();
  }
  $('ownPhoto').onclick = () => { $('picker').close(); $('file').click(); };
  $('pickerClose').onclick = () => $('picker').close();
  $('picker').addEventListener('click', e => { if (e.target === $('picker')) $('picker').close(); }); // click outside the box
  $('library').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    $('picker').close();
    hangCanvases([PB.library[+b.dataset.scene].paint(960)], board.cam.x, board.cam.y - 100);
  };

  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => { e.preventDefault(); const w = board.toWorld(e.clientX, e.clientY); hang([...e.dataTransfer.files], w.x, w.y); });
  addEventListener('paste', e => {
    if (editor) return;
    const f = [...e.clipboardData.files]; if (f.length) hang(f, board.cam.x, board.cam.y - 100);
  });

  // ---- Text editing ----
  function edit(it, before, isNew, field = 'text') {
    endEdit();
    const ta = document.createElement('textarea'), z = board.cam.z;
    let x = it.x, y = it.y, w, fs = it.fs;
    if (field === 'back') {
      const s = PB.polaroidSize(it.w, it.ar); fs = board.backFont(it); w = it.w - s.m * 2.4;
      x -= w / 2; y += -s.top + s.m * 1.3; ta.style.whiteSpace = 'pre-wrap'; ta.style.lineHeight = '1.38'; ta.maxLength = 2000;
      ta.style.height = (s.h - s.m * 2.6) * z + 'px'; ta.placeholder = 'Write anything. Links like https://example.com become clickable.';
    }
    else if (it.type === 'tape') {
      const t = board.tapeSize(it); w = Math.max(t.w, it.fs * 8); x -= w / 2; y -= it.fs * 0.72; ta.style.textAlign = 'center'; ta.maxLength = 120; ta.rows = 1;
    }
    else if (it.type === 'note') { fs = board.noteFont(it); x += it.w * 0.08; y += it.w * 0.08; w = it.w * 0.84; ta.style.whiteSpace = 'pre-wrap'; ta.style.height = it.h * 0.84 * z + 'px'; }
    else if (it.type === 'polaroid') { const s = PB.polaroidSize(it.w, it.ar); fs = it.w * 0.085; x -= s.iw / 2; y += -s.top + s.m + s.ih + it.w * 0.1 - fs * 0.7; w = s.iw; ta.style.textAlign = 'center'; ta.maxLength = 40; ta.rows = 1; }
    const p = board.toScreen(x, y);
    Object.assign(ta.style, { left: p.x + 'px', top: p.y + 'px', fontSize: fs * z + 'px', fontFamily: PB.HAND });
    if (it.type === 'text') ta.style.color = it.color;
    ta.value = it[field] || '';
    const grow = () => {
      if (it.type !== 'text') return;
      board.ctx.save(); board.ctx.font = fs * z + 'px ' + PB.HAND;
      ta.style.width = Math.max(40, ...ta.value.split('\n').map(l => board.ctx.measureText(l).width)) + 20 + 'px'; board.ctx.restore();
      ta.style.height = ta.value.split('\n').length * fs * 1.4 * z + 4 + 'px';
    };
    if (w) ta.style.width = w * z + 'px';
    ta.oninput = grow; grow();
    const oneLine = (it.type === 'polaroid' && field === 'text') || it.type === 'tape';
    ta.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape' || (e.key === 'Enter' && (oneLine || e.ctrlKey))) { e.preventDefault(); endEdit(); } };
    ta.onblur = () => endEdit();
    document.body.append(ta); editor = { ta, it, before, isNew, field }; board.editing = field === 'back' ? it.id + ':back' : it.id;
    ta.focus(); ta.select(); refresh(); board.wake();
  }
  function endEdit() {
    if (!editor) return;
    const { ta, it, before, isNew, field } = editor; editor = null; board.editing = null;
    const v = ta.value; ta.onblur = null; ta.remove();
    if (field === 'back') { if (v !== (it.back || '')) { it.back = v; commit(before); } }
    else if (['text', 'tape'].includes(it.type) && !v.trim() && isNew) { board.items = board.items.filter(i => i !== it); sel.delete(it.id); }
    else if (it.type === 'text' && !v.trim()) { board.items = board.items.filter(i => i !== it); sel.delete(it.id); if (!isNew) commit(before); }
    else if (isNew || v !== it.text) { it.text = v; commit(before); }
    refresh(); board.wake();
  }

  // ---- Pointer ----
  const grip = () => { // resize handle position for a single selection
    const s = selected(); if (s.length !== 1 || tool !== 'select') return null;
    const it = s[0];
    if (it.type === 'arrow') return { it, x: it.x + it.dx, y: it.y + it.dy };
    if (it.type === 'polaroid') { const a = board.rt(it).ang, lx = it.w / 2, ly = -it.w * 0.055 + it.h; return { it, x: it.x + lx * Math.cos(a) - ly * Math.sin(a), y: it.y + lx * Math.sin(a) + ly * Math.cos(a) }; }
    if (it.type === 'stroke') return null;
    const b = board.bounds(it); return { it, x: b.X, y: b.Y };
  };
  function startDrag(w, it, e) {
    let items = selected();
    act = { drag: true, before: snap(), items: null, start: w, e, moved: false, vel: new PB.Velocity() };
    // Bring photos and notes to the front when picked up
    act.items = items.map(i => ({ it: i, x: i.x, y: i.y }));
    for (const { it: i } of act.items) { const r = board.rt(i); r.vx = r.vy = 0; }
  }
  canvas.addEventListener('pointerdown', e => {
    endEdit(); if (act) return;
    if (document.activeElement) document.activeElement.blur();
    canvas.setPointerCapture(e.pointerId);
    const w = board.toWorld(e.clientX, e.clientY);
    board.cam.vx = board.cam.vy = 0; board.cam.fly = null; board.settleZoom();
    if (e.button === 1 || e.button === 2 || tool === 'pan') { if (locked) setLock(false); act = { pan: true, x: e.clientX, y: e.clientY }; cursor(); return; }
    if (e.button) return;
    const z = board.cam.z, color = INKS[ink];
    if (tool === 'select') {
      const g = grip();
      if (g && Math.hypot(g.x - w.x, g.y - w.y) < 12 / z) { stop(); act = { resize: g.it, before: snap(), w0: g.it.w, h0: g.it.h, fs0: g.it.fs, start: w }; return; }
      const it = board.hit(w.x, w.y);
      if (it) {
        if (e.shiftKey) sel.has(it.id) ? sel.delete(it.id) : sel.add(it.id);
        else if (!sel.has(it.id)) sel = new Set([it.id]);
        if (sel.has(it.id)) { startDrag(w, it, e); act.link = !e.shiftKey && board.linkAt(it, w.x, w.y); }
      } else { if (!e.shiftKey) sel.clear(); act = { marquee: true, a: w, b: w, base: new Set(sel) }; }
    } else if (tool === 'pen') {
      const it = { id: PB.uid(), type: 'stroke', x: w.x, y: w.y, color, size: SIZES[size] / z, pts: [0, 0] };
      act = { pen: it, before: snap(), lx: w.x, ly: w.y }; board.items.push(it);
    } else if (tool === 'eraser') { act = { erase: true, before: snap(), any: false, last: w }; erase(w); }
    else if (tool === 'tape') {
      const before = snap();
      const it = { id: PB.uid(), type: 'tape', x: w.x, y: w.y, color: TAPES[ink], fs: TAPE_FS[size], rot: (Math.random() - 0.5) * 0.12, text: '' };
      board.items.push(it); board.popIn(it);
      tool = 'select'; sel = new Set([it.id]); cursor(); e.preventDefault();
      canvas.releasePointerCapture(e.pointerId); edit(it, before, true);
    }
    else if (tool === 'text' || tool === 'note') {
      const before = snap();
      const it = tool === 'text' ? { id: PB.uid(), type: 'text', x: w.x, y: w.y - [20, 32, 56][size] * 0.7, color, fs: [20, 32, 56][size], text: '' }
        : { id: PB.uid(), type: 'note', x: w.x - 90, y: w.y - 90, w: 180, h: 180, color: NOTES[ink], text: '' };
      board.items.push(it); if (it.type === 'note') board.popIn(it);
      tool = 'select'; sel = new Set([it.id]); cursor(); e.preventDefault();
      canvas.releasePointerCapture(e.pointerId); edit(it, before, true);
    } else {
      const it = { id: PB.uid(), type: tool, x: w.x, y: w.y, color, size: SIZES[size] };
      if (tool === 'arrow') { it.dx = it.dy = 0; } else it.w = it.h = 1;
      act = { shape: it, before: snap(), a: w }; board.items.push(it);
    }
    refresh(); board.wake();
  });
  function erase(w) {
    const a = act.last, n = Math.max(1, Math.ceil(Math.hypot(w.x - a.x, w.y - a.y) * board.cam.z / 5));
    for (let i = 1; i <= n; i++) {
      const it = board.hit(a.x + (w.x - a.x) * i / n, a.y + (w.y - a.y) * i / n, q => !['polaroid', 'note'].includes(q.type));
      if (it) { board.items.splice(board.items.indexOf(it), 1); act.any = true; }
    }
    act.last = w;
  }
  function pointerMove(e) {
    const w = board.toWorld(e.clientX, e.clientY);
    if (!act) {
      if (tool === 'select') {
        board.brush(w.x, w.y); const over = board.hit(w.x, w.y); cursor(over);
        if (over && board.linkAt(over, w.x, w.y)) canvas.style.cursor = 'pointer';
      }
      return;
    }
    if (act.pan) { board.panBy(e.clientX - act.x, e.clientY - act.y); act.x = e.clientX; act.y = e.clientY; }
    else if (act.drag) {
      const dx = w.x - act.start.x, dy = w.y - act.start.y;
      if (!act.moved) {
        if (Math.hypot(dx, dy) * board.cam.z < 4) return;
        act.moved = true;
        const front = act.items.map(q => q.it).filter(i => ['polaroid', 'note', 'tape'].includes(i.type));
        board.items = board.items.filter(i => !front.includes(i)).concat(front);
        for (const { it } of act.items) board.rt(it).liftT = 1;
      }
      if (!e.replay) act.vel.add(w.x, w.y); // camera motion alone shouldn't count as a throw
      for (const q of act.items) board.rt(q.it).drag = { x: q.x + dx, y: q.y + dy };
    } else if (act.resize) {
      const it = act.resize;
      if (it.type === 'polaroid') { const l = board.local(it, w.x, w.y); it.w = PB.clamp(Math.abs(l.x) * 2, 70, 1600); it.h = PB.polaroidSize(it.w, it.ar).h; }
      else if (it.type === 'arrow') { it.dx = w.x - it.x; it.dy = w.y - it.y; }
      else if (it.type === 'tape') it.fs = PB.clamp(act.fs0 * Math.hypot(w.x - it.x, w.y - it.y) / Math.max(1, Math.hypot(act.start.x - it.x, act.start.y - it.y)), 10, 300);
      else if (it.type === 'text') it.fs = PB.clamp(act.fs0 * (w.y - it.y) / Math.max(1, act.start.y - it.y), 8, 600);
      else if (it.type === 'note') it.w = it.h = PB.clamp(Math.max(w.x - it.x, w.y - it.y), 60, 1600);
      else { it.w = Math.max(8, w.x - it.x); it.h = Math.max(8, w.y - it.y); }
      act.changed = true;
    } else if (act.marquee) {
      act.b = w; const x = Math.min(act.a.x, w.x), X = Math.max(act.a.x, w.x), y = Math.min(act.a.y, w.y), Y = Math.max(act.a.y, w.y);
      sel = new Set(act.base);
      for (const it of board.items) { const b = board.bounds(it); if (b.x < X && b.X > x && b.y < Y && b.Y > y) sel.add(it.id); }
    } else if (act.pen) {
      const it = act.pen;
      for (const q of e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e]) {
        const p = board.toWorld(q.clientX, q.clientY);
        if (Math.hypot(p.x - act.lx, p.y - act.ly) * board.cam.z < 1.2) continue;
        it.pts.push(p.x - it.x, p.y - it.y); act.lx = p.x; act.ly = p.y;
      }
      board.rt(it).bb = null;
    } else if (act.erase) erase(w);
    else if (act.shape) {
      const it = act.shape, a = act.a;
      if (it.type === 'arrow') { it.dx = w.x - a.x; it.dy = w.y - a.y; }
      else {
        let W = w.x - a.x, H = w.y - a.y;
        if (e.shiftKey) { const s = Math.max(Math.abs(W), Math.abs(H)); W = s * (Math.sign(W) || 1); H = s * (Math.sign(H) || 1); }
        it.x = Math.min(a.x, a.x + W); it.y = Math.min(a.y, a.y + H); it.w = Math.max(1, Math.abs(W)); it.h = Math.max(1, Math.abs(H));
      }
    }
    board.wake();
  }
  canvas.addEventListener('pointermove', pointerMove);
  function finish(e) {
    const a = act; if (!a) return; act = null;
    if (a.drag) {
      const v = a.vel.get(), speed = Math.hypot(v.x, v.y) * board.cam.z, k = Math.min(1, 1700 / (speed || 1));
      for (const q of a.items) {
        const r = board.rt(q.it); r.liftT = 0;
        if (!a.moved) continue;
        const loose = !PB.reduced && ['polaroid', 'note'].includes(q.it.type) && speed > 250;
        if (loose) { r.vx = v.x * k; r.vy = v.y * k; }
        else { r.vx = r.vy = 0; q.it.x = r.drag.x; q.it.y = r.drag.y; }
        r.drag = null;
      }
      if (a.moved) commit(a.before);
      else if (a.link) desktop.openLink(a.link); // a click (no drag) on a link on a photo's back
    } else if (a.resize) { if (a.changed) commit(a.before); }
    else if (a.pen) { board.rt(a.pen).path = null; commit(a.before); }
    else if (a.erase) { if (a.any) commit(a.before); }
    else if (a.shape) {
      const it = a.shape, tiny = it.type === 'arrow' ? Math.hypot(it.dx, it.dy) < 5 : it.w < 5 && it.h < 5;
      if (tiny) board.items = board.items.filter(i => i !== it);
      else { tool = 'select'; sel = new Set([it.id]); commit(a.before); }
    }
    cursor(); refresh(); board.wake();
  }
  canvas.addEventListener('pointerup', finish); canvas.addEventListener('pointercancel', finish);
  // The default mousedown action would steal focus from a text box opened by this same click
  canvas.addEventListener('mousedown', e => e.preventDefault());
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('dblclick', e => {
    if (tool !== 'select') return;
    const w = board.toWorld(e.clientX, e.clientY), it = board.hit(w.x, w.y, i => ['text', 'note', 'polaroid', 'tape'].includes(i.type));
    if (it) edit(it, snap(), false, it.type === 'polaroid' && it.flipped ? 'back' : 'text');
  });
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); endEdit();
    if (act && !act.pan) return;
    if (e.shiftKey && !locked) board.panBy(-(e.deltaX || e.deltaY), 0);
    else if (locked) board.zoomAt(board.W / 2, board.H / 2, Math.exp(-PB.clamp(e.deltaY, -240, 240) * 0.0016));
    else board.zoomAt(e.clientX, e.clientY, Math.exp(-PB.clamp(e.deltaY, -240, 240) * 0.0016));
  }, { passive: false });

  // Selection chrome, drawn in world space above the items
  board.overlay = (g, z) => {
    g.strokeStyle = '#1f5fd0'; g.lineWidth = 1.5 / z; g.setLineDash([]);
    for (const it of selected()) {
      g.save();
      if (it.type === 'polaroid') { g.translate(it.x, it.y); const s = 1 + board.rt(it).lift * 0.05; g.scale(s, s); g.rotate(board.rt(it).ang); g.strokeRect(-it.w / 2 - 4 / z, -it.w * 0.055 - 4 / z, it.w + 8 / z, it.h + 8 / z); }
      else { const b = board.bounds(it), p = 5 / z; g.strokeRect(b.x - p, b.y - p, b.X - b.x + p * 2, b.Y - b.y + p * 2); }
      g.restore();
    }
    const h = grip();
    if (h && !(act && act.drag && act.moved)) { g.fillStyle = '#fff'; g.beginPath(); g.arc(h.x, h.y, 6 / z, 0, 7); g.fill(); g.stroke(); }
    if (act && act.marquee) { const { a, b } = act; g.fillStyle = 'rgba(31,95,208,.08)'; g.fillRect(a.x, a.y, b.x - a.x, b.y - a.y); g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); }
  };
  board.onFrame = () => { const t = Math.round(board.cam.z * 100) + '%'; if (t !== seenZoom) $('fit').textContent = seenZoom = t;
    map.draw();
    // When the camera scrolls under a held pointer, carry the drag along with it
    if (act && ptr && (act.drag || act.marquee || act.shape) && (board.keys.x || board.keys.y)) pointerMove({ clientX: ptr.x, clientY: ptr.y, shiftKey: ptr.shift, replay: true });
  };

  // ---- Flipping photos over ----
  function flip() {
    const photos = selected().filter(i => i.type === 'polaroid'); if (!photos.length || act) return;
    endEdit(); const b = snap();
    for (const it of photos) { it.flipped = !it.flipped; const r = board.rt(it); r.flipV += it.flipped ? 2 : -2; }
    commit(b); board.wake();
  }

  // ---- Keyboard ----
  const down = new Set();
  const has = (...k) => (k.some(x => down.has(x)) ? 1 : 0);
  const move = () => steer();
  function remove() { if (!sel.size || act) return; const b = snap(); board.items = board.items.filter(i => !sel.has(i.id)); sel.clear(); commit(b); board.wake(); }
  function duplicate() {
    const s = selected(); if (!s.length || act) return; const b = snap();
    const copies = s.map(i => ({ ...i, id: PB.uid(), x: i.x + 30, y: i.y + 30 }));
    board.items.push(...copies); copies.forEach(c => board.popIn(c)); sel = new Set(copies.map(c => c.id)); commit(b);
  }
  addEventListener('keydown', e => {
    if (editor || $('picker').open) return;
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (act) return;
      if (k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (k === 'y') { e.preventDefault(); redo(); }
      else if (k === 'd') { e.preventDefault(); duplicate(); }
      else if (k === 'a') { e.preventDefault(); tool = 'select'; sel = new Set(board.items.map(i => i.id)); refresh(); board.wake(); }
      return;
    }
    if (e.altKey) return;
    if (e.code === 'Space') { if (e.target.tagName === 'BUTTON') e.target.blur(); e.preventDefault(); if (!space && !act && ensureSubject()) { space = true; board.cam.fly = null; board.settleZoom(); board.wake(); } return; }
    if (e.key.toLowerCase() === 'm' && !e.repeat) { if (!map.held) { $('map').classList.toggle('off'); map.invalidate(); board.wake(); } return; }
    if (e.key.toLowerCase() === 'y' && !e.repeat) { if (!act) setLock(!locked); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') return remove();
    if (e.key.toLowerCase() === 'f' && !e.repeat) return flip();
    if (e.key === 'Escape') { sel.clear(); if (!act) setTool('select'); return; }
    if (e.key === '0') return fit();
    if (e.key === '+' || e.key === '=') return board.zoomAt(board.W / 2, board.H / 2, 1.3);
    if (e.key === '-') return board.zoomAt(board.W / 2, board.H / 2, 1 / 1.3);
    const t = TOOLS.find(q => q[2].toLowerCase() === e.key.toLowerCase());
    if (t && !e.repeat && !act) return setTool(t[0]);
    if (/^(Key[WASD]|Arrow)/.test(e.code)) { e.preventDefault(); down.add(e.code); move(); }
  });
  addEventListener('keyup', e => { if (e.code === 'Space') { space = false; } if (down.delete(e.code)) move(); });
  addEventListener('blur', () => { down.clear(); space = false; ptr = null; move(); });

  // ---- Files ----
  async function buildHtml() {
    const s = await desktop.sources();
    const esc = t => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const data = JSON.stringify(board.toDoc()).replace(/</g, '\\u003c'); // cannot break out of the script tag
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:">' +
      '<title>' + esc(s.title) + '</title><style>html,body{margin:0;height:100%;overflow:hidden;background:#f7f8f7;font:14px system-ui,sans-serif;color:#1d2433}' +
      'canvas{touch-action:none}#board{position:fixed;inset:0;width:100%;height:100%;cursor:grab}#board:active{cursor:grabbing}' +
      '#map{position:fixed;right:16px;bottom:16px;width:250px;height:164px;background:#fdfdfc;border:1px solid #c3c9cf;border-radius:12px;box-shadow:0 6px 20px rgba(20,28,44,.14);cursor:crosshair}#map:active{cursor:crosshair}#map.off{display:none}' +
      '@media(max-width:700px){#map{width:150px;height:98px}}@media(max-height:360px){#map{width:150px;height:98px}}' +
      '#tip{position:fixed;left:120px;bottom:24px;margin:0;color:#667085}@media(max-width:700px){#tip{display:none}}' +
      '#fit{position:fixed;left:16px;bottom:16px;padding:10px 16px;border:1px solid #dfe3e6;border-radius:10px;background:#fff;font:inherit;color:inherit;cursor:pointer}' +
      '#msg{position:fixed;inset:0;display:grid;place-content:center;pointer-events:none}</style></head><body>' +
      '<canvas id="board"></canvas><canvas id="map" aria-label="Minimap"></canvas><div id="msg"></div><button id="fit">Fit board</button><p id="tip" hidden>Click a photo to flip it</p><noscript>Turn on JavaScript to view this board.</noscript>' +
      '<script type="application/json" id="data">' + data + '</script><script>' + s.engine + '</script><script>' + s.minimap + '</script><script>' + s.viewer + '</script></body></html>';
  }
  async function buildPng() { const c = await board.snapshot(8000); return new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/png'))).arrayBuffer()); }
  async function buildPdf() { // one page holding a JPEG, which PDF embeds as-is
    const c = await board.snapshot(6000), jpg = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92))).arrayBuffer());
    const k = 842 / Math.max(c.width, c.height), W = (c.width * k).toFixed(2), H = (c.height * k).toFixed(2), content = `q ${W} 0 0 ${H} 0 0 cm /I Do Q`;
    const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
    const put = p => { const b = typeof p === 'string' ? enc.encode(p) : p; parts.push(b); len += b.length; };
    const obj = (n, s, stream) => { offs[n] = len; put(`${n} 0 obj\n${s}\n`); if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); } put('endobj\n'); };
    put('%PDF-1.4\n');
    obj(1, '<</Type/Catalog/Pages 2 0 R>>'); obj(2, '<</Type/Pages/Kids[3 0 R]/Count 1>>');
    obj(3, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</XObject<</I 4 0 R>>>>/Contents 5 0 R>>`);
    obj(4, `<</Type/XObject/Subtype/Image/Width ${c.width}/Height ${c.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>`, jpg);
    obj(5, `<</Length ${content.length}>>`, content);
    const x = len; put('xref\n0 6\n0000000000 65535 f \n' + offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
    const out = new Uint8Array(len); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
  }
  function setDoc(doc) { endEdit(); board.load(doc); sel.clear(); undoS = []; redoS = []; tool = 'select'; mark(false); focus = []; if (locked) setLock(false, true); board.fit(true); refresh(); cursor(); }
  async function save(as) {
    endEdit(); const r = await desktop.save(JSON.stringify(board.toDoc()), as);
    if (r) { mark(false); toast('Saved ' + r.name); } return !!r;
  }
  async function clear() { const a = await desktop.confirmDiscard(); return a === 'discard' || (a === 'save' && await save(false)); }
  let busy = false;
  async function run(cmd) {
    if (busy || act) return; busy = true;
    try {
      endEdit();
      if (cmd === 'new') { if (await clear()) { await desktop.reset(); setDoc({ items: [], assets: {} }); } }
      else if (cmd === 'open') {
        if (await clear()) { const t = await desktop.open(); if (t !== null) { const d = PB.sanitize(JSON.parse(t)); await desktop.acceptOpen(); setDoc(d); } }
      } else if (cmd === 'save') await save(false);
      else if (cmd === 'save-as') await save(true);
      else if (cmd === 'save-close') { if (await save(false)) await desktop.closeNow(); }
      else if (cmd === 'fit') fit();
      else if (cmd.startsWith('export-')) {
        const ext = cmd.slice(7), data = await { html: buildHtml, png: buildPng, pdf: buildPdf }[ext]();
        const n = await desktop.exportFile(ext, data); if (n) toast('Exported ' + n);
      }
    } catch (e) { console.error(e); toast(cmd === 'open' ? "That file isn't a board this app can open" : 'That didn\'t work: ' + e.message); }
    finally { busy = false; }
  }
  desktop.onCommand(run);
  board.hints = true; // "Double-click to write" on empty photo backs
  build(); refresh(); cursor(); setLock(false, true);
  window.__app = { board, openPicker, map, run, hang, setDoc, undo, redo, buildHtml, get sel() { return sel; }, get locked() { return locked; }, get dirty() { return dirty; } };
})();
