#!/usr/bin/env node
// Zeichnet die App-Icons (zwei sich überlappende Kreise auf Rosa) ohne externe Pakete.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ZIEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'icons');

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const OBEN = hex('#FCD9E4');
const UNTEN = hex('#F4A9C2');
const WEISS = [255, 255, 255];
const ROSE = hex('#E8789F');
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function pixel(x, y) {
  // x, y in 0..1
  let farbe = mix(OBEN, UNTEN, y);
  const r = 0.2;
  const inA = (x - 0.415) ** 2 + (y - 0.5) ** 2 <= r * r;
  const inB = (x - 0.585) ** 2 + (y - 0.5) ** 2 <= r * r;
  if (inA) farbe = mix(farbe, WEISS, 0.96);
  if (inB) farbe = mix(farbe, ROSE, 0.78);
  return farbe;
}

const crcTab = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTab[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(typ, daten) {
  const len = Buffer.alloc(4); len.writeUInt32BE(daten.length);
  const td = Buffer.concat([Buffer.from(typ, 'ascii'), daten]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}

function png(groesse) {
  const SS = 4; // Kantenglättung
  const zeilen = Buffer.alloc((groesse * 3 + 1) * groesse);
  for (let y = 0; y < groesse; y++) {
    const o = y * (groesse * 3 + 1);
    zeilen[o] = 0;
    for (let x = 0; x < groesse; x++) {
      const s = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const p = pixel((x + (sx + 0.5) / SS) / groesse, (y + (sy + 0.5) / SS) / groesse);
        s[0] += p[0]; s[1] += p[1]; s[2] += p[2];
      }
      for (let i = 0; i < 3; i++) zeilen[o + 1 + x * 3 + i] = Math.round(s[i] / (SS * SS));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(groesse, 0); ihdr.writeUInt32BE(groesse, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8 Bit, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(zeilen, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const g of [180, 192, 512]) {
  writeFileSync(path.join(ZIEL, `icon-${g}.png`), png(g));
  console.log(`icons/icon-${g}.png`);
}
