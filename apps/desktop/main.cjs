const { app, BrowserWindow, protocol, net, ipcMain, safeStorage, shell, Menu } = require('electron');
const path = require('node:path'), fs = require('node:fs'), { pathToFileURL } = require('node:url');
const { server } = require('./config.json');

// Os arquivos do sistema abrem de dentro do aplicativo, então ele inicia sem internet.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
const ROOT = path.join(__dirname, 'app'), HOME = 'app://cred/app/';
const CSP = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ${server}; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'`;
let win = null;
app.commandLine.appendSwitch('lang', 'pt-BR');

if (!app.requestSingleInstanceLock()) app.quit();
if (process.defaultApp) app.setAsDefaultProtocolClient('credgestao', process.execPath, [path.resolve(process.argv[1] ?? '.')]); else app.setAsDefaultProtocolClient('credgestao');

const auth = (url) => { try { const u = new URL(url); if (u.protocol === 'credgestao:' && u.host === 'auth') win?.webContents.send('auth-code', String(u.searchParams.get('code') ?? '').slice(0, 200)); } catch { /* endereço inválido */ } win?.show(); win?.focus(); };
app.on('second-instance', (_e, argv) => auth(argv.find((a) => a.startsWith('credgestao://')) ?? ''));
app.on('open-url', (e, url) => { e.preventDefault(); auth(url); });

function create() {
  win = new BrowserWindow({ width: 1360, height: 860, minWidth: 380, minHeight: 600, backgroundColor: '#12264A', title: 'CRED GESTÃO', show: false, autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, additionalArguments: [`--cred-server=${server}`, `--cred-version=${app.getVersion()}`] } });
  win.once('ready-to-show', () => win.show());
  const outside = (url) => { if (url.startsWith('app://cred/')) void shell.openExternal(server + url.slice('app://cred'.length)); else if (/^https:\/\//.test(url)) void shell.openExternal(url); };
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(HOME)) { e.preventDefault(); outside(url); } });
  // Anexos abrem em janela própria, sem acesso à ponte com o sistema; o resto vai para o navegador.
  win.webContents.setWindowOpenHandler(({ url }) => { if (url === 'about:blank' || url.startsWith('blob:app://cred/')) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { preload: undefined, sandbox: true } } }; outside(url); return { action: 'deny' }; });
  win.on('closed', () => { win = null; });
  void win.loadURL(HOME);
}

const mine = (e) => { if (!e.senderFrame?.url.startsWith(HOME)) throw new Error('Origem não autorizada'); };
const tokenFile = () => path.join(app.getPath('userData'), 'sessao.bin');
ipcMain.handle('token:get', (e) => { mine(e); try { return safeStorage.decryptString(fs.readFileSync(tokenFile())); } catch { return null; } });
ipcMain.handle('token:set', (e, t) => { mine(e); if (!t) return fs.rmSync(tokenFile(), { force: true }); if (!safeStorage.isEncryptionAvailable()) return; fs.writeFileSync(tokenFile(), safeStorage.encryptString(String(t)), { mode: 0o600 }); });
ipcMain.handle('backup:save', (e, name, data) => {
  mine(e); const dir = path.join(app.getPath('documents'), 'CRED GESTAO', 'Backups'); fs.mkdirSync(dir, { recursive: true });
  const safe = String(name).replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/^\.+/, '').slice(0, 120); if (!safe.endsWith('.credbackup')) throw new Error('Nome inválido');
  const f = path.join(dir, safe); fs.writeFileSync(f + '.tmp', Buffer.from(data)); fs.renameSync(f + '.tmp', f);
  // Guarda as 30 cópias mais recentes.
  fs.readdirSync(dir).filter((x) => x.endsWith('.credbackup')).map((x) => [x, fs.statSync(path.join(dir, x)).mtimeMs]).sort((a, b) => b[1] - a[1]).slice(30).forEach(([x]) => fs.rmSync(path.join(dir, x)));
  return f;
});
ipcMain.handle('google', (e, url) => { mine(e); if (String(url).startsWith(`${server}/api/auth/google?`)) return shell.openExternal(url); });

app.whenReady().then(() => {
  protocol.handle('app', async (req) => {
    const u = new URL(req.url); if (u.host !== 'cred') return new Response('', { status: 404 });
    let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const f = path.normalize(path.join(ROOT, p)); if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f)) return new Response('', { status: 404 });
    const r = await net.fetch(pathToFileURL(f).toString()), h = new Headers(r.headers); h.set('content-security-policy', CSP); h.set('x-content-type-options', 'nosniff');
    return new Response(r.body, { status: r.status, headers: h });
  });
  const edit = { label: 'Editar', submenu: [{ role: 'undo', label: 'Desfazer' }, { role: 'redo', label: 'Refazer' }, { type: 'separator' }, { role: 'cut', label: 'Recortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Colar' }, { role: 'selectAll', label: 'Selecionar tudo' }] };
  Menu.setApplicationMenu(Menu.buildFromTemplate([...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []), edit, { label: 'Exibir', submenu: [{ role: 'reload', label: 'Recarregar' }, { role: 'zoomIn', label: 'Aumentar' }, { role: 'zoomOut', label: 'Diminuir' }, { role: 'resetZoom', label: 'Tamanho normal' }, { role: 'togglefullscreen', label: 'Tela cheia' }] }]));
  create(); app.on('activate', () => { if (!win) create(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
