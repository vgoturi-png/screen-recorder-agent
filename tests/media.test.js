'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const created = [];
process.on("exit", () => created.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const trackTemp = (d) => (created.push(d), d);
const ffmpegPath = require('ffmpeg-static');
const media = require('../src/main/media');

const dir = trackTemp(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-media-test-')));

// Make a 2-second test WebM with ffmpeg's built-in test pattern (no audio).
test('WebM converts to a non-empty MP4 and keeps the source', async () => {
  const input = path.join(dir, 'source.webm');
  await media.runFfmpeg(ffmpegPath, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=1280x720:rate=15',
    '-c:v', 'libvpx', '-b:v', '400k', input,
  ]);
  const output = path.join(dir, 'out.mp4');
  await media.convertToMp4(ffmpegPath, input, output);
  assert.ok(fs.statSync(output).size > 1000, 'MP4 has content');
  assert.ok(fs.existsSync(input), 'source WebM still exists');
});

test('MP4 conversion never overwrites an existing file', async () => {
  const input = path.join(dir, 'source.webm');
  const output = path.join(dir, 'existing.mp4');
  fs.writeFileSync(output, 'user-file');
  await assert.rejects(media.convertToMp4(ffmpegPath, input, output));
  assert.equal(fs.readFileSync(output, 'utf8'), 'user-file', 'existing file untouched');
});

test('a failed conversion removes only the partial file it created', async () => {
  const broken = path.join(dir, 'broken.webm');
  fs.writeFileSync(broken, 'not a video');
  const output = path.join(dir, 'partial.mp4');
  await assert.rejects(media.convertToMp4(ffmpegPath, broken, output));
  assert.equal(fs.existsSync(output), false);
});

test('thumbnail is created from the first frame', async () => {
  const input = path.join(dir, 'source.webm');
  const thumb = path.join(dir, 'thumb.jpg');
  await media.makeThumbnail(ffmpegPath, input, thumb);
  assert.ok(fs.statSync(thumb).size > 100);
});

test('missing FFmpeg binary is reported as an error', async () => {
  await assert.rejects(media.runFfmpeg(path.join(dir, 'nope.exe'), ['-version']), /not found/);
});
