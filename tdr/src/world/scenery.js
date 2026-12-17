(function () {
  'use strict';
  // Agent MONDE — décor des circuits (PUREMENT VISUEL). Chargé avant renderer.js.
  //
  // Construit une fois par circuit, de façon déterministe, à partir de la géométrie de la piste :
  //  - sol hors piste : couleur basse fréquence par thème (GROUND), échantillonnée par le shader des tuiles ;
  //  - objets : arbres, champs, rivière, tribunes + spectateurs, stands, ville, port, dunes, oasis...
  // Le rendu dessine ces objets dans les tuiles SOUS un masque de la zone de piste (asphalte, vibreurs,
  // dégagements, murs) : le décor ne recouvre jamais la piste et ne change rien à surfaceAt
  // (contrat §2 inchangé). Ombres portées : un seul soleil (haut-gauche) pour tout le monde.
  const TDR = window.TDR;
  const SUNX = 0.36, SUNY = 0.48;   // décalage d'ombre par mètre de hauteur
  const TAU = Math.PI * 2;
  const R4 = 4;                      // résolution de la carte de dégagement (m) = cellule de la grille piste
  const OC = 2;                      // résolution de la grille d'occupation (m)

  function hash2(x, y) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function vnoise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    let fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }
  const fbm = (x, y) => vnoise(x, y) * 0.62 + vnoise(x * 2.03 + 17.1, y * 2.03 + 3.7) * 0.38;
  function mulberry(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pick = (A, u) => A[Math.min(A.length - 1, Math.floor(u * A.length))];

  // ---------------------------------------------------------------- sol hors piste (couleur basse fréquence)
  // Échantillonné tous les 2 m par le shader des tuiles puis interpolé : variations de teinte qui
  // cassent l'uniformité (herbe, sable, ville). Toujours désaturé et moins contrasté que la piste.
  const GROUND = {
    vallee(x, y, o) {
      const n = fbm(x / 150, y / 150) - 0.5, m = vnoise(x / 34 + 50, y / 34 - 20) - 0.5;
      let r = 54 + n * 18 + m * 7, g = 84 + n * 20 + m * 10, b = 46 + n * 8 + m * 4;
      if (n > 0.1) { const f = Math.min(1, (n - 0.1) * 3) * 0.45; r += (98 - r) * f; g += (102 - g) * f; b += (62 - b) * f; }
      o[0] = r; o[1] = g; o[2] = b;
    },
    port(x, y, o) {
      const n = fbm(x / 90, y / 90) - 0.5, m = vnoise(x / 13, y / 13) - 0.5;
      const v = 66 + n * 10 + m * 4;
      o[0] = v; o[1] = v + 1; o[2] = v + 5;
    },
    dunes(x, y, o) {
      // champ de dunes : profils dissymétriques (pente douce au vent, face abrupte à l'ombre, crête nette)
      const w = vnoise(x / 230, y / 230) * 5 + vnoise(x / 80 + 7, y / 80) * 1.2;
      // profil continu (la crête est une rampe de ~6 m : pas d'escalier à l'échantillonnage de 2 m)
      let p = (x * 0.8 + y * 0.6) / 78 + w; p -= Math.floor(p);
      let sh = p < 0.7 ? -0.04 + 0.11 * (p / 0.7) : p < 0.78 ? 0.07 - 0.22 * ((p - 0.7) / 0.08) : -0.15 + 0.11 * ((p - 0.78) / 0.22);
      let p2 = (-x * 0.35 + y * 0.94) / 33 + w * 0.7; p2 -= Math.floor(p2);
      sh += p2 < 0.7 ? 0.035 * p2 / 0.7 : p2 < 0.82 ? 0.035 - 0.075 * ((p2 - 0.7) / 0.12) : -0.04 + 0.04 * ((p2 - 0.82) / 0.18);
      const n = fbm(x / 260, y / 260) - 0.5;
      const k = 1 + sh + n * 0.1;
      o[0] = 212 * k; o[1] = 182 * k; o[2] = (132 - n * 18) * k;
    },
    feerie(x, y, o) {
      const n = fbm(x / 120, y / 120) - 0.5, m = vnoise(x / 30 + 9, y / 30) - 0.5;
      let r = 44 + n * 12 + m * 6, g = 80 + n * 16 + m * 8, b = 102 + n * 10 + m * 6;
      if (n > 0.08) { const f = Math.min(1, (n - 0.08) * 3) * 0.55; r += (88 - r) * f; g += (68 - g) * f; b += (118 - b) * f; } // plaques prune
      if (m < -0.3) { const f = Math.min(1, (-0.3 - m) * 4) * 0.4; r += (60 - r) * f; g += (104 - g) * f; b += (96 - b) * f; } // menthe sombre
      o[0] = r; o[1] = g; o[2] = b;
    },
  };

  // ---------------------------------------------------------------- aides géométriques
  function rectPts(cx, cy, w, l, a) { // w le long de a, l en travers
    const c = Math.cos(a), s = Math.sin(a), hw = w / 2, hl = l / 2;
    return [cx - c * hw + s * hl, cy - s * hw - c * hl, cx + c * hw + s * hl, cy + s * hw - c * hl,
      cx + c * hw - s * hl, cy + s * hw + c * hl, cx - c * hw - s * hl, cy - s * hw + c * hl];
  }
  function hull(P) { // enveloppe convexe (monotone chain) d'un tableau plat
    const pts = [];
    for (let k = 0; k < P.length; k += 2) pts.push([P[k], P[k + 1]]);
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let k = pts.length - 1; k >= 0; k--) { const p = pts[k]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    const H = lo.slice(0, -1).concat(up.slice(0, -1)), out = [];
    for (const p of H) out.push(p[0], p[1]);
    return out;
  }
  function shadowHull(P, h) {
    const Q = P.slice(), dx = h * SUNX, dy = h * SUNY;
    for (let k = 0; k < P.length; k += 2) Q.push(P[k] + dx, P[k + 1] + dy);
    return hull(Q);
  }
  // sous-chemin d'un polygone plat, toujours orienté dans le même sens (union des ombres en nonzero)
  function pathPoly(c, P, dx, dy) {
    dx = dx || 0; dy = dy || 0;
    const n = P.length >> 1;
    let a = 0;
    for (let k = 0; k < n; k++) { const i = 2 * k, j = 2 * ((k + 1) % n); a += P[i] * P[j + 1] - P[j] * P[i + 1]; }
    if (a >= 0) { c.moveTo(P[0] + dx, P[1] + dy); for (let k = 1; k < n; k++) c.lineTo(P[2 * k] + dx, P[2 * k + 1] + dy); }
    else { c.moveTo(P[2 * n - 2] + dx, P[2 * n - 1] + dy); for (let k = n - 2; k >= 0; k--) c.lineTo(P[2 * k] + dx, P[2 * k + 1] + dy); }
    c.closePath();
  }
  function addCircle(c, x, y, r) { c.moveTo(x + r, y); c.arc(x, y, r, 0, TAU); }
  function polyline(c, P) { c.moveTo(P[0], P[1]); for (let k = 2; k < P.length; k += 2) c.lineTo(P[k], P[k + 1]); }
  // bande le long d'échantillons [x, y, nx, ny]* entre les décalages a et b
  function bandPoly(P, a, b) {
    const n = P.length >> 2, out = [];
    for (let k = 0; k < n; k++) out.push(P[4 * k] + P[4 * k + 2] * a, P[4 * k + 1] + P[4 * k + 3] * a);
    for (let k = n - 1; k >= 0; k--) out.push(P[4 * k] + P[4 * k + 2] * b, P[4 * k + 1] + P[4 * k + 3] * b);
    return out;
  }
  function offsetLine(P, a) {
    const n = P.length >> 2, out = [];
    for (let k = 0; k < n; k++) out.push(P[4 * k] + P[4 * k + 2] * a, P[4 * k + 1] + P[4 * k + 3] * a);
    return out;
  }
  function blobPts(cx, cy, R, seed, n, amp) {
    const out = [];
    for (let k = 0; k < n; k++) {
      const a = k / n * TAU, rr = R * (1 - amp / 2 + amp * vnoise(Math.cos(a) * 1.6 + seed, Math.sin(a) * 1.6 + seed * 0.7));
      out.push(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    return out;
  }

  // ---------------------------------------------------------------- palettes (désaturées)
  const CROWD = ['#c2574f', '#d1b552', '#4f78b5', '#e2ddd3', '#4f8f63', '#c98242', '#83669f', '#2c2c30', '#d88aa0'];
  const TEAMS = ['#b0473f', '#3e6aa8', '#c9a145', '#4a8a66', '#76589f', '#bb6d3b', '#58636f', '#2f8693', '#a44b76', '#87873d'];
  const CARS = ['#b9bcc0', '#5c6068', '#e8e6e0', '#8a3a36', '#33507a', '#2c2e33', '#6d7a5a', '#a08a62'];
  const ADS = [['VOLTARIX', '#c7372f', '#ffffff'], ['BRISOL', '#1f4f8f', '#ffd84a'], ['MARENZA', '#202326', '#e8e8e8'],
    ['PIXOR', '#e0b43a', '#1d1d1d'], ['TURBOLA', '#2d7a4a', '#ffffff'], ['CORVANE', '#f0f0f0', '#b0302a'],
    ['SOLENZA', '#e07a2a', '#ffffff'], ['NIMBRA', '#5a3f8f', '#ffffff'], ['GRIPTO', '#ffffff', '#1f4f8f'], ['ZEPHYRO', '#1b8a9a', '#ffffff']];

  // ---------------------------------------------------------------- décor goofy (thème féerie)
  // Dessiné en mètres dans le repère local de l'objet. Ombre portée : (SLX, SLY) = soleil commun
  // ramené dans le repère tourné de l'objet (mis à jour avant chaque objet).
  let SLX = 0.18, SLY = 0.24;
  function circle(c, x, y, r) { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }
  function sleepyFace(c, x, y, s, ink) {
    c.strokeStyle = ink; c.lineWidth = 0.09 * s; c.lineCap = 'round';
    c.beginPath(); c.arc(x - 0.32 * s, y - 0.08 * s, 0.16 * s, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
    c.beginPath(); c.arc(x + 0.32 * s, y - 0.08 * s, 0.16 * s, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
    c.fillStyle = ink; circle(c, x, y + 0.3 * s, 0.09 * s);
    c.fillStyle = 'rgba(255,120,150,0.55)'; circle(c, x - 0.55 * s, y + 0.15 * s, 0.12 * s); circle(c, x + 0.55 * s, y + 0.15 * s, 0.12 * s);
  }
  function snore(c, x, y, s) {
    c.fillStyle = '#ffffff'; c.strokeStyle = '#3a1d6e'; c.lineWidth = 0.12 * s; c.textAlign = 'center'; c.textBaseline = 'middle';
    [[0, 0, 0.9], [0.55, -0.6, 0.7], [1.0, -1.1, 0.5]].forEach(([dx, dy, f]) => {
      c.font = '900 ' + (f * s).toFixed(2) + 'px "Comic Sans MS", "Segoe UI", sans-serif';
      c.strokeText('Z', x + dx * s, y + dy * s); c.fillText('Z', x + dx * s, y + dy * s);
    });
  }
  function fshadow(c, r) { c.fillStyle = 'rgba(10,20,40,0.30)'; c.beginPath(); c.ellipse(SLX * r, SLY * r, r, r * 0.92, 0, 0, TAU); c.fill(); }
  const CAPS = ['#ff5a7a', '#b06cff', '#ff8a3d', '#3fb6ff'];
  const FZ = {
    mushroom(c, r, h) {
      fshadow(c, r);
      c.fillStyle = CAPS[Math.floor(h * 4)]; circle(c, 0, 0, r);
      c.fillStyle = 'rgba(255,255,255,0.22)'; circle(c, -r * 0.25, -r * 0.3, r * 0.55);
      c.fillStyle = '#fff6ea';
      for (let k = 0; k < 6; k++) { const a = k * 1.05 + h * 6; circle(c, Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6, r * (0.12 + 0.06 * ((k * 7 + Math.floor(h * 10)) % 3))); }
      circle(c, 0, 0, r * 0.16);
      c.strokeStyle = 'rgba(60,20,60,0.35)'; c.lineWidth = r * 0.06; c.beginPath(); c.arc(0, 0, r * 0.97, 0, TAU); c.stroke();
    },
    lollipop(c, r, h) {
      c.fillStyle = 'rgba(10,20,40,0.28)'; c.save(); c.translate(SLX * r, SLY * r); c.fillRect(r * 0.5, -r * 0.12, r * 1.8, r * 0.24); c.restore();
      c.fillStyle = '#fffaf0'; c.fillRect(r * 0.5, -r * 0.1, r * 1.8, r * 0.2);
      fshadow(c, r);
      c.fillStyle = h < 0.5 ? '#ff6fae' : '#7fd6ff'; circle(c, 0, 0, r);
      c.strokeStyle = '#ffffff'; c.lineWidth = r * 0.16; c.beginPath();
      for (let a = 0; a < Math.PI * 6; a += 0.2) { const rr2 = r * 0.9 * a / (Math.PI * 6); const x = Math.cos(a) * rr2, y = Math.sin(a) * rr2; if (a === 0) c.moveTo(x, y); else c.lineTo(x, y); }
      c.stroke();
    },
    cloud(c, r, h) {
      const pts = [[0, 0, 0.62], [-0.55, 0.12, 0.45], [0.55, 0.1, 0.48], [-0.2, -0.38, 0.42], [0.28, -0.32, 0.4], [0.1, 0.38, 0.4]];
      c.fillStyle = 'rgba(10,20,40,0.25)'; pts.forEach(([x, y, s]) => circle(c, x * r + SLX * r * 0.8, y * r + SLY * r * 0.8, s * r));
      c.fillStyle = h < 0.5 ? '#ffe3f0' : '#f4f0ff'; pts.forEach(([x, y, s]) => circle(c, x * r, y * r, s * r));
      c.fillStyle = '#ffffff'; pts.forEach(([x, y, s]) => circle(c, x * r - s * r * 0.2, y * r - s * r * 0.25, s * r * 0.55));
      if (h > 0.6) sleepyFace(c, 0, 0.05 * r, r * 0.55, '#5a3a7a');
    },
    star(c, r, h) {
      const path = (sx, sy, rr) => { c.beginPath(); for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5 + h; const q = k & 1 ? rr * 0.48 : rr; c.lineTo(sx + Math.cos(a) * q, sy + Math.sin(a) * q); } c.closePath(); };
      c.fillStyle = 'rgba(10,20,40,0.28)'; path(SLX * r, SLY * r, r); c.fill();
      c.fillStyle = '#ffd84a'; path(0, 0, r); c.fill();
      c.strokeStyle = '#e0a020'; c.lineWidth = r * 0.07; c.stroke();
      c.fillStyle = '#3a2a10'; circle(c, -r * 0.18, -r * 0.08, r * 0.08); circle(c, r * 0.18, -r * 0.08, r * 0.08);
      c.strokeStyle = '#3a2a10'; c.lineWidth = r * 0.06; c.beginPath(); c.arc(0, r * 0.05, r * 0.18, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
    },
    castle(c, r, h) {
      const k = r * 0.62;
      c.fillStyle = 'rgba(10,20,40,0.3)';
      c.beginPath(); c.rect(-k, -k, 2 * k, 2 * k); c.rect(-k + SLX * r * 1.6, -k + SLY * r * 1.6, 2 * k, 2 * k); c.fill();
      c.fillStyle = h < 0.5 ? '#f6d9ff' : '#ffe6c9'; c.fillRect(-k, -k, 2 * k, 2 * k);
      c.fillStyle = 'rgba(120,80,160,0.25)';
      for (let x = -k; x < k; x += k / 3) { c.fillRect(x, -k, k / 6, k * 0.12); c.fillRect(x, k - k * 0.12, k / 6, k * 0.12); }
      c.fillStyle = '#c58cff'; c.fillRect(-k * 0.45, -k * 0.45, k * 0.9, k * 0.9);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => {
        c.fillStyle = '#ffffff'; circle(c, sx * k, sy * k, r * 0.34);
        c.fillStyle = h < 0.5 ? '#ff6fae' : '#7f8cff'; circle(c, sx * k, sy * k, r * 0.26);
        c.fillStyle = '#ffffff'; circle(c, sx * k - r * 0.06, sy * k - r * 0.06, r * 0.06);
      });
      c.strokeStyle = '#7a4a2a'; c.lineWidth = r * 0.05; c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -k * 1.4); c.stroke();
      c.fillStyle = '#ffd84a'; c.beginPath(); c.moveTo(0, -k * 1.4); c.lineTo(k * 0.6, -k * 1.25); c.lineTo(0, -k * 1.1); c.fill();
    },
    tree(c, r, h) {
      fshadow(c, r);
      c.fillStyle = h < 0.5 ? '#5fbf8f' : '#8f7fd6';
      for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; circle(c, Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62, r * 0.42); }
      circle(c, 0, 0, r * 0.7);
      c.fillStyle = 'rgba(255,255,255,0.18)'; circle(c, -r * 0.3, -r * 0.3, r * 0.35);
      sleepyFace(c, 0, 0, r * 0.6, '#1e2a3a');
      snore(c, r * 0.75, -r * 0.75, r * 0.45);
    },
    giantMushroom(c, r) {
      fshadow(c, r);
      c.fillStyle = '#ff4f6d'; circle(c, 0, 0, r);
      c.fillStyle = 'rgba(255,255,255,0.2)'; circle(c, -r * 0.28, -r * 0.3, r * 0.5);
      c.fillStyle = '#fff6ea';
      for (let k = 0; k < 7; k++) { const a = k * 0.9 + 0.4; circle(c, Math.cos(a) * r * 0.68, Math.sin(a) * r * 0.68, r * (0.1 + 0.05 * (k % 3))); }
      c.strokeStyle = 'rgba(80,10,40,0.45)'; c.lineWidth = r * 0.04; c.beginPath(); c.arc(0, 0, r * 0.98, 0, TAU); c.stroke();
      sleepyFace(c, 0, 0.05 * r, r * 0.42, '#3a0f22');
      snore(c, r * 0.35, -r * 0.45, r * 0.3);
    },
  };

  // ---------------------------------------------------------------- dessin des objets (repère monde, mètres)
  // z < 3 : sol (dessiné d'abord) ; z >= 3 : objets (toutes les ombres d'abord, en un seul remplissage).
  const DRAW = {}, SHADOW = {};

  DRAW.area = (c, it) => {
    c.beginPath(); pathPoly(c, it.pts); c.fillStyle = it.fill; c.fill();
    if (it.stroke) { c.lineWidth = it.lw || 0.5; c.strokeStyle = it.stroke; c.stroke(); }
  };
  DRAW.field = (c, it) => {
    c.beginPath(); pathPoly(c, it.pts); c.fillStyle = it.fill; c.fill();
    if (!it.line) return;
    c.save(); c.clip();
    const ca = Math.cos(it.ang), sa = Math.sin(it.ang), R = it.R;
    c.beginPath();
    for (let d = -R; d <= R; d += it.step) {
      const x = it.cx - sa * d, y = it.cy + ca * d;
      c.moveTo(x - ca * R, y - sa * R); c.lineTo(x + ca * R, y + sa * R);
    }
    c.lineWidth = it.step * 0.38; c.strokeStyle = it.line; c.stroke();
    c.restore();
  };
  DRAW.water = (c, it) => {
    c.beginPath(); pathPoly(c, it.pts); c.fillStyle = it.fill; c.fill();
    if (it.shore) { c.lineWidth = it.slw || 1.2; c.strokeStyle = it.shore; c.stroke(); }
    if (it.gl) {
      c.beginPath();
      const G = it.gl;
      for (let k = 0; k < G.length; k += 3) { c.moveTo(G[k], G[k + 1]); c.lineTo(G[k] + G[k + 2], G[k + 1]); }
      c.lineWidth = 0.35; c.strokeStyle = it.glc || 'rgba(255,255,255,0.16)'; c.stroke();
    }
  };
  DRAW.line = (c, it) => {
    c.lineJoin = 'round'; c.lineCap = it.cap || 'round';
    for (const s of it.S) {
      c.beginPath(); polyline(c, it.pts);
      c.lineWidth = s[0]; c.strokeStyle = s[1];
      if (s[2]) c.setLineDash(s[2]);
      c.stroke();
      if (s[2]) c.setLineDash([]);
    }
  };
  DRAW.dots = (c, it) => {
    c.beginPath(); const D = it.D;
    for (let k = 0; k < D.length; k += 3) addCircle(c, D[k], D[k + 1], D[k + 2]);
    c.fillStyle = it.fill; c.fill();
  };

  // arbres (bosquets, forêts, haies) : regroupés, un remplissage par teinte
  SHADOW.grove = (c, it) => { const T = it.T; for (let k = 0; k < T.length; k += 5) addCircle(c, T[k] + T[k + 3] * SUNX, T[k + 1] + T[k + 3] * SUNY, T[k + 2] * 0.92); };
  DRAW.grove = (c, it) => {
    const T = it.T, PAL = it.pal;
    for (let p = 0; p < PAL.length; p++) {
      c.beginPath(); let any = false;
      for (let k = 0; k < T.length; k += 5) if (T[k + 4] === p) { addCircle(c, T[k], T[k + 1], T[k + 2]); any = true; }
      if (any) { c.fillStyle = PAL[p]; c.fill(); }
    }
    c.beginPath(); for (let k = 0; k < T.length; k += 5) addCircle(c, T[k] + T[k + 2] * 0.22, T[k + 1] + T[k + 2] * 0.26, T[k + 2] * 0.6);
    c.fillStyle = 'rgba(0,0,0,0.13)'; c.fill();
    c.beginPath(); for (let k = 0; k < T.length; k += 5) addCircle(c, T[k] - T[k + 2] * 0.3, T[k + 1] - T[k + 2] * 0.34, T[k + 2] * 0.42);
    c.fillStyle = it.hl || 'rgba(255,255,230,0.10)'; c.fill();
  };
  // palmiers : palmes rayonnantes
  SHADOW.palms = (c, it) => { const T = it.T; for (let k = 0; k < T.length; k += 4) addCircle(c, T[k] + T[k + 3] * SUNX, T[k + 1] + T[k + 3] * SUNY, T[k + 2] * 0.7); };
  DRAW.palms = (c, it) => {
    const T = it.T;
    c.beginPath();
    for (let k = 0; k < T.length; k += 4) {
      const x = T[k], y = T[k + 1], r = T[k + 2], a0 = (x * 0.37 + y * 0.11) % TAU;
      for (let m = 0; m < 7; m++) {
        const a = a0 + m * TAU / 7, cx = x + Math.cos(a) * r * 0.5, cy = y + Math.sin(a) * r * 0.5;
        c.moveTo(cx + Math.cos(a) * r * 0.52, cy + Math.sin(a) * r * 0.52);
        c.ellipse(cx, cy, r * 0.52, r * 0.17, a, 0, TAU);
      }
    }
    c.fillStyle = it.fill || '#5d7a43'; c.fill();
    c.beginPath();
    for (let k = 0; k < T.length; k += 4) {
      const x = T[k], y = T[k + 1], r = T[k + 2], a0 = (x * 0.37 + y * 0.11) % TAU;
      for (let m = 0; m < 7; m++) { const a = a0 + m * TAU / 7; c.moveTo(x, y); c.lineTo(x + Math.cos(a) * r * 0.95, y + Math.sin(a) * r * 0.95); }
    }
    c.lineWidth = 0.12; c.strokeStyle = 'rgba(220,230,170,0.45)'; c.stroke();
    c.beginPath(); for (let k = 0; k < T.length; k += 4) addCircle(c, T[k], T[k + 1], T[k + 2] * 0.14);
    c.fillStyle = '#7a6040'; c.fill();
  };
  // cactus (saguaro vu de dessus) : ombre allongée (objet haut et fin)
  SHADOW.cacti = (c, it) => {
    const T = it.T;
    for (let k = 0; k < T.length; k += 4) for (let f = 0.25; f <= 1.001; f += 0.25) addCircle(c, T[k] + T[k + 3] * SUNX * f, T[k + 1] + T[k + 3] * SUNY * f, T[k + 2] * 0.42);
  };
  DRAW.cacti = (c, it) => {
    const T = it.T;
    c.beginPath();
    for (let k = 0; k < T.length; k += 4) {
      const x = T[k], y = T[k + 1], r = T[k + 2], s = hash2(x * 10, y * 10);
      addCircle(c, x, y, r * 0.5);
      if (s < 0.75) { addCircle(c, x + r, y + r * 0.1, r * 0.3); addCircle(c, x + r * 0.55, y + r * 0.05, r * 0.25); }
      if (s > 0.3) { addCircle(c, x - r * 0.9, y - r * 0.2, r * 0.3); addCircle(c, x - r * 0.5, y - r * 0.1, r * 0.25); }
    }
    c.fillStyle = '#5f7f4c'; c.fill();
    c.beginPath(); for (let k = 0; k < T.length; k += 4) addCircle(c, T[k] - T[k + 2] * 0.15, T[k + 1] - T[k + 2] * 0.15, T[k + 2] * 0.22);
    c.fillStyle = 'rgba(230,240,190,0.35)'; c.fill();
  };
  // rochers : polygones irréguliers, facette éclairée
  SHADOW.rocks = (c, it) => { const R = it.R; for (let k = 0; k < R.length; k++) pathPoly(c, R[k].p, R[k].h * SUNX, R[k].h * SUNY); };
  DRAW.rocks = (c, it) => {
    const R = it.R;
    c.beginPath(); for (let k = 0; k < R.length; k++) pathPoly(c, R[k].p); c.fillStyle = it.fill || '#8f7a64'; c.fill();
    c.beginPath(); for (let k = 0; k < R.length; k++) pathPoly(c, R[k].f); c.fillStyle = it.lit || 'rgba(255,240,210,0.22)'; c.fill();
  };
  // tentes de camping (carrés à deux pans)
  SHADOW.camp = (c, it) => { const Q = it.Q; for (let k = 0; k < Q.length; k++) pathPoly(c, Q[k].p, 1.3 * SUNX, 1.3 * SUNY); };
  DRAW.camp = (c, it) => {
    const Q = it.Q, PAL = it.pal;
    for (let p = 0; p < PAL.length; p++) {
      c.beginPath(); let any = false;
      for (let k = 0; k < Q.length; k++) if (Q[k].c === p) { pathPoly(c, Q[k].p); any = true; }
      if (any) { c.fillStyle = PAL[p]; c.fill(); }
    }
    c.beginPath(); for (let k = 0; k < Q.length; k++) pathPoly(c, Q[k].h); c.fillStyle = 'rgba(0,0,0,0.2)'; c.fill();
  };
  // parkings : bitume, marquages, voitures (quads précalculés, regroupés par couleur)
  SHADOW.lot = (c, it) => { const Q = it.cars; for (let k = 0; k < Q.length; k += 9) { c.moveTo(Q[k] + 0.5, Q[k + 1] + 0.65); for (let m = 2; m < 8; m += 2) c.lineTo(Q[k + m] + 0.5, Q[k + m + 1] + 0.65); c.closePath(); } };
  DRAW.lot = (c, it) => {
    c.beginPath(); pathPoly(c, it.pts); c.fillStyle = it.fill; c.fill();
    c.lineWidth = 0.6; c.strokeStyle = 'rgba(0,0,0,0.18)'; c.stroke();
    c.beginPath(); const S = it.lines; for (let k = 0; k < S.length; k += 4) { c.moveTo(S[k], S[k + 1]); c.lineTo(S[k + 2], S[k + 3]); }
    c.lineWidth = 0.12; c.strokeStyle = 'rgba(235,235,225,0.45)'; c.stroke();
  };
  DRAW.lotCars = (c, it) => {
    const Q = it.cars;
    for (let p = 0; p < CARS.length; p++) {
      c.beginPath(); let any = false;
      for (let k = 0; k < Q.length; k += 9) if (Q[k + 8] === p) { any = true; c.moveTo(Q[k], Q[k + 1]); for (let m = 2; m < 8; m += 2) c.lineTo(Q[k + m], Q[k + m + 1]); c.closePath(); }
      if (any) { c.fillStyle = CARS[p]; c.fill(); }
    }
    c.beginPath(); const W = it.wind; for (let k = 0; k < W.length; k += 4) { c.moveTo(W[k], W[k + 1]); c.lineTo(W[k + 2], W[k + 3]); }
    c.lineWidth = 0.55; c.strokeStyle = 'rgba(20,28,40,0.55)'; c.stroke();
  };
  SHADOW.lotCars = SHADOW.lot;

  // bâtiments (rectangles orientés) : toits plats + climatiseurs, terrasses, piscines, toits à deux pans...
  SHADOW.bldg = (c, it) => pathPoly(c, it.sh);
  DRAW.bldg = (c, it) => {
    c.beginPath(); pathPoly(c, it.pts); c.fillStyle = it.roof; c.fill();
    const s = it.seed, w = it.w, l = it.l;
    c.save(); c.translate(it.cx, it.cy); c.rotate(it.a);
    if (it.style === 'gable') {
      c.fillStyle = 'rgba(0,0,0,0.16)'; c.fillRect(-w / 2, 0, w, l / 2);
      c.fillStyle = 'rgba(255,255,255,0.07)'; c.fillRect(-w / 2, -l / 2, w, l / 2);
      c.strokeStyle = 'rgba(40,20,10,0.35)'; c.lineWidth = 0.3; c.beginPath(); c.moveTo(-w / 2, 0); c.lineTo(w / 2, 0); c.stroke();
      if (it.tiles) { c.strokeStyle = 'rgba(0,0,0,0.08)'; c.lineWidth = 0.12; c.beginPath(); for (let x = -w / 2 + 0.8; x < w / 2; x += 0.8) { c.moveTo(x, -l / 2); c.lineTo(x, l / 2); } c.stroke(); }
    } else if (it.style === 'hangar') {
      c.strokeStyle = 'rgba(0,0,0,0.12)'; c.lineWidth = 0.18; c.beginPath();
      for (let x = -w / 2 + 1.2; x < w / 2; x += 1.2) { c.moveTo(x, -l / 2); c.lineTo(x, l / 2); }
      c.stroke();
    } else {
      // acrotère
      c.strokeStyle = it.edge || 'rgba(255,255,255,0.18)'; c.lineWidth = 0.5; c.strokeRect(-w / 2 + 0.35, -l / 2 + 0.35, w - 0.7, l - 0.7);
      let k = 0;
      if (it.style === 'pool' && w > 12 && l > 9) {
        const pw = Math.min(w * 0.5, 12), pl = Math.min(l * 0.4, 5.5), px = -w / 2 + 2, py = -l / 2 + 2;
        c.fillStyle = '#b8a888'; c.fillRect(px - 1, py - 1, pw + 2, pl + 2);
        c.fillStyle = '#5fb3c8'; c.fillRect(px, py, pw, pl);
        c.fillStyle = 'rgba(255,255,255,0.25)'; c.fillRect(px + 0.4, py + 0.4, pw * 0.5, 0.35);
        c.fillStyle = '#e8e4da'; for (let m = 0; m < 3; m++) c.fillRect(px + 1 + m * 2.2, py + pl + 1.6, 1.0, 1.9);
        k = 1;
      }
      if (it.style === 'terrace' && w > 10 && l > 8) {
        const tw = w * 0.45, tl = l * 0.45, tx = w / 2 - tw - 1.5, ty = l / 2 - tl - 1.5;
        c.fillStyle = '#9a8062'; c.fillRect(tx, ty, tw, tl);
        c.strokeStyle = 'rgba(0,0,0,0.12)'; c.lineWidth = 0.1; c.beginPath(); for (let x = tx + 0.5; x < tx + tw; x += 0.5) { c.moveTo(x, ty); c.lineTo(x, ty + tl); } c.stroke();
        c.fillStyle = '#5e7f48'; for (let m = 0; m < 4; m++) circle(c, tx + 0.9 + (m * 2.7) % (tw - 1.5), ty + 0.9 + (m & 1) * (tl - 1.8), 0.8);
        c.fillStyle = '#e4ddd0'; c.fillRect(tx + tw * 0.4, ty + tl * 0.35, 1.6, 1.6);
      }
      // climatiseurs / édicules
      const n = 1 + Math.floor(s * 5) - k;
      for (let m = 0; m < n; m++) {
        const u = hash2(s * 1e4 + m, 3), v = hash2(s * 1e4 + m, 7);
        const ax = -w / 2 + 1.5 + u * (w - 4.5), ay = -l / 2 + 1.5 + v * (l - 4.5);
        if (k && ax < -w / 2 + 14 && ay < -l / 2 + 8) continue;
        c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(ax + 0.5, ay + 0.6, 2.0, 2.0);
        c.fillStyle = '#c9c9c4'; c.fillRect(ax, ay, 2.0, 2.0);
        c.fillStyle = '#7d7f80'; circle(c, ax + 1.0, ay + 1.0, 0.65);
      }
      if (it.solar) {
        c.fillStyle = '#34445a';
        for (let m = 0; m < 3; m++) c.fillRect(-w / 2 + 2 + m * 2.4, l / 2 - 5, 2.0, 3.2);
      }
    }
    c.restore();
  };
  // tours (contrôle, silos, phares) : ombre = colonne
  SHADOW.tower = (c, it) => { for (let f = 0; f <= 1.001; f += 0.2) addCircle(c, it.x + it.h * SUNX * f, it.y + it.h * SUNY * f, it.r * (f > 0.99 ? 1 : 0.62)); };
  DRAW.tower = (c, it) => {
    c.fillStyle = it.c0 || '#3a4652'; circle(c, it.x, it.y, it.r);
    c.fillStyle = it.c1 || '#d9dbdc'; circle(c, it.x, it.y, it.r * 0.78);
    c.strokeStyle = 'rgba(0,0,0,0.18)'; c.lineWidth = 0.2; c.beginPath(); c.arc(it.x, it.y, it.r * 0.5, 0, TAU); c.stroke();
    c.fillStyle = it.c2 || '#c24a3a'; circle(c, it.x, it.y, it.r * 0.16);
  };
  // grues TV : bras orienté vers la piste
  SHADOW.crane = (c, it) => pathPoly(c, it.arm, it.h * SUNX, it.h * SUNY);
  DRAW.crane = (c, it) => {
    c.fillStyle = '#4a4d52'; c.beginPath(); pathPoly(c, it.base); c.fill();
    c.fillStyle = '#d8b13a'; c.beginPath(); pathPoly(c, it.arm); c.fill();
    c.fillStyle = '#222'; circle(c, it.cx, it.cy, 0.7);
  };
  // panneaux publicitaires (noms inventés)
  SHADOW.board = (c, it) => pathPoly(c, it.pts, 2.4 * SUNX, 2.4 * SUNY);
  DRAW.board = (c, it) => {
    c.save(); c.translate(it.x, it.y); c.rotate(it.a);
    c.fillStyle = it.bg; c.fillRect(-it.w / 2, -it.d / 2, it.w, it.d);
    c.fillStyle = it.fg; c.font = '900 ' + (it.d * 0.72).toFixed(2) + 'px Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(it.txt, 0, it.d * 0.04, it.w * 0.9);
    c.restore();
  };
  // tribunes : gradins + spectateurs (points colorés) + toit (ombre portée)
  SHADOW.stand = (c, it) => { pathPoly(c, it.roofP, it.h * SUNX, it.h * SUNY); pathPoly(c, it.base, 2.2 * SUNX, 2.2 * SUNY); };
  DRAW.stand = (c, it) => {
    c.beginPath(); pathPoly(c, it.base); c.fillStyle = it.seat; c.fill();
    c.beginPath();
    for (let r = 1.0; r < it.D; r += 1.0) polyline(c, offsetLine(it.P, r));
    c.lineWidth = 0.12; c.strokeStyle = 'rgba(0,0,0,0.2)'; c.stroke();
    const X = it.dots.xy, C = it.dots.c;
    for (let p = 0; p < it.crowd.length; p++) {
      c.beginPath(); let any = false;
      for (let k = 0; k < C.length; k++) if (C[k] === p) { c.rect(X[2 * k] - 0.27, X[2 * k + 1] - 0.27, 0.54, 0.54); any = true; }
      if (any) { c.fillStyle = it.crowd[p]; c.fill(); }
    }
    c.beginPath(); pathPoly(c, it.roofP); c.fillStyle = it.roof; c.fill();
    c.lineWidth = 0.25; c.strokeStyle = it.rib || 'rgba(0,0,0,0.16)';
    c.beginPath();
    const P = it.P, a = it.D * (1 - it.rf), b = it.D + 0.4;
    if (it.sail) { // voiles tendues (zigzag)
      for (let k = 0; k + 4 < P.length; k += 8) {
        c.moveTo(P[k] + P[k + 2] * a, P[k + 1] + P[k + 3] * a);
        c.lineTo(P[k + 4] + P[k + 6] * b, P[k + 5] + P[k + 7] * b);
        if (k + 8 < P.length) c.lineTo(P[k + 8] + P[k + 10] * a, P[k + 9] + P[k + 11] * a);
      }
    } else {
      for (let k = 0; k < P.length; k += 8) { c.moveTo(P[k] + P[k + 2] * a, P[k + 1] + P[k + 3] * a); c.lineTo(P[k] + P[k + 2] * b, P[k + 1] + P[k + 3] * b); }
    }
    c.stroke();
  };
  // voie des stands : bitume, lignes, emplacements colorés devant les garages
  DRAW.pitlane = (c, it) => {
    c.beginPath(); pathPoly(c, it.base); c.fillStyle = it.fill || '#5a5c61'; c.fill();
    c.lineWidth = 0.3; c.strokeStyle = 'rgba(240,240,240,0.7)';
    c.beginPath(); polyline(c, offsetLine(it.P, 0.4)); c.stroke();
    c.setLineDash([2, 2]); c.beginPath(); polyline(c, offsetLine(it.P, it.D * 0.42)); c.stroke(); c.setLineDash([]);
    const B = it.boxes;
    for (let k = 0; k < B.length; k++) { c.beginPath(); pathPoly(c, B[k].p); c.fillStyle = B[k].c; c.fill(); }
  };
  // bâtiment des stands : toit, modules de garages, portes aux couleurs des équipes
  SHADOW.pitbox = (c, it) => pathPoly(c, it.base, it.h * SUNX, it.h * SUNY);
  DRAW.pitbox = (c, it) => {
    c.beginPath(); pathPoly(c, it.base); c.fillStyle = it.roof || '#a9abad'; c.fill();
    const B = it.doors;
    for (let k = 0; k < B.length; k++) { c.beginPath(); pathPoly(c, B[k].p); c.fillStyle = B[k].c; c.fill(); }
    c.beginPath(); const M = it.mods; for (let k = 0; k < M.length; k += 4) { c.moveTo(M[k], M[k + 1]); c.lineTo(M[k + 2], M[k + 3]); }
    c.lineWidth = 0.25; c.strokeStyle = 'rgba(0,0,0,0.2)'; c.stroke();
    c.beginPath(); polyline(c, offsetLine(it.P, it.D * 0.62)); c.lineWidth = 0.9; c.strokeStyle = it.band || 'rgba(255,255,255,0.18)'; c.stroke();
  };
  // paddock : véhicules des équipes
  SHADOW.paddock = (c, it) => { const V = it.veh; for (let k = 0; k < V.length; k++) pathPoly(c, V[k].p, 2.4 * SUNX, 2.4 * SUNY); };
  DRAW.paddock = (c, it) => {
    c.beginPath(); pathPoly(c, it.base); c.fillStyle = it.fill || '#7c7d7a'; c.fill();
    const V = it.veh;
    for (let k = 0; k < V.length; k++) { c.beginPath(); pathPoly(c, V[k].p); c.fillStyle = V[k].c; c.fill(); if (V[k].cab) { c.beginPath(); pathPoly(c, V[k].cab); c.fillStyle = V[k].cc; c.fill(); } }
  };
  // grillage derrière les murs (circuit urbain)
  DRAW.fence = (c, it) => {
    c.beginPath(); polyline(c, it.pts); c.lineWidth = 0.14; c.strokeStyle = 'rgba(40,44,50,0.75)'; c.stroke();
    c.beginPath(); const P = it.pts; for (let k = 0; k < P.length; k += 4) addCircle(c, P[k], P[k + 1], 0.16); c.fillStyle = '#2a2d31'; c.fill();
  };
  // bateaux (vue de dessus) : coque pointue, pont, cabine ; voiliers avec bôme
  SHADOW.boat = (c, it) => { const ca = Math.cos(it.a), sa = Math.sin(it.a), d = it.L * 0.06 + 0.8; c.moveTo(it.x + d * SUNX + ca * it.L / 2, it.y + d * SUNY + sa * it.L / 2); c.ellipse(it.x + d * SUNX, it.y + d * SUNY, it.L / 2, it.W / 2, it.a, 0, TAU); };
  DRAW.boat = (c, it) => {
    const L = it.L, W = it.W;
    c.save(); c.translate(it.x, it.y); c.rotate(it.a);
    c.beginPath();
    c.moveTo(-L / 2, -W / 2 * 0.85); c.lineTo(L * 0.12, -W / 2);
    c.quadraticCurveTo(L * 0.44, -W / 2, L / 2, 0); c.quadraticCurveTo(L * 0.44, W / 2, L * 0.12, W / 2);
    c.lineTo(-L / 2, W / 2 * 0.85); c.closePath();
    c.fillStyle = it.hull || '#eeeeea'; c.fill();
    c.lineWidth = 0.18; c.strokeStyle = 'rgba(0,0,0,0.25)'; c.stroke();
    if (it.t === 1) { // voilier : pont teck, mât, bôme
      c.fillStyle = '#a48a66'; c.fillRect(-L * 0.42, -W * 0.3, L * 0.6, W * 0.6);
      c.fillStyle = '#f4f2ea'; c.fillRect(-L * 0.18, -W * 0.18, L * 0.22, W * 0.36);
      c.strokeStyle = '#3a3a3a'; c.lineWidth = 0.15; c.beginPath(); c.moveTo(L * 0.08, 0); c.lineTo(-L * 0.4, 0); c.stroke();
    } else { // vedette / yacht : cabines étagées, pare-brise
      c.fillStyle = it.deck || '#d8d6cf'; c.fillRect(-L * 0.38, -W * 0.32, L * 0.6, W * 0.64);
      c.fillStyle = '#f6f5f0'; c.fillRect(-L * 0.3, -W * 0.25, L * 0.4, W * 0.5);
      c.fillStyle = '#2c3a48'; c.fillRect(L * 0.08, -W * 0.25, L * 0.05, W * 0.5);
      if (it.t === 2) { c.fillStyle = '#5fb3c8'; c.fillRect(-L * 0.46, -W * 0.18, L * 0.08, W * 0.36); }
    }
    c.restore();
  };
  // chameaux (caravane, campement)
  SHADOW.camels = (c, it) => { const T = it.T; for (let k = 0; k < T.length; k += 3) { const x = T[k] + 1.6 * SUNX, y = T[k + 1] + 1.6 * SUNY; c.moveTo(x + Math.cos(T[k + 2]) * 1.4, y + Math.sin(T[k + 2]) * 1.4); c.ellipse(x, y, 1.4, 0.55, T[k + 2], 0, TAU); } };
  DRAW.camels = (c, it) => {
    const T = it.T;
    for (let k = 0; k < T.length; k += 3) {
      c.save(); c.translate(T[k], T[k + 1]); c.rotate(T[k + 2]);
      c.fillStyle = '#a8814f';
      c.beginPath(); c.ellipse(0, 0, 1.25, 0.48, 0, 0, TAU); c.fill();
      c.strokeStyle = '#a8814f'; c.lineWidth = 0.32; c.lineCap = 'round'; c.beginPath(); c.moveTo(1.0, 0); c.lineTo(1.75, 0); c.stroke();
      c.fillStyle = '#9a744a'; c.beginPath(); c.ellipse(1.95, 0, 0.36, 0.2, 0, 0, TAU); c.fill();
      c.fillStyle = '#bb9461'; circle(c, -0.15, 0, 0.36);
      if (it.load) { c.fillStyle = (k / 3) % 2 ? '#8a3a36' : '#3e6a8a'; c.fillRect(-0.7, -0.52, 0.9, 1.04); }
      c.restore();
    }
    if (it.people) { c.beginPath(); const P = it.people; for (let k = 0; k < P.length; k += 2) addCircle(c, P[k], P[k + 1], 0.32); c.fillStyle = '#eae4d8'; c.fill(); }
  };
  // tentes bédouines (rayures, cordes)
  SHADOW.btent = (c, it) => pathPoly(c, it.pts, 2.6 * SUNX, 2.6 * SUNY);
  DRAW.btent = (c, it) => {
    c.save(); c.translate(it.x, it.y); c.rotate(it.a);
    const w = it.w, l = it.l;
    c.strokeStyle = 'rgba(60,40,25,0.6)'; c.lineWidth = 0.07; c.beginPath();
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) { c.moveTo(sx * w / 2, sy * l / 2); c.lineTo(sx * (w / 2 + 1.2), sy * (l / 2 + 1.2)); }
    c.stroke();
    c.fillStyle = '#4a3a30'; c.fillRect(-w / 2, -l / 2, w, l);
    c.fillStyle = '#7a6250'; for (let x = -w / 2 + 0.5; x < w / 2; x += 1.6) c.fillRect(x, -l / 2, 0.6, l);
    c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(-w / 2, 0, w, l / 2);
    c.restore();
  };
  // mesas (plateaux rocheux stratifiés, au loin)
  SHADOW.mesa = (c, it) => pathPoly(c, it.L[0], it.h * SUNX, it.h * SUNY);
  DRAW.mesa = (c, it) => {
    for (let k = 0; k < it.L.length; k++) {
      c.beginPath(); pathPoly(c, it.L[k]); c.fillStyle = it.C[k]; c.fill();
      c.lineWidth = 0.6; c.strokeStyle = 'rgba(90,50,25,0.25)'; c.stroke();
    }
  };
  // pont décoratif (route au-dessus de la rivière)
  SHADOW.bridge = (c, it) => pathPoly(c, it.pts, 2.5 * SUNX, 2.5 * SUNY);
  DRAW.bridge = (c, it) => {
    c.beginPath(); pathPoly(c, it.pts); c.fillStyle = '#9d9a92'; c.fill();
    c.beginPath(); pathPoly(c, it.road); c.fillStyle = '#5d5f62'; c.fill();
    c.beginPath(); polyline(c, it.r1); polyline(c, it.r2); c.lineWidth = 0.5; c.strokeStyle = '#d6d2c8'; c.stroke();
  };
  // passerelle piétonne : piliers / escaliers (au-delà des murs ; le tablier est dans le calque dynamique)
  SHADOW.stairs = (c, it) => pathPoly(c, it.pts, 4 * SUNX, 4 * SUNY);
  DRAW.stairs = (c, it) => {
    c.beginPath(); pathPoly(c, it.pts); c.fillStyle = '#b9b5ad'; c.fill();
    c.beginPath(); const S = it.steps; for (let k = 0; k < S.length; k += 4) { c.moveTo(S[k], S[k + 1]); c.lineTo(S[k + 2], S[k + 3]); }
    c.lineWidth = 0.12; c.strokeStyle = 'rgba(0,0,0,0.25)'; c.stroke();
  };
  // objets goofy (féerie)
  DRAW.fz = (c, it) => {
    const rot = it.rot, cr = Math.cos(-rot), sr = Math.sin(-rot);
    SLX = 0.3 * (cr * 0.6 - sr * 0.8); SLY = 0.3 * (sr * 0.6 + cr * 0.8);
    c.save(); c.translate(it.x, it.y); if (rot) c.rotate(rot);
    FZ[it.kind](c, it.r, it.h);
    c.restore();
  };

  // ---------------------------------------------------------------- constructeur de scène
  function Builder(track, dom) {
    const g = track.geo;
    this.tr = track; this.g = g; this.dom = dom; this.L = g.L;
    this.items = []; this.fireflies = []; this.over = [];
    // carte de dégagement : distance (conservatrice) au bord extérieur des murs, sur tout le domaine.
    // Exacte près de la piste (grille spatiale du circuit), propagée ailleurs (chanfrein 8-voisins).
    const W = this.FW = Math.ceil((dom.x1 - dom.x0) / R4), H = this.FH = Math.ceil((dom.y1 - dom.y0) / R4);
    const F = this.F = new Float32Array(W * H).fill(1e6);
    const known = new Uint8Array(W * H);
    const offc = Math.round((g.GX0 - dom.x0) / R4), offr = Math.round((g.GY0 - dom.y0) / R4);
    for (let r = 0; r < g.GH; r++) {
      const fr = r + offr; if (fr < 0 || fr >= H) continue;
      for (let c = 0; c < g.GW; c++) {
        const ci = r * g.GW + c;
        if (g.cellStart[ci + 1] === g.cellStart[ci]) continue;
        const fc = c + offc; if (fc < 0 || fc >= W) continue;
        g.nearestInCell(ci, g.GX0 + (c + 0.5) * R4, g.GY0 + (r + 0.5) * R4);
        F[fr * W + fc] = this._freeQ() - 2.9;
        known[fr * W + fc] = 1;
      }
    }
    const D1 = R4, D2 = R4 * Math.SQRT2;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (known[i]) continue;
      let v = F[i];
      if (x > 0 && F[i - 1] + D1 < v) v = F[i - 1] + D1;
      if (y > 0) {
        if (F[i - W] + D1 < v) v = F[i - W] + D1;
        if (x > 0 && F[i - W - 1] + D2 < v) v = F[i - W - 1] + D2;
        if (x < W - 1 && F[i - W + 1] + D2 < v) v = F[i - W + 1] + D2;
      }
      F[i] = v;
    }
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x; if (known[i]) continue;
      let v = F[i];
      if (x < W - 1 && F[i + 1] + D1 < v) v = F[i + 1] + D1;
      if (y < H - 1) {
        if (F[i + W] + D1 < v) v = F[i + W] + D1;
        if (x < W - 1 && F[i + W + 1] + D2 < v) v = F[i + W + 1] + D2;
        if (x > 0 && F[i + W - 1] + D2 < v) v = F[i + W - 1] + D2;
      }
      F[i] = v;
    }
    // occupation (évite les chevauchements entre objets)
    this.OW = Math.ceil((dom.x1 - dom.x0) / OC); this.OH = Math.ceil((dom.y1 - dom.y0) / OC);
    this.occ = new Uint8Array(this.OW * this.OH);
    // polygone de la ligne centrale (intérieur / extérieur du circuit)
    this.poly = [];
    for (let i = 0; i < g.N; i += 4) this.poly.push(g.X[i], g.Y[i]);
    // sens : intérieur = côté des virages (+1 = droite = horaire)
    let tot = 0; (track.corners || []).forEach((c) => { tot += c.angle; });
    this.IN = tot >= 0 ? 1 : -1; this.EXT = -this.IN;
    // lignes droites (entre deux virages) ; la principale contient la ligne d'arrivée
    const cs = (track.corners || []).slice().sort((a, b) => a.a - b.a);
    this.straights = [];
    for (let k = 0; k < cs.length; k++) {
      const prev = cs[(k - 1 + cs.length) % cs.length], c = cs[k];
      let s0 = prev.b, s1 = c.a;
      if (k === 0) s0 -= this.L;
      this.straights.push({ s0, s1, len: s1 - s0, next: c, prev, main: k === 0 });
    }
    this.main = this.straights[0] || { s0: -200, s1: 200, len: 400, main: true };
  }
  const BP = Builder.prototype;
  BP._freeQ = function () {
    const g = this.g, q = g.q, sd = q.lat < 0 ? 0 : 1, j = (q.i + 1) % g.N;
    const re = g.RE[sd][q.i] + (g.RE[sd][j] - g.RE[sd][q.i]) * q.t;
    return Math.abs(q.lat) - re - g.BARRIER;
  };
  BP.free = function (x, y) {
    const c = Math.floor((x - this.dom.x0) / R4), r = Math.floor((y - this.dom.y0) / R4);
    if (c < 0 || r < 0 || c >= this.FW || r >= this.FH) return 1e6;
    return this.F[r * this.FW + c];
  };
  BP.occTest = function (x0, y0, x1, y1) {
    const W = this.OW, c0 = Math.max(0, Math.floor((x0 - this.dom.x0) / OC)), c1 = Math.min(W - 1, Math.floor((x1 - this.dom.x0) / OC));
    const r0 = Math.max(0, Math.floor((y0 - this.dom.y0) / OC)), r1 = Math.min(this.OH - 1, Math.floor((y1 - this.dom.y0) / OC));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (this.occ[r * W + c]) return true;
    return false;
  };
  BP.occMark = function (x0, y0, x1, y1) {
    const W = this.OW, c0 = Math.max(0, Math.floor((x0 - this.dom.x0) / OC)), c1 = Math.min(W - 1, Math.floor((x1 - this.dom.x0) / OC));
    const r0 = Math.max(0, Math.floor((y0 - this.dom.y0) / OC)), r1 = Math.min(this.OH - 1, Math.floor((y1 - this.dom.y0) / OC));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) this.occ[r * W + c] = 1;
  };
  BP.occAt = function (x, y) { return this.occTest(x, y, x, y); };
  // disque libre (piste + objets) ; ro = rayon d'occupation (≤ r pour laisser les houppiers se toucher)
  BP.place = function (x, y, r, margin, ro) {
    if (this.free(x, y) < r + (margin == null ? 1 : margin)) return false;
    ro = ro == null ? r : ro;
    if (this.occTest(x - ro, y - ro, x + ro, y + ro)) return false;
    this.occMark(x - ro, y - ro, x + ro, y + ro);
    return true;
  };
  BP.polyFree = function (P, margin) { // échantillonne bords + centre
    const n = P.length >> 1; let cx = 0, cy = 0;
    for (let k = 0; k < n; k++) {
      const x0 = P[2 * k], y0 = P[2 * k + 1], x1 = P[(2 * k + 2) % P.length], y1 = P[(2 * k + 3) % P.length];
      cx += x0; cy += y0;
      const m = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 6));
      for (let t = 0; t < m; t++) { const x = x0 + (x1 - x0) * t / m, y = y0 + (y1 - y0) * t / m; if (this.free(x, y) < margin) return false; }
    }
    return this.free(cx / n, cy / n) >= margin;
  };
  BP.bboxOf = function (P) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < P.length; k += 2) { if (P[k] < x0) x0 = P[k]; if (P[k] > x1) x1 = P[k]; if (P[k + 1] < y0) y0 = P[k + 1]; if (P[k + 1] > y1) y1 = P[k + 1]; }
    return [x0, y0, x1, y1];
  };
  BP.placeRect = function (P, margin) {
    if (!this.polyFree(P, margin)) return false;
    const b = this.bboxOf(P);
    if (this.occTest(b[0], b[1], b[2], b[3])) return false;
    this.occMark(b[0], b[1], b[2], b[3]);
    return true;
  };
  BP.inside = function (x, y) {
    const P = this.poly, n = P.length >> 1; let ins = false;
    for (let k = 0, j = n - 1; k < n; j = k++) {
      const xi = P[2 * k], yi = P[2 * k + 1], xj = P[2 * j], yj = P[2 * j + 1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins;
    }
    return ins;
  };
  BP.add = function (it, P, pad) { // P : points plats pour la boîte englobante
    const b = this.bboxOf(P); pad = pad || 0;
    it.x0 = b[0] - pad; it.y0 = b[1] - pad; it.x1 = b[2] + pad; it.y1 = b[3] + pad;
    this.items.push(it);
    return it;
  };
  BP.idx = function (s) { const L = this.L; return Math.min(this.g.N - 1, Math.floor((((s % L) + L) % L) / this.g.ds)); };
  BP.wallLat = function (s, side) { return this.g.RE[side < 0 ? 0 : 1][this.idx(s)] + this.g.BARRIER; };
  // repère local d'une portion : u le long de la piste, v latéral (+ = droite)
  BP.frame = function (s) {
    const p = this.tr.poseAt(s, 0), tx = Math.cos(p.heading), ty = Math.sin(p.heading);
    return { x: p.x, y: p.y, a: p.heading, P: (u, v) => [p.x + tx * u - ty * v, p.y + ty * u + tx * v] };
  };
  // le point (x, y) appartient-il bien à la zone « derrière le mur » de la portion d'abscisse s ?
  BP.stripOk = function (x, y, s) {
    const g = this.g, q = g.q;
    if (!g.nearestGrid(x, y)) return true;
    const f = this._freeQ(), L = this.L;
    let d = Math.abs(g.S[q.i] + q.t * g.SL[q.i] - (((s % L) + L) % L)); d = Math.min(d, L - d);
    return d < 60 ? f >= -0.3 : f >= 3;
  };
  // bande derrière le mur, de s0 à s1, côté side, à `gap` m du mur, profondeur `depth` :
  // renvoie des tronçons continus d'échantillons [x, y, nx, ny] (n = normale vers l'extérieur)
  BP.strip = function (s0, s1, side, gap, depth, step, noOcc) {
    const runs = []; let cur = null;
    const tin = Math.min(2.5, depth * 0.2), F = [tin, depth * 0.5, depth - tin];
    for (let s = s0; s <= s1 + 1e-6; s += step) {
      const lat0 = this.wallLat(s, side) + gap;
      const p = this.tr.poseAt(s, side * lat0);
      const nx = -Math.sin(p.heading) * side, ny = Math.cos(p.heading) * side;
      let ok = this.stripOk(p.x, p.y, s);
      for (let k = 0; ok && k < 3; k++) {
        const x = p.x + nx * F[k], y = p.y + ny * F[k];
        if (!this.stripOk(x, y, s) || (!noOcc && this.occAt(x, y))) ok = false;
      }
      if (ok) { if (!cur) { cur = []; runs.push(cur); } cur.push(p.x, p.y, nx, ny); } else cur = null;
    }
    return runs.filter((r) => r.length >= 16);
  };
  BP.markStrip = function (run, depth, step) {
    const h = step / 2 + 0.3;
    for (let k = 0; k < run.length; k += 4) for (let f = 0; f <= depth + 0.01; f += 2) {
      const x = run[k] + run[k + 2] * f, y = run[k + 1] + run[k + 3] * f;
      this.occMark(x - h, y - h, x + h, y + h);
    }
  };
  function chunks(run, n) {
    const out = [], m = run.length >> 2;
    for (let a = 0; a < m - 1; a += n) out.push(Float32Array.from(run.slice(4 * a, 4 * Math.min(m, a + n + 1))));
    return out;
  }

  // ---------------------------------------------------------------- éléments de bord de piste
  BP.stand = function (s0, s1, side, opt) {
    const gap = opt.gap == null ? 3 : opt.gap, D = opt.depth, step = 3;
    let seed = opt.seed || 1;
    for (const run of this.strip(s0, s1, side, gap, D, step)) {
      this.markStrip(run, D, step);
      for (const P of chunks(run, 16)) {
        const it = {
          k: 'stand', z: 4, P, D, rf: opt.roof, h: opt.h || 8, sail: !!opt.sail,
          seat: opt.seat || '#8e9093', roof: opt.roofCss || '#b9bcbf', rib: opt.rib, crowd: opt.crowd || CROWD,
        };
        it.base = bandPoly(P, 0, D); it.roofP = bandPoly(P, D * (1 - opt.roof), D + 0.4);
        it.dots = standDots(P, D, opt.roof, seed++, it.crowd.length);
        this.add(it, it.base, it.h * 0.6 + 1);
      }
    }
  };
  function standDots(P, D, rf, seed, nc) {
    const xs = [], cs = [], n = P.length >> 2, rows = D * (1 - rf) + 0.2;
    let acc = 0;
    for (let k = 0; k < n - 1; k++) {
      const ax = P[4 * k], ay = P[4 * k + 1], bx = P[4 * k + 4], by = P[4 * k + 5];
      const segL = Math.hypot(bx - ax, by - ay);
      for (let t = 0; t < segL; t += 0.78) {
        const f = t / segL, along = acc + t;
        if ((along % 15) < 1.3) continue; // allées
        const x0 = ax + (bx - ax) * f, y0 = ay + (by - ay) * f;
        const nx = P[4 * k + 2] + (P[4 * k + 6] - P[4 * k + 2]) * f, ny = P[4 * k + 3] + (P[4 * k + 7] - P[4 * k + 3]) * f;
        for (let r = 0.9; r < rows; r += 1.0) {
          const h = hash2(seed * 7919 + Math.round(along * 10), Math.round(r * 10) + seed);
          if (h < 0.12) continue;
          xs.push(x0 + nx * r, y0 + ny * r); cs.push(Math.floor(h * 997) % nc);
        }
      }
      acc += segL;
    }
    return { xy: Float32Array.from(xs), c: Uint8Array.from(cs) };
  }
  BP.pits = function (s0, s1, side, opt) {
    opt = opt || {};
    const LANE = opt.lane || 12, BOX = opt.box || 15, PAD = opt.paddock == null ? 38 : opt.paddock;
    // voie des stands
    for (const run of this.strip(s0, s1, side, 0.8, LANE, 3)) {
      this.markStrip(run, LANE, 3);
      for (const P of chunks(run, 16)) {
        const it = { k: 'pitlane', z: 1, P, D: LANE, base: bandPoly(P, 0, LANE), boxes: [] };
        for (let k = 0; k + 4 < P.length; k += 16) {
          const p = [P[k], P[k + 1], P[k + 2], P[k + 3], P[k + 4], P[k + 5], P[k + 6], P[k + 7]];
          it.boxes.push({ p: bandPoly(p, LANE - 3.2, LANE - 0.2), c: TEAMS[Math.floor(hash2(P[k] | 0, P[k + 1] | 0) * TEAMS.length)] + '' });
        }
        it.boxes.forEach((b) => { b.c = fade(b.c, 0.55); });
        this.add(it, it.base, 1);
      }
    }
    // garages
    let team = 0;
    for (const run of this.strip(s0 + 6, s1 - 6, side, LANE + 1.2, BOX, 3)) {
      this.markStrip(run, BOX, 3);
      for (const P of chunks(run, 16)) {
        const it = { k: 'pitbox', z: 5, P, D: BOX, h: opt.h || 9, roof: opt.roof, band: opt.band, base: bandPoly(P, 0, BOX), doors: [], mods: [] };
        for (let k = 0; k + 4 < P.length; k += 4) {
          const p = [P[k], P[k + 1], P[k + 2], P[k + 3], P[k + 4], P[k + 5], P[k + 6], P[k + 7]];
          if ((k / 4) % 4 === 0) { it.mods.push(P[k], P[k + 1], P[k] + P[k + 2] * BOX, P[k + 1] + P[k + 3] * BOX); team++; }
          it.doors.push({ p: bandPoly(p, 0, 1.1), c: TEAMS[Math.floor(team / 1) % TEAMS.length] });
        }
        this.add(it, it.base, it.h * 0.6 + 1);
      }
    }
    // paddock : camions et motorhomes
    const gapP = LANE + 1.2 + BOX + 3;
    if (!PAD) return gapP;
    for (const run of this.strip(s0 + 10, s1 - 10, side, gapP, PAD, 3)) {
      this.markStrip(run, PAD, 3);
      for (const P of chunks(run, 16)) {
        const it = { k: 'paddock', z: 4, P, D: PAD, fill: opt.paddockFill, base: bandPoly(P, 0, PAD), veh: [] };
        for (let k = 0; k + 20 < P.length; k += 24) {
          const x = (P[k] + P[k + 20]) / 2, y = (P[k + 1] + P[k + 21]) / 2, nx = P[k + 2], ny = P[k + 3], a = Math.atan2(nx, -ny);
          const rows = [[7, 15, 2.6, 1], [15, 15, 2.6, 1], [27, 11, 2.5, 0]];
          for (const [off, len, wid, truck] of rows) {
            if (off + wid > PAD - 2) continue;
            if (hash2(Math.round(x), Math.round(y) + off) < 0.18) continue;
            const cx = x + nx * off, cy = y + ny * off, col = TEAMS[Math.floor(hash2(Math.round(x * 3), off) * TEAMS.length)];
            const v = { p: rectPts(cx, cy, len, wid, a), c: truck ? '#e4e3de' : '#cfd0cc' };
            if (truck) { v.cab = rectPts(cx + Math.cos(a) * (len / 2 - 1.3), cy + Math.sin(a) * (len / 2 - 1.3), 2.4, wid, a); v.cc = fade(col, 0.4); }
            it.veh.push(v);
          }
        }
        this.add(it, it.base, 3);
      }
    }
    return gapP + PAD;
  };
  BP.cornerStands = function (names, opt) {
    (this.tr.corners || []).forEach((c) => {
      if (!names.includes(c.name)) return;
      const out = c.angle > 0 ? -1 : 1;
      this.stand(c.a - (opt.lead || 30), c.b + (opt.trail || 45), out, Object.assign({ gap: 4, depth: 14, roof: 0.35 }, opt));
    });
  };
  BP.billboards = function (minLen, every) {
    let n = 0;
    for (const st of this.straights) {
      if (st.len < minLen) continue;
      for (let s = st.s0 + 25; s < st.s1 - 30; s += every) for (const side of [-1, 1]) {
        n++;
        if (hash2(n, 41) < 0.25) continue;
        const lat = this.wallLat(s, side) + 1.4, p = this.tr.poseAt(s, side * lat);
        const nx = -Math.sin(p.heading) * side, ny = Math.cos(p.heading) * side;
        const cx = p.x + nx * 0.9, cy = p.y + ny * 0.9;
        const pts = rectPts(cx, cy, 9, 1.8, p.heading);
        let ok = true;
        for (let k = 0; k < 8 && ok; k += 2) if (!this.stripOk(pts[k], pts[k + 1], s)) ok = false;
        if (!ok || this.occTest(cx - 5, cy - 5, cx + 5, cy + 5)) continue;
        this.occMark(cx - 4.6, cy - 4.6, cx + 4.6, cy + 4.6);
        const ad = ADS[Math.floor(hash2(n, 77) * ADS.length)];
        this.add({ k: 'board', z: 4, x: cx, y: cy, a: p.heading + (side < 0 ? 0 : Math.PI), w: 9, d: 1.8, txt: ad[0], bg: fade(ad[1], 0.2), fg: fade(ad[2], 0.12), pts }, pts, 2);
      }
    }
  };
  BP.cranes = function (list) { // list : [s, side]
    for (const [s, side] of list) {
      const lat = this.wallLat(s, side) + 8, p = this.tr.poseAt(s, side * lat);
      if (!this.stripOk(p.x, p.y, s) || this.occTest(p.x - 2, p.y - 2, p.x + 2, p.y + 2)) continue;
      this.occMark(p.x - 2, p.y - 2, p.x + 2, p.y + 2);
      const nx = -Math.sin(p.heading) * side, ny = Math.cos(p.heading) * side, a = Math.atan2(-ny, -nx) + 0.35;
      const len = 9.5, ex = p.x + Math.cos(a) * len, ey = p.y + Math.sin(a) * len;
      const arm = rectPts((p.x + ex) / 2, (p.y + ey) / 2, len, 0.55, a);
      this.add({ k: 'crane', z: 5, h: 6, base: rectPts(p.x, p.y, 2.6, 2.6, a), arm, cx: ex, cy: ey }, arm.concat([p.x, p.y]), 5);
    }
  };
  BP.fences = function () {
    const L = this.L;
    for (const side of [-1, 1]) for (const run of this.strip(0, L - 2, side, 0.5, 0.2, 2, true)) {
      const P = []; for (let k = 0; k < run.length; k += 4) P.push(run[k], run[k + 1]);
      for (let a = 0; a < P.length - 2; a += 60) { const seg = P.slice(a, Math.min(P.length, a + 62)); if (seg.length >= 4) this.add({ k: 'fence', z: 2, pts: seg }, seg, 1); }
    }
  };
  // arbres : ajoute une liste [x, y, r, h, p] en éléments « grove » (par paquets pour le tri par tuile)
  BP.trees = function (T, pal, hl) {
    for (let a = 0; a < T.length; a += 5 * 60) {
      const sub = Float32Array.from(T.slice(a, a + 5 * 60));
      const P = []; let rm = 0;
      for (let k = 0; k < sub.length; k += 5) { P.push(sub[k], sub[k + 1]); rm = Math.max(rm, sub[k + 2] + sub[k + 3] * 0.6); }
      this.add({ k: 'grove', z: 5, T: sub, pal, hl }, P, rm + 1);
    }
  };
  BP.cluster = function (T, x, y, R, n, rMin, rMax, hMin, hMax, npal, rnd, margin) {
    for (let k = 0; k < n; k++) {
      const a = rnd() * TAU, d = Math.sqrt(rnd()) * R, r = rMin + rnd() * (rMax - rMin);
      const tx = x + Math.cos(a) * d, ty = y + Math.sin(a) * d;
      if (!this.place(tx, ty, r, margin == null ? 1.5 : margin, r * 0.55)) continue;
      T.push(tx, ty, r, hMin + rnd() * (hMax - hMin), Math.floor(rnd() * npal));
    }
  };
  BP.lot = function (cx, cy, w, l, a, fill, rnd) { // parking : rangées perpendiculaires à a
    const pts = rectPts(cx, cy, w, l, a);
    if (!this.placeRect(pts, 3)) return false;
    const ca = Math.cos(a), sa = Math.sin(a), lines = [], cars = [], wind = [];
    const P = (u, v) => [cx + ca * u - sa * v, cy + sa * u + ca * v];
    for (let v = -l / 2 + 2; v + 10 <= l / 2; v += 17) { // double rangée : 5 m + 5 m, allée de 7 m
      for (const [v0, dir] of [[v, 1], [v + 10, -1]]) {
        for (let u = -w / 2 + 2; u + 2.6 <= w / 2 - 2; u += 2.7) {
          const p0 = P(u, v0), p1 = P(u, v0 + 5 * dir);
          lines.push(p0[0], p0[1], p1[0], p1[1]);
          const h = hash2(Math.round(cx + u * 13), Math.round(cy + v0 * 7));
          if (h < 0.22) continue;
          const c = P(u + 1.35, v0 + 2.5 * dir), q = rectPts(c[0], c[1], 1.85, 4.3, a);
          cars.push(q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7], Math.floor(rnd() * CARS.length));
          const w0 = P(u + 0.55, v0 + 1.3 * dir), w1 = P(u + 2.15, v0 + 1.3 * dir);
          wind.push(w0[0], w0[1], w1[0], w1[1]);
        }
      }
    }
    this.add({ k: 'lot', z: 1, pts, fill, lines }, pts, 1);
    this.add({ k: 'lotCars', z: 3, cars: Float32Array.from(cars), wind }, pts, 1);
    return true;
  };
  BP.building = function (cx, cy, w, l, a, h, roof, style, margin, extra) {
    const pts = rectPts(cx, cy, w, l, a);
    if (!this.placeRect(pts, margin == null ? 2 : margin)) return null;
    const it = Object.assign({ k: 'bldg', z: 5, cx, cy, w, l, a, h, roof, style, seed: hash2(Math.round(cx * 7), Math.round(cy * 7)), pts, sh: shadowHull(pts, h) }, extra || {});
    return this.add(it, it.sh, 1);
  };
  function fade(css, f) { // mélange vers un gris moyen (désaturation)
    const v = parseInt(css.slice(1), 16), r = v >> 16, g = (v >> 8) & 255, b = v & 255, m = (r + g + b) / 3;
    return 'rgb(' + Math.round(r + (m - r) * f) + ',' + Math.round(g + (m - g) * f) + ',' + Math.round(b + (m - b) * f) + ')';
  }
  BP.glints = function (P, n, rnd) {
    const b = this.bboxOf(P), G = [];
    for (let k = 0; k < n; k++) G.push(b[0] + rnd() * (b[2] - b[0]), b[1] + rnd() * (b[3] - b[1]), 1.5 + rnd() * 4);
    return G;
  };
  // rivière / route : ligne brisée (points plats) découpée en tronçons
  BP.line = function (pts, S, z, pad) {
    for (let a = 0; a < pts.length - 2; a += 2 * 30) {
      const seg = pts.slice(a, Math.min(pts.length, a + 2 * 31));
      if (seg.length >= 4) this.add({ k: 'line', z: z == null ? 1 : z, pts: seg, S }, seg, pad);
    }
  };
  BP.markLine = function (pts, r) {
    for (let k = 0; k < pts.length - 2; k += 2) {
      const x0 = pts[k], y0 = pts[k + 1], x1 = pts[k + 2], y1 = pts[k + 3], m = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2);
      for (let t = 0; t <= m; t++) { const x = x0 + (x1 - x0) * t / m, y = y0 + (y1 - y0) * t / m; this.occMark(x - r, y - r, x + r, y + r); }
    }
  };
  // ligne loin de la piste : repousse chaque point (dans la direction donnée) tant qu'il est trop près
  BP.keepAway = function (pts, need, dx, dy) {
    for (let k = 0; k < pts.length; k += 2) {
      let n = 0;
      while (this.free(pts[k], pts[k + 1]) < need && n++ < 60) { pts[k] += dx * 5; pts[k + 1] += dy * 5; }
    }
    return pts;
  };
  BP.findSpot = function (pred, step, score) { // meilleur point du domaine selon score, sous condition pred
    const d = this.dom; let best = null, bs = -Infinity;
    for (let y = d.y0 + step / 2; y < d.y1; y += step) for (let x = d.x0 + step / 2; x < d.x1; x += step) {
      if (!pred(x, y)) continue;
      const s = score(x, y);
      if (s > bs) { bs = s; best = [x, y]; }
    }
    return best;
  };
  // semis régulier perturbé sur tout le domaine
  BP.scatter = function (step, prob, seed, fn) {
    const d = this.dom;
    for (let gy = Math.floor(d.y0 / step); gy * step < d.y1; gy++) for (let gx = Math.floor(d.x0 / step); gx * step < d.x1; gx++) {
      const h = hash2(gx * 31 + seed, gy * 17 - seed);
      if (h > prob) continue;
      fn((gx + hash2(gx, gy + seed)) * step, (gy + hash2(gx + seed, gy)) * step, h / prob, hash2(gx - seed, gy * 3));
    }
  };

  // ---------------------------------------------------------------- plans par thème
  const PLANS = {};

  // éléments communs : tribune principale, stands, tribunes de virages, pubs, grues TV
  function trackside(b, o) {
    const st = b.main, IN = b.IN, EXT = b.EXT;
    const a0 = Math.max(st.s0 + 30, -260), a1 = Math.min(st.s1 - 70, 240);
    let pitDepth = 0;
    if (o.pits) pitDepth = b.pits(Math.max(st.s0 + 40, -300), Math.min(st.s1 - 90, 260), IN, o.pits);
    if (o.stand) b.stand(Math.max(st.s0 + 20, -230), Math.min(st.s1 - 50, 200), EXT, o.stand);
    if (o.corners) b.cornerStands(o.corners, o.cornerOpt || {});
    if (o.boards) b.billboards(180, 46);
    if (o.cranes) {
      const L = [[a0 + 20, EXT], [a1 - 10, EXT]];
      (b.tr.corners || []).forEach((c) => { if ((o.corners || []).includes(c.name)) L.push([c.a - 45, c.angle > 0 ? -1 : 1]); });
      b.cranes(L);
    }
    return { pitDepth, a0, a1 };
  }
  // tour de contrôle derrière les stands, près de la ligne
  function controlTower(b, depth, r, h, cols) {
    for (const s of [-30, -60, 10, -90]) {
      const p = b.tr.poseAt(s, b.IN * (b.wallLat(s, b.IN) + depth + r + 3));
      if (b.place(p.x, p.y, r + 1, 2)) { b.add(Object.assign({ k: 'tower', z: 5, x: p.x, y: p.y, r, h }, cols || {}), [p.x, p.y], r + h * 0.6 + 1); return; }
    }
  }

  // ---- Vallée : campagne, champs, bosquets, rivière + pont, parkings, camping, grandes tribunes
  const PAL_TREES = ['#3b5530', '#46603a', '#33492b', '#52683c', '#2e4430'];
  PLANS.vallee = function (b) {
    const rnd = mulberry(1234);
    const ts = trackside(b, {
      pits: { roof: '#a9abad' }, stand: { gap: 3, depth: 22, roof: 0.42, h: 10 },
      corners: ['T1', 'T9', 'T6'], cornerOpt: { depth: 15, roof: 0.3 }, boards: true, cranes: true,
    });
    controlTower(b, ts.pitDepth, 7, 26, {});
    const st = b.main, sm = (st.s0 + st.s1) / 2, F = b.frame(sm), EXT = b.EXT, wl = b.wallLat(sm, EXT);
    // parkings et camping derrière la tribune principale
    for (let k = -1; k <= 1; k++) b.lot(...F.P(k * 165, EXT * (wl + 70)), 140, 52, F.a, '#6c6d6b', rnd);
    for (let k = -1; k <= 1; k += 2) b.lot(...F.P(k * 120, EXT * (wl + 128)), 150, 52, F.a, '#6c6d6b', rnd);
    const tents = [], TP = ['#c46a3a', '#4f78b5', '#c9b54e', '#5a8f5a', '#b0504a', '#e2ddd3'];
    for (const cu of [380, -390]) for (let k = 0; k < 90; k++) {
      const p = F.P(cu + (rnd() - 0.5) * 150, EXT * (wl + 45 + rnd() * 110)), s = 2.4 + rnd() * 1.6, a = rnd() * TAU;
      if (!b.place(p[0], p[1], s * 0.75, 2)) continue;
      const q = rectPts(p[0], p[1], s, s, a), hq = [q[0], q[1], q[2], q[3], (q[2] + q[4]) / 2, (q[3] + q[5]) / 2, (q[0] + q[6]) / 2, (q[1] + q[7]) / 2];
      tents.push({ p: q, h: hq, c: Math.floor(rnd() * TP.length) });
    }
    for (let a = 0; a < tents.length; a += 40) { const Q = tents.slice(a, a + 40), P = []; Q.forEach((t) => P.push(...t.p)); b.add({ k: 'camp', z: 4, Q, pal: TP.map((c) => fade(c, 0.25)) }, P, 2); }
    // rivière (hors circuit, derrière les parkings) + route d'accès + pont
    const riv = [], RW = 16;
    for (let u = -2200; u <= 2200; u += 18) riv.push(...F.P(u, EXT * (wl + 190 + 38 * Math.sin(u / 170) + 16 * Math.sin(u / 61 + 1))));
    const nrm = F.P(0, EXT), ox = nrm[0] - F.x, oy = nrm[1] - F.y;
    b.keepAway(riv, RW / 2 + 30, ox, oy);
    b.markLine(riv, RW / 2 + 4);
    b.line(riv, [[RW + 9, '#5f6f45'], [RW + 3, '#8c8466'], [RW, '#41687a'], [RW * 0.35, 'rgba(255,255,255,0.07)']], 1, RW);
    // route : des parkings vers le nord, pont au-dessus de la rivière
    const ru = -35, road = [];
    for (let v = wl + 96; v <= wl + 700; v += 12) road.push(...F.P(ru + 14 * Math.sin(v / 90), EXT * v));
    b.line(road, [[8.5, '#7d7b70'], [6.5, '#56585b'], [0.2, 'rgba(235,235,220,0.5)', [3, 4]]], 1, 5);
    let bi = -1, bd = Infinity; // point de la route le plus proche de la rivière
    for (let k = 0; k < road.length; k += 2) for (let m = 0; m < riv.length; m += 2) { const d = Math.hypot(road[k] - riv[m], road[k + 1] - riv[m + 1]); if (d < bd) { bd = d; bi = k; } }
    if (bi >= 2 && bi < road.length - 2) {
      const x = road[bi], y = road[bi + 1], a = Math.atan2(road[bi + 3] - road[bi - 1], road[bi + 2] - road[bi - 2]);
      const pts = rectPts(x, y, RW + 14, 9.5, a), rd = rectPts(x, y, RW + 14, 6.5, a);
      const r1 = [pts[0], pts[1], pts[2], pts[3]], r2 = [pts[6], pts[7], pts[4], pts[5]];
      b.add({ k: 'bridge', z: 4, pts, road: rd, r1, r2 }, pts, 3);
    }
    b.markLine(road, 6);
    // arbres le long de la rivière
    const T = [];
    for (let k = 0; k < riv.length; k += 8) {
      if (rnd() < 0.35) continue;
      const side = rnd() < 0.5 ? -1 : 1, d = RW / 2 + 6 + rnd() * 10;
      b.cluster(T, riv[k] + ox * side * d, riv[k + 1] + oy * side * d, 9, 6, 2.5, 4.2, 6, 11, PAL_TREES.length, rnd);
    }
    // bosquets près de la piste (profondeur)
    for (let s = 0; s < b.L; s += 38) for (const side of [-1, 1]) {
      if (rnd() > 0.5) continue;
      const lat = b.wallLat(s, side) + 14 + rnd() * 40, p = b.tr.poseAt(s, side * lat);
      b.cluster(T, p.x, p.y, 7 + rnd() * 14, 8 + Math.floor(rnd() * 16), 2.4, 4.6, 7, 13, PAL_TREES.length, rnd);
    }
    // parcelles agricoles en bandes (grille tournée) : blé, labours, cultures, lavande, prés, forêts, vergers
    const ANG = 0.32, ca = Math.cos(ANG), sa = Math.sin(ANG), PW = 130, PH = 86;
    const d = b.dom, cx0 = (d.x0 + d.x1) / 2, cy0 = (d.y0 + d.y1) / 2, RR = Math.hypot(d.x1 - d.x0, d.y1 - d.y0) / 2 + PW;
    const FIELDS = [['#8f8656', 'rgba(70,60,30,0.16)', 2.6], ['#6a5947', 'rgba(40,28,20,0.22)', 1.8], ['#5a7242', 'rgba(30,50,20,0.20)', 2.2],
      ['#76708a', 'rgba(60,70,50,0.28)', 2.0], ['#9a8d5e', 'rgba(255,240,200,0.10)', 3.2], ['#62783f', null, 0]];
    for (let j = -Math.ceil(RR / PH); j <= Math.ceil(RR / PH); j++) for (let i = -Math.ceil(RR / PW); i <= Math.ceil(RR / PW); i++) {
      const sh = (j & 1) * PW * 0.45, u = i * PW + sh, v = j * PH;
      const x = cx0 + ca * u - sa * v, y = cy0 + sa * u + ca * v;
      if (x < d.x0 - PW || x > d.x1 + PW || y < d.y0 - PW || y > d.y1 + PW) continue;
      const fr = b.free(x, y);
      if (fr < 28 || b.occAt(x, y)) continue;
      const h = hash2(i * 13 + 5, j * 7 + 1), w = PW - 7 - hash2(i, j) * 20, l = PH - 7;
      const pts = rectPts(x, y, w, l, ANG);
      if (h < 0.2) { // forêt
        for (let tu = -w / 2 + 3; tu < w / 2 - 2; tu += 6.2) for (let tv = -l / 2 + 3; tv < l / 2 - 2; tv += 6.2) {
          const px = x + ca * (tu + rnd() * 3) - sa * (tv + rnd() * 3), py = y + sa * (tu + rnd() * 3) + ca * (tv + rnd() * 3), r = 2.6 + rnd() * 1.8;
          if (b.place(px, py, r, 1.5, r * 0.5)) T.push(px, py, r, 8 + rnd() * 6, Math.floor(rnd() * PAL_TREES.length));
        }
        continue;
      }
      if (h < 0.28) { // verger
        b.add({ k: 'area', z: 0, pts, fill: '#5e7a44' }, pts);
        for (let tu = -w / 2 + 4; tu < w / 2 - 3; tu += 7) for (let tv = -l / 2 + 4; tv < l / 2 - 3; tv += 7) {
          const px = x + ca * tu - sa * tv, py = y + sa * tu + ca * tv;
          if (b.place(px, py, 2.1, 1.5, 1.6)) T.push(px, py, 2.1, 4, 3);
        }
        continue;
      }
      const f = FIELDS[Math.floor(hash2(i * 3, j * 11 + 2) * FIELDS.length)];
      b.add({ k: 'field', z: 0, pts, fill: f[0], line: f[1], step: f[2], ang: ANG + (hash2(i, j * 5) < 0.3 ? Math.PI / 2 : 0), cx: x, cy: y, R: Math.hypot(w, l) / 2 }, pts);
      // haies sur un bord
      if (hash2(i * 5, j) < 0.55) {
        const e = hash2(i, j * 9) < 0.5 ? 0 : 1;
        for (let t = -0.5; t <= 0.5; t += 4.5 / (e ? l : w)) {
          const tu = e ? w / 2 + 3.5 : t * w, tv = e ? t * l : -l / 2 - 3.5;
          const px = x + ca * tu - sa * tv, py = y + sa * tu + ca * tv, r = 1.8 + rnd() * 1.4;
          if (b.place(px, py, r, 1.5, r * 0.4)) T.push(px, py, r, 5 + rnd() * 3, Math.floor(rnd() * PAL_TREES.length));
        }
      }
      // ferme
      if (hash2(i * 7, j * 3 + 9) < 0.09 && fr > 50) {
        const ROOF = ['#8f5e4c', '#7c6a5a', '#9a6a50'];
        b.building(x + ca * 0 - sa * 0, y, 26, 11, ANG, 7, pick(ROOF, rnd()), 'gable', 3, { tiles: true });
        b.building(x + ca * 0 - sa * 22, y + ca * 22, 18, 9, ANG + Math.PI / 2, 6, '#8a8f8a', 'hangar', 3);
        const sx = x + ca * 20 - sa * -14, sy = y + sa * 20 + ca * -14;
        if (b.place(sx, sy, 3.5, 2)) b.add({ k: 'tower', z: 5, x: sx, y: sy, r: 3.2, h: 12, c0: '#7c8084', c1: '#b3b6b8', c2: '#8a8d90' }, [sx, sy], 12);
      }
    }
    b.trees(T, PAL_TREES);
  };

  // ---- Port : quai, bateaux, ville (toits, piscines, terrasses), grillages, tribunes, passerelles
  PLANS.port = function (b) {
    const rnd = mulberry(777);
    const st = b.main, sm = (st.s0 + st.s1) / 2, F = b.frame(sm), EXT = b.EXT, IN = b.IN, wl = b.wallLat(sm, EXT);
    const QW = 24; // largeur du quai (m)
    const nrm = F.P(0, EXT), ox = nrm[0] - F.x, oy = nrm[1] - F.y; // vers la mer
    // mer + quai (demi-plan au-delà de la ligne droite principale)
    const far = 5000, quay = [].concat(F.P(-far, EXT * wl), F.P(far, EXT * wl), F.P(far, EXT * (wl + QW)), F.P(-far, EXT * (wl + QW)));
    b.add({ k: 'area', z: 0, pts: quay, fill: '#8a8780' }, quay);
    const sea = [].concat(F.P(-far, EXT * (wl + QW)), F.P(far, EXT * (wl + QW)), F.P(far, EXT * far), F.P(-far, EXT * far));
    b.add({ k: 'water', z: 0, pts: sea, fill: '#2f5b70', shore: '#58544c', slw: 1.4, gl: b.glints([].concat(F.P(-1200, EXT * (wl + QW)), F.P(1200, EXT * (wl + 500))), 1800, rnd) }, sea);
    // marquer l'eau + le bord du quai comme occupés
    { const p0 = F.P(-3000, EXT * (wl + QW - 1.5)), p1 = F.P(3000, EXT * (wl + QW - 1.5)); const lin = [p0[0], p0[1], p1[0], p1[1]]; b.markLine(lin, 1.5); }
    const inSea = (x, y) => ((x - F.x) * ox + (y - F.y) * oy) > wl + QW - 0.5;
    const onQuay = (x, y) => ((x - F.x) * ox + (y - F.y) * oy) > wl - 0.5;
    // tribunes temporaires sur le quai + virages
    trackside(b, {
      pits: { lane: 10, box: 12, paddock: 0, h: 8, roof: '#9ea2a6' },
      stand: { gap: 2, depth: 13, roof: 0.3, h: 7, roofCss: '#d8d6d0', seat: '#7e8186' },
      corners: ['T1', 'T10'], cornerOpt: { gap: 2, depth: 11, roof: 0.25, h: 6, roofCss: '#d6d2c8' }, boards: false, cranes: true,
    });
    b.fences();
    // pontons + bateaux amarrés, yachts au large
    const BOATS = [];
    for (let u = -900; u <= 900; u += 42) {
      const plen = 30 + rnd() * 18, base = wl + QW;
      const p0 = F.P(u, EXT * base), p1 = F.P(u, EXT * (base + plen));
      const pt = rectPts((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, plen, 3, Math.atan2(oy, ox));
      b.add({ k: 'area', z: 1, pts: pt, fill: '#8d7a5c', stroke: 'rgba(0,0,0,0.25)', lw: 0.2 }, pt);
      for (let t = 4; t < plen - 3; t += 6.5) for (const sd of [-1, 1]) {
        if (rnd() < 0.2) continue;
        const L = 7 + rnd() * 9, W = L * (0.32 + rnd() * 0.06), q = F.P(u + sd * (1.5 + W / 2 + 0.6), EXT * (base + t + L / 2));
        BOATS.push({ k: 'boat', z: 4, x: q[0], y: q[1], a: Math.atan2(oy, ox) + (rnd() < 0.5 ? Math.PI : 0), L, W, t: rnd() < 0.4 ? 1 : 0 });
        t += L - 6.5 > 0 ? L - 6.5 : 0;
      }
    }
    for (let k = 0; k < 26; k++) {
      const big = k < 10, L = big ? 28 + rnd() * 26 : 9 + rnd() * 6, q = F.P((rnd() - 0.5) * 2400, EXT * (wl + QW + 70 + rnd() * 380));
      BOATS.push({ k: 'boat', z: 4, x: q[0], y: q[1], a: rnd() * TAU, L, W: L * (big ? 0.24 : 0.34), t: big ? 2 : 1, deck: big ? '#cfd2d4' : undefined });
    }
    BOATS.forEach((bt) => b.add(bt, [bt.x, bt.y], bt.L / 2 + 2));
    // palmiers + bornes sur le quai
    const PALM = [], BOL = [];
    for (let u = -1500; u <= 1500; u += 16) {
      const p = F.P(u + rnd() * 4, EXT * (wl + QW - 6));
      if (b.free(p[0], p[1]) > 2 && !b.occAt(p[0], p[1])) { b.occMark(p[0] - 2, p[1] - 2, p[0] + 2, p[1] + 2); PALM.push(p[0], p[1], 3.2 + rnd(), 7); }
      const q = F.P(u, EXT * (wl + QW - 1.0)); BOL.push(q[0], q[1], 0.35);
    }
    for (let a = 0; a < PALM.length; a += 4 * 40) { const sub = PALM.slice(a, a + 4 * 40), P = []; for (let k = 0; k < sub.length; k += 4) P.push(sub[k], sub[k + 1]); if (P.length) b.add({ k: 'palms', z: 5, T: Float32Array.from(sub), fill: '#5b7a45' }, P, 6); }
    for (let a = 0; a < BOL.length; a += 3 * 60) { const sub = BOL.slice(a, a + 3 * 60), P = []; for (let k = 0; k < sub.length; k += 3) P.push(sub[k], sub[k + 1]); b.add({ k: 'dots', z: 2, D: sub, fill: '#3a3a3a' }, P, 1); }
    // ville : îlots alignés sur les axes du circuit
    const PITCH = 62, STREET = 12, d = b.dom, a0 = F.a;
    const ROOFS = ['#8c8680', '#9d958a', '#a0705c', '#7e848c', '#b4ab98', '#8f6656', '#6f747b', '#a88f74'];
    const T = [], marks = [];
    const ca = Math.cos(a0), sa = Math.sin(a0);
    const U = (x, y) => (x - F.x) * ca + (y - F.y) * sa, V = (x, y) => -(x - F.x) * sa + (y - F.y) * ca;
    let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
    for (const [x, y] of [[d.x0, d.y0], [d.x1, d.y0], [d.x0, d.y1], [d.x1, d.y1]]) { umin = Math.min(umin, U(x, y)); umax = Math.max(umax, U(x, y)); vmin = Math.min(vmin, V(x, y)); vmax = Math.max(vmax, V(x, y)); }
    for (let gv = Math.floor(vmin / PITCH); gv * PITCH < vmax; gv++) for (let gu = Math.floor(umin / PITCH); gu * PITCH < umax; gu++) {
      const u0 = gu * PITCH + STREET / 2, v0 = gv * PITCH + STREET / 2, B = PITCH - STREET;
      const cxy = F.P(u0 + B / 2, v0 + B / 2);
      if (onQuay(cxy[0], cxy[1]) || inSea(cxy[0], cxy[1])) continue;
      if (b.free(cxy[0], cxy[1]) < -30) continue;
      // trottoir de l'îlot
      const blk = [].concat(F.P(u0, v0), F.P(u0 + B, v0), F.P(u0 + B, v0 + B), F.P(u0, v0 + B));
      b.add({ k: 'area', z: 0, pts: blk, fill: '#7a7a76' }, blk);
      // marquages de rue (axe pointillé) sur deux côtés
      const e0 = F.P(u0 - STREET / 2, v0 - STREET / 2), e1 = F.P(u0 + B + STREET / 2, v0 - STREET / 2), e2 = F.P(u0 - STREET / 2, v0 + B + STREET / 2);
      marks.push([e0[0], e0[1], e1[0], e1[1]], [e0[0], e0[1], e2[0], e2[1]]);
      const h = hash2(gu * 7 + 3, gv * 13 + 1);
      if (h > 0.9) { // jardin public
        const gp = [].concat(F.P(u0 + 2, v0 + 2), F.P(u0 + B - 2, v0 + 2), F.P(u0 + B - 2, v0 + B - 2), F.P(u0 + 2, v0 + B - 2));
        b.add({ k: 'area', z: 0, pts: gp, fill: '#5d7148' }, gp);
        const c = F.P(u0 + B / 2, v0 + B / 2);
        b.add({ k: 'dots', z: 2, D: [c[0], c[1], 4, c[0], c[1], 3.2], fill: '#6fa3b3' }, [c[0], c[1]], 5);
        for (let k = 0; k < 14; k++) { const p = F.P(u0 + 5 + rnd() * (B - 10), v0 + 5 + rnd() * (B - 10)), r = 2.4 + rnd() * 1.8; if (Math.hypot(p[0] - c[0], p[1] - c[1]) > 7 && b.place(p[0], p[1], r, 1, r * 0.6)) T.push(p[0], p[1], r, 8, Math.floor(rnd() * 3)); }
        continue;
      }
      // découpe de l'îlot en 1 à 4 bâtiments
      const cells = h < 0.25 ? [[0, 0, 1, 1]] : h < 0.5 ? (hash2(gu, gv) < 0.5 ? [[0, 0, 0.5, 1], [0.5, 0, 1, 1]] : [[0, 0, 1, 0.5], [0, 0.5, 1, 1]])
        : h < 0.75 ? [[0, 0, 0.5, 0.5], [0.5, 0, 1, 0.5], [0, 0.5, 1, 1]] : [[0, 0, 0.5, 0.5], [0.5, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]];
      cells.forEach((cc, m) => {
        const bu0 = u0 + cc[0] * B + 1.8, bu1 = u0 + cc[2] * B - 1.8, bv0 = v0 + cc[1] * B + 1.8, bv1 = v0 + cc[3] * B - 1.8;
        const c = F.P((bu0 + bu1) / 2, (bv0 + bv1) / 2), hh = hash2(gu * 5 + m, gv * 3 - m);
        const style = hh < 0.25 ? 'gable' : hh < 0.42 ? 'terrace' : hh < 0.52 ? 'pool' : 'flat';
        const roof = style === 'gable' ? pick(['#a0705c', '#8f6656', '#9a6a52'], hash2(m, gu)) : pick(ROOFS, hash2(gv, m * 3 + gu));
        let w = bu1 - bu0, l = bv1 - bv0;
        for (let tries = 0; tries < 3; tries++) {
          if (b.building(c[0], c[1], w, l, a0, 9 + hh * 24, roof, style, 1.5, { tiles: style === 'gable', solar: hh > 0.85 })) break;
          w *= 0.7; l *= 0.7;
        }
      });
    }
    // axes de rue (une seule couche, découpée par tronçons)
    for (let a = 0; a < marks.length; a += 40) {
      const sub = marks.slice(a, a + 40), P = [];
      sub.forEach((m) => P.push(m[0], m[1], m[2], m[3]));
      b.add({ k: 'marks', z: 1, M: sub }, P, 1);
    }
    b.trees(T, ['#4f6a40', '#5b7548', '#46603a']);
    // passerelles piétonnes au-dessus de la piste (calque dynamique, translucides) : ligne droite
    // principale + plus longue ligne droite sans gros freinage
    const cand = b.straights.filter((s) => !s.main && s.len > 150 && !(b.tr.brakeCorners || []).includes(s.next.name)).sort((x, y) => y.len - x.len);
    const spots = [Math.min(st.s1 - 330, 160)];
    if (cand[0]) spots.push((cand[0].s0 + cand[0].s1) / 2);
    for (const s of spots) {
      const p = b.tr.poseAt(s, 0), lw0 = b.wallLat(s, -1), lw1 = b.wallLat(s, 1);
      const nx = -Math.sin(p.heading), ny = Math.cos(p.heading);
      const ends = [];
      for (const side of [-1, 1]) {
        const lat = (side < 0 ? lw0 : lw1) + 3.2, cx = p.x + nx * side * lat, cy = p.y + ny * side * lat;
        const pts = rectPts(cx, cy, 3.6, 6, p.heading), steps = [];
        for (let t = -2.5; t <= 2.5; t += 0.6) { const q0 = [cx + nx * side * t - Math.cos(p.heading) * 1.8, cy + ny * side * t - Math.sin(p.heading) * 1.8]; steps.push(q0[0], q0[1], q0[0] + Math.cos(p.heading) * 3.6, q0[1] + Math.sin(p.heading) * 3.6); }
        b.occMark(cx - 4, cy - 4, cx + 4, cy + 4);
        b.add({ k: 'stairs', z: 5, pts, steps }, pts, 3);
        ends.push(cx, cy);
      }
      b.over.push({ k: 'footbridge', x0: ends[0], y0: ends[1], x1: ends[2], y1: ends[3], w: 3.6 });
    }
  };
  DRAW.marks = (c, it) => {
    c.beginPath(); const M = it.M; for (let k = 0; k < M.length; k++) { c.moveTo(M[k][0], M[k][1]); c.lineTo(M[k][2], M[k][3]); }
    c.setLineDash([3, 4]); c.lineWidth = 0.22; c.strokeStyle = 'rgba(225,225,210,0.32)'; c.stroke(); c.setLineDash([]);
  };

  // ---- Dunes : dunes ombrées (sol), cactus, rochers, oasis + palmiers, tentes bédouines, caravane
  PLANS.dunes = function (b) {
    const rnd = mulberry(4242);
    const ts = trackside(b, {
      pits: { roof: '#e6e4df', band: 'rgba(60,130,160,0.35)', paddockFill: '#b6a888', h: 10 },
      stand: { gap: 3, depth: 20, roof: 0.55, h: 9, sail: true, roofCss: '#ede8dc', seat: '#a39c8e', rib: 'rgba(120,100,70,0.35)' },
      corners: ['T1', 'T9'], cornerOpt: { depth: 15, roof: 0.5, sail: true, roofCss: '#ede8dc', seat: '#a39c8e', rib: 'rgba(120,100,70,0.35)' },
      boards: true, cranes: true,
    });
    controlTower(b, ts.pitDepth, 8, 34, { c0: '#3b5664', c1: '#eceae4', c2: '#3a8aa8' });
    const st = b.main, sm = (st.s0 + st.s1) / 2, F = b.frame(sm), EXT = b.EXT, wl = b.wallLat(sm, EXT);
    for (let k = -1; k <= 1; k++) b.lot(...F.P(k * 170, EXT * (wl + 62)), 150, 52, F.a, '#a49a82', rnd);
    const PALM = [], TENTS = [], CAM = [];
    const oasis = (x, y, R, seed) => {
      const ring = blobPts(x, y, R + 18, seed, 28, 0.35), reed = blobPts(x, y, R + 6, seed + 3, 28, 0.3), pond = blobPts(x, y, R, seed + 7, 28, 0.3);
      b.add({ k: 'area', z: 0, pts: ring, fill: '#a3a26a' }, ring);
      b.add({ k: 'area', z: 0, pts: reed, fill: '#6f8a4e' }, reed);
      b.add({ k: 'water', z: 1, pts: pond, fill: '#3f8c9a', shore: '#cbbf95', slw: 1.6, gl: b.glints(pond, Math.round(R * 2), rnd) }, pond);
      b.occMark(x - R, y - R, x + R, y + R);
      for (let k = 0; k < Math.round(R * 0.9); k++) {
        const a = rnd() * TAU, dd = R + 2 + rnd() * 16, px = x + Math.cos(a) * dd, py = y + Math.sin(a) * dd;
        if (b.place(px, py, 3, 1.5, 2)) PALM.push(px, py, 3 + rnd() * 1.6, 8 + rnd() * 4);
      }
      for (let k = 0; k < 6; k++) {
        const a = rnd() * TAU, dd = R + 24 + rnd() * 16, px = x + Math.cos(a) * dd, py = y + Math.sin(a) * dd, aa = rnd() * Math.PI;
        const pts = rectPts(px, py, 8, 5.5, aa);
        if (b.placeRect(pts, 3)) TENTS.push({ k: 'btent', z: 4, x: px, y: py, a: aa, w: 8, l: 5.5, pts });
      }
      for (let k = 0; k < 5; k++) { const a = rnd() * TAU, dd = R + 20 + rnd() * 20, px = x + Math.cos(a) * dd, py = y + Math.sin(a) * dd; if (b.place(px, py, 1.6, 2)) CAM.push(px, py, rnd() * TAU); }
    };
    // oasis : au cœur du circuit (point le plus dégagé), et une plus petite dehors, visible depuis la piste
    const o1 = b.findSpot((x, y) => b.inside(x, y) && !b.occAt(x, y), 24, (x, y) => b.free(x, y));
    if (o1) oasis(o1[0], o1[1], Math.max(22, Math.min(46, b.free(o1[0], o1[1]) * 0.32)), 3);
    const o2 = b.findSpot((x, y) => !b.inside(x, y) && b.free(x, y) > 70 && b.free(x, y) < 130 && !b.occAt(x, y), 24, (x, y) => -Math.abs(b.free(x, y) - 95) + hash2(x | 0, y | 0) * 10 - (o1 ? 1e3 / (1 + Math.hypot(x - o1[0], y - o1[1])) : 0));
    if (o2) oasis(o2[0], o2[1], 20, 11);
    // mesas au loin (grands plateaux rocheux stratifiés, ombre longue)
    const mesas = [];
    for (let m = 0; m < 6; m++) {
      const c = b.findSpot((x, y) => b.free(x, y) > 150 && !b.occAt(x, y) && mesas.every((q) => Math.hypot(q[0] - x, q[1] - y) > 300), 40, (x, y) => hash2((x | 0) + m * 59, (y | 0) * 7) - b.free(x, y) * 0.0015);
      if (!c) break;
      const R = 34 + rnd() * 30, Ls = [], Cs = ['#a8754f', '#b9875c', '#c89868', '#d5aa7a'];
      for (let k = 0; k < 4; k++) Ls.push(blobPts(c[0] - k * R * 0.06, c[1] - k * R * 0.08, R * (1 - k * 0.2), m * 7 + k * 0.3, 30, 0.45));
      b.occMark(c[0] - R, c[1] - R, c[0] + R, c[1] + R);
      mesas.push(c);
      b.add({ k: 'mesa', z: 4, L: Ls, C: Cs, h: 22 }, Ls[0], 22);
    }
    // campements bédouins isolés
    for (let m = 0; m < 3; m++) {
      const c3 = b.findSpot((x, y) => b.free(x, y) > 45 && b.free(x, y) < 110 && !b.occAt(x, y), 30, (x, y) => hash2((x | 0) + m * 313, (y | 0) + 5));
      if (!c3) break;
      for (let k = 0; k < 7; k++) {
        const px = c3[0] + (rnd() - 0.5) * 50, py = c3[1] + (rnd() - 0.5) * 40, aa = rnd() * Math.PI, pts = rectPts(px, py, 8, 5.5, aa);
        if (b.placeRect(pts, 3)) TENTS.push({ k: 'btent', z: 4, x: px, y: py, a: aa, w: 8, l: 5.5, pts });
      }
      for (let k = 0; k < 4; k++) { const px = c3[0] + (rnd() - 0.5) * 60, py = c3[1] + (rnd() - 0.5) * 50; if (b.place(px, py, 1.6, 2)) CAM.push(px, py, rnd() * TAU); }
      b.occMark(c3[0] - 30, c3[1] - 30, c3[0] + 30, c3[1] + 30);
    }
    TENTS.forEach((t) => b.add(t, t.pts, 2));
    // caravanes de chameaux le long des deux plus longues lignes droites (hors principale), côté extérieur
    b.straights.filter((s) => !s.main).sort((x, y) => y.len - x.len).slice(0, 2).forEach((back, bi) => {
      const sm2 = (back.s0 + back.s1) / 2, F2 = b.frame(sm2), wl2 = b.wallLat(sm2, EXT), C = [], people = [], off = 55 + bi * 25;
      const V = (u) => EXT * (wl2 + off + 6 * Math.sin(u / 22));
      for (let k = 0; k < 10 - bi * 3; k++) {
        const u = -30 + k * 5.6, p = F2.P(u, V(u)), p2 = F2.P(u + 1, V(u + 1));
        if (b.place(p[0], p[1], 1.8, 2)) C.push(p[0], p[1], Math.atan2(p2[1] - p[1], p2[0] - p[0]));
      }
      const lead = F2.P(30 - bi * 17, V(30 - bi * 17)); people.push(lead[0], lead[1]);
      const lead2 = F2.P(-36, V(-36)); people.push(lead2[0], lead2[1]);
      if (C.length) { const P = []; for (let k = 0; k < C.length; k += 3) P.push(C[k], C[k + 1]); b.add({ k: 'camels', z: 4, T: Float32Array.from(C), load: true, people }, P.concat(people), 4); }
    });
    // pistes de sable (traces de 4x4) depuis les parkings vers le désert
    for (let m = 0; m < 2; m++) {
      const pts = [];
      for (let v = wl + 92; v <= wl + 1200; v += 14) pts.push(...F.P((m ? 260 : -240) + 60 * Math.sin(v / 140 + m * 2) + 25 * Math.sin(v / 47), EXT * v));
      b.line(pts, [[7, 'rgba(150,108,66,0.16)'], [0.45, 'rgba(110,76,44,0.28)']], 1, 4);
      b.markLine(pts, 5);
    }
    if (CAM.length) { const P = []; for (let k = 0; k < CAM.length; k += 3) P.push(CAM[k], CAM[k + 1]); b.add({ k: 'camels', z: 4, T: Float32Array.from(CAM) }, P, 4); }
    // massifs rocheux
    const ROCKS = [];
    const rock = (x, y, r) => {
      if (!b.place(x, y, r, 1.5, r * 0.8)) return;
      const p = [], f = [], n = 7, s = rnd() * 10;
      for (let k = 0; k < n; k++) { const a = k / n * TAU + rnd() * 0.4, rr = r * (0.7 + 0.5 * vnoise(s + k, s)); p.push(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
      for (let k = 0; k < n; k++) f.push(x + (p[2 * k] - x) * 0.55 - r * 0.18, y + (p[2 * k + 1] - y) * 0.55 - r * 0.2);
      ROCKS.push({ p, f, h: r * 0.7, x, y });
    };
    for (let m = 0; m < 18; m++) {
      const c = b.findSpot((x, y) => b.free(x, y) > 30 && !b.occAt(x, y), 40, (x, y) => hash2((x | 0) + m * 977, (y | 0) - m * 31) - b.free(x, y) * 0.002);
      if (!c) continue;
      for (let k = 0; k < 18; k++) rock(c[0] + (rnd() - 0.5) * 46, c[1] + (rnd() - 0.5) * 46, 2 + rnd() * 6);
    }
    b.scatter(30, 0.3, 5, (x, y, u) => rock(x, y, 0.8 + u * 1.6));
    // près de la piste : petits groupes de rochers (profondeur visible à vitesse de course)
    for (let s = 0; s < b.L; s += 55) for (const side of [-1, 1]) {
      if (rnd() > 0.45) continue;
      const p = b.tr.poseAt(s, side * (b.wallLat(s, side) + 12 + rnd() * 50));
      for (let k = 0; k < 4 + rnd() * 6; k++) rock(p.x + (rnd() - 0.5) * 22, p.y + (rnd() - 0.5) * 22, 1 + rnd() * 3.2);
    }
    for (let a = 0; a < ROCKS.length; a += 40) { const R = ROCKS.slice(a, a + 40), P = []; R.forEach((r) => P.push(...r.p)); b.add({ k: 'rocks', z: 4, R }, P, 4); }
    // cactus et broussailles
    const CA = [];
    b.scatter(19, 0.3, 9, (x, y, u) => { const r = 0.9 + u * 0.7; if (b.place(x, y, r * 1.6, 2, r)) CA.push(x, y, r, 3 + u * 2.5); });
    for (let a = 0; a < CA.length; a += 4 * 60) { const sub = CA.slice(a, a + 4 * 60), P = []; for (let k = 0; k < sub.length; k += 4) P.push(sub[k], sub[k + 1]); b.add({ k: 'cacti', z: 5, T: Float32Array.from(sub) }, P, 4); }
    const BU = [];
    b.scatter(14, 0.32, 13, (x, y, u, v) => { const r = 0.6 + u * 0.8; if (b.place(x, y, r, 1.5, r * 0.6)) BU.push(x, y, r, 0.7, Math.floor(v * 3)); });
    b.trees(BU, ['#8a8456', '#7a7a4e', '#99885a'], 'rgba(255,240,200,0.12)');
    for (let a = 0; a < PALM.length; a += 4 * 40) { const sub = PALM.slice(a, a + 4 * 40), P = []; for (let k = 0; k < sub.length; k += 4) P.push(sub[k], sub[k + 1]); b.add({ k: 'palms', z: 5, T: Float32Array.from(sub), fill: '#5f7d45' }, P, 8); }
  };

  // ---- Féerie : objets goofy, champignon géant, rivières de chocolat et de sirop, pavés pastel, châteaux
  PLANS.feerie = function (b) {
    const rnd = mulberry(99), tr = b.tr, g = b.g, L = g.L;
    const FZI = [];
    const fz = (x, y, r, kind, h, rot, margin) => {
      if (!b.place(x, y, r, margin == null ? 0.6 : margin, r)) return false;
      FZI.push({ k: 'fz', z: 5, x, y, r, kind, h, rot }); return true;
    };
    // monument : champignon géant au cœur de l'épingle (ignore la carte de dégagement : il remplit l'intérieur)
    const def = (TDR.TRACK_DEFS || {})[tr.id] || {};
    (def.landmarks || []).forEach((lm) => {
      const c = (tr.corners || []).find((cc) => cc.name === lm.corner);
      if (!c) return;
      const mid = (c.a + c.b) / 2, side = c.angle > 0 ? 1 : -1, p = tr.poseAt(mid, side * c.minRadius);
      const re = g.RE[side < 0 ? 0 : 1][b.idx(mid)], r = Math.max(3, c.minRadius - re - 0.2);
      b.occMark(p.x - r, p.y - r, p.x + r, p.y + r);
      FZI.push({ k: 'fz', z: 5, x: p.x, y: p.y, r, kind: lm.kind, h: 0.3, rot: 0 });
    });
    // tribune bonbon sur la ligne droite principale
    trackside(b, {
      stand: { gap: 2.5, depth: 16, roof: 0.4, h: 7, roofCss: '#ffb3d1', seat: '#c9b8e8', rib: 'rgba(255,255,255,0.6)',
        crowd: ['#ff6fae', '#7fd6ff', '#ffd84a', '#9ff0b8', '#c58cff', '#ffffff', '#ff9a5a'] },
      corners: ['T9'], cornerOpt: { gap: 3, depth: 12, roof: 0.35, roofCss: '#bfe8ff', seat: '#f4d9ff', rib: 'rgba(255,255,255,0.6)', crowd: ['#ff6fae', '#7fd6ff', '#ffd84a', '#9ff0b8', '#c58cff', '#ffffff'] },
    });
    // rivières : chocolat (lacs reliés, au cœur du circuit) et sirop (dehors, le long de la ligne droite)
    const bb = tr.bounds, P = (fx, fy) => [bb.minX + fx * (bb.maxX - bb.minX), bb.minY + fy * (bb.maxY - bb.minY)];
    const lakeA = b.findSpot((x, y) => b.inside(x, y), 20, (x, y) => b.free(x, y) - Math.hypot(x - P(0.25, 0.3)[0], y - P(0.25, 0.3)[1]) * 0.5);
    const lakeB = b.findSpot((x, y) => b.inside(x, y), 20, (x, y) => b.free(x, y) - Math.hypot(x - P(0.6, 0.55)[0], y - P(0.6, 0.55)[1]) * 0.5);
    const CHOCO = [[13, '#6b4a3a'], [10, '#5a3424'], [3, 'rgba(255,220,190,0.22)']];
    const lake = (c, R, fill, seed) => {
      const pts = blobPts(c[0], c[1], R, seed, 26, 0.3);
      b.add({ k: 'water', z: 1, pts, fill, shore: '#f3d7e6', slw: 2.2, gl: b.glints(pts, Math.round(R * 1.5), rnd), glc: 'rgba(255,230,200,0.35)' }, pts);
      b.occMark(c[0] - R, c[1] - R, c[0] + R, c[1] + R);
    };
    if (lakeA && lakeB) {
      const RA = Math.max(16, Math.min(52, b.free(lakeA[0], lakeA[1]) * 0.45)), RB = Math.max(16, Math.min(44, b.free(lakeB[0], lakeB[1]) * 0.45));
      const riv = [], n = 40, dx = lakeB[0] - lakeA[0], dy = lakeB[1] - lakeA[1], len = Math.hypot(dx, dy) || 1;
      for (let k = 0; k <= n; k++) { const t = k / n, w = Math.sin(t * Math.PI * 3) * 26 * Math.sin(t * Math.PI); riv.push(lakeA[0] + dx * t - dy / len * w, lakeA[1] + dy * t + dx / len * w); }
      b.line(riv, CHOCO, 1, 8); b.markLine(riv, 9);
      lake(lakeA, RA, '#5a3424', 21); lake(lakeB, RB, '#5a3424', 33);
    }
    const st = b.main, sm = (st.s0 + st.s1) / 2, F = b.frame(sm), EXT = b.EXT, wl = b.wallLat(sm, EXT);
    const nrm = F.P(0, EXT), ox = nrm[0] - F.x, oy = nrm[1] - F.y;
    const syr = [];
    for (let u = -1400; u <= 1400; u += 16) syr.push(...F.P(u, EXT * (wl + 95 + 22 * Math.sin(u / 120) + 9 * Math.sin(u / 37))));
    b.keepAway(syr, 26, ox, oy);
    b.line(syr, [[14, '#f6d6a0'], [11, '#d9932f'], [3.5, 'rgba(255,240,200,0.35)']], 1, 8); b.markLine(syr, 8);
    // châteaux (gros, dispersés) reliés par des chemins de pavés pastel
    const castles = [];
    for (let m = 0; m < 16; m++) {
      const c = b.findSpot((x, y) => b.free(x, y) > 26 && !b.occAt(x, y) && castles.every((q) => Math.hypot(q[0] - x, q[1] - y) > 105), 22, (x, y) => hash2((x | 0) + m * 131, (y | 0) * 3) - Math.max(0, b.free(x, y) - 140) * 0.01);
      if (!c) break;
      const r = 9 + rnd() * 6;
      if (fz(c[0], c[1], r, 'castle', rnd(), (rnd() - 0.5) * 0.4, 4)) castles.push(c);
    }
    castles.sort((p, q) => p[0] - q[0]);
    for (let k = 0; k + 1 < castles.length; k++) {
      const A = castles[k], Bq = castles[k + 1], pts = [], dx = Bq[0] - A[0], dy = Bq[1] - A[1], len = Math.hypot(dx, dy);
      if (len > 420) continue;
      let ok = true;
      for (let t = 0; t <= 1.0001; t += 1 / 24) { const w = Math.sin(t * Math.PI * 2) * 18, x = A[0] + dx * t - dy / len * w, y = A[1] + dy * t + dx / len * w; if (b.free(x, y) < 4) ok = false; pts.push(x, y); }
      if (!ok) continue;
      b.line(pts, [[6, '#e9d8f0'], [4.6, '#ffc9e0', [0.8, 0.6]], [4.6, '#c4e2ff', [0.8, 1.4]]], 0, 4);
    }
    // semis goofy le long de la piste (comme avant, un peu plus dense) + au loin
    const KINDS = ['mushroom', 'mushroom', 'mushroom', 'lollipop', 'lollipop', 'cloud', 'cloud', 'star', 'star', 'castle', 'tree', 'tree'];
    let n = 0;
    for (let s = 0; s < L; s += 8) for (const side of [-1, 1]) {
      n++;
      const h = hash2(n * 17 + 3, Math.floor(s) * 7 + (side > 0 ? 1 : 0));
      if (h > 0.68) continue;
      const kind = KINDS[Math.floor(hash2(n, 99) * KINDS.length)];
      const r = kind === 'castle' ? 5 + 2 * h : kind === 'tree' ? 4.5 + 3 * h : 2.2 + 4 * h;
      const lat = side * (b.wallLat(s, side) + 1.2 + r + hash2(n, 5) * 16), p = tr.poseAt(s, lat);
      if (fz(p.x, p.y, r, kind, hash2(n, 7), (hash2(n, 11) - 0.5) * 0.8 + p.heading + Math.PI / 2)) FZI[FZI.length - 1].near = true;
    }
    b.scatter(26, 0.5, 21, (x, y, u, v) => {
      const kind = KINDS[Math.floor(v * KINDS.length)], r = kind === 'castle' ? 5 + 3 * u : kind === 'tree' ? 4.5 + 3 * u : 2.4 + 4 * u;
      fz(x, y, r, kind, u, (v - 0.5) * 2);
    });
    FZI.forEach((it) => b.add(it, [it.x, it.y], it.r * 2.2 + 1.5));
    // lucioles (calque dynamique) : autour des objets proches de la piste (≤ 600 : < 0,3 ms par image)
    FZI.forEach((d, k) => {
      if (!d.near || hash2(k, 23) > 0.45 || b.fireflies.length >= 600) return;
      for (let m = 0; m < 2; m++) {
        const a = hash2(k, 31 + m) * TAU, rr = d.r + 1 + hash2(k, 41 + m) * 4;
        b.fireflies.push({ x: d.x + Math.cos(a) * rr, y: d.y + Math.sin(a) * rr, ph: hash2(k, 51 + m) * 6.28, w: 1.2 + hash2(k, 61 + m) * 2.2 });
      }
    });
  };

  // ---------------------------------------------------------------- scène
  const SHADOW_CSS = { vallee: 'rgba(12,24,8,0.32)', port: 'rgba(8,10,18,0.27)', dunes: 'rgba(96,58,24,0.30)', feerie: 'rgba(10,16,40,0.32)' };

  function build(track, theme, dom) {
    const t0 = performance.now();
    const b = new Builder(track, dom);
    const tFree = performance.now() - t0;
    const plan = PLANS[theme];
    if (plan) plan(b);
    // index par tuile, trié par couche
    const bins = new Map(), TS = dom.ts;
    for (const it of b.items) {
      const tx0 = Math.floor((it.x0 - dom.x0) / TS), tx1 = Math.floor((it.x1 - dom.x0) / TS);
      const ty0 = Math.floor((it.y0 - dom.y0) / TS), ty1 = Math.floor((it.y1 - dom.y0) / TS);
      for (let tx = Math.max(0, tx0); tx <= tx1; tx++) for (let ty = Math.max(0, ty0); ty <= ty1; ty++) {
        const key = tx * 4096 + ty;
        let l = bins.get(key); if (!l) bins.set(key, l = []);
        l.push(it);
      }
    }
    for (const l of bins.values()) l.sort((p, q) => p.z - q.z);
    const shadowCss = SHADOW_CSS[theme] || SHADOW_CSS.vallee;
    const fireflies = b.fireflies, over = b.over;
    const scene = {
      bins, fireflies,
      ground: GROUND[theme] || null,
      stats: { items: b.items.length, fireflies: fireflies.length, overlays: over.length, buildMs: 0, freeMs: tFree },
      drawTile(c, key) {
        const list = bins.get(key);
        if (!list) return false;
        const P = TDR.Scenery.prof;
        if (P) { // profilage (tests) : temps par type d'objet
          for (const it of list) { const t = performance.now(); if (it.z >= 3 && SHADOW[it.k]) { c.beginPath(); SHADOW[it.k](c, it); c.fill(); } DRAW[it.k](c, it); P[it.k] = (P[it.k] || 0) + performance.now() - t; }
          return true;
        }
        let k = 0;
        for (; k < list.length && list[k].z < 3; k++) DRAW[list[k].k](c, list[k]);
        if (k < list.length) {
          c.beginPath();
          for (let m = k; m < list.length; m++) { const f = SHADOW[list[m].k]; if (f) f(c, list[m]); }
          c.fillStyle = shadowCss; c.fill();
          for (let m = k; m < list.length; m++) DRAW[list[m].k](c, list[m]);
        }
        return true;
      },
      hasTile(key) { return bins.has(key); },
      // calque dynamique (coordonnées monde) : lucioles, passerelles (au-dessus des voitures)
      drawDynamic(ctx, cam, rad) {
        const z = cam.zoom;
        if (fireflies.length) {
          const t = performance.now() / 1000, r1 = Math.max(0.22, 1.6 / z), r2 = r1 * 3.2, R2 = rad * rad;
          ctx.save();
          for (let k = 0; k < fireflies.length; k++) {
            const f = fireflies[k], dx = f.x - cam.x, dy = f.y - cam.y;
            if (dx * dx + dy * dy > R2) continue;
            const a = Math.sin(t * f.w + f.ph);
            if (a <= 0.05) continue;
            const x = f.x + Math.sin(t * 0.6 + f.ph) * 1.6, y = f.y + Math.cos(t * 0.45 + f.ph * 1.3) * 1.6;
            ctx.globalAlpha = a * 0.28; ctx.fillStyle = '#d8ff7a';
            ctx.beginPath(); ctx.arc(x, y, r2, 0, TAU); ctx.fill();
            ctx.globalAlpha = a; ctx.fillStyle = '#fbffd0';
            ctx.beginPath(); ctx.arc(x, y, r1, 0, TAU); ctx.fill();
          }
          ctx.restore();
        }
        for (const o of over) {
          const mx = (o.x0 + o.x1) / 2 - cam.x, my = (o.y0 + o.y1) / 2 - cam.y;
          if (mx * mx + my * my > (rad + 40) * (rad + 40)) continue;
          const a = Math.atan2(o.y1 - o.y0, o.x1 - o.x0), len = Math.hypot(o.x1 - o.x0, o.y1 - o.y0);
          ctx.save();
          ctx.translate(o.x0, o.y0); ctx.rotate(a);
          ctx.globalAlpha = 0.22; ctx.fillStyle = '#000'; ctx.fillRect(0 + 3 * SUNX, -o.w / 2 + 3 * SUNY, len, o.w); // ombre légère
          ctx.globalAlpha = 0.62;
          ctx.fillStyle = '#cfcac0'; ctx.fillRect(0, -o.w / 2, len, o.w);
          ctx.fillStyle = '#8f8a80'; ctx.fillRect(0, -o.w / 2, len, 0.35); ctx.fillRect(0, o.w / 2 - 0.35, len, 0.35);
          ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 0.12; ctx.beginPath();
          for (let x = 1.5; x < len; x += 1.5) { ctx.moveTo(x, -o.w / 2 + 0.35); ctx.lineTo(x, o.w / 2 - 0.35); }
          ctx.stroke();
          ctx.restore();
        }
      },
    };
    scene.stats.buildMs = performance.now() - t0;
    return scene;
  }

  TDR.Scenery = { build, GROUND, SUN: { x: SUNX, y: SUNY } };
})();
