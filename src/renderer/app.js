'use strict';

// Renderer: recording controls, library, storage and settings. All data goes through window.recorder (preload).

const api = window.recorder;
const $ = (selector) => document.querySelector(selector);

const SETTINGS_KEY = 'screenRecorder.settings';
const DEFAULT_SETTINGS = { quality: '1080p', mic: false, systemAudio: false };
const RESOLUTIONS = {
  '720p': { width: 1280, height: 720, bitrate: 4000000 },
  '1080p': { width: 1920, height: 1080, bitrate: 8000000 },
};

// rec.state: 'idle' | 'recording' | 'paused' | 'saving'
const rec = {
  state: 'idle',
  recorder: null,
  streams: [],
  audioCtx: null,
  chunks: [],
  session: null,
  sourceName: '',
  resolution: '1080p',
  startedAt: 0,
  pausedAt: 0,
  pausedMs: 0,
  durationMs: 0,
  tick: null,
};
let pendingSave = null;   // payload kept when saving fails, so the user can retry

// ---------- helpers ----------

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function say(element, text, kind = '') {
  element.textContent = text;
  element.className = `msg ${kind}`.trim();
}

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function formatDuration(ms) {
  const total = Math.floor(ms / 1000);
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

function formatSize(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function formatDate(iso) {
  const d = new Date(iso);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function nowTitle() {
  const d = new Date();
  return `Recording ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
}

function elapsedMs() {
  if (rec.state === 'idle' || !rec.startedAt) return rec.durationMs;
  const now = rec.state === 'paused' ? rec.pausedAt : performance.now();
  return Math.max(0, now - rec.startedAt - rec.pausedMs);
}

// ---------- navigation ----------

function showView(name) {
  document.querySelectorAll('nav [data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  if (name === 'library') loadLibrary();
  if (name === 'storage') loadStorage();
}

document.querySelectorAll('nav [data-view]').forEach((button) => {
  button.addEventListener('click', () => showView(button.dataset.view));
});

// ---------- recording ----------

async function loadSources() {
  const select = $('#source');
  const previous = select.value;
  try {
    const sources = await api.listSources();
    select.replaceChildren();
    for (const source of sources) {
      const option = el('option', '', `${source.kind === 'screen' ? 'Screen' : 'Window'}: ${source.name}`);
      option.value = source.id;
      select.append(option);
    }
    if (previous && sources.some((s) => s.id === previous)) select.value = previous;
    if (!sources.length) say($('#record-msg'), 'No screens or windows found. Click Refresh sources.', 'warn');
  } catch (err) {
    say($('#record-msg'), `Could not list screens and windows: ${err.message}`, 'error');
  }
}

function updateTimer() {
  $('#timer').textContent = formatDuration(elapsedMs());
}

function updateControls() {
  const label = { idle: 'Idle', recording: 'Recording', paused: 'Paused', saving: 'Saving' }[rec.state];
  const state = $('#rec-state');
  state.textContent = label;
  state.className = `state ${rec.state === 'recording' ? 'recording' : rec.state === 'paused' ? 'paused' : rec.state === 'saving' ? 'saving' : 'idle'}`;

  const live = rec.state === 'recording' || rec.state === 'paused';
  $('#btn-start').disabled = rec.state !== 'idle';
  $('#btn-pause').disabled = !live;
  $('#btn-pause').textContent = rec.state === 'paused' ? 'Resume' : 'Pause';
  $('#btn-stop').disabled = !live;
  $('#btn-shot').disabled = !live;
  $('#btn-retry').classList.toggle('hidden', !pendingSave);
  $('#source').disabled = rec.state !== 'idle';
  $('#quality').disabled = rec.state !== 'idle';
  $('#mic').disabled = rec.state !== 'idle';
  $('#sysaudio').disabled = rec.state !== 'idle';
  $('#storage-change').disabled = rec.state !== 'idle';
  $('#storage-reset').disabled = rec.state !== 'idle';
}

function releaseCapture() {
  clearInterval(rec.tick);
  rec.tick = null;
  rec.streams.forEach((stream) => stream.getTracks().forEach((track) => track.stop()));
  if (rec.audioCtx) rec.audioCtx.close().catch(() => {});
  $('#preview').srcObject = null;
  rec.streams = [];
  rec.audioCtx = null;
  rec.recorder = null;
  rec.startedAt = 0;
  rec.pausedAt = 0;
  rec.pausedMs = 0;
  rec.state = 'idle';
  api.setRecordingState(false);
  updateControls();
}

async function startRecording() {
  if (rec.state !== 'idle') return;
  const msg = $('#record-msg');
  const sourceId = $('#source').value;
  if (!sourceId) {
    say(msg, 'Choose a screen or window first.', 'error');
    return;
  }

  const quality = $('#quality').value;
  const res = RESOLUTIONS[quality];
  const wantSystem = $('#sysaudio').checked;
  const wantMic = $('#mic').checked;

  const streams = []; // every capture stream acquired so far, so a failure can release them
  try {
    // The main process answers with the chosen source (and loopback audio when System audio is ticked).
    await api.prepareCapture({ sourceId, systemAudio: wantSystem });
    const display = await navigator.mediaDevices.getDisplayMedia({
      video: { width: res.width, height: res.height, frameRate: 30 },
      audio: wantSystem,
    });
    streams.push(display);
    const audioTracks = [...display.getAudioTracks()];

    if (wantMic) {
      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        streams.push(mic);
        audioTracks.push(...mic.getAudioTracks());
      } catch {
        say(msg, 'Microphone unavailable; recording without it.', 'warn');
      }
    }

    const videoTrack = display.getVideoTracks()[0];
    const output = new MediaStream([videoTrack]);
    if (audioTracks.length === 1) {
      output.addTrack(audioTracks[0]);
    } else if (audioTracks.length > 1) {
      // MediaRecorder keeps only one audio track, so mix system audio and microphone.
      const ctx = new AudioContext();
      const dest = ctx.createMediaStreamDestination();
      for (const track of audioTracks) ctx.createMediaStreamSource(new MediaStream([track])).connect(dest);
      output.addTrack(dest.stream.getAudioTracks()[0]);
      rec.audioCtx = ctx;
    }

    const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      .find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(output, { mimeType, videoBitsPerSecond: res.bitrate });

    rec.chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) rec.chunks.push(event.data);
    };
    recorder.onstop = () => finalizeRecording();
    recorder.onerror = (event) => say(msg, `Recording error: ${event.error?.message || 'unknown'}`, 'error');

    rec.streams = streams;
    rec.recorder = recorder;
    rec.resolution = quality;
    rec.session = crypto.randomUUID();
    rec.sourceName = $('#source option:checked')?.textContent || '';
    rec.durationMs = 0;

    // If the shared screen or window closes, stop and save automatically.
    videoTrack.addEventListener('ended', () => {
      if (rec.state === 'recording' || rec.state === 'paused') stopRecording();
    });

    $('#preview').srcObject = new MediaStream([videoTrack]);
    $('#preview').play().catch(() => {});

    recorder.start(1000);
    rec.startedAt = performance.now();
    rec.pausedMs = 0;
    rec.state = 'recording';
    rec.tick = setInterval(updateTimer, 250);
    api.setRecordingState(true);
    updateControls();
    updateTimer();
    if (wantSystem && display.getAudioTracks().length === 0) {
      say(msg, 'Recording, but system audio is not available from this source, so the video has no system sound.', 'warn');
    } else {
      say(msg, 'Recording. Stop saves the video to My Recordings.', 'ok');
    }
  } catch (err) {
    streams.forEach((stream) => stream.getTracks().forEach((track) => track.stop()));
    if (rec.audioCtx) rec.audioCtx.close().catch(() => {});
    rec.audioCtx = null;
    releaseCapture();
    say(msg, `Could not start recording: ${err.message}`, 'error');
  }
}

function togglePause() {
  if (rec.state === 'recording') {
    rec.recorder.pause();
    rec.pausedAt = performance.now();
    rec.state = 'paused';
    say($('#record-msg'), 'Paused.', 'warn');
  } else if (rec.state === 'paused') {
    rec.recorder.resume();
    rec.pausedMs += performance.now() - rec.pausedAt;
    rec.state = 'recording';
    say($('#record-msg'), 'Recording.', 'ok');
  }
  updateControls();
  updateTimer();
}

function stopRecording() {
  if (rec.state !== 'recording' && rec.state !== 'paused') return;
  rec.durationMs = elapsedMs();
  clearInterval(rec.tick);
  rec.tick = null;
  rec.state = 'saving';
  updateControls();
  if (rec.recorder && rec.recorder.state !== 'inactive') rec.recorder.stop(); // fires onstop -> finalizeRecording
}

async function finalizeRecording() {
  const payload = {
    title: nowTitle(),
    durationMs: rec.durationMs,
    resolution: rec.resolution,
    sourceName: rec.sourceName,
    session: rec.session,
  };
  const blob = new Blob(rec.chunks, { type: 'video/webm' });
  rec.chunks = [];
  releaseCapture();
  $('#timer').textContent = formatDuration(payload.durationMs);

  try {
    payload.data = await blob.arrayBuffer();
  } catch (err) {
    say($('#record-msg'), `Could not read the recording: ${err.message}`, 'error');
    return;
  }
  await trySave(payload);
}

async function trySave(payload) {
  const msg = $('#record-msg');
  say(msg, 'Saving to your computer…', '');
  try {
    const result = await api.saveRecording(payload);
    pendingSave = null;
    const r = result.recording;
    const text = `Saved "${r.title}" as ${r.format.toUpperCase()} in My Recordings.`;
    say(msg, result.warning ? `${text} ${result.warning}` : text, result.warning ? 'warn' : 'ok');
    api.notifyRecordingSaved();
  } catch (err) {
    pendingSave = payload; // keep the data so it can be saved again
    say(msg, `Save failed: ${err.message}. Click Retry save.`, 'error');
  }
  updateControls();
}

async function takeScreenshot() {
  const video = $('#preview');
  if (!rec.session || !video.videoWidth) {
    say($('#record-msg'), 'Screenshots need an active recording.', 'error');
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const takenAtMs = Math.round(elapsedMs());
  try {
    await api.saveScreenshot({ data: await blob.arrayBuffer(), session: rec.session, takenAtMs });
    say($('#record-msg'), `Screenshot saved at ${formatDuration(takenAtMs)}.`, 'ok');
  } catch (err) {
    say($('#record-msg'), `Screenshot failed: ${err.message}`, 'error');
  }
}

$('#btn-start').addEventListener('click', startRecording);
$('#btn-pause').addEventListener('click', togglePause);
$('#btn-stop').addEventListener('click', stopRecording);
$('#btn-shot').addEventListener('click', takeScreenshot);
$('#btn-retry').addEventListener('click', () => {
  if (pendingSave) trySave(pendingSave);
});
$('#refresh-sources').addEventListener('click', loadSources);
api.onStopRequest(() => {
  // Main asked us to save before quitting. If nothing is running, report success right away.
  if (rec.state === 'recording' || rec.state === 'paused') stopRecording();
  else api.notifyRecordingSaved();
});

// ---------- library ----------

let searchTimer = null;

function makeActionButton(label, action, { disabled = false, danger = false } = {}) {
  const button = el('button', danger ? 'danger' : '', label);
  button.disabled = disabled;
  button.addEventListener('click', () => {
    Promise.resolve()
      .then(action)
      .catch((err) => say($('#library-msg'), err.message || String(err), 'error'));
  });
  return button;
}

function renderRecording(r) {
  const card = el('article', 'card rec');

  const thumb = el('div', 'thumb');
  if (r.thumbnailUrl) {
    const img = el('img');
    img.src = r.thumbnailUrl;
    img.alt = '';
    thumb.append(img);
  } else {
    thumb.textContent = r.format.toUpperCase();
  }

  const body = el('div', 'rec-body');
  body.append(el('h3', '', r.title));
  const details = [
    formatDate(r.createdAt),
    formatDuration(r.durationMs),
    formatSize(r.sizeBytes),
    r.format.toUpperCase(),
  ];
  if (r.resolution) details.push(r.resolution);
  if (r.screenshotCount) details.push(`${r.screenshotCount} screenshot${r.screenshotCount === 1 ? '' : 's'}`);
  body.append(el('p', 'meta', details.join(' · ')));
  if (!r.exists) body.append(el('p', 'warn', 'The video file is missing from the storage folder.'));

  const actions = el('div', 'actions');
  actions.append(
    makeActionButton('Play', () => playRecording(r), { disabled: !r.exists }),
    makeActionButton('Rename', () => renameRecording(r), { disabled: !r.exists }),
    makeActionButton('Download copy', () => exportRecording(r), { disabled: !r.exists }),
    makeActionButton('Show in folder', () => api.library.reveal(r.id), { disabled: !r.exists }),
    makeActionButton('Delete', () => deleteRecording(r), { danger: true }),
  );
  body.append(actions);

  card.append(thumb, body);
  return card;
}

async function loadLibrary() {
  const list = $('#library-list');
  const empty = $('#library-empty');
  const query = $('#search').value;
  try {
    const items = await api.library.list(query);
    list.replaceChildren(...items.map(renderRecording));
    empty.textContent = query
      ? 'No recordings match your search.'
      : 'No recordings yet. Make one on New Recording.';
    empty.classList.toggle('hidden', items.length > 0);
    say($('#library-msg'), '');
  } catch (err) {
    say($('#library-msg'), `Could not load recordings: ${err.message}`, 'error');
  }
}

function playRecording(r) {
  const player = $('#player');
  const video = $('#player-video');
  $('#player-title').textContent = r.title;
  video.src = r.fileUrl;
  player.showModal();
  video.play().catch(() => {});
}

function closePlayer() {
  const video = $('#player-video');
  video.pause();
  video.removeAttribute('src');
  video.load();
  $('#player').close();
}

$('#player-close').addEventListener('click', closePlayer);
$('#player').addEventListener('close', () => {
  const video = $('#player-video');
  video.pause();
  video.removeAttribute('src');
  video.load();
});

async function renameRecording(r) {
  const dialog = $('#rename-dialog');
  const input = $('#rename-input');
  input.value = r.title;
  dialog.showModal();
  input.select();
  const confirmed = await new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'save'), { once: true });
  });
  const title = input.value.trim();
  if (!confirmed || !title || title === r.title) return;
  await api.library.rename(r.id, title);
  say($('#library-msg'), `Renamed to "${title}".`, 'ok');
  loadLibrary();
}

async function exportRecording(r) {
  const result = await api.library.exportCopy(r.id);
  if (result.saved) say($('#library-msg'), `Copy saved to ${result.filePath}`, 'ok');
}

async function deleteRecording(r) {
  const ok = confirm(`Delete "${r.title}"?\n\nThe video moves to the Trash folder. Nothing is erased automatically; empty Trash yourself when you're sure.`);
  if (!ok) return;
  const result = await api.library.remove(r.id);
  const where = result.movedTo.length ? ' Files moved to Trash.' : ' No file was found, so only the entry was removed.';
  say($('#library-msg'), `Deleted "${r.title}".${where}`, 'ok');
  loadLibrary();
}

$('#search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadLibrary, 200);
});
$('#reload').addEventListener('click', loadLibrary);

// ---------- storage management ----------

async function loadStorage() {
  const info = await api.storage.info();
  $('#storage-root').textContent = info.root;
  $('#storage-totals').textContent = `${info.recordingCount} recording${info.recordingCount === 1 ? '' : 's'} · ${info.screenshotCount} screenshot${info.screenshotCount === 1 ? '' : 's'}`;

  const labels = {
    recordings: 'Recordings',
    thumbnails: 'Recordings / Thumbnails',
    screenshots: 'Screenshots',
    documentation: 'Documentation',
    trash: 'Trash (not emptied automatically)',
  };
  const rows = info.folders.map((folder) => {
    const tr = el('tr');
    tr.append(
      el('td', '', labels[folder.key] || folder.key),
      el('td', '', String(folder.files)),
      el('td', '', formatSize(folder.bytes)),
    );
    const td = el('td');
    td.append(makeActionButton('Open folder', () => api.storage.openFolder(folder.path)));
    tr.append(td);
    return tr;
  });
  $('#storage-table tbody').replaceChildren(...rows);
}

async function changeStorage(action) {
  const msg = $('#storage-msg');
  try {
    const result = await action();
    if (result.changed) {
      say(msg, `Storage is now ${result.root}. The library has been reloaded.`, 'ok');
      $('#storage-hint').textContent = `Saving to ${result.root}`;
      loadStorage();
    }
  } catch (err) {
    say(msg, `Could not change the folder: ${err.message}`, 'error');
  }
}

$('#storage-change').addEventListener('click', () => {
  if (rec.state !== 'idle') return;
  changeStorage(() => api.storage.change());
});
$('#storage-reset').addEventListener('click', () => {
  if (rec.state !== 'idle') return;
  changeStorage(() => api.storage.reset());
});

// ---------- settings ----------

function applySettingsToForms(settings) {
  $('#quality').value = settings.quality;
  $('#mic').checked = settings.mic;
  $('#sysaudio').checked = settings.systemAudio;
  $('#set-quality').value = settings.quality;
  $('#set-mic').checked = settings.mic;
  $('#set-sys').checked = settings.systemAudio;
}

$('#set-quality').addEventListener('change', (e) => {
  const s = loadSettings();
  s.quality = e.target.value;
  saveSettings(s);
  applySettingsToForms(s);
});
$('#set-mic').addEventListener('change', (e) => {
  const s = loadSettings();
  s.mic = e.target.checked;
  saveSettings(s);
  applySettingsToForms(s);
});
$('#set-sys').addEventListener('change', (e) => {
  const s = loadSettings();
  s.systemAudio = e.target.checked;
  saveSettings(s);
  applySettingsToForms(s);
});

// ---------- start ----------

(async function init() {
  applySettingsToForms(loadSettings());
  const info = await api.appInfo();
  $('#storage-hint').textContent = `Saving to ${info.storageRoot}`;
  if (info.storageWarning) say($('#storage-msg'), info.storageWarning, 'warn');
  if (!info.ffmpegAvailable) {
    say($('#record-msg'), 'FFmpeg is missing, so recordings will be saved as WebM.', 'warn');
  }
  showView('record');
  await loadSources();
  updateControls();
})();
