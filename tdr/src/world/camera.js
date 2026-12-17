(function () {
  'use strict';
  // Agent MONDE — caméra. Contrat : CONTRACTS.md §2.
  // camera.x/y : centre de l'écran (m), camera.rotation : rad (le monde est tourné de -rotation),
  // camera.zoom : pixels CSS par mètre.
  // Modes : 'chase' (voiture vers le haut) et 'north' (nord en haut). camera.toggleMode() bascule.
  const TDR = window.TDR;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const wrap = (a) => {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  };

  class Camera {
    constructor() {
      this.x = 0; this.y = 0; this.rotation = 0; this.zoom = 6;
      this.mode = 'chase';
      this.shake = true;          // secousses sur vibreurs / herbe
      this.zoomScale = 1;         // multiplicateur utilisateur éventuel
      this._offX = 0; this._offY = 0;
      this._rot = null;
      this._zoom = null;
      this._t = 0;
      this._shakeAmp = 0;
    }

    toggleMode() {
      this.mode = this.mode === 'chase' ? 'north' : 'chase';
      return this.mode;
    }

    snap(car) { // recentre immédiatement (après un reset par ex.)
      this._offX = this._offY = 0; this._rot = null; this._zoom = null;
      if (car) this.update(car, 0);
    }

    update(car, dt) {
      if (!car) return;
      dt = clamp(dt || 0, 0, 0.1);
      this._t += dt;
      const speed = Math.hypot(car.vx || 0, car.vy || 0);

      // ---- zoom : px/m selon la vitesse, mis à l'échelle de la taille d'écran
      const W = window.innerWidth || 1280, H = window.innerHeight || 720;
      const screen = clamp(Math.min(W, H) / 820, 0.65, 2.4);
      const u = clamp(speed / 85, 0, 1);
      const ease = u * u * (3 - 2 * u);
      const zTarget = (8.5 + (3.0 - 8.5) * ease) * screen * this.zoomScale;
      if (this._zoom == null) this._zoom = zTarget;
      this._zoom += (zTarget - this._zoom) * (1 - Math.exp(-1.6 * dt));

      // ---- anticipation : décalage lissé dans la direction de la vitesse
      // (la voiture n'est jamais en retard : seul le décalage est filtré)
      const look = Math.min(speed * 0.42, 0.26 * Math.min(W, H) / this._zoom);
      let tx = 0, ty = 0;
      if (speed > 0.5) { tx = (car.vx / speed) * look; ty = (car.vy / speed) * look; }
      const k = 1 - Math.exp(-2.5 * dt);
      this._offX += (tx - this._offX) * k;
      this._offY += (ty - this._offY) * k;

      // ---- rotation
      let rTarget = 0;
      if (this.mode === 'chase') {
        let h = car.heading;
        // à vitesse suffisante, on suit à moitié la direction de déplacement (moins nerveux en glisse)
        if (speed > 8) {
          const vh = Math.atan2(car.vy, car.vx);
          const d = wrap(vh - h);
          if (Math.abs(d) < 1.2) h += d * 0.5;
        }
        rTarget = h + Math.PI / 2;
      }
      if (this._rot == null) this._rot = rTarget;
      const dr = wrap(rTarget - this._rot);
      const rate = this.mode === 'chase' ? 5 : 3;
      this._rot = wrap(this._rot + dr * (1 - Math.exp(-rate * dt)));

      // ---- secousses (vibreurs / hors-piste), en pixels → mètres
      let bump = 0;
      if (this.shake && car.wheels) {
        for (let i = 0; i < car.wheels.length; i++) {
          const s = car.wheels[i] && car.wheels[i].surface;
          if (s && s.bump) bump = Math.max(bump, s.bump);
        }
      }
      const ampTarget = bump * clamp(speed / 30, 0, 1) * 2.2; // px
      this._shakeAmp += (ampTarget - this._shakeAmp) * (1 - Math.exp(-12 * dt));
      // choc contre un mur (impulsion N·s collectée par le renderer à chaque pas physique)
      const fx = TDR.worldFx;
      if (fx && fx.impact > 0) {
        if (this.shake) this._shakeAmp = Math.max(this._shakeAmp, Math.min(16, fx.impact / 500));
        fx.impact = 0;
      }
      let sx = 0, sy = 0;
      if (this._shakeAmp > 0.02) {
        const t = this._t;
        sx = (Math.sin(t * 71.3) + 0.6 * Math.sin(t * 113.9 + 1.3)) * this._shakeAmp / this._zoom;
        sy = (Math.sin(t * 83.1 + 0.7) + 0.6 * Math.sin(t * 127.7 + 2.1)) * this._shakeAmp / this._zoom;
      }

      this.zoom = this._zoom;
      this.rotation = this._rot;
      this.x = car.x + this._offX + sx;
      this.y = car.y + this._offY + sy;
    }
  }

  TDR.Camera = Camera;
})();
