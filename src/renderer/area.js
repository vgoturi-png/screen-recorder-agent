'use strict';

// Drag a rectangle over the screen. Reports it as fractions of the screen (0..1),
// so the same crop works whatever resolution the recording is captured at.
(() => {
  const MIN_PX = 40; // ignore accidental clicks
  const box = document.getElementById('box');
  let start = null;

  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    start = { x: e.clientX, y: e.clientY };
    box.hidden = false;
    paint(e.clientX, e.clientY);
  });

  document.addEventListener('mousemove', (e) => {
    if (start) paint(e.clientX, e.clientY);
  });

  document.addEventListener('mouseup', (e) => {
    if (!start) return;
    const r = rectOf(e.clientX, e.clientY);
    start = null;
    if (r.w < MIN_PX || r.h < MIN_PX) {
      box.hidden = true;
      return;
    }
    window.areaSelect.done({
      x: r.x / window.innerWidth,
      y: r.y / window.innerHeight,
      w: r.w / window.innerWidth,
      h: r.h / window.innerHeight,
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') window.areaSelect.cancel();
  });

  function rectOf(x, y) {
    return {
      x: Math.min(start.x, x),
      y: Math.min(start.y, y),
      w: Math.abs(x - start.x),
      h: Math.abs(y - start.y),
    };
  }

  function paint(x, y) {
    const r = rectOf(x, y);
    box.style.left = `${r.x}px`;
    box.style.top = `${r.y}px`;
    box.style.width = `${r.w}px`;
    box.style.height = `${r.h}px`;
  }
})();
