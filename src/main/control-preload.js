'use strict';

// Bridge for the floating control bar only: it can send one of a few fixed actions and read updates.
const { contextBridge, ipcRenderer } = require('electron');

const ACTIONS = new Set(['start', 'pause', 'shot', 'stop', 'show', 'close']);

contextBridge.exposeInMainWorld('controlApi', {
  action: (name) => {
    if (ACTIONS.has(name)) ipcRenderer.send('control:action', name);
  },
  onUpdate: (callback) => ipcRenderer.on('control:update', (_e, info) => callback(info)),
});
