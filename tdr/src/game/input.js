(function () {
  'use strict';
  // TDR.Input — clavier (rampes) + manette (Gamepad API, mapping standard), boîte manuelle/auto.
  // Contrat : CONTRACTS.md §3. Extra : front `camera`, input.setCar(car), input.setRace(race), input.autoGear, input.showHelp,
  // menu circuit en pause (trackList, trackSel, currentTrackIndex → TDR.game.loadTrack), toggleGhost (K).
  const TDR = window.TDR;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  const STORE_KEY = 'tdr.input.v1';
  const HELP_KEY = 'tdr.helpSeen.v1';

  function load(key) {
    try { const s = window.localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch (e) { return null; }
  }
  function save(key, v) {
    try { window.localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* file:// sans stockage */ }
  }

  // Codes PHYSIQUES (KeyboardEvent.code) : W/A/S/D = Z/Q/S/D en AZERTY.
  const BINDS = {
    throttle: ['ArrowUp', 'KeyW'],
    brake: ['ArrowDown', 'KeyS'],
    left: ['ArrowLeft', 'KeyA'],
    right: ['ArrowRight', 'KeyD'],
    half: ['ShiftLeft', 'ShiftRight'],
    shiftUp: ['KeyE', 'PageUp', 'NumpadAdd'],
    shiftDown: ['KeyQ', 'PageDown', 'NumpadSubtract'],
    reset: ['KeyR'],
    pause: ['Escape', 'KeyP'],
    camera: ['KeyC'],
    autoGear: ['KeyG'],
    tc: ['KeyT'],
    brakeAssist: ['KeyF'],
    help: ['KeyH', 'F1'],
    ghost: ['KeyK'],
    menuOk: ['Enter', 'NumpadEnter'],
    dzDown: ['Digit1'], dzUp: ['Digit2'],
    curveDown: ['Digit3'], curveUp: ['Digit4'],
  };
  const CODE_TO_ACTION = {};
  Object.keys(BINDS).forEach((a) => BINDS[a].forEach((c) => { (CODE_TO_ACTION[c] = CODE_TO_ACTION[c] || []).push(a); }));

  // Manette, mapping standard W3C
  const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

  const AZERTY = { KeyQ: 'A', KeyW: 'Z', KeyA: 'Q', KeyZ: 'W', Semicolon: 'M', KeyM: ',' };
  const NICE = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'Maj', ShiftRight: 'Maj',
    Escape: 'Échap', Enter: 'Entrée', NumpadEnter: 'Entrée', PageUp: 'PgUp', PageDown: 'PgDn', NumpadAdd: 'Num+', NumpadSubtract: 'Num-', Space: 'Espace',
  };

  class Input {
    constructor() {
      const saved = load(STORE_KEY) || {};
      this.config = {
        steerRise: 0.18,       // s : 0 → braquage max (clavier)
        steerReturn: 0.08,     // s : max → centre (clavier, plus rapide)
        pedalRise: 0.10,       // s : 0 → 1 accélérateur/frein (clavier)
        pedalFall: 0.06,       // s : 1 → 0
        halfThrottle: 0.5,     // niveau de la touche demi-gaz
        padDeadzone: typeof saved.padDeadzone === 'number' ? saved.padDeadzone : 0.08,
        padOuterDeadzone: 0.03,
        padCurve: typeof saved.padCurve === 'number' ? saved.padCurve : 1.6, // 1 = linéaire, >1 = plus doux au centre
        padTriggerDeadzone: 0.04,
        autoUpRatio: 0.965,    // car.rpm / car.maxRpm
        autoDownRatio: 0.55,
        autoDownBrakeRatio: 0.70, // rétrograde plus tôt au freinage (frein moteur)
        autoShiftCooldown: 0.30,
        maxGear: 8,
      };
      this.autoGear = !!saved.autoGear;
      // antipatinage : null = pas encore choisi -> suit la source (clavier = actif, manette = inactif)
      this.tc = typeof saved.tc === 'boolean' ? saved.tc : null;
      this.brakeAssist = saved.brakeAssist !== false; // frein assisté clavier
      this.showHelp = !load(HELP_KEY);
      this.source = 'keyboard';
      this.car = null;
      this.gamepadId = null;
      this.lastSettingChange = -1e9; // performance.now() ms

      this.keys = Object.create(null);
      this._edges = Object.create(null);
      this._steer = 0; this._thr = 0; this._brk = 0;
      this._padPrev = [];
      this._shiftCd = 0;
      this._cutT = 0;
      this._stoppedBrakeT = 0;
      this._layout = /^fr/i.test(navigator.language || '') ? 'azerty' : 'qwerty';
      this._layoutMap = null;
      if (navigator.keyboard && navigator.keyboard.getLayoutMap) {
        navigator.keyboard.getLayoutMap().then((m) => { this._layoutMap = m; }).catch(() => {});
      }

      window.addEventListener('keydown', (e) => {
        const acts = CODE_TO_ACTION[e.code];
        if (acts) e.preventDefault();
        if (e.code === 'KeyQ' && e.key) this._layout = e.key.toLowerCase() === 'a' ? 'azerty' : 'qwerty';
        else if (e.code === 'KeyW' && e.key) this._layout = e.key.toLowerCase() === 'z' ? 'azerty' : 'qwerty';
        if (!this.keys[e.code]) this._edges[e.code] = true;
        this.keys[e.code] = true;
        this.source = 'keyboard';
      });
      window.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
      window.addEventListener('blur', () => { this.keys = Object.create(null); });
      window.addEventListener('gamepadconnected', (e) => { this.gamepadId = e.gamepad && e.gamepad.id; });
      window.addEventListener('gamepaddisconnected', () => { this.gamepadId = null; if (this.source === 'gamepad') this.source = 'keyboard'; });
    }

    setCar(car) { this.car = car; }
    setRace(race) { this.race = race; this._wasPaused = false; } // optionnel : repli sur TDR.game.race
    _getCar() { return this.car || (TDR.game && TDR.game.car) || null; }
    _getRace() { return this.race || (TDR.game && TDR.game.race) || null; }

    // --- menu circuit (écran de pause) ------------------------------------------
    // liste des circuits : TDR.TRACKS, sinon le circuit courant seul
    trackList() {
      if (Array.isArray(TDR.TRACKS) && TDR.TRACKS.length) return TDR.TRACKS;
      const race = this._getRace(), tr = race && race.track;
      if (!tr) return [];
      return [{ id: tr.id, name: tr.name || 'Circuit', lengthKm: race.L / 1000, length: race.L }];
    }
    currentTrackIndex() {
      const list = this.trackList(), race = this._getRace(), tr = race && race.track;
      if (!tr) return 0;
      for (let i = 0; i < list.length; i++) if (tr.id != null && list[i].id === tr.id) return i;
      for (let i = 0; i < list.length; i++) if (list[i].name === tr.name) return i;
      return 0;
    }
    get trackSel() {
      const n = this.trackList().length;
      if (!n) return 0;
      return this._trackSel == null ? this.currentTrackIndex() : ((this._trackSel % n) + n) % n;
    }
    _menu(race, pe) {
      const list = this.trackList();
      if (race.paused && !this._wasPaused) this._trackSel = this.currentTrackIndex(); // ouverture de la pause
      this._wasPaused = !!race.paused;
      if (!race.paused || !list.length) return;
      if (this._edge('left') || pe(PAD.LEFT)) this._trackSel = this.trackSel - 1;
      if (this._edge('right') || pe(PAD.RIGHT)) this._trackSel = this.trackSel + 1;
      if (this._edge('menuOk') || pe(PAD.A)) {
        const t = list[this.trackSel];
        if (t && this.trackSel !== this.currentTrackIndex() && TDR.game && typeof TDR.game.loadTrack === 'function') {
          this._trackSel = null;
          TDR.game.loadTrack(t.id); // rappelle setRace(nouvelle course)
        }
      }
    }
    toggleGhost() {
      const on = TDR.Race && TDR.Race.setGhostEnabled ? TDR.Race.setGhostEnabled(!TDR.Race.ghostEnabled()) : false;
      const race = this._getRace();
      if (!on && race) race.ghost = null;
      this.lastSettingChange = performance.now();
      return on;
    }
    get ghostEnabled() { return !!(TDR.Race && TDR.Race.ghostEnabled && TDR.Race.ghostEnabled()); }
    get tcEnabled() { return this.tc != null ? this.tc : this.source === 'keyboard'; }

    // plafond de la consigne de frein clavier : 1.0 au-dessus de 200 km/h -> 0.75 à 80 km/h et en dessous
    _brakeCap() {
      const car = this._getCar();
      if (!this.brakeAssist || !car) return 1;
      const kmh = Math.abs(car.speed || 0) * 3.6;
      return 0.75 + 0.25 * clamp((kmh - 80) / 120, 0, 1);
    }

    // libellé d'une touche selon la disposition du clavier
    keyLabel(code) {
      if (NICE[code]) return NICE[code];
      if (this._layoutMap && this._layoutMap.get(code)) return this._layoutMap.get(code).toUpperCase();
      if (this._layout === 'azerty' && AZERTY[code]) return AZERTY[code];
      if (/^Key[A-Z]$/.test(code)) return code.slice(3);
      if (/^Digit\d$/.test(code)) return code.slice(5);
      return code;
    }
    actionLabel(action, n) {
      const codes = BINDS[action] || [];
      return codes.slice(0, n || codes.length).map((c) => this.keyLabel(c)).join(' / ');
    }

    _held(action) { const c = BINDS[action]; for (let i = 0; i < c.length; i++) if (this.keys[c[i]]) return true; return false; }
    _edge(action) { const c = BINDS[action]; for (let i = 0; i < c.length; i++) if (this._edges[c[i]]) return true; return false; }

    _pad() {
      if (!navigator.getGamepads) return null;
      let pads;
      try { pads = navigator.getGamepads(); } catch (e) { return null; }
      if (!pads) return null;
      let best = null;
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (!p || !p.connected) continue;
        if (p.mapping === 'standard') return p;
        if (!best) best = p;
      }
      return best;
    }

    _stickCurve(x) {
      const c = this.config;
      const a = Math.abs(x);
      if (a <= c.padDeadzone) return 0;
      const n = clamp((a - c.padDeadzone) / Math.max(0.01, 1 - c.padDeadzone - c.padOuterDeadzone), 0, 1);
      return Math.sign(x) * Math.pow(n, c.padCurve);
    }
    _trigger(v) {
      const dz = this.config.padTriggerDeadzone;
      return v <= dz ? 0 : clamp((v - dz) / (1 - dz), 0, 1);
    }

    _readPad() {
      const gp = this._pad();
      if (!gp) { this._padPrev = []; return null; }
      this.gamepadId = gp.id;
      const b = gp.buttons || [], ax = gp.axes || [];
      const val = (i) => (b[i] ? (typeof b[i].value === 'number' ? b[i].value : (b[i].pressed ? 1 : 0)) : 0);
      const prs = (i) => !!(b[i] && (b[i].pressed || b[i].value > 0.5));
      let rt, lt;
      if (gp.mapping === 'standard' || b.length > 7) { rt = val(PAD.RT); lt = val(PAD.LT); }
      else { // mapping non standard : gâchettes souvent en axes -1..1
        rt = ax.length > 5 ? (ax[5] + 1) / 2 : 0;
        lt = ax.length > 4 ? (ax[4] + 1) / 2 : 0;
      }
      const sx = ax[0] || 0;
      const pressed = [], edges = [];
      let anyNew = false;
      for (let i = 0; i < b.length; i++) {
        pressed[i] = prs(i);
        edges[i] = pressed[i] && !this._padPrev[i];
        if (edges[i]) anyNew = true;
      }
      this._padPrev = pressed;
      if (anyNew || Math.abs(sx) > 0.3 || rt > 0.15 || lt > 0.15) this.source = 'gamepad';
      return {
        throttle: this._trigger(clamp(rt, 0, 1)),
        brake: this._trigger(clamp(lt, 0, 1)),
        steer: this._stickCurve(clamp(sx, -1, 1)),
        edge: (i) => !!edges[i],
      };
    }

    _rampPedal(cur, target, dt) {
      const c = this.config;
      if (target > cur) return Math.min(target, cur + dt / c.pedalRise);
      return Math.max(target, cur - dt / c.pedalFall);
    }

    _rampSteer(cur, t, dt) {
      const c = this.config;
      let rem = dt;
      if (t === 0 || cur * t < 0) { // retour vers le centre (rapide)
        const need = Math.abs(cur) * c.steerReturn;
        if (need <= rem) { cur = 0; rem -= need; } else { cur -= Math.sign(cur) * (rem / c.steerReturn); rem = 0; }
      }
      if (t !== 0 && rem > 0) {
        const step = rem / c.steerRise;
        cur = t > 0 ? Math.min(t, cur + step) : Math.max(t, cur - step);
      }
      return clamp(cur, -1, 1);
    }

    _changeSetting(key, delta, lo, hi) {
      this.config[key] = Math.round(clamp(this.config[key] + delta, lo, hi) * 100) / 100;
      this.lastSettingChange = performance.now();
      this._persist();
    }
    _persist() {
      save(STORE_KEY, { autoGear: this.autoGear, tc: this.tc, brakeAssist: this.brakeAssist, padDeadzone: this.config.padDeadzone, padCurve: this.config.padCurve });
    }

    dismissHelp() {
      if (this.showHelp) this.showHelp = false;
      save(HELP_KEY, true);
    }

    poll(dt) {
      dt = isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
      const pad = this._readPad();

      // --- clavier : cibles puis rampes (toujours mises à jour pour éviter les sauts au changement de source)
      const tSteer = (this._held('right') ? 1 : 0) - (this._held('left') ? 1 : 0);
      const tThr = this._held('throttle') ? (this._held('half') ? this.config.halfThrottle : 1) : 0;
      const tBrk = this._held('brake') ? this._brakeCap() : 0;
      this._steer = this._rampSteer(this._steer, tSteer, dt);
      this._thr = this._rampPedal(this._thr, tThr, dt);
      this._brk = this._rampPedal(this._brk, tBrk, dt);

      const usePad = pad && this.source === 'gamepad';
      let throttle = usePad ? pad.throttle : this._thr;
      let brake = usePad ? pad.brake : this._brk;
      const steer = usePad ? pad.steer : this._steer;
      const pe = pad ? pad.edge : () => false;
      const race = this._getRace();
      const inPause = !!(race && race.paused);

      const out = {
        throttle: 0, brake: 0, steer: clamp(steer, -1, 1),
        shiftUp: this._edge('shiftUp') || pe(PAD.RB) || pe(PAD.A),
        shiftDown: this._edge('shiftDown') || pe(PAD.LB) || pe(PAD.X),
        reset: this._edge('reset') || pe(PAD.BACK),
        pause: this._edge('pause') || pe(PAD.START),
        camera: this._edge('camera') || (!inPause && pe(PAD.Y)) || pe(PAD.R3),
        source: this.source,
      };

      // pause : choix du circuit (←/→ ou croix, Entrée ou A), fantôme (K, ou Y en pause)
      if (race) this._menu(race, pe);
      if (this._edge('ghost') || (inPause && pe(PAD.Y))) this.toggleGhost();

      if (this._edge('autoGear') || pe(PAD.UP)) { this.autoGear = !this.autoGear; this.lastSettingChange = performance.now(); this._persist(); }
      if (this._edge('tc') || pe(PAD.B)) { this.tc = !this.tcEnabled; this.lastSettingChange = performance.now(); this._persist(); }
      if (this._edge('brakeAssist')) { this.brakeAssist = !this.brakeAssist; this.lastSettingChange = performance.now(); this._persist(); }
      if (this._edge('help') || pe(PAD.DOWN)) { if (this.showHelp) this.dismissHelp(); else this.showHelp = true; }
      if (this._edge('dzDown') || (!inPause && pe(PAD.LEFT))) this._changeSetting('padDeadzone', -0.01, 0, 0.4);
      if (this._edge('dzUp') || (!inPause && pe(PAD.RIGHT))) this._changeSetting('padDeadzone', 0.01, 0, 0.4);
      if (this._edge('curveDown')) this._changeSetting('padCurve', -0.1, 1, 3);
      if (this._edge('curveUp')) this._changeSetting('padCurve', 0.1, 1, 3);
      this._edges = Object.create(null);

      // --- boîte auto
      if (this.autoGear) {
        const car = this._getCar();
        // en marche arrière (auto) : la pédale de frein fait reculer, l'accélérateur freine
        if (car && car.gear === -1) { const t = throttle; throttle = brake; brake = t; }
        if (!out.shiftUp && !out.shiftDown) this._autoShift(dt, out, usePad ? pad.throttle : this._thr, usePad ? pad.brake : this._brk);
        else this._shiftCd = this.config.autoShiftCooldown;
        // coupure brève des gaz (roues qui patinent : la physique refuse le rétrogradage sinon)
        if (this._cutT > 0) { this._cutT -= dt; throttle = 0; }
      }

      // antipatinage appliqué à la voiture (lu par la physique à chaque pas)
      const tcCar = this._getCar();
      if (tcCar && tcCar.params && tcCar.params.tc) tcCar.params.tc.enabled = this.tcEnabled;

      out.throttle = clamp(throttle, 0, 1);
      out.brake = clamp(brake, 0, 1);
      this.last = out;
      return out;
    }

    _autoShift(dt, out, userThr, userBrk) {
      const car = this._getCar(), c = this.config;
      this._shiftCd = Math.max(0, this._shiftCd - dt);
      if (!car || typeof car.gear !== 'number') return;
      const speed = Math.abs(car.speed || 0);
      const gear = car.gear;
      const fire = (up) => { if (up) out.shiftUp = true; else out.shiftDown = true; this._shiftCd = c.autoShiftCooldown; };

      // à l'arrêt, frein maintenu → marche arrière ; accélérateur → 1re (jamais sur la grille de départ)
      const race = this.race || (TDR.game && TDR.game.race);
      const onGrid = !!(race && (race.state === 'grid' || race.paused));
      if (!onGrid && gear >= 1 && speed < 0.8 && userBrk > 0.3 && userThr < 0.05) this._stoppedBrakeT += dt;
      else this._stoppedBrakeT = 0;

      if (this._shiftCd > 0) return;
      if (gear === -1) {
        if (userThr > 0.1 && speed < 0.8) fire(true);
        return;
      }
      if (gear === 0) { fire(!onGrid && userBrk > 0.3 && userThr < 0.05 ? false : true); return; }
      if (this._stoppedBrakeT > 0.5) { fire(false); return; }

      const maxRpm = car.maxRpm || (car.params && car.params.maxRpm);
      if (!(maxRpm > 0) || !isFinite(car.rpm)) return;
      const gb = car.params && car.params.gearbox;
      const maxGear = gb && gb.ratios && gb.ratios.length ? gb.ratios.length : c.maxGear;
      // régime « véhicule » (vitesse réelle × rapport) : insensible au patinage des roues / de l'embrayage
      let rpm = car.rpm;
      const radius = car.params && car.params.tyre && car.params.tyre.radius;
      const ratio = gb && gb.ratios && gb.ratios[gear - 1];
      if (radius > 0 && ratio > 0 && isFinite(car.vLong)) rpm = Math.min(car.rpm, Math.abs(car.vLong) / radius * ratio * 60 / (2 * Math.PI));
      const r = rpm / maxRpm, rEng = car.rpm / maxRpm;
      // montée : régime véhicule haut, ou moteur au rupteur avec patinage modéré (pas à l'arrêt)
      const upOk = r > c.autoUpRatio || (rEng > c.autoUpRatio && r > 0.75);
      if (gear < maxGear && upOk && (userThr > 0.2 || rEng > 0.985)) { fire(true); return; }
      const down = userBrk > 0.2 ? c.autoDownBrakeRatio : c.autoDownRatio;
      if (gear > 1 && r < down) {
        fire(false);
        if (rEng > 0.85) this._cutT = 0.2;
      }
    }
  }

  Input.BINDS = BINDS;
  Input.PAD = PAD;
  TDR.Input = Input;
})();
