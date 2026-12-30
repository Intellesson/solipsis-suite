#!/usr/bin/env electron
/*
 * art.js - draws the installer's pictures from the pages in
 * this folder: sidebar.html (the side) and header.html (the top).
 *
 *   npx electron build/art.js
 *
 * Writes a .bmp for the installer and a .png to look at. Run it again after
 * changing either page.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');


const RES = __dirname;
const PICTURES = [
  { page: 'sidebar.html', width: 164, height: 314, names: ['installerSidebar', 'uninstallerSidebar'] },
  { page: 'header.html', width: 150, height: 57, names: ['installerHeader'] },
];

// Chromium returns BGRA at the device scale factor, pinned to 1 below so the
// buffer is exactly width*height*4.
function bgraToBmp24(bgra, width, height) {
  const rowBytes = width * 3;
  const pad = (4 - (rowBytes % 4)) % 4;
  const stride = rowBytes + pad;
  const pixels = Buffer.alloc(stride * height, 0);
  for (let y = 0; y < height; y += 1) {
    // BMP scanlines run bottom-up.
    const dstRow = (height - 1 - y) * stride;
    for (let x = 0; x < width; x += 1) {
      const s = (y * width + x) * 4;
      const d = dstRow + x * 3;
      pixels[d] = bgra[s];         // B
      pixels[d + 1] = bgra[s + 1]; // G
      pixels[d + 2] = bgra[s + 2]; // R
    }
  }
  const header = Buffer.alloc(54);
  header.write('BM', 0, 'ascii');
  header.writeUInt32LE(54 + pixels.length, 2);  // file size
  header.writeUInt32LE(54, 10);                 // pixel data offset
  header.writeUInt32LE(40, 14);                 // DIB header size
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26);                  // planes
  header.writeUInt16LE(24, 28);                 // bits per pixel
  header.writeUInt32LE(pixels.length, 34);      // image size
  header.writeInt32LE(2835, 38);                // 72 DPI
  header.writeInt32LE(2835, 42);
  return Buffer.concat([header, pixels]);
}

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.disableHardwareAcceleration();

async function draw({ page, width, height, names }) {
  // Drawn off the screen; each frame comes with a paint event.
  const win = new BrowserWindow({
    width,
    height,
    frame: false,
    show: false,
    backgroundColor: '#16121e',
    webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false },
  });
  let shot = null;
  win.webContents.on('paint', (_e, _rect, img) => {
    const s = img.getSize();
    if (s.width === width && s.height === height && !img.isEmpty()) shot = img;
  });

  await win.loadFile(path.join(RES, page));
  // Let the font and the pictures load, and be drawn.
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
  await new Promise((r) => { setTimeout(r, 1000); });
  if (!shot) throw new Error(`${page}: no ${width}x${height} frame`);

  const bmp = bgraToBmp24(shot.toBitmap(), width, height);
  for (const name of names) {
    fs.writeFileSync(path.join(RES, `${name}.bmp`), bmp);
    fs.writeFileSync(path.join(RES, `${name}.png`), shot.toPNG());
    console.log(`[installer-art] ${name}.bmp (${width}x${height}, ${bmp.length} bytes)`);
  }
  win.destroy();
}

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  for (const picture of PICTURES) await draw(picture);
  app.exit(0);
}).catch((err) => { console.error(err.message); app.exit(1); });
