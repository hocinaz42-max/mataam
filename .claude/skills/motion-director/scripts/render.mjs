#!/usr/bin/env node
// render.mjs — render an HTML/GSAP motion page to MP4, frame by frame (deterministic).
// Usage:
//   node render.mjs <page.html> <out.mp4> [--fps 30] [--width 1080] [--height 1920]
//                   [--scale 2] [--audio music.mp3] [--still 2.5 --still-out frame.png]
// The page must expose:  window.__duration (seconds)  and  window.__seek(t)  (seconds).
// --scale 2 on 1080x1920 gives 2160x3840 (4K vertical). --still renders one PNG only.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { spawn } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const [page, out] = args.filter((a, i) => !a.startsWith('--') && !(args[i - 1] || '').startsWith('--'));
if (!page || !out) {
  console.error('Usage: node render.mjs <page.html> <out.mp4> [--fps 30] [--width 1080] [--height 1920] [--scale 2] [--audio file] [--still t --still-out f.png]');
  process.exit(1);
}
const fps = Number(opt('fps', 30));
const width = Number(opt('width', 1080));
const height = Number(opt('height', 1920));
const scale = Number(opt('scale', 1));
const audio = opt('audio', null);
const still = opt('still', null);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
const tab = await ctx.newPage();
tab.on('pageerror', (e) => console.error('page error:', e.message));
await tab.goto(pathToFileURL(path.resolve(page)).href, { waitUntil: 'load' });
await tab.evaluate(() => document.fonts && document.fonts.ready);
await tab.waitForFunction(() => typeof window.__seek === 'function' && window.__duration > 0, null, { timeout: 15000 });

if (still !== null) {
  await tab.evaluate((t) => window.__seek(t), Number(still));
  await tab.screenshot({ path: opt('still-out', out.replace(/\.mp4$/, '.png')) });
  await browser.close();
  process.exit(0);
}

const duration = await tab.evaluate(() => window.__duration);
const total = Math.round(duration * fps);
const ff = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-'];
if (audio) ff.push('-i', audio, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '192k', '-shortest');
ff.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out);
const enc = spawn('ffmpeg', ff, { stdio: ['pipe', 'inherit', 'inherit'] });

for (let f = 0; f < total; f++) {
  await tab.evaluate((t) => window.__seek(t), f / fps);
  const buf = await tab.screenshot({ type: 'png' });
  if (!enc.stdin.write(buf)) await new Promise((r) => enc.stdin.once('drain', r));
  if (f % fps === 0) process.stdout.write(`\rframe ${f}/${total}`);
}
enc.stdin.end();
await new Promise((r, j) => enc.on('close', (c) => (c === 0 ? r() : j(new Error('ffmpeg exit ' + c)))));
await browser.close();
console.log(`\ndone: ${out} (${total} frames, ${width * scale}x${height * scale})`);
