(function () {
  'use strict';
  const TDR = (window.TDR = window.TDR || {});

  TDR.CONFIG = {
    physicsHz: 240,
    maxFrameDt: 0.1, // s, évite la spirale de la mort après un onglet en arrière-plan
    g: 9.81,
    airDensity: 1.225,
  };

  TDR.util = {
    clamp: (v, a, b) => (v < a ? a : v > b ? b : v),
    lerp: (a, b, t) => a + (b - a) * t,
    sign: (v) => (v > 0 ? 1 : v < 0 ? -1 : 0),
    wrapAngle: (a) => {
      while (a > Math.PI) a -= 2 * Math.PI;
      while (a < -Math.PI) a += 2 * Math.PI;
      return a;
    },
    // monde -> repère voiture (avant, droite)
    toLocal: (vx, vy, h) => {
      const c = Math.cos(h), s = Math.sin(h);
      return { f: vx * c + vy * s, r: -vx * s + vy * c };
    },
    // repère voiture -> monde
    toWorld: (f, r, h) => {
      const c = Math.cos(h), s = Math.sin(h);
      return { x: f * c - r * s, y: f * s + r * c };
    },
    msToKmh: (v) => v * 3.6,
    formatTime: (t) => {
      if (t == null || !isFinite(t)) return '--:--.---';
      const m = Math.floor(t / 60);
      const s = t - m * 60;
      return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3);
    },
  };
})();
