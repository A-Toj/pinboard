const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const fs = require('fs/promises');
const path = require('path');

let win, currentPath = null, openedPath = null, state = { dirty: false }, forceClose = false;
const name = () => (currentPath ? path.basename(currentPath, '.board') : 'Untitled board');
const retitle = () => win && win.setTitle(`${state.dirty ? '• ' : ''}${name()} — Pinboard`);
const command = c => win && win.webContents.send('command', c);

// Write to a temp file first, so a crash mid-save can't destroy the existing board.
async function safeWrite(file, data) {
  const tmp = file + '.tmp';
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file);
}
async function confirmDiscard() {
  if (!state.dirty) return 'discard';
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
    message: `Save changes to ${name()}?`, detail: "Changes you don't save will be lost."
  });
  return ['save', 'discard', 'cancel'][response];
}

ipcMain.handle('save', async (_e, text, saveAs) => {
  let file = currentPath;
  if (!file || saveAs) {
    const r = await dialog.showSaveDialog(win, { defaultPath: (currentPath || 'Untitled board.board'), filters: [{ name: 'Board', extensions: ['board'] }] });
    if (r.canceled || !r.filePath) return null;
    file = r.filePath;
  }
  await safeWrite(file, text);
  currentPath = file; retitle();
  return { name: name() };
});
ipcMain.handle('open', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Board', extensions: ['board'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  openedPath = r.filePaths[0];
  return fs.readFile(openedPath, 'utf8');
});
// The renderer confirms the file parsed before it becomes the save target.
ipcMain.handle('accept-open', () => { currentPath = openedPath; retitle(); });
ipcMain.handle('reset', () => { currentPath = null; retitle(); });
ipcMain.handle('export', async (_e, ext, data) => {
  const labels = { html: 'Interactive board', png: 'PNG image', pdf: 'PDF document' };
  if (!labels[ext]) throw new Error('Unknown export type');
  const r = await dialog.showSaveDialog(win, { defaultPath: `${name()}.${ext}`, filters: [{ name: labels[ext], extensions: [ext] }] });
  if (r.canceled || !r.filePath) return null;
  await safeWrite(r.filePath, typeof data === 'string' ? data : Buffer.from(data));
  return path.basename(r.filePath);
});
ipcMain.handle('sources', async () => ({
  engine: await fs.readFile(path.join(__dirname, 'src/engine.js'), 'utf8'),
  minimap: await fs.readFile(path.join(__dirname, 'src/minimap.js'), 'utf8'),
  viewer: await fs.readFile(path.join(__dirname, 'src/viewer.js'), 'utf8'),
  title: name()
}));
ipcMain.handle('confirm-discard', confirmDiscard);
// Links written on photo backs open in the default browser. Only plain web links are allowed.
ipcMain.handle('open-link', (_e, url) => {
  if (typeof url !== 'string' || url.length > 2048 || !/^https?:\/\/[^\s]+$/i.test(url)) return false;
  shell.openExternal(url); return true;
});
ipcMain.handle('close-now', () => { forceClose = true; win.close(); });
ipcMain.on('dirty', (_e, d) => { state.dirty = !!d; retitle(); });

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 760, minHeight: 520, backgroundColor: '#f7f8f7', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  win.once('ready-to-show', () => win.show());
  // In fullscreen the menu would block scrolling at the top edge (Alt still shows it)
  win.on('enter-full-screen', () => { win.setAutoHideMenuBar(true); win.setMenuBarVisibility(false); });
  win.on('leave-full-screen', () => { win.setAutoHideMenuBar(false); win.setMenuBarVisibility(true); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('page-title-updated', e => e.preventDefault());
  win.on('close', async e => {
    if (forceClose || !state.dirty) return;
    e.preventDefault();
    const a = await confirmDiscard();
    if (a === 'save') command('save-close');
    else if (a === 'discard') { forceClose = true; win.close(); }
  });
  win.loadFile(path.join(__dirname, 'src/index.html'));
  retitle();
  const item = (label, accelerator, c) => ({ label, accelerator, click: () => command(c) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [
      item('New', 'CmdOrCtrl+N', 'new'), item('Open…', 'CmdOrCtrl+O', 'open'), { type: 'separator' },
      item('Save', 'CmdOrCtrl+S', 'save'), item('Save As…', 'CmdOrCtrl+Shift+S', 'save-as'), { type: 'separator' },
      item('Export for sharing (HTML)…', 'CmdOrCtrl+E', 'export-html'), item('Export PDF…', undefined, 'export-pdf'), item('Export PNG…', undefined, 'export-png'),
      { type: 'separator' }, { role: 'quit' }
    ] },
    { label: 'View', submenu: [item('Fit board', undefined, 'fit'), { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] }
  ]));
  return win;
}
app.setAppUserModelId('app.pinboard.desktop'); // matches the installer, so taskbar pins work
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
module.exports = { getWindow: () => win };
