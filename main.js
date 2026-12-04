const { app, BrowserWindow, ipcMain, globalShortcut, dialog, nativeImage, Tray } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');

// ============ Paths ============
const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json');
const USER_VENDOR_DIR = path.join(app.getPath('userData'), 'vendor');
const QPDF_APP_DIR = path.join(__dirname, 'vendor', 'qpdf');      // vendor/qpdf inside app (asar/fs)
const QPDF_EXE_APP = path.join(QPDF_APP_DIR, 'qpdf.exe');

// Resolve qpdf exe: for asar builds we self-extract to userData first.
function ensureQpdf() {
  const userQpdfExe = path.join(USER_VENDOR_DIR, 'qpdf.exe');
  if (!fs.existsSync(userQpdfExe)) {
    fs.mkdirSync(USER_VENDOR_DIR, { recursive: true });
    // Copy every file from the bundled vendor/qpdf into userData/vendor/qpdf.
    const files = fs.readdirSync(QPDF_APP_DIR);
    for (const f of files) {
      const src = path.join(QPDF_APP_DIR, f);
      const dst = path.join(USER_VENDOR_DIR, f);
      if (fs.statSync(src).isFile()) fs.copyFileSync(src, dst);
    }
  }
  return path.join(USER_VENDOR_DIR, 'qpdf.exe');
}

// ============ Settings ============
function loadSettings() {
  const defaults = {
    theme: 'light',
    downloadMode: 'direct',
    downloadDestination: '',
    globalShortcut: 'Ctrl+Shift+C',
    sendToInstalled: false,
    startAtLogin: false,
    closeToTray: true,
  };
  try {
    const data = fs.readFileSync(SETTINGS_FILE, 'utf8');
    return { ...defaults, ...JSON.parse(data) };
  } catch {
    return defaults;
  }
}

function saveSettings(settings) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

// ============ Auto-start registry ============
const RUN_KEY = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const APP_NAME = 'PDF Compressor';
const APP_EXE = process.execPath;

function setAutoStart(enable) {
  const { execSync } = require('child_process');
  try {
    if (enable) {
      const cmd = `"${APP_EXE}"`;
      execSync(`reg add "${RUN_KEY}" /v "${APP_NAME}" /t REG_SZ /d "${cmd}" /f`);
    } else {
      execSync(`reg delete "${RUN_KEY}" /v "${APP_NAME}" /f`, { stdio: 'ignore' });
    }
    return true;
  } catch (e) {
    return false;
  }
}

// ============ QPDF compression ============
function runQpdf(qpdfExe, inputPath, outputPath, quality) {
  return new Promise((resolve, reject) => {
    const args = [
      '--compress-streams=y',
      '--recompress-flate',
      '--object-streams=generate',
      '--remove-unreferenced-resources=yes',
    ];
    if (quality > 0) {
      args.push('--optimize-images', `--jpeg-quality=${quality}`);
    }
    args.push(inputPath, outputPath);

    execFile(qpdfExe, args, { timeout: 120000 }, (err, stdout, stderr) => {
      if (err && !fs.existsSync(outputPath)) {
        return reject(new Error(`qpdf failed: ${stderr || err.message}`));
      }
      resolve();
    });
  });
}

