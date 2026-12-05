'use strict';

// FFmpeg helpers. All runs use -n (never overwrite an existing output file).
// On failure, an output file is removed only if this call created it.

const fs = require('fs');
const { spawn } = require('child_process');

// A hung FFmpeg must not block the save forever: kill it after timeoutMs.
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

function runFfmpeg(ffmpegPath, args, timeoutMs = DEFAULT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
      reject(new Error('FFmpeg binary not found.'));
      return;
    }
    const proc = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args], {
      windowsHide: true,
    });
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, timeoutMs);
    proc.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-2000);
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error('FFmpeg timed out and was stopped.'));
      else if (code === 0) resolve();
      else reject(new Error(`FFmpeg exited with code ${code}: ${stderr.trim()}`));
    });
  });
}

async function encodeWithRollback(ffmpegPath, args, output, timeoutMs) {
  // FFmpeg 6 exits 0 when -n blocks an existing file, so check explicitly.
  if (fs.existsSync(output)) throw new Error(`Refusing to overwrite ${output}`);
  try {
    await runFfmpeg(ffmpegPath, args, timeoutMs);
    if (!fs.existsSync(output) || fs.statSync(output).size === 0) {
      throw new Error(`FFmpeg produced no output: ${output}`);
    }
  } catch (err) {
    fs.rmSync(output, { force: true }); // safe: we verified it did not exist before this call
    throw err;
  }
}

// WebM from MediaRecorder -> H.264/AAC MP4 with the moov atom at the front (plays in browsers while copying).
// Crop from fractions of the full frame (0..1), so it works at any capture resolution.
// Width and height are rounded to even numbers, which yuv420p needs.
function cropFilter(crop) {
  if (!crop) return null;
  const f = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v)) throw new Error('Invalid crop value.');
    return Math.min(1, Math.max(0, v)).toFixed(4);
  };
  const x = f(crop.x);
  const y = f(crop.y);
  const w = f(crop.w);
  const h = f(crop.h);
  if (Number(w) <= 0 || Number(h) <= 0) throw new Error('Crop area is empty.');
  return `crop=trunc(iw*${w}/2)*2:trunc(ih*${h}/2)*2:trunc(iw*${x}/2)*2:trunc(ih*${y}/2)*2`;
}

function convertToMp4(ffmpegPath, input, output, crop = null, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const vf = cropFilter(crop);
  return encodeWithRollback(
    ffmpegPath,
    [
      '-n', '-i', input,
      ...(vf ? ['-vf', vf] : []),
      // MediaRecorder WebM reports an odd 1000 fps timebase; a fixed 30 fps keeps the encode fast.
      '-r', '30',
      '-c:v', 'libx264', '-preset', 'superfast', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-c:a', 'aac', '-b:a', '160k',
      output,
    ],
    output,
    timeoutMs,
  );
}

// First frame as a 320px-wide JPEG thumbnail.
function makeThumbnail(ffmpegPath, input, output) {
  return encodeWithRollback(
    ffmpegPath,
    ['-n', '-i', input, '-frames:v', '1', '-vf', 'scale=320:-2', output],
    output,
  );
}

// Animated GIF from the first 60 seconds: 10 fps, 640 px wide, with a palette for good colours.
const GIF_MAX_SECONDS = 60;

function convertToGif(ffmpegPath, input, output) {
  return encodeWithRollback(
    ffmpegPath,
    [
      '-n', '-i', input, '-t', String(GIF_MAX_SECONDS),
      '-filter_complex', 'fps=10,scale=640:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer',
      '-loop', '0',
      output,
    ],
    output,
  );
}

module.exports = { runFfmpeg, convertToMp4, makeThumbnail, cropFilter, convertToGif };
