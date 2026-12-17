(function () {
  'use strict';
  const TDR = window.TDR;
  const TWO_PI = 2 * Math.PI;
  const RADS_TO_RPM = 60 / TWO_PI;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, def) { return typeof v === 'number' && isFinite(v) ? v : def; }

  // =====================================================================
  //  Pneu : courbe de Pacejka normalisée (pic = 1 à s = 1)
  // =====================================================================
  function makeCurve(C, E) {
    C = clamp(C, 1.05, 1.95);
    E = Math.min(E, 0.95);
    const X = Math.tan(Math.PI / (2 * C));
    let lo = 0, hi = 200;
    for (let i = 0; i < 80; i++) {
      const mid = 0.5 * (lo + hi);
      if (mid - E * (mid - Math.atan(mid)) < X) lo = mid; else hi = mid;
    }
    const B = 0.5 * (lo + hi);
    const f = function (s) {
      const x = B * s;
      return Math.sin(C * Math.atan(x - E * (x - Math.atan(x))));
    };
    f.key = C + ':' + E;
    return f;
  }
  TDR.Tyre = { makeCurve: makeCurve };

  // bruit spatial déterministe [-1,1] (bosses de l'herbe / gravier / vibreurs)
  function bumpNoise(x, y) {
    return Math.sin(x * 2.3 + y * 0.7) * Math.sin(y * 1.9 - x * 1.3);
  }

  function lerpCurve(curve, x) {
    if (x <= curve[0][0]) return curve[0][1];
    for (let i = 1; i < curve.length; i++) {
      if (x <= curve[i][0]) {
        const a = curve[i - 1], b = curve[i];
        return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
      }
    }
    return curve[curve.length - 1][1];
  }

  const DEFAULT_SURFACE = { type: 'asphalt', mu: 1, rollingRes: 0.015, bump: 0 };

  // =====================================================================
  //  TDR.Car — dynamique planaire 4 roues (CONTRACTS.md §1)
  // =====================================================================
  class Car {
    constructor(params) {
      this.params = params || TDR.CAR_PARAMS;
      this.maxRpm = this.params.engine.maxRpm;
      this.autoShift = !!this.params.gearbox.auto;
      this.wheels = [0, 1, 2, 3].map(function () {
        return {
          x: 0, y: 0, load: 0, slipRatio: 0, slipAngle: 0, fx: 0, fy: 0, grip: 0,
          surface: null, locked: false,
          omega: 0,   // rad/s, vitesse de rotation (extra)
          kappa: 0,   // état : glissement longitudinal relaxé
          alpha: 0,   // état : tan(dérive) relaxée
        };
      });
      this.collision = { impulse: 0, x: 0, y: 0 }; // extra : dernier choc mur du step (N·s)
      this.reset({ x: 0, y: 0, heading: 0 });
    }

    // ---------------------------------------------------------------
    reset(pose) {
      pose = pose || { x: 0, y: 0, heading: 0 };
      this.x = num(pose.x, 0); this.y = num(pose.y, 0); this.heading = num(pose.heading, 0);
      this.vx = this.vy = this.vLong = this.vLat = this.yawRate = this.speed = 0;
      this.gear = 1;
      this.maxRpm = this.params.engine.maxRpm;
      this.rpm = this.params.engine.idleRpm;
      this.steerAngle = 0;
      this.throttle = this.brake = 0;
      this.accelLong = this.accelLat = 0;
      this.downforce = this.drag = 0;
      this.shifting = false;
      this.limiter = false;
      this.tcCut = 0;
      this._thrLag = 0;
      this._shiftTimer = 0;
      this._axF = 0; this._ayF = 0;    // accélérations filtrées (transfert de charge)
      this._axD = 0; this._ayD = 0;    // accélérations filtrées (affichage)
      this.collision.impulse = 0;
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        w.omega = 0; w.kappa = 0; w.alpha = 0;
        w.slipRatio = 0; w.slipAngle = 0; w.fx = 0; w.fy = 0; w.grip = 0; w.locked = false;
        w.surface = null;
      }
      this._computeGeometry();
      this._initLoads();
      this._updateWheelPositions(null);
    }

    // positions des roues (repère voiture : x avant, y droite) depuis le CdG
    _computeGeometry() {
      const p = this.params, d = p.dims;
      const a = d.wheelbase * (1 - p.weightFront); // CdG → essieu avant
      const b = d.wheelbase * p.weightFront;       // CdG → essieu arrière
      const t = d.trackWidth / 2;
      this._a = a; this._b = b;
      this._wpos = [[a, -t], [a, t], [-b, -t], [-b, t]];
      const half = d.width / 2;
      const of = num(p.overhangFront, 1.0), or = num(p.overhangRear, 0.9);
      // sondes de collision : bord extérieur des 4 roues + coins aileron avant + coins arrière
      this._probes = [
        [a, -half], [a, half], [-b, -half], [-b, half],
        [a + of, -half * 0.95], [a + of, half * 0.95], [-b - or, -half * 0.5], [-b - or, half * 0.5],
      ];
    }

    _initLoads() {
      const p = this.params, g = TDR.CONFIG.g;
      const W = p.mass * g;
      for (let i = 0; i < 4; i++) {
        this.wheels[i].load = W * (i < 2 ? p.weightFront : 1 - p.weightFront) / 2;
      }
    }

    _updateWheelPositions(track) {
      const c = Math.cos(this.heading), s = Math.sin(this.heading);
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i], o = this._wpos[i];
        w.x = this.x + o[0] * c - o[1] * s;
        w.y = this.y + o[0] * s + o[1] * c;
        if (track) w.surface = this._surface(track, w.x, w.y);
      }
    }

    _surface(track, x, y) {
      let s = null;
      try { s = track.surfaceAt(x, y); } catch (e) { s = null; }
      return s || DEFAULT_SURFACE;
    }

    _ratio(gear) {
      const gb = this.params.gearbox;
      if (gear > 0) return gb.ratios[Math.min(gear, gb.ratios.length) - 1];
      if (gear < 0) return -gb.reverse;
      return 0;
    }

    // ---------------------------------------------------------------
    _shift(dir) {
      const p = this.params, gb = p.gearbox;
      if (this._shiftTimer > 0) return false;
      const top = gb.ratios.length;
      if (dir > 0) {
        if (this.gear >= top) return false;
        this.gear += 1;
        this._shiftTimer = this.gear >= 2 ? gb.shiftTime : 0.02;
        return true;
      }
      if (this.gear > 1) {
        // protection sur-régime basée sur la vitesse VÉHICULE (pas l'omega des roues, faussé par le patinage)
        const wVeh = Math.abs(this.vLong) / p.tyre.radius;
        const rpmNew = wVeh * this._ratio(this.gear - 1) * RADS_TO_RPM;
        if (rpmNew > p.engine.maxRpm + gb.overRevMargin) return false; // protection sur-régime
        this.gear -= 1;
        this._shiftTimer = gb.shiftTime;
        return true;
      }
      if (this.gear === 1) { this.gear = 0; this._shiftTimer = 0.02; return true; }
      if (this.gear === 0 && Math.abs(this.vLong) < 1.5) { this.gear = -1; this._shiftTimer = 0.02; return true; }
      return false;
    }

    // ---------------------------------------------------------------
    step(dt, input, track) {
      if (!(dt > 0) || !isFinite(dt)) return;
      input = input || {};
      const p = this.params;
      if (!this._curve || this._curve.key !== p.tyre.C + ':' + p.tyre.E) this._curve = makeCurve(p.tyre.C, p.tyre.E);
      this._computeGeometry();
      this.maxRpm = p.engine.maxRpm;

      const thr = clamp(num(input.throttle, 0), 0, 1);
      const brk = clamp(num(input.brake, 0), 0, 1);
      const steer = clamp(num(input.steer, 0), -1, 1);

      // --- boîte ---
      if (input.shiftUp) this._shift(+1);
      if (input.shiftDown) this._shift(-1);
      if (this.autoShift && this.gear >= 1 && this._shiftTimer <= 0) {
        // décision sur la vitesse véhicule (pas sur le régime : ignore le patinage / blocage)
        const vr = Math.abs(this.vLong) / p.tyre.radius * RADS_TO_RPM;
        const rpmHere = vr * this._ratio(this.gear);
        const rpmBelow = this.gear > 1 ? vr * this._ratio(this.gear - 1) : Infinity;
        if (rpmHere > p.gearbox.autoUpRpm && this.gear < p.gearbox.ratios.length) this._shift(+1);
        else if (this.gear > 1 && rpmHere < p.gearbox.autoDownRpm && rpmBelow < p.gearbox.autoUpRpm - 800) this._shift(-1);
      }

      // --- surfaces sous les roues ---
      for (let i = 0; i < 4; i++) {
        if (!this.wheels[i].surface && track) this.wheels[i].surface = this._surface(track, this.wheels[i].x, this.wheels[i].y);
      }

      // snapshot anti-NaN
      const snap = [this.x, this.y, this.heading];

      // --- intégration (sous-pas) ---
      const n = Math.max(1, Math.round(num(p.substeps, 4)));
      const h = dt / n;
      const lockedAcc = [false, false, false, false];
      for (let k = 0; k < n; k++) this._substep(h, thr, brk, steer, lockedAcc);

      // --- murs ---
      this.collision.impulse = 0;
      if (track) this._walls(track);

      // --- état public ---
      const c = Math.cos(this.heading), s = Math.sin(this.heading);
      this.vLong = this.vx * c + this.vy * s;
      this.vLat = -this.vx * s + this.vy * c;
      this.speed = Math.hypot(this.vx, this.vy);
      this.accelLong = this._axD;
      this.accelLat = this._ayD;
      this.brake = brk;
      this.shifting = this._shiftTimer > 0;
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        w.slipRatio = w.kappa;
        w.slipAngle = Math.atan(w.alpha);
        w.locked = (lockedAcc[i] && Math.abs(this.vLong) > 1) || (w.kappa < -0.6 && Math.abs(this.vLong) > 1);
      }
      this._updateWheelPositions(track);

      // --- garde-fou ---
      if (!this._finite()) this._recover(snap, track);
    }

    // ---------------------------------------------------------------
    _substep(h, thr, brk, steer, lockedAcc) {
      const p = this.params, ty = p.tyre, en = p.engine, gb = p.gearbox;
      const g = TDR.CONFIG.g, rho = TDR.CONFIG.airDensity;
      const m = p.mass, L = p.dims.wheelbase, tw = p.dims.trackWidth;
      const R = ty.radius;
      const curve = this._curve;

      const c = Math.cos(this.heading), s = Math.sin(this.heading);
      const u = this.vx * c + this.vy * s;   // vitesse longitudinale
      const v = -this.vx * s + this.vy * c;  // vitesse latérale (droite +)
      const r = this.yawRate;
      const spd = Math.hypot(u, v);

      // --- aéro ---
      const q = 0.5 * rho * spd * spd;
      const DF = q * p.aero.clA;
      const drag = q * p.aero.cdA;
      this.downforce = DF; this.drag = drag;

      // --- direction ---
      const st = p.steering;
      let maxA = st.maxAngle;
      if (st.speedSensitive) {
        const kk = spd / st.refSpeed;
        maxA = Math.max(Math.min(st.minAngle, st.maxAngle), st.maxAngle / (1 + kk * kk));
      }
      const delta = steer * maxA;
      this.steerAngle = delta;

      // --- charges verticales ---
      const W = m * g;
      const wf = p.weightFront;
      const bal = p.aero.balanceFront;
      const fS = W * wf / 2, rS = W * (1 - wf) / 2;
      const fA = DF * bal / 2, rA = DF * (1 - bal) / 2;
      const dLong = m * this._axF * p.cgHeight / L / 2;
      const dLat = m * this._ayF * p.cgHeight / tw;
      const dLatF = dLat * p.rollDistFront, dLatR = dLat * (1 - p.rollDistFront);
      const loads = [fS + fA - dLong + dLatF, fS + fA - dLong - dLatF, rS + rA + dLong + dLatR, rS + rA + dLong - dLatR];

      // --- groupe motopropulseur ---
      const G = this._ratio(this.gear);
      if (this._shiftTimer > 0) this._shiftTimer -= h;
      const engaged = G !== 0 && this._shiftTimer <= 0;
      const wAxle = (this.wheels[2].omega + this.wheels[3].omega) / 2;
      const rpmWheel = wAxle * G * RADS_TO_RPM;
      // réponse en couple du moteur : 1er ordre (un plein gaz instantané ne « claque » pas l'arrière)
      const thrDemand = Math.pow(thr, num(en.throttleGamma, 1));
      this._thrLag += (thrDemand - this._thrLag) * Math.min(1, h / Math.max(1e-4, num(en.torqueTau, 0.06)));
      let thrEff = this._thrLag;
      if (this.rpm >= en.maxRpm) this.limiter = true;
      else if (this.rpm < en.maxRpm - en.limiterHyst) this.limiter = false;
      if (this.limiter) thrEff = 0;

      let Tcrank = 0, Iextra = 0;
      if (!engaged) {
        const target = G === 0 ? en.idleRpm + thr * (en.maxRpm - en.idleRpm) : Math.max(en.idleRpm, rpmWheel);
        this.rpm += (target - this.rpm) * Math.min(1, h / (G === 0 ? 0.15 : 0.03));
      } else {
        // patinage d'embrayage « départ » seulement sur les rapports de démarrage ; ailleurs seulement anti-calage au ralenti
        const launchGear = this.gear < 0 || this.gear <= num(en.launchMaxGear, 2);
        const launch = launchGear ? en.idleRpm + thr * (en.launchRpm - en.idleRpm) : en.idleRpm;
        if (rpmWheel < launch) {
          // embrayage qui patine (départ / très basse vitesse) : pas de frein moteur
          this.rpm += (launch - this.rpm) * Math.min(1, h / 0.08);
          Tcrank = thrEff * lerpCurve(en.torqueCurve, this.rpm);
        } else {
          this.rpm = rpmWheel;
          const fric = -(en.frictionBase + en.frictionPerKrpm * this.rpm / 1000);
          Tcrank = thrEff * lerpCurve(en.torqueCurve, this.rpm) + (1 - thrEff) * fric;
          Iextra = en.inertia * G * G;
        }
      }
      // antipatinage : ne réduit que le couple moteur positif (jamais de frein moteur induit)
      if (p.tc.enabled && Tcrank > 0) Tcrank *= 1 - this.tcCut;
      this.throttle = p.tc.enabled ? thrEff * (1 - this.tcCut) : thrEff;
      const Taxle = Tcrank * G * gb.efficiency;

      // --- forces pneus ---
      let Fx_tot = 0, Fy_tot = 0, Mz = 0;
      const vLow = ty.lowSpeed;
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        const front = i < 2;
        const surf = w.surface || DEFAULT_SURFACE;
        const smu = num(surf.mu, 1);
        const bump = num(surf.bump, 0);
        let Fz = loads[i];
        if (bump > 0) Fz *= 1 + bump * p.bumpAmp * bumpNoise(w.x, w.y);
        if (Fz < 0) Fz = 0;
        w.load = Fz;

        const D = Fz > 0 ? smu * ty.mu * (front ? ty.muFrontScale : ty.muRearScale) * ty.loadRef * Math.pow(Fz / ty.loadRef, ty.loadExp) : 0;
        const ap = front ? ty.peakSlipFront : ty.peakSlipRear;
        const sx = w.kappa / ty.peakSlipRatio, sy = w.alpha / ap;
        const sn = Math.sqrt(sx * sx + sy * sy);
        let Fx = 0, Fy = 0, grip = 0;
        if (sn > 1e-9 && D > 0) {
          const fs = curve(sn);
          const F = D * fs;
          Fx = F * sx / sn;
          Fy = -F * sy / sn;
          grip = sn >= 1 ? 1 : fs;
        }
        w.fx = Fx; w.fy = Fy; w.grip = grip;
        w._D = D;

        const o = this._wpos[i];
        const dl = front ? delta : 0;
        const cd = Math.cos(dl), sd = Math.sin(dl);
        const Fcx = Fx * cd - Fy * sd, Fcy = Fx * sd + Fy * cd;
        Fx_tot += Fcx; Fy_tot += Fcy;
        Mz += o[0] * Fcy - o[1] * Fcx;
      }

      // --- roues : couple moteur, LSD, freins ---
      const IF = ty.inertiaFront, IRw = ty.inertiaRear + Iextra / 2;
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        const I = i < 2 ? IF : IRw;
        const Td = i >= 2 ? Taxle / 2 : 0;
        w.omega += h * (Td - w.fx * R) / I;
      }
      // différentiel à glissement limité (frottement entre les 2 roues arrière)
      {
        const wl = this.wheels[2], wr = this.wheels[3];
        const dw = wl.omega - wr.omega;
        const Teq = dw / (h * (2 / IRw));
        const cap = p.diff.preload + (Taxle >= 0 ? p.diff.powerLock : p.diff.coastLock) * Math.abs(Taxle);
        const T = clamp(Teq, -cap, cap);
        wl.omega -= h * T / IRw;
        wr.omega += h * T / IRw;
      }
      // freins + résistance au roulement (couples de frottement : ne peuvent pas inverser la rotation)
      const bt = p.brakes.maxTorque * brk;
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        const front = i < 2;
        const I = front ? IF : IRw;
        const surf = w.surface || DEFAULT_SURFACE;
        const Tb = bt * (front ? p.brakes.biasFront : 1 - p.brakes.biasFront) / 2;
        const Trr = num(surf.rollingRes, 0.015) * w.load * R;
        const dw = h * (Tb + Trr) / I;
        if (Math.abs(w.omega) <= dw) {
          w.omega = 0;
          if (Tb > 0) lockedAcc[i] = true;
        } else {
          w.omega -= dw * (w.omega > 0 ? 1 : -1);
        }
      }

      // --- glissements relaxés (implicite) ---
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        const o = this._wpos[i];
        const vcx = u - r * o[1], vcy = v + r * o[0];
        const dl = i < 2 ? delta : 0;
        const cd = Math.cos(dl), sd = Math.sin(dl);
        const vwx = vcx * cd + vcy * sd;
        const vwy = -vcx * sd + vcy * cd;
        const den = Math.max(Math.abs(vwx), vLow);
        w.kappa = (w.kappa + h * (w.omega * R - vwx) / ty.relaxLong) / (1 + h * den / ty.relaxLong);
        w.alpha = (w.alpha + h * vwy / ty.relaxLat) / (1 + h * den / ty.relaxLat);
        w.kappa = clamp(w.kappa, -1.5, 5);
        w.alpha = clamp(w.alpha, -4, 4);
      }

      // --- antipatinage ---
      if (p.tc.enabled) {
        // glissement COMBINÉ arrière : le κ autorisé diminue quand la dérive arrière approche du pic
        //   κ_autorisé = κp · max(minFrac, √(cible² − (tanα/αp)²)) ; κ instantané (non relaxé) → pas de retard
        let want = 0;
        if (Taxle > 0) {
          const tc = p.tc, kp = ty.peakSlipRatio;
          for (let i = 2; i < 4; i++) {
            const w = this.wheels[i];
            const vwx = u - r * this._wpos[i][1];
            const kInst = (w.omega * R - vwx) / Math.max(Math.abs(vwx), vLow);
            const sa = w.alpha / ty.peakSlipRear;
            const kAllow = kp * Math.max(num(tc.minFrac, 0.3), Math.sqrt(Math.max(0, tc.slipTarget * tc.slipTarget - sa * sa)));
            want = Math.max(want, clamp((kInst - kAllow) / (tc.window * kp), 0, 1));
          }
        }
        this.tcCut += (want - this.tcCut) * Math.min(1, h / p.tc.tau);
      } else this.tcCut = 0;

      // --- traînée ---
      if (spd > 1e-3) {
        Fx_tot -= drag * u / spd;
        Fy_tot -= drag * v / spd;
      }

      // --- intégration du corps (Euler semi-implicite) ---
      const ax = Fx_tot / m, ay = Fy_tot / m;
      const axw = ax * c - ay * s, ayw = ax * s + ay * c;
      this.vx += axw * h; this.vy += ayw * h;
      this.yawRate += Mz / p.yawInertia * h;
      this.heading += this.yawRate * h;
      if (this.heading > Math.PI) this.heading -= TWO_PI;
      else if (this.heading < -Math.PI) this.heading += TWO_PI;
      this.x += this.vx * h; this.y += this.vy * h;

      // filtres
      const kt = Math.min(1, h / p.loadTransferTau);
      this._axF += (ax - this._axF) * kt;
      this._ayF += (ay - this._ayF) * kt;
      const kd = Math.min(1, h / 0.03);
      this._axD += (ax - this._axD) * kd;
      this._ayD += (ay - this._ayD) * kd;

      // arrêt franc : supprime les micro-mouvements résiduels
      if (spd < 0.05 && Math.abs(this.yawRate) < 0.02 && thrEff < 0.01) {
        let still = true;
        for (let i = 0; i < 4; i++) if (Math.abs(this.wheels[i].omega) * R > 0.1) still = false;
        if (still) { this.vx *= 0.5; this.vy *= 0.5; this.yawRate *= 0.5; }
      }
    }

    // ---------------------------------------------------------------
    _walls(track) {
      if (typeof track.wallNormalAt !== 'function') return;
      const p = this.params;
      const m = p.mass, Iz = p.yawInertia;
      const e = p.walls.restitution, mu = p.walls.friction;
      for (let k = 0; k < this._probes.length; k++) {
        const c = Math.cos(this.heading), s = Math.sin(this.heading);
        const o = this._probes[k];
        const rx = o[0] * c - o[1] * s, ry = o[0] * s + o[1] * c;
        const px = this.x + rx, py = this.y + ry;
        const surf = this._surface(track, px, py);
        if (surf.type !== 'wall') continue;
        let nrm = null;
        try { nrm = track.wallNormalAt(px, py); } catch (err) { nrm = null; }
        if (!nrm) continue;
        let nx = num(nrm.nx, 0), ny = num(nrm.ny, 0);
        const nl = Math.hypot(nx, ny);
        if (nl < 1e-6) continue;
        nx /= nl; ny /= nl;

        const depth = this._depth(track, px, py, nx, ny);
        this.x += nx * depth; this.y += ny * depth;

        // impulsion au point de contact
        const vpx = this.vx - this.yawRate * ry, vpy = this.vy + this.yawRate * rx;
        const vn = vpx * nx + vpy * ny;
        if (vn < 0) {
          const rn = rx * ny - ry * nx;
          const j = -(1 + e) * vn / (1 / m + rn * rn / Iz);
          const tx = -ny, tyy = nx;
          const vt = vpx * tx + vpy * tyy;
          const rt = rx * tyy - ry * tx;
          let jt = -vt / (1 / m + rt * rt / Iz);
          jt = clamp(jt, -mu * j, mu * j);
          const Jx = j * nx + jt * tx, Jy = j * ny + jt * tyy;
          this.vx += Jx / m; this.vy += Jy / m;
          this.yawRate += (rx * Jy - ry * Jx) / Iz;
          this.yawRate = clamp(this.yawRate, -8, 8);
          if (j > this.collision.impulse) { this.collision.impulse = j; this.collision.x = px; this.collision.y = py; }
        }
      }
    }

    // profondeur de pénétration le long de la normale (recherche + dichotomie)
    _depth(track, px, py, nx, ny) {
      const steps = [0.02, 0.05, 0.1, 0.2, 0.4, 0.8, 1.6, 3.2];
      let inD = 0, outD = -1;
      for (let i = 0; i < steps.length; i++) {
        if (this._surface(track, px + nx * steps[i], py + ny * steps[i]).type !== 'wall') { outD = steps[i]; break; }
        inD = steps[i];
      }
      if (outD < 0) return 3.2;
      for (let i = 0; i < 5; i++) {
        const mid = 0.5 * (inD + outD);
        if (this._surface(track, px + nx * mid, py + ny * mid).type === 'wall') inD = mid; else outD = mid;
      }
      return outD + 0.005;
    }

    // ---------------------------------------------------------------
    _finite() {
      const vals = [this.x, this.y, this.heading, this.vx, this.vy, this.yawRate, this.rpm, this._axF, this._ayF];
      for (let i = 0; i < vals.length; i++) if (!isFinite(vals[i])) return false;
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        if (!isFinite(w.omega) || !isFinite(w.kappa) || !isFinite(w.alpha) || !isFinite(w.load)) return false;
      }
      return true;
    }

    _recover(snap, track) {
      const gear = this.gear;
      const pose = { x: snap[0], y: snap[1], heading: snap[2] };
      if (!isFinite(pose.x) || !isFinite(pose.y) || !isFinite(pose.heading)) pose.x = pose.y = pose.heading = 0;
      this.reset(pose);
      this.gear = gear;
      this._updateWheelPositions(track);
    }
  }

  TDR.Car = Car;
})();