async function compressPdf(qpdfExe, inputPath, outputPath, targetBytes) {
  const originalSize = fs.statSync(inputPath).size;

  if (originalSize <= targetBytes) {
    fs.copyFileSync(inputPath, outputPath);
    return {
      quality: 0,
      compressedSize: originalSize,
      originalSize: originalSize,
      targetReached: true,
      strategy: 'no_compression_needed',
    };
  }

  async function runQ(quality) {
    try {
      if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
      await runQpdf(qpdfExe, inputPath, outputPath, quality);
      return fs.statSync(outputPath).size;
    } catch {
      return -1;
    }
  }

  let lo = 1, hi = 90, bestQ = 0, bestSize = -1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const sz = await runQ(mid);
    if (sz < 0) { lo = hi + 1; break; }
    if (sz <= targetBytes) {
      bestQ = mid; bestSize = sz; lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (bestSize < 0) {
    bestSize = await runQ(0);
    if (bestSize < 0) throw new Error('qpdf compression failed — check qpdf is installed');
    bestQ = 0;
  }

  return {
    quality: bestQ,
    compressedSize: bestSize,
    originalSize: originalSize,
    targetReached: bestSize <= targetBytes,
    strategy: 'qpdf_binary_search',
  };
}

// ============ Send To integration ============
function getSendToPath() {
  return path.join(process.env.APPDATA, 'Microsoft/Windows/SendTo/PDF Compressor.lnk');
}

function installSendTo() {
  // Create a .bat shim because SendTo .lnk to electron.exe with args works but a bat is simpler.
  const sendToDir = path.join(process.env.APPDATA, 'Microsoft/Windows/SendTo');
  if (!fs.existsSync(sendToDir)) fs.mkdirSync(sendToDir, { recursive: true });
  const batPath = path.join(sendToDir, 'PDF Compressor.bat');
  const scriptDir = __dirname;
  const content = `@echo off\nstart "" "${APP_EXE}" "${scriptDir}" "%1"\n`;
  fs.writeFileSync(batPath, content);
  return batPath;
}

function uninstallSendTo() {
  const batPath = path.join(process.env.APPDATA, 'Microsoft/Windows/SendTo/PDF Compressor.bat');
  if (fs.existsSync(batPath)) fs.unlinkSync(batPath);
}

function sendToStatus() {
  return fs.existsSync(path.join(process.env.APPDATA, 'Microsoft/Windows/SendTo/PDF Compressor.bat'));
}

// ============ Window & Tray ============
let mainWindow = null;
let tray = null;
let willQuitApp = false;

function createTray() {
  const iconPath = path.join(__dirname, 'vendor', 'qpdf', 'qpdf.exe'); // fallback
  const image = nativeImage.createFromPath(iconPath);
  tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);

  const contextMenu = require('electron').Menu.buildFromTemplate([
    { label: 'Show PDF Compressor', click: () => showWindow() },
    { label: 'Quit', click: () => { willQuitApp = true; app.quit(); } },
  ]);
  tray.setToolTip('PDF Compressor');
  tray.setContextMenu(contextMenu);
  tray.on('double-click', showWindow);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 600,
    height: 850,
    minWidth: 480,
    minHeight: 600,
    title: 'PDF Compressor',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer.html'));

  const fileArg = process.argv.find(a => a.endsWith('.pdf') && fs.existsSync(a));
  if (fileArg) {
    mainWindow.webContents.on('did-finish-load', () => {
      mainWindow.webContents.send('file-selected', fileArg);
    });
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  // Close to tray instead of quitting.
  mainWindow.on('close', (event) => {
    if (!willQuitApp) {
      event.preventDefault();
      mainWindow.hide();
      return;
    }
    destroyTray();
    mainWindow = null;
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function destroyTray() {
  if (tray) { tray.destroy(); tray = null; }
}

function registerGlobalShortcut(combo) {
  globalShortcut.unregisterAll();
  if (!combo) return false;
  try {
    const ok = globalShortcut.register(combo, () => {
      showWindow();
    });
    return ok;
  } catch (e) {
    return false;
  }
}

// ============ App lifecycle ============
app.whenReady().then(() => {
  // Self-extract qpdf binaries so they work inside asar.
  ensureQpdf();

  // Tray keep-alive so shortcut works even when the window is closed.
  createTray();

  createWindow();

  const settings = loadSettings();
  registerGlobalShortcut(settings.globalShortcut);

  // Autostart registry.
  if (settings.startAtLogin) setAutoStart(true);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  destroyTray();
});

app.on('window-all-closed', () => {
  // Keep app alive in tray (quit only via tray menu).
  if (process.platform === 'win32' && !willQuitApp) return;
  app.quit();
});

// ============ IPC Handlers ============
ipcMain.handle('get-settings', () => loadSettings());

ipcMain.handle('save-settings', (_e, settings) => {
  const before = loadSettings();
  saveSettings(settings);
  // Re-register shortcut if changed.
  if (settings.globalShortcut !== before.globalShortcut) {
    registerGlobalShortcut(settings.globalShortcut);
  }
  // Handle autostart toggle.
  if (settings.startAtLogin !== before.startAtLogin) {
    setAutoStart(!!settings.startAtLogin);
  }
  return true;
});

ipcMain.handle('compress-pdf', async (_e, { inputPath, targetBytes, outputName }) => {
  const qpdfExe = ensureQpdf();
  const outputDir = path.join(app.getPath('userData'), 'compressed');
  fs.mkdirSync(outputDir, { recursive: true });
  const safeOutput = path.join(outputDir, outputName);
  const result = await compressPdf(qpdfExe, inputPath, safeOutput, targetBytes);
  result.outputPath = safeOutput;
  return result;
});

ipcMain.handle('save-to-destination', async (_e, { sourcePath, destFolder, fileName }) => {
  const dest = path.join(destFolder, fileName);
  fs.copyFileSync(sourcePath, dest);
  return dest;
});

ipcMain.handle('open-folder-picker', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
  });
  if (result.canceled) return null;
  return result.filePaths[0];
});

ipcMain.handle('open-file-picker', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (result.canceled) return null;
  return result.filePaths[0];
});

ipcMain.handle('install-send-to', () => {
  const p = installSendTo();
  return p;
});

ipcMain.handle('uninstall-send-to', () => {
  uninstallSendTo();
  return true;
});

ipcMain.handle('send-to-status', () => {
  return sendToStatus();
});

ipcMain.handle('set-auto-start', (_e, enable) => {
  return setAutoStart(!!enable);
});

ipcMain.handle('auto-start-status', () => {
  try {
    const { execSync } = require('child_process');
    const out = execSync(`reg query "${RUN_KEY}" /v "${APP_NAME}"`, { encoding: 'utf8', stdio: ['pipe','pipe','pipe'] });
    return out.includes(APP_EXE);
  } catch {
    return false;
  }
});
