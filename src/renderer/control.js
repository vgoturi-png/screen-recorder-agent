'use strict';

// Side control panel: shows the recording state and sends simple actions to the main app.
(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.controlApi;
  const STATE_LABEL = { idle: 'Ready', recording: 'Recording', paused: 'Paused', saving: 'Saving' };

  function formatTime(ms) {
    const total = Math.floor(Math.max(0, ms) / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mmss = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return h > 0 ? `${h}:${mmss}` : mmss;
  }

  function show(id, on) {
    $(id).classList.toggle('hidden', !on);
  }

  function render(info) {
    const state = info.state || 'idle';
    const live = state === 'recording' || state === 'paused';
    $('dot').className = `dot ${state === 'recording' ? 'recording' : state === 'paused' ? 'paused' : state === 'saving' ? 'saving' : ''}`;
    $('state').textContent = STATE_LABEL[state] || 'Ready';
    $('time').textContent = live ? formatTime(info.elapsedMs || 0) : '00:00';
    $('msg').textContent = info.message || '';
    $('pause-label').textContent = state === 'paused' ? 'Resume' : 'Pause';
    show('c-start', state === 'idle');
    show('c-close', state === 'idle'); // closing is only offered when nothing is recording
    show('c-pause', live);
    show('c-shot', live);
    show('c-stop', live);
  }

  $('c-start').addEventListener('click', () => api.action('start'));
  $('c-pause').addEventListener('click', () => api.action('pause'));
  $('c-shot').addEventListener('click', () => api.action('shot'));
  $('c-stop').addEventListener('click', () => api.action('stop'));
  $('c-open').addEventListener('click', () => api.action('show'));
  $('c-close').addEventListener('click', () => api.action('close'));
  api.onUpdate(render);
  render({ state: 'idle' });
})();
