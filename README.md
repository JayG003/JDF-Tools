# PDF Compressor — Desktop App (Electron)

Local desktop app that compresses PDFs to a target size using the qpdf C++ engine.
No server needed.

## Prerequisites
- Node.js (already installed via nvm)
- qpdf at `C:\Program Files\qpdf 12.4.2\bin\qpdf.exe` (already installed)

## First time setup
```powershell
cd "J:\CODING\Projects\PDF Compressor\desktop-app"
npm install
```
If the Electron binary didn't download, run:
```powershell
node node_modules/electron/install.js
```

## Run
```powershell
cd "J:\CODING\Projects\PDF Compressor\desktop-app"
npx electron .
```
or the wrapper:
```powershell
.\run.ps1
```

## Features
- **Compress tab** — drop a PDF, set target size (KB/MB), name output, compress.
  - Download queue persists compressed files for the session; "New Session" reload clears it.
- **Settings tab**
  - Theme (light / dark)
  - Global shortcut (e.g. `Ctrl+Shift+C`) — press it anywhere to focus the app
  - Download mode: direct / fixed destination / ask each time
  - Windows "Send To" integration — right-click a PDF in Explorer → Send to → PDF Compressor
    - Opening the app via the shortcut auto-selects the file and auto-compresses

## Notes
- Compressed files are written to Electron's userData folder, then copied per your
  download mode.
- Settings persist in the userData folder (`settings.json`).
