/* Podcasts mit Tafel in der Offline-App.
   - KK_POD: Pakete herunterladen, prüfen, löschen (Speicher „kk-podcasts“, bleibt offline erhalten).
     Die App (index.html) zeigt damit im Reiter „Offline“ die Podcasts; jede Änderung meldet sie über window.kkPodGeaendert an den Mac.
   - In podcast.html: window.PODCAST_QUELLE holt das Paket (aus dem Speicher oder, wenn nötig, aus dem Netz),
     entschlüsselt es mit dem auf diesem Handy gemerkten Schlüssel und gibt dem Player Tafeln, Mitschrift, Ton und Folien.
   Die Pakete liegen verschlüsselt auf dem Server (podcasts/<id>.enc), Titel stehen nur in den verschlüsselten Daten. */
(function () {
  'use strict';
  const SPEICHER = 'kk-podcasts';
  const url = id => 'podcasts/' + id + '.enc';
  const gueltig = id => /^[0-9a-f]{16}$/.test(String(id));

  function idb() {
    return new Promise((ok, fail) => {
      const r = indexedDB.open('kk', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
  }
  async function hole(k) {
    const db = await idb();
    return new Promise((ok, fail) => { const t = db.transaction('kv').objectStore('kv').get(k); t.onsuccess = () => ok(t.result); t.onerror = () => fail(t.error); });
  }

  const KK_POD = {
    async da(id) {
      try { const c = await caches.open(SPEICHER); return !!(await c.match(url(id))); } catch (e) { return false; }
    },
    // lädt das Paket in den Speicher; fortschritt(0..1)
    async laden(id, fortschritt) {
      if (!gueltig(id)) throw new Error('id');
      const c = await caches.open(SPEICHER);
      const da = await c.match(url(id));
      if (da) return da.arrayBuffer();
      if (navigator.onLine === false) throw Object.assign(new Error('offline'), {offline: true});
      const r = await fetch(url(id), {cache: 'no-store'});
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const gesamt = +r.headers.get('content-length') || 0;
      let buf;
      if (r.body && r.body.getReader && gesamt) {
        const leser = r.body.getReader(), teile = []; let n = 0;
        for (;;) { const {done, value} = await leser.read(); if (done) break; teile.push(value); n += value.length; fortschritt && fortschritt(n / gesamt); }
        buf = new Uint8Array(n); let p = 0; for (const t of teile) { buf.set(t, p); p += t.length; }
        buf = buf.buffer;
      } else buf = await r.arrayBuffer();
      try { await c.put(url(id), new Response(buf, {headers: {'Content-Type': 'application/octet-stream'}})); } catch (e) {}
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
      return buf;
    },
    async loeschen(id) { try { const c = await caches.open(SPEICHER); await c.delete(url(id)); } catch (e) {} },
    // Kennungen aller auf diesem Handy gespeicherten Pakete
    async alleDa() {
      try { const c = await caches.open(SPEICHER); return (await c.keys()).map(r => (new URL(r.url).pathname.match(/([0-9a-f]{16})\.enc$/) || [])[1]).filter(Boolean); } catch (e) { return []; }
    },
    async entpacken(buf) {
      const schluessel = await hole('schluessel');
      if (!schluessel) throw Object.assign(new Error('schluessel'), {meldung: ['Erst die App öffnen', 'Öffne einmal die App und melde dich mit „Auf diesem Handy merken“ an. Danach geht der Podcast auch offline.']});
      const klar = new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv: new Uint8Array(buf, 0, 12)}, schluessel, new Uint8Array(buf, 12)));
      const laenge = new DataView(klar.buffer, klar.byteOffset, 4).getUint32(0, true);
      const meta = JSON.parse(new TextDecoder().decode(klar.subarray(4, 4 + laenge)));
      const start = 4 + laenge, blob = n => { const t = meta.teile[n]; return t ? URL.createObjectURL(new Blob([klar.subarray(start + t[0], start + t[0] + t[1])], {type: t[2]})) : ''; };
      const bilder = {};
      Object.keys(meta.teile).filter(n => n !== 'audio').forEach(n => { bilder[n] = blob(n); });
      return {D: meta.D, M: meta.M, merk: meta.merk, farbe: meta.farbe, audio: blob('audio'), bild: n => bilder['s' + n] || ''};
    },

    /* Abschnitt „Podcasts mit Tafel“ im Reiter „Offline“ der App */
    listeHtml(faecher) {
      const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
      const alle = [];
      (faecher || []).forEach(f => (f.podPakete || []).forEach(v => alle.push(Object.assign({kurz: f.kurz}, v))));
      if (!alle.length) return '';
      setTimeout(() => KK_POD.status(), 0);
      const mb = b => (b / 1048576).toFixed(1).replace('.', ',') + ' MB', min = s => Math.round(s / 60) + ' Min';
      return `<section><h2>Podcasts mit Tafel</h2>
        <p class="sub">Einmal mit Internet laden (am besten im WLAN), dann gehen Podcast, Tafeln und Folien auch im Flugmodus. <b id="podZahl"></b></p>
        <ul class="liste">${alle.map(v => `<li data-pod="${esc(v.id)}"><span class="txt">${esc(v.kurz)} ${esc(v.nr)} · ${esc(v.titel)}<div class="klein">${min(v.dauer)} · ${mb(v.groesse)} · <span class="podstand">…</span></div></span>
          <span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><button class="zweit podlad" type="button" onclick="KK_POD.knopf('${esc(v.id)}')">Laden</button>
          <button class="zweit" type="button" onclick="location.href='podcast.html?id=${esc(v.id)}'">Öffnen</button></span></li>`).join('')}</ul>
        <div class="reihe" style="margin-top:10px"><button class="zweit" type="button" onclick="KK_POD.alleLaden()">Alle laden</button></div></section>`;
    },
    async status() {
      const lis = [...document.querySelectorAll('[data-pod]')], da = new Set(await KK_POD.alleDa());
      const z = document.getElementById('podZahl');
      if (z) z.textContent = lis.filter(li => da.has(li.dataset.pod)).length + ' von ' + lis.length + ' gespeichert.';
      if (window.kkPodGeaendert) window.kkPodGeaendert();
      for (const li of lis) {
        const da = await KK_POD.da(li.dataset.pod);
        li.querySelector('.podstand').textContent = da ? '✓ offline gespeichert' : 'noch nicht geladen';
        li.querySelector('.podlad').textContent = da ? 'Löschen' : 'Laden';
        li.querySelector('.podlad').disabled = false;
      }
    },
    async knopf(id) {
      if (await KK_POD.da(id)) { await KK_POD.loeschen(id); return KK_POD.status(); }
      return KK_POD.ladeMitAnzeige(id);
    },
    async ladeMitAnzeige(id) {
      const li = document.querySelector(`[data-pod="${id}"]`), k = li && li.querySelector('.podlad'), st = li && li.querySelector('.podstand');
      if (k) k.disabled = true;
      try { await KK_POD.laden(id, f => { if (st) st.textContent = 'lädt … ' + Math.round(f * 100) + ' %'; }); }
      catch (e) { if (st) st.textContent = e.offline ? 'kein Internet' : 'Laden fehlgeschlagen'; if (k) k.disabled = false; return false; }
      await KK_POD.status();
      return true;
    },
    async alleLaden() {
      for (const li of document.querySelectorAll('[data-pod]')) if (!(await KK_POD.da(li.dataset.pod))) { if (!(await KK_POD.ladeMitAnzeige(li.dataset.pod))) break; }
    }
  };
  window.KK_POD = KK_POD;

  /* ---------- podcast.html: Datenquelle für den Player ---------- */
  if (/podcast\.html$/.test(location.pathname)) {
    if ('serviceWorker' in navigator) { try { navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).catch(() => {}); } catch (e) {} }
    window.PODCAST_QUELLE = async () => {
      const id = new URLSearchParams(location.search).get('id') || '';
      const inhalt = document.getElementById('inhalt');
      if (!gueltig(id)) throw Object.assign(new Error('id'), {meldung: ['Podcast nicht gefunden', 'Öffne ihn über die App: Reiter „Offline“ oder bei den Lernzetteln unter „Fächer“.']});
      inhalt.innerHTML = '<h2>Wird geladen …</h2>';
      let buf;
      try { buf = await KK_POD.laden(id, f => { inhalt.innerHTML = '<h2>Wird geladen … ' + Math.round(f * 100) + ' %</h2><p>Danach ist der Podcast auf diesem Handy gespeichert und geht auch offline.</p>'; }); }
      catch (e) { throw Object.assign(e, {meldung: e.offline ? ['Noch nicht offline gespeichert', 'Lade den Podcast einmal mit Internet (App: Reiter „Offline“, „Laden“).'] : ['Laden fehlgeschlagen', 'Bitte später mit Internet noch einmal versuchen.']}); }
      try { return await KK_POD.entpacken(buf); }
      catch (e) {
        if (e.meldung) throw e;
        await KK_POD.loeschen(id);   // passt nicht zum Schlüssel (z. B. neues Passwort): beim nächsten Mal frisch laden
        throw Object.assign(e, {meldung: ['Konnte nicht entschlüsselt werden', 'Öffne die App einmal mit Internet und lade den Podcast neu.']});
      }
    };
  }
})();
