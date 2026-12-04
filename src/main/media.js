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

async function encodeWithRollback(ffmpegPath, args, output) {
  // FFmpeg 6 exits 0 when -n blocks an existing file, so check explicitly.
  if (fs.existsSync(output)) throw new Error(`Refusing to overwrite ${output}`);
  try {
    await runFfmpeg(ffmpegPath, args);
    if (!fs.existsSync(output) || fs.statSync(output).size === 0) {
      throw new Error(`FFmpeg produced no output: ${output}`);
    }
  } catch (err) {
    fs.rmSync(output, { force: true }); // safe: we verified it did not exist before this call
    throw err;
  }
}

// WebM from MediaRecorder -> H.264/AAC MP4 with the moov atom at the front (plays in browsers while copying).
function convertToMp4(ffmpegPath, input, output) {
  return encodeWithRollback(
    ffmpegPath,
    [
      '-n', '-i', input,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-c:a', 'aac', '-b:a', '160k',
      output,
    ],
    output,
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

module.exports = { runFfmpeg, convertToMp4, makeThumbnail };
