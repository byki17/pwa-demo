// Lädt data.bin, entschlüsselt es mit dem Passwort und startet den Inhalt.
(() => {
  'use strict';
  const MAGIC = 'PWD1';
  const $ = (id) => document.getElementById(id);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  // Kein Zoomen wie in einer echten App (iOS ignoriert user-scalable=no teilweise).
  const nichtZoomen = (e) => e.preventDefault();
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((t) => document.addEventListener(t, nichtZoomen, { passive: false }));
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  // Doppeltipp-Zoom verhindert touch-action im CSS, ohne schnelles Tippen (Herz) zu blockieren.

  // Kleiner Schlüssel-Speicher (IndexedDB), damit das Passwort nur einmal nötig ist.
  const db = () => new Promise((ok, fail) => {
    const r = indexedDB.open('pwa-demo', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  const kv = async (modus, fn) => {
    const d = await db();
    return new Promise((ok, fail) => {
      const tx = d.transaction('kv', modus);
      const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => ok(req.result);
      tx.onerror = () => fail(tx.error);
    });
  };
  const holen = (k) => kv('readonly', (s) => s.get(k));
  const merken = (k, v) => kv('readwrite', (s) => s.put(v, k));
  const vergessen = (k) => kv('readwrite', (s) => s.delete(k));

  async function tresor() {
    const r = await fetch('data.bin');
    if (!r.ok) throw new Error('netz');
    const b = new Uint8Array(await r.arrayBuffer());
    if (new TextDecoder().decode(b.subarray(0, 4)) !== MAGIC) throw new Error('format');
    return {
      iter: new DataView(b.buffer, b.byteOffset).getUint32(4),
      salt: b.slice(8, 24),
      iv: b.slice(24, 36),
      daten: b.slice(36),
    };
  }

  // Muss exakt zu werkzeuge/build.mjs passen.
  const normalisieren = (pw) => pw.normalize('NFC').trim().toLowerCase();

  async function schluessel(pw, t) {
    const basis = await crypto.subtle.importKey('raw', new TextEncoder().encode(normalisieren(pw)), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: t.salt, iterations: t.iter, hash: 'SHA-256' },
      basis, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
    );
  }

  async function oeffnen(key, t) {
    const klar = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: t.iv }, key, t.daten);
    return JSON.parse(new TextDecoder().decode(klar));
  }

  async function sperren() {
    try { await vergessen('key'); } catch { /* egal */ }
    location.reload();
  }

  function starten(paket) {
    const stil = document.createElement('style');
    stil.textContent = paket.css;
    document.head.appendChild(stil);
    $('sperre').hidden = true;
    $('laden').hidden = true;
    new Function('DATEN', 'sperren', paket.js)(paket.daten, sperren);
  }

  function zeigeSperre(hinweis) {
    $('laden').hidden = true;
    $('sperre').hidden = false;
    if (hinweis) $('fehler').textContent = hinweis;
  }

  async function init() {
    if (!window.crypto || !crypto.subtle) return zeigeSperre('Dieser Browser wird nicht unterstützt.');
    let t;
    try { t = await tresor(); } catch {
      return zeigeSperre('Keine Verbindung. Bitte einmal mit Internet öffnen.');
    }

    try {
      const gemerkt = await holen('key');
      if (gemerkt) return starten(await oeffnen(gemerkt, t));
    } catch { /* alter oder ungültiger Schlüssel: neu fragen */ }

    zeigeSperre();
    const form = $('form');
    const knopf = $('los');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      knopf.disabled = true;
      knopf.textContent = 'Einen Moment …';
      $('fehler').textContent = '';
      try {
        const key = await schluessel($('pw').value, t);
        const paket = await oeffnen(key, t);
        try { await merken('key', key); } catch { /* dann eben jedes Mal */ }
        $('pw').blur();
        starten(paket);
      } catch {
        $('fehler').textContent = 'Das Passwort stimmt leider nicht.';
        form.classList.remove('wackeln');
        void form.offsetWidth;
        form.classList.add('wackeln');
        knopf.disabled = false;
        knopf.textContent = 'Öffnen';
        $('pw').select();
      }
    });
  }

  init();
})();
