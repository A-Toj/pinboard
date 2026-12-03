// Drives the real app with real input events, then checks saving, exporting and frame times.
const { app, dialog, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path'), os = require('os');
const out = process.env.SMOKE_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'pinboard-'));
const assert = require('assert'), sleep = ms => new Promise(r => setTimeout(r, ms));
// Keep the test independent of other windows and the real mouse
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
const isolate = async w => { w.setAlwaysOnTop(true); w.setIgnoreMouseEvents(true); w.webContents.setBackgroundThrottling(false); w.webContents.debugger.attach('1.3'); await w.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }); };
app.setPath('userData', path.join(out, 'profile'));
// Links on photo backs would open the real browser: record them instead
const { shell } = require('electron'); const opened = []; shell.openExternal = async u => { opened.push(u); };
dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: path.join(out, 'test.' + o.filters[0].extensions[0]) });
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(out, 'test.board')] });
const main = require('../main.js');
const photo = (name, w, h, hue) => `await (async()=>{const c=document.createElement('canvas');c.width=${w};c.height=${h};const g=c.getContext('2d');const q=g.createLinearGradient(0,0,0,${h});q.addColorStop(0,'hsl(${hue} 70% 75%)');q.addColorStop(1,'hsl(${hue + 40} 60% 35%)');g.fillStyle=q;g.fillRect(0,0,${w},${h});g.fillStyle='hsl(${hue + 80} 40% 25%)';g.beginPath();g.moveTo(0,${h});g.lineTo(${w * .35},${h * .4});g.lineTo(${w * .6},${h * .75});g.lineTo(${w * .8},${h * .55});g.lineTo(${w},${h});g.fill();return new File([await new Promise(r=>c.toBlob(r))],'${name}.png',{type:'image/png'})})()`;
app.whenReady().then(async () => {
  const errors = [];
  try {
    await sleep(1500);
    const win = main.getWindow(), wc = win.webContents; win.setContentSize(1300, 820); win.focus(); await isolate(win);
    wc.on('console-message', (...a) => { const d = a[0]; if (d && (d.level === 'error' || a[1] === 3)) errors.push(d.message || a[2]); });
    await sleep(400);
    const js = s => wc.executeJavaScript(`(async()=>{${s}})()`);
    const ev = (type, x, y, o = {}) => wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: type === 'mouseMove' ? 0 : 1, ...o });
    const drag = async (pts, hold) => { ev('mouseDown', ...pts[0]); for (const p of pts) { ev('mouseMove', ...p, { modifiers: ['leftButtonDown'] }); await sleep(12); } if (!hold) ev('mouseUp', ...pts[pts.length - 1]); };
    const line = (a, b, n = 20) => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
    const key = async c => { wc.sendInputEvent({ type: 'keyDown', keyCode: c }); wc.sendInputEvent({ type: 'char', keyCode: c }); wc.sendInputEvent({ type: 'keyUp', keyCode: c }); await sleep(60); };
    const shot = async n => { await sleep(80); fs.writeFileSync(path.join(out, n + '.png'), (await wc.capturePage()).toPNG()); };
    await shot('0-empty');
    await key('p'); await drag(Array.from({ length: 40 }, (_, i) => [150 + i * 9, 560 + Math.sin(i / 4) * 40]));
    await key('r'); await drag(line([620, 500], [820, 610]));
    await key('l'); await drag(line([830, 560], [980, 480]));
    await key('n'); ev('mouseDown', 1080, 480); ev('mouseUp', 1080, 480); await sleep(150);
    await wc.insertText('Pick up prints before Friday'); await key('Escape'); await sleep(200);
    let items = await js('return __app.board.items.map(i=>i.type+":"+(i.text||""))');
    assert.deepStrictEqual(items, ['stroke:', 'rect:', 'arrow:', 'note:Pick up prints before Friday']);
    await js(`await __app.hang([${photo('a', 900, 900, 20)},${photo('b', 1400, 900, 200)},${photo('c', 800, 1100, 300)}],-380,-330); __app.board.items.filter(i=>i.type==='polaroid').forEach((p,i)=>p.text=['Summer trip','The coast','Home'][i])`);
    await sleep(1500); await shot('1-board');
    const pos = await js('const p=__app.board.items.find(i=>i.type==="polaroid");return {...__app.board.toScreen(p.x,p.y+60),id:p.id,wx:p.x}');
    await js('__app.sel.clear()');
    await drag(line([pos.x, pos.y], [pos.x + 260, pos.y + 40], 12), true);
    const mid = await js(`const p=__app.board.items.find(i=>i.id==="${pos.id}");return {ang:__app.board.rt(p).ang,x:p.x}`); await shot('2-swing');
    ev('mouseUp', pos.x + 260, pos.y + 40);
    assert(Math.abs(mid.ang) > 0.12, 'photo swings while dragged: ' + mid.ang); assert(mid.x > pos.wx + 50, 'photo moves');
    await sleep(9000);
    assert.strictEqual(await js('return __app.board.running'), false, 'loop sleeps once still');
    await js('__app.undo()'); assert(Math.abs(await js(`return __app.board.items.find(i=>i.id==="${pos.id}").x`) - pos.wx) < 0.01, 'undo restores position'); await js('__app.redo()');
    // flip a photo, write on its back, click its link, then add a tape title
    const dbl = async (x, y) => { ev('mouseMove', x, y); ev('mouseDown', x, y); ev('mouseUp', x, y); ev('mouseDown', x, y, { clickCount: 2 }); ev('mouseUp', x, y, { clickCount: 2 }); await sleep(250); };
    await js('__app.board.fit(true)'); await sleep(300);
    const cp = await js(`const b=__app.board,p=b.items.filter(i=>i.type==="polaroid").find(q=>b.hit(q.x,q.y+q.h*0.45)===q);return {...b.toScreen(p.x,p.y+p.h*0.45),id:p.id}`);
    ev('mouseMove', cp.x, cp.y); ev('mouseDown', cp.x, cp.y); ev('mouseUp', cp.x, cp.y); await sleep(100); await key('f'); await sleep(60);
    const midFlip = await js(`return __app.board.rt(__app.board.items.find(i=>i.id==="${cp.id}")).flip`);
    await sleep(1400);
    const fl = await js(`const p=__app.board.items.find(i=>i.id==="${cp.id}");return {f:p.flipped,r:__app.board.rt(p).flip}`);
    assert(midFlip > 0.02 && midFlip < 0.98, 'flip animates ' + midFlip); assert.deepStrictEqual(fl, { f: true, r: 1 }, 'photo ends face down');
    await shot('5-back-empty');
    await dbl(cp.x, cp.y); await wc.insertText('Two days at the coast. More photos: https://tanrojbilling.com'); await key('Escape'); await sleep(300);
    assert.strictEqual(await js(`return __app.board.items.find(i=>i.id==="${cp.id}").back`), 'Two days at the coast. More photos: https://tanrojbilling.com', 'writes on the back');
    const lk = await js(`const b=__app.board,p=b.items.find(i=>i.id==="${cp.id}"),r=b.rt(p),q=r.links[0],a=r.ang,sc=r.pop*(1+r.lift*.05),lx=(q.x+q.w/2)*sc,ly=q.y*sc;return {...b.toScreen(p.x+lx*Math.cos(a)-ly*Math.sin(a),p.y+lx*Math.sin(a)+ly*Math.cos(a)),url:q.url}`);
    ev('mouseMove', lk.x, lk.y); ev('mouseDown', lk.x, lk.y); ev('mouseUp', lk.x, lk.y); await sleep(300);
    assert.deepStrictEqual(opened, ['https://tanrojbilling.com'], 'clicking a link on the back opens it');
    await shot('6-back-written');
    await key('g'); ev('mouseMove', 640, 230); ev('mouseDown', 640, 230); ev('mouseUp', 640, 230); await sleep(250);
    await wc.insertText('Coast trip'); await key('Escape'); await sleep(900);
    const tp = await js('return __app.board.items.filter(i=>i.type==="tape").map(i=>i.text)'); assert.deepStrictEqual(tp, ['Coast trip'], 'tape title');
    await shot('7-tape');
    // photo picker: I opens it, a library tile hangs a built-in photo
    await js('__app.sel.clear()'); const n0 = await js('return __app.board.items.filter(i=>i.type==="polaroid").length');
    await key('i'); await sleep(400);
    const pk = await js(`const d=document.getElementById('picker'),b=d.querySelectorAll('#library button');return {open:d.open,tiles:b.length,names:[...b].map(x=>x.textContent),box:(r=>({x:r.left+r.width/2,y:r.top+r.height/2}))(b[2].getBoundingClientRect())}`);
    assert.strictEqual(pk.open, true, 'I opens the picker'); assert.strictEqual(pk.tiles, 8, 'eight library photos'); await shot('8-picker');
    ev('mouseMove', pk.box.x, pk.box.y); ev('mouseDown', pk.box.x, pk.box.y); ev('mouseUp', pk.box.x, pk.box.y); await sleep(1200);
    const lib = await js(`const p=__app.board.items.filter(i=>i.type==="polaroid");return {n:p.length,open:document.getElementById('picker').open,jpeg:__app.board.assets[p[p.length-1].asset].startsWith("data:image/jpeg"),kb:Math.round(__app.board.assets[p[p.length-1].asset].length/1024)}`);
    assert.deepStrictEqual([lib.n, lib.open, lib.jpeg], [n0 + 1, false, true], 'library photo hung: ' + JSON.stringify(lib)); console.log('library photo', pk.names[2], lib.kb, 'KB in the board');
    await key('i'); await sleep(300); await key('Escape'); await sleep(200); assert.strictEqual(await js('return document.getElementById("picker").open'), false, 'Escape closes the picker');
    const before = await js('return JSON.stringify(__app.board.toDoc().items.map(({id,...r})=>r))');
    await js('await __app.run("save")'); assert.strictEqual(await js('return __app.dirty'), false);
    await js('await __app.run("export-html");await __app.run("export-png");await __app.run("export-pdf");await __app.run("open")');
    assert.deepStrictEqual(JSON.parse(await js("return JSON.stringify(__app.board.toDoc().items.map(({id,...r})=>r))")), JSON.parse(before), 'reopen matches');
    for (const f of ['board', 'html', 'png', 'pdf']) console.log(f, fs.statSync(path.join(out, 'test.' + f)).size, 'bytes');
    fs.writeFileSync(path.join(out, 'test.board'), '{"nope":1}'); await js('await __app.run("open")');
    assert.strictEqual(await js('return __app.board.items.length'), 9, 'bad file leaves board alone');
    errors.length = 0;
    // camera: edge scrolling, lock, Space
    const cam = () => js('const c=__app.board.cam;return {x:c.x,y:c.y,z:c.z}');
    await js('__app.sel.clear()'); await key('v'); await key('Escape');
    ev('mouseMove', 600, 400); await sleep(100); let c0 = await cam();
    ev('mouseMove', 1297, 400); await sleep(500); let c1 = await cam(); assert(c1.x > c0.x + 200, 'right edge scrolls');
    ev('mouseMove', 600, 300); await sleep(250); c0 = await cam(); await sleep(200); c1 = await cam(); assert.strictEqual(c1.x, c0.x, 'scroll stops crisply');
    await js('__app.board.fit(true)'); await sleep(100);
    const q = await js('const p=__app.board.items.find(i=>i.text==="Home");return __app.board.toScreen(p.x,p.y+120)');
    ev('mouseMove', q.x, q.y); ev('mouseDown', q.x, q.y); ev('mouseUp', q.x, q.y); await key('y'); await sleep(900);
    assert.strictEqual(await js('return __app.locked'), true);
    const off = () => js('const b=__app.board,p=b.items.find(i=>i.text==="Home");return Math.hypot(p.x-b.cam.x,p.y+p.h*.45-b.cam.y)');
    assert(await off() < 1, 'lock centers the photo');
    ev('mouseMove', 2, 400); await sleep(400); assert(await off() < 1, 'edge does nothing while locked');
    await drag(line([650, 400], [850, 500], 15)); ev('mouseMove', 600, 300); await sleep(1800); assert(await off() < 1, 'camera follows after a move'); await shot('5-locked');
    ev('mouseMove', 900, 300); wc.sendInputEvent({ type: 'mouseWheel', x: 900, y: 300, deltaX: 0, deltaY: 120 }); await sleep(700); assert(await off() < 1, 'zoom stays centered');
    await key('y'); assert.strictEqual(await js('return __app.locked'), false);
    await js('__app.board.cam.x+=900;__app.board.wake()'); wc.sendInputEvent({ type: 'keyDown', keyCode: 'Space' }); await sleep(700); assert(await off() < 1, 'Space centers');
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Space' }); await sleep(100);
    // dragging a photo into the edge carries it along
    const px = await js('return __app.board.items.find(i=>i.text==="Home").x');
    await drag(line([650, 400], [1297, 400], 20), true); await sleep(700);
    const d = await js('const b=__app.board,p=b.items.find(i=>i.text==="Home");return {x:p.x,sx:b.toScreen(p.x,p.y).x}');
    assert(d.x > px + 900 / (await cam()).z * 0.9 && d.sx > 1150, 'edge drag carries photo ' + JSON.stringify(d)); ev('mouseUp', 1297, 400); ev('mouseMove', 600, 400); await sleep(300);
    await js('__app.sel.clear()');
    // minimap
    await js('__app.board.fit(true)'); await sleep(300); await shot('6-map');
    const spot = id => js(`const r=document.getElementById('map').getBoundingClientRect(),p=__app.board.items.find(i=>i.text==="${id}"),m=__app.map.toMap(p.x,p.y);return {x:r.left+m.x,y:r.top+m.y,wx:p.x,wy:p.y,tol:1.5/__app.map.view.s,view:JSON.stringify(__app.map.view)}`);
    let s1 = await spot('The coast'); ev('mouseMove', s1.x, s1.y); ev('mouseDown', s1.x, s1.y); await sleep(80); c1 = await cam();
    assert(Math.hypot(c1.x - s1.wx, c1.y - s1.wy) < s1.tol, 'map press jumps to the spot');
    const s2 = await spot('Home'); for (const p of line([s1.x, s1.y], [s2.x, s2.y], 15)) { ev('mouseMove', ...p, { modifiers: ['leftButtonDown'] }); await sleep(10); }
    await sleep(80); c1 = await cam(); assert(Math.hypot(c1.x - s2.wx, c1.y - s2.wy) < s2.tol, 'map drag is accurate');
    assert.strictEqual((await spot('Home')).view, s1.view, 'map scale stays put while dragging');
    ev('mouseMove', 1299, 819, { modifiers: ['leftButtonDown'] }); await sleep(300); c1 = await cam(); await sleep(200); assert.deepStrictEqual(await cam(), c1, 'edge scroll is off while using the map');
    ev('mouseUp', 1299, 819); ev('mouseMove', 600, 300); await sleep(200);
    await key('y'); await sleep(700); const lockAt = await cam();
    s1 = await spot('The coast'); ev('mouseMove', s1.x, s1.y); ev('mouseDown', s1.x, s1.y); await sleep(120); c1 = await cam();
    assert(Math.hypot(c1.x - s1.wx, c1.y - s1.wy) < s1.tol, 'locked: holding the map peeks');
    ev('mouseUp', s1.x, s1.y); ev('mouseMove', 600, 300); await sleep(1000); c1 = await cam(); assert(Math.hypot(c1.x - lockAt.x, c1.y - lockAt.y) < 1, 'locked: release returns');
    await key('y'); await js('__app.board.jumpTo(9000,-4000)'); await shot('7-map-off');
    await key('m'); assert.strictEqual(await js('return document.getElementById("map").clientWidth'), 0, 'M hides'); await key('m'); assert(await js('return document.getElementById("map").clientWidth') > 0);
    win.setContentSize(760, 560); await sleep(400);
    const overlap = await js(`const r=['map','bar','opts','corner'].map(i=>document.getElementById(i).getBoundingClientRect());const bad=[];r.forEach((a,i)=>r.slice(i+1).forEach((b,j)=>{if(a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom)bad.push([i,i+1+j])}));return bad`);
    assert.deepStrictEqual(overlap, [], 'panels do not overlap at minimum size'); win.setContentSize(1300, 820); await sleep(400);
    await js('__app.sel.clear()');
    // stress
    const perf = await js(`const b=__app.board, ph=b.items.find(i=>i.type==='polaroid'), it=[];
      for(let i=0;i<1000;i++){const pts=[];for(let j=0;j<60;j++)pts.push(j*4,Math.sin(j/5+i)*20);it.push({id:'s'+i,type:'stroke',x:(i%40)*250-5000,y:Math.floor(i/40)*160-2000,color:'#1f5fd0',size:5,pts})}
      for(let i=0;i<150;i++)it.push({...ph,id:'p'+i,x:(i%15)*260-1800,y:Math.floor(i/15)*330-1600});
      b.items=it;b.rts.clear();b.cam.fly=null;b.cam.x=b.cam.y=0;b.cam.z=b.cam.tz=.3;
      for(const i of it)if(i.type==='polaroid')b.rt(i).av=4;
      const ts=[];b.keys={x:1,y:0};let sg=1;const flip=setInterval(()=>{sg=-sg;b.keys={x:sg,y:0}},300);const old=b.onFrame;b.onFrame=()=>{ts.push(performance.now())};b.wake();await new Promise(r=>setTimeout(r,4000));clearInterval(flip);b.keys={x:0,y:0};b.onFrame=old;
      const d=ts.slice(1).map((t,i)=>t-ts[i]).sort((x,y)=>x-y);return {frames:d.length,medianMs:d[d.length>>1],p99Ms:d[Math.floor(d.length*.99)],worstMs:d[d.length-1]}`);
    console.log('stress 150 photos + 1000 strokes', JSON.stringify(perf)); await shot('3-stress');
    // exported viewer, in a plain locked-down window
    const v = new BrowserWindow({ width: 1200, height: 800, webPreferences: { sandbox: true } });
    v.webContents.on('console-message', (...a) => { const d = a[0]; if (d && (d.level === 'error' || a[1] === 3)) errors.push('viewer ' + (d.message || a[2])); });
    await v.loadFile(path.join(out, 'test.html')); win.hide(); v.focus(); await isolate(v); await sleep(800);
    assert.strictEqual(await v.webContents.executeJavaScript('__board.items.length'), 9, 'viewer shows every item');
    const vp = await v.webContents.executeJavaScript('(()=>{const p=__board.items.find(i=>i.type==="polaroid");return __board.toScreen(p.x,p.y+p.h*.7)})()');
    for (let i = -10; i <= 10; i++) { v.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(vp.x + i * 8), y: Math.round(vp.y) }); await sleep(12); }
    console.log('viewer', JSON.stringify({ vp, focused: v.isFocused(), visible: v.isVisible(), size: v.getContentSize(), last: await v.webContents.executeJavaScript('({b:__board.lastBrush||null,W:__board.W,H:__board.H,reduced:PB.reduced,av:__board.items.filter(i=>i.type==="polaroid").map(p=>[__board.rt(p).av,__board.rt(p).ang])})') }));
    const va = await v.webContents.executeJavaScript('Math.max(...__board.items.filter(i=>i.type==="polaroid").map(p=>Math.abs(__board.rt(p).av)))'); assert(va > 0.05, 'viewer photos swing ' + va);
    // exported board: click a link on a back, click a photo to flip it
    await v.webContents.executeJavaScript('window.__opened=[];window.open=u=>{window.__opened.push(u)};__board.fit(true);0'); await sleep(900);
    const vl = await v.webContents.executeJavaScript(`(()=>{const b=__board,p=b.items.find(i=>i.back),r=b.rt(p),q=r.links[0],a=r.ang,sc=r.pop*(1+r.lift*.05),lx=(q.x+q.w/2)*sc,ly=q.y*sc;return b.toScreen(p.x+lx*Math.cos(a)-ly*Math.sin(a),p.y+lx*Math.sin(a)+ly*Math.cos(a))})()`);
    v.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(vl.x), y: Math.round(vl.y) }); v.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(vl.x), y: Math.round(vl.y), button: 'left', clickCount: 1 }); v.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(vl.x), y: Math.round(vl.y), button: 'left', clickCount: 1 }); await sleep(300);
    assert.deepStrictEqual(await v.webContents.executeJavaScript('window.__opened'), ['https://tanrojbilling.com'], 'link on the back opens from the export');
    const hp = await v.webContents.executeJavaScript(`(()=>{const b=__board,p=b.items.filter(i=>i.type==="polaroid"&&!i.flipped).find(q=>b.hit(q.x,q.y+q.h*0.45)===q);window.__flipId=p.id;return b.toScreen(p.x,p.y+p.h*0.45)})()`);
    v.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(hp.x), y: Math.round(hp.y), button: 'left', clickCount: 1 }); v.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(hp.x), y: Math.round(hp.y), button: 'left', clickCount: 1 }); await sleep(1500);
    assert.strictEqual(await v.webContents.executeJavaScript('__board.items.find(i=>i.id===window.__flipId).flipped'), true, 'clicking a photo in the export flips it');
    fs.writeFileSync(path.join(out, '4b-viewer-flipped.png'), (await v.webContents.capturePage()).toPNG());
    fs.writeFileSync(path.join(out, '4-viewer.png'), (await v.webContents.capturePage()).toPNG());
    // the exported map
    const vjs = c => v.webContents.executeJavaScript(`(async()=>{${c}})()`);
    const vev = (type, x, y, o = {}) => v.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: type === 'mouseMove' ? 0 : 1, ...o });
    const vspot = id => vjs(`const r=__map.canvas.getBoundingClientRect(),p=__board.items.find(i=>i.text==="${id}"),m=__map.toMap(p.x,p.y);return {x:r.left+m.x,y:r.top+m.y,wx:p.x,wy:p.y,tol:1.5/__map.view.s}`);
    const vat = async (q, m) => { const c = await vjs('return {x:__board.cam.x,y:__board.cam.y}'); assert(Math.hypot(c.x - q.wx, c.y - q.wy) < q.tol, m); };
    const vshot = async n => { await sleep(150); fs.writeFileSync(path.join(out, n + '.png'), (await v.webContents.capturePage()).toPNG()); };
    await vjs('__board.zoomNow(600,400,1.8)');
    const v1 = await vspot('The coast'), v2 = await vspot('Home');
    vev('mouseMove', v1.x, v1.y); vev('mouseDown', v1.x, v1.y); await sleep(100); await vat(v1, 'exported map click jumps');
    for (const p of line([v1.x, v1.y], [v2.x, v2.y], 12)) { vev('mouseMove', ...p, { modifiers: ['leftButtonDown'] }); await sleep(10); }
    await sleep(80); await vat(v2, 'exported map drag follows'); vev('mouseUp', v2.x, v2.y); await vshot('8-viewer-map');
    const vkey = async c => { v.webContents.sendInputEvent({ type: 'keyDown', keyCode: c }); v.webContents.sendInputEvent({ type: 'keyUp', keyCode: c }); await sleep(120); };
    await vkey('m'); assert.strictEqual(await vjs('return __map.canvas.clientWidth'), 0, 'M hides exported map'); await vkey('m');
    await v.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 375, height: 720, deviceScaleFactor: 2, mobile: true });
    await v.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await sleep(500); await vjs('__board.fit(true)'); await sleep(200);
    const phone = await vjs('const a=__map.canvas.getBoundingClientRect(),b=document.getElementById("fit").getBoundingClientRect();return {w:innerWidth,ok:b.right<=a.left&&a.right<=innerWidth&&a.bottom<=innerHeight}');
    assert.deepStrictEqual(phone, { w: 375, ok: true }, 'phone layout ' + JSON.stringify(phone));
    await vjs('__board.jumpTo(5000,5000)'); const v3 = await vspot('Home');
    const touch = (type, pts) => v.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type, touchPoints: pts });
    await touch('touchStart', [{ x: v3.x, y: v3.y }]); await sleep(120); await vat(v3, 'touching the exported map jumps'); await touch('touchEnd', []); await sleep(150);
    const z0 = await vjs('return __board.cam.z');
    await touch('touchStart', [{ x: 150, y: 250, id: 0 }, { x: 220, y: 250, id: 1 }]); for (let i = 1; i <= 8; i++) { await touch('touchMove', [{ x: 150 - i * 8, y: 250, id: 0 }, { x: 220 + i * 8, y: 250, id: 1 }]); await sleep(15); } await touch('touchEnd', []);
    assert(await vjs('return __board.cam.z') > z0 * 1.5, 'pinch still zooms'); await vshot('9-viewer-phone');
    assert.deepStrictEqual(errors, [], 'no console errors');
    console.log('PASS', out); app.exit(0);
  } catch (e) { console.error('FAIL', e, errors); app.exit(1); }
});
