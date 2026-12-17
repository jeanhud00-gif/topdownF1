(function () {
  'use strict';
  // TDR.Race — feux de départ, tours, secteurs, limites de piste, delta, ghost (+ persistance localStorage).
  // Contrat : CONTRACTS.md §3. Champs supplémentaires documentés en bas de fichier.
  const TDR = window.TDR;

  const SAMPLE_DT = 1 / 60;           // échantillonnage ghost / delta
  const LIGHT_INTERVAL = 1.0;         // s entre deux feux
  const JUMP_START_DIST = 1.0;        // m parcourus avant l'extinction = faux départ
  const ON_TRACK = { asphalt: true, kerb: true };

  function wrapAngle(a) {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  }
  const r2 = (v) => Math.round(v * 100) / 100;
  const r3 = (v) => Math.round(v * 1000) / 1000;

  function newRecording() { return { t: [], x: [], y: [], h: [], d: [] }; }

  // d monotone (max cumulé) pour la recherche du delta
  function prepareRef(rec) {
    if (!rec || !rec.t || rec.t.length < 2) return null;
    const dm = new Array(rec.d.length);
    let m = -Infinity;
    for (let i = 0; i < rec.d.length; i++) { m = Math.max(m, rec.d[i]); dm[i] = m; }
    return { t: rec.t, x: rec.x, y: rec.y, h: rec.h, d: rec.d, dm: dm, duration: rec.t[rec.t.length - 1] };
  }

  // premier index i tel que arr[i] >= v (arr croissant)
  function lowerBound(arr, v) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < v) lo = mid + 1; else hi = mid; }
    return lo;
  }

  // --- stockage : une clé par circuit ----------------------------------------------
  const KEY_PREFIX = 'tdr.race.v1.';
  const GHOST_KEY = 'tdr.ghost.v1';
  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsKeys() {
    const out = [];
    try { const ls = window.localStorage; for (let i = 0; i < ls.length; i++) out.push(ls.key(i)); } catch (e) { /* */ }
    return out;
  }
  // ancienne clé (avant track.id) : nom|longueur arrondie
  function legacyKey(name, L) { return KEY_PREFIX + (name || 'track') + '|' + Math.round(L); }
  // info = track ou entrée de TDR.TRACKS {id, name, lengthKm}
  function keyFor(info) {
    if (!info) return KEY_PREFIX + 'track';
    if (info.id) return KEY_PREFIX + info.id;
    return legacyKey(info.name, info.length > 0 ? info.length : (info.lengthKm || 0) * 1000);
  }
  // clé héritée la plus proche (la longueur exacte n'est pas toujours connue via TDR.TRACKS)
  function findLegacyKey(info) {
    if (!info || !info.name) return null;
    if (info.length > 0) { const k = legacyKey(info.name, info.length); return lsGet(k) ? k : null; }
    const pre = KEY_PREFIX + info.name + '|';
    const want = (info.lengthKm || 0) * 1000;
    let best = null, bestErr = Infinity;
    lsKeys().forEach((k) => {
      if (!k || k.indexOf(pre) !== 0) return;
      const L = Number(k.slice(pre.length));
      const err = want > 0 ? Math.abs(L - want) / want : 0;
      if (err < 0.05 && err < bestErr) { best = k; bestErr = err; }
    });
    return best;
  }
  function readData(key) {
    const s = key ? lsGet(key) : null;
    let d = null;
    try { d = s ? JSON.parse(s) : null; } catch (e) { d = null; }
    return d && d.v === 1 ? d : null;
  }
  const bestCache = Object.create(null);
  function clearBestCache() { Object.keys(bestCache).forEach((k) => { delete bestCache[k]; }); }

  let ghostEnabled = lsGet(GHOST_KEY) !== 'off';

  class Race {
    constructor(track) {
      this.track = track;
      this.L = track && track.length > 0 ? track.length : 1;
      this.storeKey = keyFor({ id: track && track.id, name: track && track.name, length: this.L });
      this._legacyKey = track && track.id ? legacyKey(track.name, this.L) : null;
      this._last = null;           // dernier tour bouclé (fantôme de repli tant qu'aucun tour valide)
      // records persistants (tous temps) et records de session
      this.bestLapTime = null;
      this.bestSectors = [null, null, null];
      this.sessionBestLap = null;
      this.sessionBestSectors = [null, null, null];
      this._best = null;           // référence du meilleur tour (ghost + delta)
      this.laps = [];              // historique de session : {lap, time, valid, sectors[3]}
      this._load();
      this.reset();
    }

    // --- persistance ---------------------------------------------------------
    _load() {
      let data = readData(this.storeKey);
      let migrated = false;
      if (!data && this._legacyKey) { data = readData(this._legacyKey); migrated = !!data; } // record d'avant track.id
      if (!data) return;
      if (isFinite(data.bestLap) && data.bestLap > 0) this.bestLapTime = data.bestLap;
      if (Array.isArray(data.bestSectors)) this.bestSectors = [0, 1, 2].map((i) => (isFinite(data.bestSectors[i]) && data.bestSectors[i] > 0 ? data.bestSectors[i] : null));
      if (data.ghost) this._best = prepareRef(data.ghost);
      if (data.lastGhost && !this._best) this._last = prepareRef(data.lastGhost);
      if (migrated) this._save(); // recopié sous la nouvelle clé (l'ancienne est laissée intacte)
    }
    _save() {
      const pack = (g) => (g ? { t: g.t.map(r3), x: g.x.map(r2), y: g.y.map(r2), h: g.h.map(r3), d: g.d.map(r2) } : null);
      const data = {
        v: 1,
        bestLap: this.bestLapTime,
        bestSectors: this.bestSectors,
        ghost: pack(this._best),
        lastGhost: this._best ? null : pack(this._last), // repli tant qu'aucun tour valide
      };
      if (!lsSet(this.storeKey, JSON.stringify(data))) { // quota : on garde au moins les temps
        data.ghost = null; data.lastGhost = null;
        lsSet(this.storeKey, JSON.stringify(data));
      }
      clearBestCache();
    }
    clearRecords() {
      try {
        window.localStorage.removeItem(this.storeKey);
        if (this._legacyKey) window.localStorage.removeItem(this._legacyKey);
      } catch (e) { /* */ }
      clearBestCache();
      this.bestLapTime = null; this.bestSectors = [null, null, null]; this._best = null; this._last = null;
      this.sessionBestLap = null; this.sessionBestSectors = [null, null, null]; this.laps = [];
      this.reset();
    }

    // --- cycle -----------------------------------------------------------------
    reset() {
      this.state = 'grid';          // 'grid' (feux) → 'running'
      this.clock = 0;               // temps simulé depuis reset
      this.lightsT = 0;
      this.lightsOn = 0;            // 0..5 feux allumés
      this.lightsHold = 0.4 + Math.random() * 2.0; // attente aléatoire avant extinction (hors physique)
      this.lightsOutAt = null;      // clock de l'extinction
      this.jumpStart = false;

      this.lap = 1;
      this.lapsDone = 0;
      this.currentLapTime = 0;
      this.lastLapTime = null;
      this.lastLapValid = true;
      this.lastSectorTimes = [null, null, null];
      this.lastSectorColors = [null, null, null];
      this.sectorTimes = [null, null, null];
      this.sectorColors = [null, null, null]; // 'purple' | 'green' | 'yellow' | 'invalid'
      this.sector = 0;              // secteur en cours (0..2)
      this.sectorStart = 0;         // temps tour au début du secteur courant
      this.lapValid = true;
      this.offTrack = false;
      this.invalidReason = null;
      this.delta = null;            // s, + = plus lent que le meilleur tour
      this.ghost = null;
      this.paused = false;
      this.message = null;          // {text, color, at(clock)}

      this._s = null;
      this._u = 0;                  // progression déroulée (m), lignes à k*L
      this._reject = 0;
      this._startX = null; this._startY = null;
      this._rec = newRecording();
      this._lastSampleT = -1;
      this._ghostIdx = 0;
    }

    _flash(text, color) { this.message = { text: text, color: color || '#fff', at: this.clock }; }

    get theoreticalBest() {
      const b = this.bestSectors;
      return b[0] && b[1] && b[2] ? b[0] + b[1] + b[2] : null;
    }

    _sectorEnd(i) { // abscisse de fin du secteur i, relative au début du tour
      const sec = this.track.sectors || [];
      if (i === 2) return this.L;
      const v = sec[i];
      return isFinite(v) ? v : this.L * (i + 1) / 3;
    }

    // --- progression ------------------------------------------------------------
    _progress(dt, car) {
      let p = null;
      try { p = this.track.progressAt(car.x, car.y, this._s == null ? undefined : this._s); } catch (e) { p = null; }
      if (!p || !isFinite(p.s)) return 0;
      const L = this.L;
      let s = ((p.s % L) + L) % L;
      if (this._s == null) { // ancrage : derrière la ligne → u négatif
        this._s = s;
        this._u = s > L / 2 ? s - L : s;
        return 0;
      }
      let ds = s - this._s;
      if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
      const maxDs = 3 + Math.abs(car.speed || 0) * dt * 3;
      if (Math.abs(ds) > maxDs) {
        // saut de projection (raccourci ou ambiguïté) : on ignore quelques pas, puis on resynchronise
        if (++this._reject < 30) return 0;
        if (this.state === 'running') this._invalidate('Raccourci');
      }
      this._reject = 0;
      this._s = s;
      this._u += ds;
      return ds;
    }

    _invalidate(reason) {
      if (!this.lapValid) return;
      this.lapValid = false;
      this.invalidReason = reason;
      this._flash('TOUR INVALIDÉ — ' + reason, '#ff4d4d');
    }

    _checkLimits(car) {
      const w = car.wheels;
      if (!w || w.length < 4) { this.offTrack = false; return; }
      let off = 0, known = 0;
      for (let i = 0; i < 4; i++) {
        const sf = w[i] && w[i].surface;
        if (!sf || !sf.type) continue;
        known++;
        if (!ON_TRACK[sf.type]) off++;
      }
      this.offTrack = known === 4 && off === 4;
      if (this.offTrack) this._invalidate('Limites de piste');
    }

    _sample(car, d) {
      const r = this._rec, t = this.currentLapTime;
      if (t - this._lastSampleT < SAMPLE_DT - 1e-6) return;
      this._lastSampleT = t;
      r.t.push(t); r.x.push(car.x); r.y.push(car.y); r.h.push(car.heading || 0); r.d.push(d);
    }

    _sectorColor(i, t, valid) {
      if (!valid) return 'invalid';
      const best = this.bestSectors[i], sb = this.sessionBestSectors[i];
      let color = 'yellow';
      if (best == null || t <= best) color = 'purple';
      else if (sb == null || t <= sb) color = 'green';
      if (best == null || t < best) this.bestSectors[i] = t;
      if (sb == null || t < sb) this.sessionBestSectors[i] = t;
      return color;
    }

    _completeSector(tCross, car) {
      const i = this.sector;
      const st = tCross - this.sectorStart;
      this.sectorTimes[i] = st;
      this.sectorColors[i] = this._sectorColor(i, st, this.lapValid);
      this.sectorStart = tCross;
      if (i < 2) { this.sector = i + 1; return; }

      // --- fin de tour
      const lapTime = tCross;
      const valid = this.lapValid;
      this.laps.push({ lap: this.lap, time: lapTime, valid: valid, sectors: this.sectorTimes.slice() });
      if (this.laps.length > 50) this.laps.shift();
      this.lastLapTime = lapTime;
      this.lastLapValid = valid;
      this.lastSectorTimes = this.sectorTimes.slice();
      this.lastSectorColors = this.sectorColors.slice();

      // dernier échantillon exactement sur la ligne
      const r = this._rec;
      r.t.push(lapTime); r.x.push(car.x); r.y.push(car.y); r.h.push(car.heading || 0); r.d.push(this.L);
      const ft = TDR.util.formatTime(lapTime);
      let saved = false;
      if (valid) {
        if (this.sessionBestLap == null || lapTime < this.sessionBestLap) this.sessionBestLap = lapTime;
        if (this.bestLapTime == null || lapTime < this.bestLapTime) {
          this.bestLapTime = lapTime;
          this._best = prepareRef(r);
          this._last = null;
          this._flash('NOUVEAU RECORD  ' + ft + '  —  FANTÔME MIS À JOUR', '#c86bff');
        } else {
          this._flash('TOUR  ' + ft, '#ffffff');
        }
        saved = true;
      } else if (!this._best) {
        // aucun tour valide : le fantôme rejoue le dernier tour bouclé (le record reste vide)
        const ref = prepareRef(r);
        if (ref) { this._last = ref; saved = true; }
        this._flash('TOUR INVALIDE  ' + ft + '  —  FANTÔME ENREGISTRÉ', '#ff4d4d');
      } else {
        this._flash('TOUR INVALIDE  ' + ft, '#ff4d4d');
      }
      if (saved) this._save();

      // nouveau tour
      this.lapsDone++;
      this.lap = this.lapsDone + 1;
      this.sector = 0;
      this.sectorStart = 0;
      this.sectorTimes = [null, null, null];
      this.sectorColors = [null, null, null];
      this.lapValid = true;
      this.invalidReason = null;
      this._rec = newRecording();
      this._lastSampleT = -1;
      this._ghostIdx = 0;
      return true;
    }

    // --- mise à jour (pas physique) ------------------------------------------------
    update(dt, car) {
      if (!car || !(dt > 0)) return;
      this.clock += dt;

      if (this.state === 'grid') {
        this._progress(dt, car);
        if (this._startX == null) { this._startX = car.x; this._startY = car.y; }
        if (!this.jumpStart && Math.hypot(car.x - this._startX, car.y - this._startY) > JUMP_START_DIST) {
          this.jumpStart = true;
          this._flash('FAUX DÉPART', '#ff4d4d');
        }
        this.lightsT += dt;
        this.lightsOn = Math.min(5, Math.floor(this.lightsT / LIGHT_INTERVAL));
        if (this.lightsT >= 5 * LIGHT_INTERVAL + this.lightsHold) {
          this.state = 'running';
          this.lightsOn = 0;
          this.lightsOutAt = this.clock;
          this.currentLapTime = 0;
          if (this.jumpStart) { this.lapValid = false; this.invalidReason = 'Faux départ'; }
          else this._flash('GO !', '#3dff6e');
        }
        return;
      }

      // running
      const uPrev = this._u;
      const tPrev = this.currentLapTime;
      this._progress(dt, car);
      this.currentLapTime += dt;
      const u = this._u;

      // franchissements (secteurs / ligne) dans l'ordre, temps interpolé
      let guard = 0;
      while (guard++ < 4) {
        const lapStartU = this.lapsDone * this.L;
        const bU = lapStartU + this._sectorEnd(this.sector);
        if (u < bU) break;
        const frac = u > uPrev ? (bU - uPrev) / (u - uPrev) : 1;
        const tCross = tPrev + Math.min(1, Math.max(0, frac)) * dt;
        const lapEnded = this._completeSector(tCross, car);
        if (lapEnded) {
          this.currentLapTime = Math.max(0, this.currentLapTime - tCross);
        }
      }

      this._checkLimits(car);

      const d = this._u - this.lapsDone * this.L;
      this._sample(car, d);
      this._updateRef(d);
    }

    // référence du fantôme : meilleur tour valide, sinon dernier tour bouclé
    get ghostSource() { return this._best ? 'best' : this._last ? 'last' : null; }

    _updateRef(d) {
      const t = this.currentLapTime;
      const g0 = this._best || this._last;

      // ghost (index qui avance, avec repli en recherche binaire)
      if (!g0 || !ghostEnabled || t > g0.duration) this.ghost = null;
      else {
        const b = g0;
        let i = this._ghostIdx;
        if (i >= b.t.length - 1 || b.t[i] > t) i = Math.max(0, lowerBound(b.t, t) - 1);
        while (i < b.t.length - 2 && b.t[i + 1] < t) i++;
        this._ghostIdx = i;
        const t0 = b.t[i], t1 = b.t[i + 1];
        const f = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
        const g = this.ghost || (this.ghost = { x: 0, y: 0, heading: 0 });
        g.x = b.x[i] + (b.x[i + 1] - b.x[i]) * f;
        g.y = b.y[i] + (b.y[i + 1] - b.y[i]) * f;
        g.heading = b.h[i] + wrapAngle(b.h[i + 1] - b.h[i]) * f;
      }

      // delta interpolé sur la distance parcourue dans le tour (uniquement contre le record valide)
      const b = this._best;
      if (!b || d <= 0 || d > this.L) { this.delta = null; return; }
      const j = lowerBound(b.dm, d);
      if (j <= 0 || j >= b.dm.length) { this.delta = null; return; }
      const d0 = b.dm[j - 1], d1 = b.dm[j];
      const f = d1 > d0 ? (d - d0) / (d1 - d0) : 1;
      const tRef = b.t[j - 1] + (b.t[j] - b.t[j - 1]) * f;
      this.delta = t - tRef;
    }
  }

  /* Champs supplémentaires (lecture seule pour le HUD) :
     state 'grid'|'running', lightsOn 0..5, lightsOutAt, jumpStart, clock,
     sector (0..2), sectorStart, sectorColors[3], lastSectorTimes[3], lastSectorColors[3], lastLapValid,
     sessionBestLap, sessionBestSectors[3], theoreticalBest, delta, offTrack, invalidReason,
     laps[] (historique), message {text,color,at}, ghostSource 'best'|'last'|null.
     Méthode clearRecords() (efface localStorage).
     Statiques : Race.bestFor(info) → meilleur temps valide enregistré (s) ou null, info = entrée de TDR.TRACKS ou track ;
                 Race.ghostEnabled() / Race.setGhostEnabled(bool) (localStorage 'tdr.ghost.v1'). */
  Race.keyFor = keyFor;
  Race.bestFor = function (info) {
    if (!info) return null;
    let key = keyFor(info);
    if (key in bestCache) return bestCache[key];
    let data = readData(key);
    if (!data && info.id) data = readData(findLegacyKey(info)); // record d'avant track.id (pas encore migré)
    const v = data && isFinite(data.bestLap) && data.bestLap > 0 ? data.bestLap : null;
    bestCache[key] = v;
    return v;
  };
  Race.ghostEnabled = function () { return ghostEnabled; };
  Race.setGhostEnabled = function (on) {
    ghostEnabled = !!on;
    lsSet(GHOST_KEY, ghostEnabled ? 'on' : 'off');
    return ghostEnabled;
  };
  TDR.Race = Race;
})();
