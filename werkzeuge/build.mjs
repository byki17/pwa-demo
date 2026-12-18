#!/usr/bin/env node
// Packt privat/app.js, privat/app.css und privat/inhalt.json (inkl. Bilder)
// in einen Container und verschlüsselt ihn nach docs/data.bin.
//
//   node werkzeuge/build.mjs            -> fragt nach dem Passwort
//   PASSWORT=... node werkzeuge/build.mjs
//
// Format von data.bin:  "PWD1" | Iterationen (uint32 BE) | Salt (16) | IV (12) | AES-256-GCM-Chiffrat
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { webcrypto as crypto } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QUELLE = path.join(ROOT, 'privat');
const ZIEL = path.join(ROOT, 'docs', 'data.bin');
const SW = path.join(ROOT, 'docs', 'sw.js');
const MAGIC = 'PWD1';
const ITERATIONEN = 600_000;
const BILD = /\.(jpe?g|png|heic|heif|webp)$/i;
const MAX_KANTE = 1400;

function fragen(frage) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      console.error('Kein Terminal: bitte PASSWORT=... setzen.');
      process.exit(1);
    }
    process.stdout.write(frage);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let wert = '';
    const lesen = (teil) => {
      for (const z of teil) {
        if (z === '\r' || z === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', lesen);
          process.stdout.write('\n');
          resolve(wert);
          return;
        }
        if (z === '\u0003') process.exit(1);
        if (z === '\u007f' || z === '\b') { wert = wert.slice(0, -1); continue; }
        wert += z;
      }
    };
    stdin.on('data', lesen);
  });
}

async function passwort() {
  if (process.env.PASSWORT) return process.env.PASSWORT;
  const a = await fragen('Passwort: ');
  const b = await fragen('Passwort wiederholen: ');
  if (a !== b) { console.error('Die Passwörter sind nicht gleich.'); process.exit(1); }
  return a;
}

// Muss exakt zu docs/lade.js passen.
const normalisieren = (pw) => pw.normalize('NFC').trim().toLowerCase();

let tmp;
async function bildAlsDataUrl(relativ) {
  const datei = path.join(QUELLE, relativ);
  if (!existsSync(datei)) throw new Error(`Bild nicht gefunden: privat/${relativ}`);
  tmp ??= await mkdtemp(path.join(os.tmpdir(), 'pwa-demo-'));
  const aus = path.join(tmp, `${Math.random().toString(36).slice(2)}.jpg`);
  // sips gibt es auf jedem Mac und kann auch HEIC vom iPhone lesen.
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '78', '-Z', String(MAX_KANTE), datei, '--out', aus], { stdio: 'ignore' });
  const daten = await readFile(aus);
  return `data:image/jpeg;base64,${daten.toString('base64')}`;
}

// Ersetzt jeden Text, der wie ein Bildpfad aussieht, durch das eingebettete Bild.
async function bilderEinbetten(wert, zaehler) {
  if (typeof wert === 'string' && BILD.test(wert)) { zaehler.n++; return bildAlsDataUrl(wert); }
  if (Array.isArray(wert)) return Promise.all(wert.map((w) => bilderEinbetten(w, zaehler)));
  if (wert && typeof wert === 'object') {
    const neu = {};
    for (const [k, v] of Object.entries(wert)) neu[k] = await bilderEinbetten(v, zaehler);
    return neu;
  }
  return wert;
}

async function main() {
  const [js, css, roh] = await Promise.all([
    readFile(path.join(QUELLE, 'app.js'), 'utf8'),
    readFile(path.join(QUELLE, 'app.css'), 'utf8'),
    readFile(path.join(QUELLE, 'inhalt.json'), 'utf8'),
  ]);
  let inhalt;
  try { inhalt = JSON.parse(roh); } catch (e) {
    console.error(`privat/inhalt.json ist kein gültiges JSON:\n  ${e.message}`);
    process.exit(1);
  }
  const zaehler = { n: 0 };
  const daten = await bilderEinbetten(inhalt, zaehler);
  const klartext = new TextEncoder().encode(JSON.stringify({ js, css, daten }));

  const pw = normalisieren(await passwort());
  if (pw.length < 8 && !process.env.PASSWORT) { console.error('Das Passwort ist zu kurz (mindestens 8 Zeichen).'); process.exit(1); }

  // Salt wiederverwenden, damit ein gespeicherter Schlüssel nach einem Update gültig bleibt.
  let salt = crypto.getRandomValues(new Uint8Array(16));
  if (existsSync(ZIEL)) {
    const alt = await readFile(ZIEL);
    if (alt.subarray(0, 4).toString() === MAGIC) salt = new Uint8Array(alt.subarray(8, 24));
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const basis = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERATIONEN, hash: 'SHA-256' },
    basis, { name: 'AES-GCM', length: 256 }, false, ['encrypt'],
  );
  const chiffrat = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, klartext));

  const kopf = Buffer.alloc(8);
  kopf.write(MAGIC, 0, 'ascii');
  kopf.writeUInt32BE(ITERATIONEN, 4);
  await writeFile(ZIEL, Buffer.concat([kopf, salt, iv, chiffrat]));

  // Neue Version im Service Worker, damit Handys das Update holen.
  const sw = await readFile(SW, 'utf8');
  await writeFile(SW, sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${Date.now().toString(36)}';`));

  if (tmp) await rm(tmp, { recursive: true, force: true });
  const mb = (chiffrat.length / 1024 / 1024).toFixed(2);
  console.log(`Fertig: docs/data.bin (${mb} MB, ${zaehler.n} Bild(er)).`);
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
