'use strict';

// Tiny bridge for the area-selection overlay only. It can report a rectangle or a cancel, nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('areaSelect', {
  done: (rect) => ipcRenderer.send('area:done', rect),
  cancel: () => ipcRenderer.send('area:cancel'),
});
