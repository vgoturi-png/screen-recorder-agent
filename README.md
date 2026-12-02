# Stepcast

> Your screen, your steps, your documents, all on your PC.

Local-first desktop screen recorder (Electron + FFmpeg + SQLite). Recordings stay on this computer.

## Run

```
npm install
npm start          # launch the app
npm test           # storage and FFmpeg unit tests
node_modules\electron\dist\electron.exe . --e2e   # records 5 s through the real UI and checks the library
```

## Where files go

Default: `Documents\ScreenRecorder\`

- `Recordings\` – MP4 videos (WebM if MP4 conversion fails)
- `Recordings\Thumbnails\` – first-frame thumbnails
- `Screenshots\` – PNG screenshots, linked to the recording they were taken in
- `Documentation\` – reserved for SOP exports (not built yet)
- `Trash\` – deleted recordings are moved here; nothing is erased automatically
- `library.sqlite` – catalog of recordings and screenshots

Change the folder under **Storage Management**. The app saves a small `config.json` in its user-data folder.

## Rules the code follows

- Files are never overwritten: clashing names get ` (1)`, and screenshots are written with exclusive create.
- Delete moves files to `Trash`; the app does not empty it.
- The renderer has no Node access (`contextIsolation`, `sandbox`). Only the `media` and `display-capture` permissions are granted; all others are denied.
- Recordings are never uploaded.

## Status

Built: recording controls (source, 720p/1080p, mic, system audio, Start/Pause/Resume/Stop, Screenshot, timer), automatic save to MP4, library (search, play, rename, download copy, show in folder, delete to Trash), storage folder management, settings, restart-safe SQLite catalog.

Not built yet: AI analysis (OCR, screen-change detection, key frames), SOP/document generation and export, AI assistant, single browser-tab capture, installer packaging.
