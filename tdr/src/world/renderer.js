(function () {
  'use strict';
  // Agent MONDE — rendu Canvas 2D vue de dessus. Contrat : CONTRACTS.md §2.
  //
  // Le décor est pré-rendu dans des tuiles hors écran (128 m × 128 m, 4 px/m), générées à la
  // demande pixel par pixel à partir de la MÊME géométrie que track.surfaceAt (ce que l'on voit
  // est exactement ce que la physique ressent), puis gardées en cache LRU.
  // Les traces de pneus sont tamponnées directement dans les tuiles (calque persistant) et
  // conservées dans un buffer circulaire pour être réappliquées si une tuile est régénérée.
  const TDR = window.TDR;

  const PPM = 4;              // pixels de texture par mètre
  const TS = 128;             // taille d'une tuile (m)
  const TP = TS * PPM;        // 512 px
  const PAD = 2;              // marge (px) pour éviter les joints entre tuiles
  const TSZ = TP + 2 * PAD;
  const PX = 1 / PPM;
  const MAX_TILES = 90;
  const SKID_CAP = 24000;
  const MARGIN = 3 * TS;      // décor : domaine des tuiles élargi de 384 m au-delà des murs
  const CG = 8;               // sol : échantillon tous les 8 px (2 m), interpolé
  const NCG = Math.ceil(TSZ / CG) + 2;
  const CGX = new Int32Array(TSZ), CGF = new Float32Array(TSZ);
  for (let p = 0; p < TSZ; p++) { const f = (p + 0.5) / CG; CGX[p] = Math.floor(f); CGF[p] = f - CGX[p]; }

  // Ambiances visuelles par circuit (track.theme). out = fond au-delà du domaine des tuiles
  // (le sol hors piste lui-même vient de TDR.Scenery.GROUND : bruit basse fréquence).
  const THEMES = {
    vallee: { out: [54, 82, 46], asphalt: [68, 70, 75], runoff: 'grass', barrier: 'rail', gravel: [198, 178, 136] },
    port: {
      out: [66, 67, 71], asphalt: [50, 52, 57], runoff: 'sidewalk', barrier: 'concrete', gravel: [150, 140, 120],
      tecpro: true, streetMarks: true,
    },
    dunes: { out: [210, 180, 130], asphalt: [80, 78, 78], runoff: 'sand', barrier: 'rail', gravel: [168, 122, 88], drift: true },
    // forêt enchantée en sucre : asphalte violet nuit pailleté, mousse pastel, billes de sucre,
    // barrières de guimauve, vibreurs sucre d'orge, décor goofy, panneaux nuage, lucioles
    feerie: {
      out: [46, 80, 102], asphalt: [58, 42, 92], runoff: 'moss', barrier: 'marshmallow', gravel: [250, 226, 238],
      sparkle: true, sugar: true, kerb: [[255, 118, 180], [255, 246, 250]], kerbDiag: true,
      boards: 'cloud',
    },
  };
  // calques de composition du décor (partagés : la finition d'une tuile est synchrone)
  let DECO_CV = null, MASK_CV = null;
  function decoCanvases() {
    if (!DECO_CV) {
      DECO_CV = document.createElement('canvas'); DECO_CV.width = DECO_CV.height = TSZ;
      MASK_CV = document.createElement('canvas'); MASK_CV.width = MASK_CV.height = TSZ;
    }
    return [DECO_CV, MASK_CV];
  }
  const SUGAR = [[255, 140, 186], [140, 196, 255], [255, 226, 110], [160, 236, 186], [200, 160, 255]];

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // effets partagés monde (lus par la caméra) : impact = plus gros choc mur depuis la dernière image (N·s)
  const FX = TDR.worldFx = TDR.worldFx || { impact: 0 };
  const SPARK_CAP = 400;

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

  // ------------------------------------------------------------------ voiture
  const LIVERY = { body: '#0f6f74', body2: '#0b5357', accent: '#ff7a1f', carbon: '#17191d', white: '#f2f2f2', helmet: '#ffd21f' };
  const GHOST_LIVERY = { body: '#dfe6ee', body2: '#b9c3ce', accent: '#ffffff', carbon: '#8a94a0', white: '#ffffff', helmet: '#ffffff' };

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function poly(ctx, pts, mirror) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
    if (mirror) for (let k = pts.length - 1; k >= 0; k--) ctx.lineTo(pts[k][0], -pts[k][1]);
    ctx.closePath();
  }

  // Géométrie locale (x avant, y droite) dérivée de dims + positions réelles des roues si dispo.
  function carGeom(dims, car) {
    const wb = dims.wheelbase || 3.6, tw = dims.trackWidth || 1.6, L = dims.length || 5.6;
    let fa = wb / 2, ra = -wb / 2, fy = tw / 2, ry = tw / 2;
    if (car && car.wheels && car.wheels.length === 4 && typeof car.wheels[0].x === 'number') {
      const c = Math.cos(car.heading), s = Math.sin(car.heading);
      const loc = car.wheels.map((w) => {
        const dx = w.x - car.x, dy = w.y - car.y;
        return [dx * c + dy * s, -dx * s + dy * c];
      });
      const fa2 = (loc[0][0] + loc[1][0]) / 2, ra2 = (loc[2][0] + loc[3][0]) / 2;
      // garde-fou : on n'utilise les positions que si elles sont cohérentes avec dims
      if (Math.abs(fa2 - ra2 - wb) < 0.5 && isFinite(fa2)) {
        fa = fa2; ra = ra2;
        fy = Math.abs(loc[1][1] - loc[0][1]) / 2; ry = Math.abs(loc[3][1] - loc[2][1]) / 2;
      }
    }
    const ov = (L - (fa - ra)) / 2;
    return { fa, ra, fy, ry, front: fa + ov, rear: ra - ov, W: dims.width || 2.0 };
  }

  function drawCarBody(ctx, g, steer, C) {
    const { fa, ra, fy, ry, front, rear } = g;
    const fTw = 0.3, fTl = 0.68, rTw = 0.4, rTl = 0.72;
    const wingHalf = Math.min(g.W / 2, fy + fTw / 2);

    // plancher
    ctx.fillStyle = C.carbon;
    poly(ctx, [[fa - 0.45, 0.5], [fa - 0.95, 0.8], [ra + 0.95, 0.8], [ra + 0.25, 0.48], [ra + 0.1, 0.3]], true);
    ctx.fill();

    // suspensions
    ctx.strokeStyle = '#2a2d33'; ctx.lineWidth = 0.06;
    ctx.beginPath();
    ctx.moveTo(fa + 0.15, -0.15); ctx.lineTo(fa, -fy); ctx.moveTo(fa - 0.25, -0.2); ctx.lineTo(fa, -fy);
    ctx.moveTo(fa + 0.15, 0.15); ctx.lineTo(fa, fy); ctx.moveTo(fa - 0.25, 0.2); ctx.lineTo(fa, fy);
    ctx.moveTo(ra + 0.35, -0.3); ctx.lineTo(ra, -ry); ctx.moveTo(ra - 0.1, -0.2); ctx.lineTo(ra, -ry);
    ctx.moveTo(ra + 0.35, 0.3); ctx.lineTo(ra, ry); ctx.moveTo(ra - 0.1, 0.2); ctx.lineTo(ra, ry);
    ctx.stroke();

    // pneus
    const tyre = (x, y, l, w, ang) => {
      ctx.save();
      ctx.translate(x, y);
      if (ang) ctx.rotate(ang);
      ctx.fillStyle = '#101113';
      rr(ctx, -l / 2, -w / 2, l, w, 0.08); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(-l / 2 + 0.06, -w / 2 + 0.04, l - 0.12, 0.05);
      ctx.fillStyle = C.helmet; // bande de flanc (gomme)
      ctx.fillRect(-0.04, -w / 2, 0.08, w);
      ctx.restore();
    };
    tyre(fa, -fy, fTl, fTw, steer); tyre(fa, fy, fTl, fTw, steer);
    tyre(ra, -ry, rTl, rTw, 0); tyre(ra, ry, rTl, rTw, 0);

    // pontons
    ctx.fillStyle = C.body2;
    poly(ctx, [[fa - 1.0, 0.36], [fa - 1.1, 0.68], [fa - 1.75, 0.72], [ra + 1.25, 0.6], [ra + 0.55, 0.26]], true);
    ctx.fill();
    ctx.fillStyle = C.carbon; // entrées d'air
    ctx.fillRect(fa - 1.16, -0.7, 0.1, 0.28); ctx.fillRect(fa - 1.16, 0.42, 0.1, 0.28);

    // coque / capot moteur
    ctx.fillStyle = C.body;
    poly(ctx, [[front - 0.12, 0.07], [fa + 0.25, 0.12], [fa - 0.2, 0.17], [fa - 0.95, 0.3], [fa - 1.9, 0.33],
      [ra + 1.1, 0.26], [ra + 0.3, 0.13], [rear + 0.35, 0.08]], true);
    ctx.fill();
    // bande d'accent le long de l'épine
    ctx.fillStyle = C.accent;
    poly(ctx, [[front - 0.13, 0.03], [fa - 0.9, 0.06], [fa - 1.0, 0.0]], true); ctx.fill();
    poly(ctx, [[fa - 1.95, 0.08], [ra + 0.3, 0.05], [rear + 0.4, 0.02]], true); ctx.fill();
    // bout du nez
    ctx.fillStyle = C.white;
    poly(ctx, [[front - 0.12, 0.07], [front - 0.38, 0.09], [front - 0.38, 0.0]], true); ctx.fill();

    // cockpit + pilote
    ctx.fillStyle = '#0a0a0c';
    ctx.beginPath(); ctx.ellipse(fa - 1.48, 0, 0.4, 0.22, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = C.helmet;
    ctx.beginPath(); ctx.arc(fa - 1.58, 0, 0.14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1d1f24';
    ctx.fillRect(fa - 1.5, -0.08, 0.05, 0.16); // visière
    // halo
    ctx.strokeStyle = C.carbon; ctx.lineWidth = 0.07;
    ctx.beginPath(); ctx.ellipse(fa - 1.5, 0, 0.34, 0.26, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 0.09;
    ctx.beginPath(); ctx.moveTo(fa - 1.16, 0); ctx.lineTo(fa - 0.92, 0); ctx.stroke();

    // rétroviseurs
    ctx.fillStyle = C.body;
    ctx.fillRect(fa - 1.2, -0.56, 0.1, 0.16); ctx.fillRect(fa - 1.2, 0.4, 0.1, 0.16);

    // aileron avant
    ctx.fillStyle = C.carbon;
    ctx.fillRect(front - 0.46, -wingHalf, 0.4, wingHalf * 2);
    ctx.fillStyle = C.accent;
    ctx.fillRect(front - 0.1, -wingHalf, 0.08, wingHalf * 2);
    ctx.fillStyle = C.body;
    ctx.fillRect(front - 0.34, -wingHalf, 0.1, wingHalf * 2);
    ctx.fillStyle = C.white;
    ctx.fillRect(front - 0.5, -wingHalf, 0.5, 0.05); ctx.fillRect(front - 0.5, wingHalf - 0.05, 0.5, 0.05);

    // aileron arrière
    const rwHalf = 0.5;
    ctx.fillStyle = C.carbon;
    ctx.fillRect(rear, -rwHalf, 0.4, rwHalf * 2);
    ctx.fillStyle = C.body;
    ctx.fillRect(rear + 0.05, -rwHalf, 0.16, rwHalf * 2);
    ctx.fillStyle = C.accent;
    ctx.fillRect(rear, -rwHalf - 0.04, 0.48, 0.07); ctx.fillRect(rear, rwHalf - 0.03, 0.48, 0.07);
    ctx.fillStyle = '#ff2a2a';
    ctx.fillRect(rear - 0.03, -0.05, 0.05, 0.1); // feu de pluie
  }

  function carSilhouette(ctx, g) {
    const { fa, ra, fy, ry, front, rear } = g;
    const wingHalf = Math.min(g.W / 2, fy + 0.15);
    ctx.beginPath();
    ctx.rect(front - 0.46, -wingHalf, 0.46, wingHalf * 2);
    ctx.rect(rear, -0.52, 0.45, 1.04);
    ctx.rect(fa - 0.34, -fy - 0.15, 0.68, fy * 2 + 0.3);
    ctx.rect(ra - 0.36, -ry - 0.2, 0.72, ry * 2 + 0.4);
    ctx.moveTo(front - 0.3, -0.12); ctx.lineTo(fa - 1.0, -0.72); ctx.lineTo(ra + 0.6, -0.72);
    ctx.lineTo(rear + 0.3, -0.12); ctx.lineTo(rear + 0.3, 0.12); ctx.lineTo(ra + 0.6, 0.72);
    ctx.lineTo(fa - 1.0, 0.72); ctx.lineTo(front - 0.3, 0.12); ctx.closePath();
  }

  // ------------------------------------------------------------------ panneaux nuage (thème féerie)
  // contour de nuage autour d'un rectangle w×h centré (en px), grossi de `grow`, décalé de (ox, oy)
  function cloudPath(c, w, h, grow, ox, oy) {
    c.beginPath();
    c.rect(-w / 2 + ox - grow, -h / 2 + oy - grow, w + 2 * grow, h + 2 * grow);
    const r = h * 0.32 + grow;
    for (let k = 0; k < 3; k++) {
      const x = ox - w / 2 + w * (k + 0.5) / 3;
      c.moveTo(x + r, oy - h / 2); c.arc(x, oy - h / 2, r, 0, Math.PI * 2);
      c.moveTo(x + r, oy + h / 2); c.arc(x, oy + h / 2, r, 0, Math.PI * 2);
    }
    const rs = h * 0.42 + grow;
    c.moveTo(ox - w / 2 + rs, oy); c.arc(ox - w / 2, oy, rs, 0, Math.PI * 2);
    c.moveTo(ox + w / 2 + rs, oy); c.arc(ox + w / 2, oy, rs, 0, Math.PI * 2);
  }


  // ------------------------------------------------------------------ Renderer
  class Renderer {
    constructor(track) {
      this.track = track;
      this.geo = track.geo;
      this.theme = THEMES[track.theme] || THEMES[track.id] || THEMES.vallee;
      this.outCss = 'rgb(' + this.theme.out.join(',') + ')';
      const b = track.bounds;
      this.OX = Math.floor(b.minX / TS) * TS;
      this.OY = Math.floor(b.minY / TS) * TS;
      this.NTX = Math.ceil((b.maxX - this.OX) / TS);
      this.NTY = Math.ceil((b.maxY - this.OY) / TS);
      this.tiles = new Map();
      this.emptyTiles = new Set();
      this.stats = { tiles: 0, genCount: 0, genMsTotal: 0, lastGenMs: 0 };
      this._frame = 0;

      // repères peints / panneaux
      const L = track.length;
      this.slots = (track.gridSlots || []).map((sl) => ({ ds: sl.s - L, lat: sl.lateral }));
      // panneaux peints dans les tuiles : uniquement les repères de secteur
      // (les panneaux de distance de freinage sont dessinés dans le calque dynamique, cf. _buildBrakeBoards)
      this.boards = [];
      this._buildBrakeBoards();
      (track.sectors || []).forEach((s) => {
        this.boards.push({ s, side: -1, bars: 0, color: '#ffd21f' });
        this.boards.push({ s, side: 1, bars: 0, color: '#ffd21f' });
      });

      // traces de pneus (buffer circulaire)
      this.sk = {
        x1: new Float32Array(SKID_CAP), y1: new Float32Array(SKID_CAP),
        x2: new Float32Array(SKID_CAP), y2: new Float32Array(SKID_CAP),
        w: new Float32Array(SKID_CAP), a: new Float32Array(SKID_CAP), kind: new Uint8Array(SKID_CAP),
      };
      this.skHead = 0; this.skCount = 0; this.skPending = [];
      this._wp = [0, 1, 2, 3].map(() => ({ active: false, x: 0, y: 0, a: 0 }));

      this._mini = null;
      this.sparks = [];
      this._lastT = null;

      // décor (src/world/scenery.js, facultatif) : domaine des tuiles élargi au-delà des murs
      this.scene = null;
      if (TDR.Scenery) {
        this.OX -= MARGIN; this.OY -= MARGIN; this.NTX += 2 * MARGIN / TS; this.NTY += 2 * MARGIN / TS;
        const t0 = performance.now();
        try {
          this.scene = TDR.Scenery.build(track, track.theme || track.id, { x0: this.OX, y0: this.OY, x1: this.OX + this.NTX * TS, y1: this.OY + this.NTY * TS, ts: TS });
        } catch (e) { console.error('[MONDE] décor', e); this.scene = null; }
        this.stats.sceneMs = performance.now() - t0;
        this.decoStats = this.scene ? this.scene.stats : null;
      }
      this.groundFn = this.scene && this.scene.ground;
      // marquages de rue (urbain) : passages piétons à la sortie des virages
      if (this.theme.streetMarks) {
        const g = this.geo, ZB = this.zebra = new Uint8Array(g.N);
        (track.corners || []).forEach((c) => {
          for (let s = c.b + 10; s < c.b + 14.5; s += g.ds * 0.5) ZB[Math.min(g.N - 1, Math.floor((((s % L) + L) % L) / g.ds))] = 1;
        });
      }
    }
    // ---------------------------------------------------------------- panneaux de freinage
    // Estimation grossière du profil de vitesse (adhérence latérale ~3,5 g, 330 km/h max,
    // freinage ~3,5 g, accélération ~0,9 g) pour repérer les virages qui imposent un vrai freinage.
    _speedProfile() {
      const g = this.geo, N = g.N, ds = g.ds;
      const aLat = 3.5 * 9.81, vTop = 92, acc = 9, dec = 35;
      const v = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        let k = 0;
        for (let j = -3; j <= 3; j++) k += g.KAPPA[(i + j + N) % N];
        k = Math.abs(k / 7);
        v[i] = Math.min(vTop, Math.sqrt(aLat / Math.max(k, 1e-6)));
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < N; i++) { const p = (i - 1 + N) % N; v[i] = Math.min(v[i], Math.sqrt(v[p] * v[p] + 2 * acc * ds)); }
        for (let i = N - 1; i >= 0; i--) { const n = (i + 1) % N; v[i] = Math.min(v[i], Math.sqrt(v[n] * v[n] + 2 * dec * ds)); }
      }
      return v;
    }

    _buildBrakeBoards() {
      const tr = this.track, g = this.geo, L = g.L;
      const corners = tr.corners || [];
      const v = this._speedProfile();
      const idx = (s) => Math.min(g.N - 1, Math.floor((((s % L) + L) % L) / g.ds));
      const REQUIRED = tr.brakeCorners || [];
      const DISTS = [300, 200, 150, 100, 50];
      const inCorner = (s) => corners.some((c) => {
        let x = s; if (x < c.a - L / 2) x += L; else if (x > c.b + L / 2) x -= L;
        return x >= c.a - 5 && x <= c.b + 5;
      });
      this.brakeBoards = [];
      this.brakeInfo = [];
      corners.forEach((c, ci) => {
        // approche = de la sortie du virage précédent jusqu'à l'entrée de celui-ci
        const prev = corners[(ci - 1 + corners.length) % corners.length];
        const approach = ((c.a - prev.b) % L + L) % L;
        let vMin = Infinity, vIn = 0;
        for (let s = c.a; s <= c.b; s += g.ds) vMin = Math.min(vMin, v[idx(s)]);
        for (let s = c.a - approach; s <= c.a; s += g.ds) vIn = Math.max(vIn, v[idx(s)]);
        const dropKmh = (vIn - vMin) * 3.6;
        const use = REQUIRED.includes(c.name) || dropKmh > 80;
        this.brakeInfo.push({ name: c.name, entryKmh: Math.round(vIn * 3.6), minKmh: Math.round(vMin * 3.6), dropKmh: Math.round(dropKmh), boards: use });
        if (!use) return;
        DISTS.forEach((d) => {
          const s = c.a - d;
          if (d > approach - 5 || inCorner(s)) return; // jamais avant la sortie du virage précédent
          const i = idx(s);
          for (const side of [-1, 1]) {
            const sd = side < 0 ? 0 : 1;
            // dégagement étroit (urbain) : un seul panneau, à l'extérieur du virage qui arrive
            if (g.RE[sd][i] - g.KE[sd][i] < 8 && side === (c.angle > 0 ? 1 : -1)) continue;
            this.brakeBoards.push({ s, d, side, ke: g.KE[sd][i], re: g.RE[sd][i], corner: c.name });
          }
          if (d === 100) this.brakeBoards.push({ s, d, side: 0, line: true, hw: g.HW[i] });
        });
      });
      // positions monde précalculées
      for (const b of this.brakeBoards) {
        const p = tr.poseAt(b.s, 0);
        b.x = p.x; b.y = p.y; b.h = p.heading;
        b.nx = -Math.sin(p.heading); b.ny = Math.cos(p.heading);
      }
      // pas de panneaux qui se chevauchent entre deux portions voisines du circuit (urbain)
      const kept = [];
      for (const b of this.brakeBoards) {
        if (!b.line) {
          const narrow = b.re - b.ke < 8;
          const lat = b.side * (narrow ? b.re + g.BARRIER + 3.5 : b.ke + 3.8);
          b.cx = b.x + b.nx * lat; b.cy = b.y + b.ny * lat;
          if (kept.some((o) => !o.line && o.corner !== b.corner && Math.hypot(o.cx - b.cx, o.cy - b.cy) < 14)) continue;
        }
        kept.push(b);
      }
      this.brakeBoards = kept;
    }

    // Dessin dans le calque dynamique (contexte en coordonnées monde) : taille mini à l'écran,
    // texte orienté dans le sens de la course (lisible en mode 'chase').
    _drawBrakeBoards(ctx, cam, rad) {
      const z = cam.zoom;
      const wPx = Math.max(4 * z, 38), hPx = Math.max(2.5 * z, 24); // taille écran (px CSS)
      const wM = wPx / z, hM = hPx / z;                              // taille monde (m)
      const fontPx = Math.round(hPx * 0.72);
      const cloud = this.theme.boards === 'cloud';
      ctx.save();
      for (const b of this.brakeBoards) {
        const dx = b.x - cam.x, dy = b.y - cam.y;
        if (dx * dx + dy * dy > (rad + 12) * (rad + 12)) continue;
        if (b.line) { // repère pointillé transversal sur l'asphalte (panneau 100)
          const hw = b.hw - 0.6;
          ctx.save();
          ctx.strokeStyle = 'rgba(255,255,255,0.55)';
          ctx.lineWidth = Math.max(0.3, 1.5 / z);
          ctx.setLineDash([1.0, 1.0]);
          ctx.beginPath();
          ctx.moveTo(b.x - b.nx * hw, b.y - b.ny * hw);
          ctx.lineTo(b.x + b.nx * hw, b.y + b.ny * hw);
          ctx.stroke();
          ctx.restore();
          continue;
        }
        // centre : bord intérieur du panneau 0,8 m après le vibreur (ou le bord de piste) ;
        // si le dégagement est trop étroit (circuit urbain), panneau fixé derrière le mur
        const narrow = b.re - b.ke < wM + 1.6;
        const half = wM / 2 + (cloud ? (hPx * 0.42 + Math.max(2, hPx * 0.09)) / z : 0); // demi-largeur hors tout
        const lat = b.side * (narrow ? b.re + this.geo.BARRIER + 0.3 + half : b.ke + 0.8 + half);
        const cx = b.x + b.nx * lat, cy = b.y + b.ny * lat;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(b.h + Math.PI / 2); // x local = droite de la piste, -y local = sens de la course
        ctx.scale(1 / z, 1 / z);        // unités = pixels écran
        // ombre portée (soleil fixe dans le monde : décalage tourné dans le repère local)
        const ang = -(b.h + Math.PI / 2), sox = 0.35 * z + 2, soy = 0.45 * z + 2;
        const ox = sox * Math.cos(ang) - soy * Math.sin(ang), oy = sox * Math.sin(ang) + soy * Math.cos(ang);
        if (cloud) { // panneau nuage : même taille utile, contour épais, chiffres violet nuit
          const lw = Math.max(2, hPx * 0.09);
          ctx.fillStyle = 'rgba(20,10,50,0.35)'; cloudPath(ctx, wPx, hPx, 0, ox, oy); ctx.fill();
          ctx.fillStyle = '#3a1d6e'; cloudPath(ctx, wPx, hPx, lw, 0, 0); ctx.fill();
          ctx.fillStyle = '#ffffff'; cloudPath(ctx, wPx, hPx, 0, 0, 0); ctx.fill();
          ctx.fillStyle = '#3a1d6e';
        } else {
          ctx.fillStyle = 'rgba(0,0,0,0.38)';
          ctx.fillRect(-wPx / 2 + ox, -hPx / 2 + oy, wPx, hPx);
          // panneau
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(-wPx / 2, -hPx / 2, wPx, hPx);
          ctx.lineWidth = Math.max(2, hPx * 0.09);
          ctx.strokeStyle = '#111111';
          ctx.strokeRect(-wPx / 2 + ctx.lineWidth / 2, -hPx / 2 + ctx.lineWidth / 2, wPx - ctx.lineWidth, hPx - ctx.lineWidth);
          ctx.fillStyle = '#111111';
        }
        ctx.font = '900 ' + fontPx + 'px "Arial Black", "Segoe UI", Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(b.d), 0, hPx * 0.04, wPx * 0.86);
        ctx.restore();
      }
      ctx.restore();
    }

    // ---------------------------------------------------------------- traces de pneus
    recordSkids(car) {
      // chocs contre les murs : étincelles + secousse caméra (car.collision est remis à 0 à chaque pas)
      const col = car && car.collision;
      if (col && col.impulse > 0) {
        FX.impact = Math.max(FX.impact, col.impulse);
        if (col.impulse > 250) this._spawnSparks(col.x, col.y, car, col.impulse);
      }
      const ws = car && car.wheels;
      if (!ws) return;
      const speed = typeof car.speed === 'number' ? car.speed : Math.hypot(car.vx || 0, car.vy || 0);
      for (let i = 0; i < 4 && i < ws.length; i++) {
        const wh = ws[i], p = this._wp[i];
        if (!wh || typeof wh.x !== 'number') { p.active = false; continue; }
        const st = wh.surface && wh.surface.type;
        let a = 0, kind = 0;
        if (speed > 2 && st !== 'wall') {
          if (wh.locked) a = 0.5;
          else if (wh.grip > 0.9) a = 0.1 + 0.3 * clamp((wh.grip - 0.9) / 0.1, 0, 1);
          const sr = Math.abs(wh.slipRatio || 0);
          if (sr > 0.2) a = Math.max(a, 0.2 + 0.3 * clamp((sr - 0.2) / 0.3, 0, 1)); // patinage
          if (st === 'grass' || st === 'gravel') { kind = 1; if (speed > 4) a = Math.max(a, 0.22); }
        }
        if (a > 0) {
          const dx = wh.x - p.x, dy = wh.y - p.y, d2 = dx * dx + dy * dy;
          if (!p.active || d2 > 25) { p.active = true; p.x = wh.x; p.y = wh.y; p.a = a; p.kind = kind; continue; }
          if (d2 >= 0.09) {
            this._pushSkid(p.x, p.y, wh.x, wh.y, i < 2 ? 0.3 : 0.4, (a + p.a) / 2, kind);
            p.x = wh.x; p.y = wh.y; p.a = a;
          }
        } else p.active = false;
      }
    }

    _spawnSparks(x, y, car, impulse) {
      const n = Math.min(24, 4 + Math.floor(impulse / 400));
      const vx = car.vx || 0, vy = car.vy || 0;
      for (let k = 0; k < n; k++) {
        if (this.sparks.length >= SPARK_CAP) this.sparks.shift();
        const ang = Math.random() * Math.PI * 2, sp = 4 + Math.random() * 14;
        this.sparks.push({
          x, y, vx: vx * 0.6 + Math.cos(ang) * sp, vy: vy * 0.6 + Math.sin(ang) * sp,
          life: 0.25 + Math.random() * 0.45, age: 0,
        });
      }
    }

    _drawSparks(ctx, dt) {
      const P = this.sparks;
      if (!P.length) return;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineWidth = 0.12;
      let w = 0;
      for (let k = 0; k < P.length; k++) {
        const p = P[k];
        p.age += dt;
        if (p.age >= p.life) continue;
        const damp = Math.exp(-3 * dt);
        p.vx *= damp; p.vy *= damp;
        p.x += p.vx * dt; p.y += p.vy * dt;
        const f = 1 - p.age / p.life;
        ctx.strokeStyle = 'rgba(255,' + Math.round(170 + 80 * f) + ',' + Math.round(60 * f) + ',' + f.toFixed(2) + ')';
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03); ctx.stroke();
        P[w++] = p;
      }
      P.length = w;
      ctx.restore();
    }

    // Libère explicitement les ressources (facultatif : sans référence, tout est ramassé par le GC ;
    // aucun état n'est partagé entre instances hormis TDR.worldFx).
    dispose() {
      this.tiles.clear(); this.emptyTiles.clear(); this._job = null; this._mini = null;
      this.sparks.length = 0; this.skPending.length = 0; this.skCount = 0;
    }

    clearSkids() {
      this.skCount = 0; this.skHead = 0; this.skPending.length = 0;
      this.tiles.clear(); // régénérées à la demande, sans traces
    }

    _pushSkid(x1, y1, x2, y2, w, a, kind) {
      const k = this.skHead, s = this.sk;
      s.x1[k] = x1; s.y1[k] = y1; s.x2[k] = x2; s.y2[k] = y2; s.w[k] = w; s.a[k] = a; s.kind[k] = kind;
      this.skHead = (k + 1) % SKID_CAP;
      if (this.skCount < SKID_CAP) this.skCount++;
      if (this.skPending.length < 4096) this.skPending.push(k);
    }

    _stamp(tile, k) {
      const s = this.sk, c = tile.ctx;
      c.globalAlpha = s.a[k];
      c.strokeStyle = s.kind[k] ? '#4a3620' : '#111111';
      c.lineWidth = s.w[k] * PPM;
      c.beginPath();
      c.moveTo((s.x1[k] - tile.wx0) * PPM, (s.y1[k] - tile.wy0) * PPM);
      c.lineTo((s.x2[k] - tile.wx0) * PPM, (s.y2[k] - tile.wy0) * PPM);
      c.stroke();
    }

    _flushSkids() {
      const P = this.skPending;
      if (!P.length) return;
      const s = this.sk;
      for (let n = 0; n < P.length; n++) {
        const k = P[n];
        const ta = this._tileKeyAt(s.x1[k], s.y1[k]), tb = this._tileKeyAt(s.x2[k], s.y2[k]);
        let t = this.tiles.get(ta);
        if (t) this._stamp(t, k);
        if (tb !== ta) { t = this.tiles.get(tb); if (t) this._stamp(t, k); }
      }
      for (const t of this.tiles.values()) t.ctx.globalAlpha = 1;
      P.length = 0;
    }

    _tileKeyAt(x, y) {
      return Math.floor((x - this.OX) / TS) * 4096 + Math.floor((y - this.OY) / TS);
    }

    // ---------------------------------------------------------------- tuiles
    _isEmpty(tx, ty) {
      if (this.scene) return false; // sol + décor partout dans le domaine
      return !this._hasTrack(tx, ty);
    }

    _hasTrack(tx, ty) {
      const g = this.geo;
      const x0 = this.OX + tx * TS, y0 = this.OY + ty * TS;
      const c0 = Math.max(0, Math.floor((x0 - g.GX0) / g.CELL)), c1 = Math.min(g.GW - 1, Math.floor((x0 + TS - g.GX0) / g.CELL));
      const r0 = Math.max(0, Math.floor((y0 - g.GY0) / g.CELL)), r1 = Math.min(g.GH - 1, Math.floor((y0 + TS - g.GY0) / g.CELL));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const ci = r * g.GW + c;
        if (g.cellStart[ci + 1] > g.cellStart[ci]) return true;
      }
      return false;
    }

    _getTile(tx, ty, create) {
      const key = tx * 4096 + ty;
      let t = this.tiles.get(key);
      if (t) { this.tiles.delete(key); this.tiles.set(key, t); t.used = this._frame; return t; }
      if (this.emptyTiles.has(key) || !create) return null;
      if (this._isEmpty(tx, ty)) { this.emptyTiles.add(key); return null; }
      const job = this._job;
      if (job && job.tx === tx && job.ty === ty) { // tuile en cours de pré-calcul : on termine
        this._job = null;
        this._runTile(job, Infinity);
        t = this._finishTile(job);
      } else t = this._genTile(tx, ty);
      t.used = this._frame;
      this.tiles.set(key, t);
      return t;
    }

    _evict() {
      if (this.tiles.size <= MAX_TILES) return;
      for (const [key, t] of this.tiles) {
        if (this.tiles.size <= MAX_TILES) break;
        if (t.used >= this._frame - 1) continue;
        this.tiles.delete(key);
      }
    }

    _genTile(tx, ty) {
      const job = this._startTile(tx, ty);
      this._runTile(job, Infinity);
      return this._finishTile(job);
    }

    _startTile(tx, ty) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = TSZ;
      const c2 = canvas.getContext('2d');
      const deco = !!(this.scene && this.scene.hasTile(tx * 4096 + ty));
      // masque de la zone de piste seulement si la tuile contient de la piste (sinon décor dessiné directement)
      const masked = deco && this._hasTrack(tx, ty);
      return {
        tx, ty, canvas, c2, img: c2.createImageData(TSZ, TSZ), row: 0, ms: 0, deco,
        mask: masked ? c2.createImageData(TSZ, TSZ) : null, cg: null,
        wx0: this.OX + tx * TS - PAD * PX, wy0: this.OY + ty * TS - PAD * PX,
      };
    }

    // sol hors piste : grille grossière (2 m) de couleurs, interpolée par ligne dans _runTile
    _groundGrid(job) {
      const G = new Float32Array(NCG * NCG * 3), f = this.groundFn, o = [0, 0, 0], OUT = this.theme.out;
      for (let k = 0; k < NCG; k++) for (let m = 0; m < NCG; m++) {
        if (f) f(job.wx0 + m * CG * PX, job.wy0 + k * CG * PX, o); else { o[0] = OUT[0]; o[1] = OUT[1]; o[2] = OUT[2]; }
        const i = (k * NCG + m) * 3; G[i] = o[0]; G[i + 1] = o[1]; G[i + 2] = o[2];
      }
      return G;
    }

    // calcule des lignes de pixels jusqu'à la fin de la tuile ou jusqu'à `deadline` (performance.now)
    _runTile(job, deadline) {
      const t0 = performance.now();
      const g = this.geo, q = g.q, N = g.N, L = g.L;
      const S = g.S, SL = g.SL, HW = g.HW;
      const KE0 = g.KE[0], KE1 = g.KE[1], RE0 = g.RE[0], RE1 = g.RE[1];
      const RT0 = g.RT[0], RT1 = g.RT[1], SE0 = g.SE[0], SE1 = g.SE[1], SB0 = g.SB[0], SB1 = g.SB[1];
      const VERGE = g.VERGE, BARRIER = g.BARRIER;
      const cellIndex = g.cellIndex, nearestInCell = g.nearestInCell;
      const slots = this.slots, nSlots = slots.length;
      const halfL = L / 2;
      const TH = this.theme, ASP = TH.asphalt, GRV = TH.gravel;
      const RUN = TH.runoff === 'sidewalk' ? 1 : TH.runoff === 'sand' ? 2 : TH.runoff === 'moss' ? 3 : 0;
      const CONCRETE = TH.barrier === 'concrete', MALLOW = TH.barrier === 'marshmallow';
      const SPARKLE = !!TH.sparkle, SUG = !!TH.sugar, KDIAG = !!TH.kerbDiag;
      const KC0 = TH.kerb ? TH.kerb[0] : [206, 34, 36], KC1 = TH.kerb ? TH.kerb[1] : [240, 240, 240];
      const TECPRO = !!TH.tecpro, KAPPA = g.KAPPA, ZB = this.zebra, DRIFT = !!TH.drift;

      const D = job.img.data, wx0 = job.wx0, wy0 = job.wy0;
      const M = job.mask ? job.mask.data : null;
      if (!job.cg) job.cg = this._groundGrid(job);
      const G = job.cg, GR = job.gr || (job.gr = new Float32Array(NCG * 3));
      const ix0 = Math.round(wx0 * PPM);

      const lerpArr = (A, i, j, t) => A[i] + (A[j] - A[i]) * t;
      const lerpCum = (A, i, j, t) => (j === 0 ? A[i] + (A[i] - A[i - 1]) * t : A[i] + (A[j] - A[i]) * t);

      let py = job.row;
      for (; py < TSZ; py++) {
        if ((py & 7) === 0 && py > job.row && performance.now() > deadline) break;
        let o = py * TSZ * 4;
        const wy = wy0 + (py + 0.5) * PX;
        const iy = Math.floor(wy * PPM);
        { // ligne de sol interpolée en y
          const ky = (py + 0.5) / CG, k0 = Math.floor(ky), fy = ky - k0, A = k0 * NCG * 3, B2 = A + NCG * 3;
          for (let m = 0; m < NCG * 3; m++) GR[m] = G[A + m] + (G[B2 + m] - G[A + m]) * fy;
        }
        const ihy = Math.imul(iy, 0x165667b1);
        for (let px = 0; px < TSZ; px++, o += 4) {
          const wx = wx0 + (px + 0.5) * PX;
          const kx = CGX[px] * 3, fx = CGF[px];
          const gn = ((Math.imul((ix0 + px) ^ ihy, 0x27d4eb2d) >>> 28) - 7.5) * 0.7; // grain fin
          let r = GR[kx] + (GR[kx + 3] - GR[kx]) * fx + gn, gg = GR[kx + 1] + (GR[kx + 4] - GR[kx + 1]) * fx + gn, b = GR[kx + 2] + (GR[kx + 5] - GR[kx + 2]) * fx + gn;
          const ci = cellIndex(wx, wy);
          if (ci >= 0 && nearestInCell(ci, wx, wy)) {
            const i = q.i, t = q.t, lat = q.lat;
            const j = i + 1 === N ? 0 : i + 1;
            const left = lat < 0, d = left ? -lat : lat;
            const re = left ? lerpArr(RE0, i, j, t) : lerpArr(RE1, i, j, t);
            const bEnd = re + BARRIER;
            if (d < bEnd + 1.0) {
              const ix = ix0 + px;
              const n1 = hash2(ix, iy) - 0.5;
              if (M) { const ma = (bEnd + 0.25 - d) * PPM + 0.5; M[o + 3] = ma >= 1 ? 255 : ma > 0 ? ma * 255 : 0; } // masque du décor
              // ombre portée de la barrière
              let a = (bEnd + 0.8 - d) * PPM + 0.5;
              if (a > 0) { if (a > 1) a = 1; const f = 1 - 0.4 * a; r *= f; gg *= f; b *= f; }
              // barrière
              a = (bEnd - d) * PPM + 0.5;
              if (a > 0) {
                if (a > 1) a = 1;
                const rt = left ? RT0[i] : RT1[i];
                let br, bg, bb;
                if (MALLOW) { // barrière de guimauves (coussins roses et blancs, bombés)
                  const sb = left ? lerpCum(SB0, i, j, t) : lerpCum(SB1, i, j, t);
                  const u = clamp((d - re) / BARRIER, 0, 1), w = (sb % 1.6) / 1.6;
                  const sh = 0.72 + 0.28 * Math.sin(Math.PI * u) * Math.sin(Math.PI * w);
                  if ((Math.floor(sb / 1.6) & 1) === 0) { br = 255 * sh; bg = 178 * sh; bb = 210 * sh; } else { br = 255 * sh; bg = 246 * sh; bb = 236 * sh; }
                } else if (CONCRETE) { // mur béton (blocs de 4 m, arête claire côté piste)
                  const sb = left ? lerpCum(SB0, i, j, t) : lerpCum(SB1, i, j, t);
                  const u = (d - re) / BARRIER, joint = (sb % 4) < 0.12;
                  const kp = KAPPA[i];
                  if (TECPRO && ((left && kp > 0.012) || (!left && kp < -0.012))) { // TecPro devant le mur, à l'extérieur des virages
                    const blk = (sb % 3) < 0.1, blue = (Math.floor(sb / 1.5) & 1) === 0, top = u < 0.35 ? 1.12 : 1;
                    if (blk) { br = 40; bg = 42; bb = 48; } else if (blue) { br = 48 * top; bg = 86 * top; bb = 160 * top; } else { br = 200 * top; bg = 206 * top; bb = 214 * top; }
                  } else {
                    const v = joint ? 120 : u < 0.3 ? 214 : 182 + n1 * 10;
                    br = v; bg = v; bb = v - 4;
                  }
                } else if (rt) { // mur de pneus / protections rouge et blanc
                  const sb = left ? lerpCum(SB0, i, j, t) : lerpCum(SB1, i, j, t);
                  if ((Math.floor(sb / 2) & 1) === 0) { br = 196; bg = 36; bb = 38; } else { br = 236; bg = 236; bb = 236; }
                } else { // rail
                  const u = (d - re) / BARRIER;
                  if (u > 0.35 && u < 0.65) { br = 118; bg = 122; bb = 128; } else { br = 176; bg = 180; bb = 186; }
                }
                r += (br - r) * a; gg += (bg - gg) * a; b += (bb - b) * a;
              }
              // dégagement
              a = (re - d) * PPM + 0.5;
              if (a > 0) {
                if (a > 1) a = 1;
                const s = S[i] + t * SL[i];
                const ke = left ? lerpArr(KE0, i, j, t) : lerpArr(KE1, i, j, t);
                const ln = vnoise(wx * 0.12, wy * 0.12) - 0.5;
                let cr, cg, cb;
                if (RUN === 1) { // trottoir béton : dalles de 2,5 m, bordure sombre côté piste
                  const ss = left ? lerpCum(SB0, i, j, t) : lerpCum(SB1, i, j, t);
                  const joint = (ss % 2.5) < 0.1 || ((d - ke) % 2.5) < 0.08;
                  const v = (d - ke < 0.3 ? 112 : joint ? 118 : 146) + n1 * 10 + ln * 12;
                  cr = v; cg = v; cb = v + 3;
                } else if (RUN === 2) { // sable et broussailles sèches
                  cr = 188 + n1 * 12 + ln * 30; cg = 160 + n1 * 10 + ln * 26; cb = 108 + n1 * 8 + ln * 14;
                  if (ln > 0.22 && hash2(ix * 3 + 11, iy * 5 + 7) > 0.6) { cr -= 58; cg -= 44; cb -= 40; } // touffes
                } else if (RUN === 3) { // mousse pastel menthe, taches lavande, petites fleurs
                  cr = 146 + n1 * 10 + ln * 16; cg = 214 + n1 * 8 + ln * 10; cb = 178 + n1 * 8 + ln * 8;
                  if (ln > 0.1) { const f = clamp((ln - 0.1) * 6, 0, 1); cr += (196 - cr) * f; cg += (178 - cg) * f; cb += (234 - cb) * f; }
                  if (n1 > 0.4965) { cr = 255; cg = 250; cb = 200; } else if (n1 < -0.4965) { cr = 255; cg = 170; cb = 214; }
                } else { // herbe tondue
                  const mow = ((Math.floor(s / 12) + Math.floor(d / 6)) & 1) ? 5 : -5;
                  cr = 64 + mow + n1 * 8 + ln * 14; cg = 118 + mow * 1.5 + n1 * 10 + ln * 18; cb = 48 + mow * 0.5 + n1 * 6 + ln * 6;
                }
                if (left ? RT0[i] : RT1[i]) {
                  let ag = (d - ke - VERGE) * PPM + 0.5;
                  if (ag > 0) {
                    if (ag > 1) ag = 1;
                    const h2 = hash2(ix * 7 + 3, iy * 13 + 1);
                    if (SUG) { // billes de sucre : fond pâle + grains colorés
                      let gr = GRV[0] + n1 * 10 + ln * 16, gg2 = GRV[1] + n1 * 10 + ln * 16, gb = GRV[2] + n1 * 8 + ln * 10;
                      if (h2 > 0.9) { const c = SUGAR[Math.floor(hash2(ix + 91, iy * 3) * 5)]; gr = c[0]; gg2 = c[1]; gb = c[2]; }
                      cr += (gr - cr) * ag; cg += (gg2 - cg) * ag; cb += (gb - cb) * ag;
                    } else {
                      const sp = n1 * 34 + (h2 > 0.94 ? -46 : h2 < 0.04 ? 22 : 0) + ln * 14;
                      cr += (GRV[0] + sp - cr) * ag; cg += (GRV[1] + sp * 0.95 - cg) * ag; cb += (GRV[2] + sp * 0.85 - cb) * ag;
                    }
                  }
                }
                r += (cr - r) * a; gg += (cg - gg) * a; b += (cb - b) * a;

                const hw = HW[i] + (HW[j] - HW[i]) * t;
                // vibreur
                a = (ke - d) * PPM + 0.5;
                if (a > 0 && ke > hw + 0.02) {
                  if (a > 1) a = 1;
                  const se = left ? lerpCum(SE0, i, j, t) : lerpCum(SE1, i, j, t);
                  const u = clamp((d - hw) / (ke - hw), 0, 1);
                  const f = 1 - 0.2 * u + n1 * 0.06;
                  let kr, kg, kb;
                  const kk = KDIAG ? Math.floor((se + (d - hw) * 0.9) / 1.2) : Math.floor(se / 1.6);
                  const kc = (kk & 1) === 0 ? KC0 : KC1;
                  kr = kc[0] * f; kg = kc[1] * f; kb = kc[2] * f;
                  r += (kr - r) * a; gg += (kg - gg) * a; b += (kb - b) * a;
                }
                // asphalte
                a = (hw - d) * PPM + 0.5;
                if (a > 0) {
                  if (a > 1) a = 1;
                  const an = n1 * 9 + (vnoise(wx * 0.07 + 40, wy * 0.07) - 0.5) * 10;
                  let ar = ASP[0] + an, ag2 = ASP[1] + an, ab = ASP[2] + an;
                  if (SPARKLE) { // paillettes
                    if (n1 > 0.494) { ar = 236; ag2 = 222; ab = 255; } else if (n1 < -0.488) { ar += 50; ag2 += 34; ab += 70; }
                  }
                  if (DRIFT && d > hw - 1.6) { // sable soufflé sur le bord (visuel seulement)
                    const f = (d - hw + 1.6) / 1.6 * clamp((ln + 0.02) * 4, 0, 1) * 0.3 * (0.75 + n1 * 0.5);
                    if (f > 0) { ar += (196 - ar) * f; ag2 += (168 - ag2) * f; ab += (120 - ab) * f; }
                  }
                  if (ZB) { // marquages de rue : axe pointillé, passages piétons en sortie de virage
                    if (ZB[i] && d < hw - 0.9 && ((lat + 100) % 1.2) < 0.6) { ar += (210 - ar) * 0.3; ag2 += (210 - ag2) * 0.3; ab += (205 - ab) * 0.3; }
                    else if (d < 0.08 && (s % 7) < 3 && (s < L - 110 && s > 5)) { ar += (205 - ar) * 0.35; ag2 += (200 - ag2) * 0.35; ab += (170 - ab) * 0.35; }
                  }
                  // ligne blanche de bord
                  const lc = clamp((hw - 0.15 - d) * PPM + 0.5, 0, 1) - clamp((hw - 0.55 - d) * PPM + 0.5, 0, 1);
                  if (lc > 0) { ar += (236 - ar) * lc; ag2 += (236 - ag2) * lc; ab += (236 - ab) * lc; }
                  // ligne de départ en damier + grille
                  let ds = s; if (ds > halfL) ds -= L;
                  if (ds > -100 && ds < 0.5) {
                    if (ds >= -2.4 && ds < 0 && d < hw - 0.55) {
                      const ch = (Math.floor(ds / 0.8) + Math.floor((lat + 40) / 0.8)) & 1;
                      const cv = ch ? 236 : 22;
                      ar = cv; ag2 = cv; ab = cv;
                    } else {
                      for (let k = 0; k < nSlots; k++) {
                        const sl = slots[k], fr = sl.ds + 2.9, dl = Math.abs(lat - sl.lat);
                        if (ds > fr || ds < fr - 1.5 || dl > 1.35) continue;
                        if ((ds > fr - 0.25 && dl < 1.35) || dl > 1.12) { ar = 230; ag2 = 230; ab = 230; }
                      }
                    }
                  }
                  r += (ar - r) * a; gg += (ag2 - gg) * a; b += (ab - b) * a;
                }
              }
            }
          }
          D[o] = r; D[o + 1] = gg; D[o + 2] = b; D[o + 3] = 255;
        }
      }
      job.row = py;
      job.ms += performance.now() - t0;
      return py >= TSZ;
    }

    _finishTile(job) {
      const t0 = performance.now();
      const { canvas, c2, tx, ty, wx0, wy0 } = job;
      c2.putImageData(job.img, 0, 0);
      job.img = null;

      const tile = { canvas, ctx: c2, tx, ty, wx0, wy0, used: 0 };
      if (job.mask) { // décor : dessiné à part, masqué par la zone de piste, puis composé sur la tuile
        const td = performance.now();
        const [dcv, mcv] = decoCanvases(), dc = dcv.getContext('2d');
        dc.setTransform(1, 0, 0, 1, 0, 0); dc.globalCompositeOperation = 'source-over'; dc.globalAlpha = 1;
        dc.clearRect(0, 0, TSZ, TSZ);
        dc.lineCap = 'butt'; dc.lineJoin = 'miter'; dc.setLineDash([]);
        dc.setTransform(PPM, 0, 0, PPM, -wx0 * PPM, -wy0 * PPM);
        this.scene.drawTile(dc, tx * 4096 + ty);
        dc.setTransform(1, 0, 0, 1, 0, 0);
        const tc = performance.now();
        mcv.getContext('2d').putImageData(job.mask, 0, 0);
        dc.globalCompositeOperation = 'destination-out'; dc.drawImage(mcv, 0, 0); dc.globalCompositeOperation = 'source-over';
        c2.drawImage(dcv, 0, 0);
        job.mask = null;
        const dms = performance.now() - td;
        this.stats.decoMs = (this.stats.decoMs || 0) + dms; this.stats.decoMax = Math.max(this.stats.decoMax || 0, dms);
        this.stats.compMs = (this.stats.compMs || 0) + performance.now() - tc;
      } else if (job.deco) { // loin de la piste : directement sur la tuile
        const td = performance.now();
        c2.save(); c2.setTransform(PPM, 0, 0, PPM, -wx0 * PPM, -wy0 * PPM);
        this.scene.drawTile(c2, tx * 4096 + ty);
        c2.restore();
        const dms = performance.now() - td;
        this.stats.decoMs = (this.stats.decoMs || 0) + dms; this.stats.decoMax = Math.max(this.stats.decoMax || 0, dms);
      }
      this._drawBoards(tile);
      // réapplique les traces de pneus mémorisées
      const s = this.sk, x0 = wx0, y0 = wy0, x1 = wx0 + TSZ * PX, y1 = wy0 + TSZ * PX;
      for (let n = 0; n < this.skCount; n++) {
        const k = (this.skHead - 1 - n + SKID_CAP) % SKID_CAP;
        const mx = s.x1[k], my = s.y1[k];
        if (mx < x0 - 2 || mx > x1 + 2 || my < y0 - 2 || my > y1 + 2) continue;
        this._stamp(tile, k);
      }
      c2.globalAlpha = 1;

      const ms = performance.now() - t0 + job.ms;
      this.stats.genCount++; this.stats.genMsTotal += ms; this.stats.lastGenMs = ms; this.stats.genMax = Math.max(this.stats.genMax || 0, ms);
      return tile;
    }

    _drawBoards(tile) {
      const tr = this.track, g = this.geo, c = tile.ctx;
      const x0 = tile.wx0, y0 = tile.wy0, x1 = x0 + TSZ * PX, y1 = y0 + TSZ * PX;
      for (const bd of this.boards) {
        const p0 = tr.poseAt(bd.s, 0);
        const i = Math.min(g.N - 1, Math.floor((((bd.s % g.L) + g.L) % g.L) / g.ds));
        const ke = g.KE[bd.side < 0 ? 0 : 1][i], re = g.RE[bd.side < 0 ? 0 : 1][i];
        const lat = re - ke < 5 ? re + g.BARRIER + 1.0 : ke + 3.2; // derrière le mur si dégagement étroit
        const p = tr.poseAt(bd.s, bd.side * lat);
        if (p.x < x0 - 5 || p.x > x1 + 5 || p.y < y0 - 5 || p.y > y1 + 5) continue;
        c.save();
        c.translate((p.x - x0) * PPM, (p.y - y0) * PPM);
        c.rotate(p0.heading);
        c.scale(PPM, PPM);
        c.fillStyle = 'rgba(0,0,0,0.35)';
        c.fillRect(-0.5, -1.1, 1.2, 2.4);
        c.fillStyle = bd.color;
        c.fillRect(-0.6, -1.2, 1.2, 2.4);
        c.fillStyle = '#111';
        for (let k = 0; k < bd.bars; k++) c.fillRect(-0.6, -0.9 + k * 0.75, 1.2, 0.32);
        c.restore();
      }
    }

    // ---------------------------------------------------------------- rendu principal
    render(ctx, cam, car, ghost) {
      const W = ctx.canvas.logicalWidth || ctx.canvas.width, H = ctx.canvas.logicalHeight || ctx.canvas.height;
      this._frame++;
      ctx.save();
      ctx.fillStyle = this.outCss;
      ctx.fillRect(0, 0, W, H);

      ctx.translate(W / 2, H / 2);
      ctx.rotate(-cam.rotation);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);
      ctx.imageSmoothingEnabled = true;

      this._flushSkids();

      // tuiles visibles (générées immédiatement si absentes)
      const rad = Math.hypot(W, H) / 2 / cam.zoom + 1;
      const tx0 = Math.max(0, Math.floor((cam.x - rad - this.OX) / TS)), tx1 = Math.min(this.NTX - 1, Math.floor((cam.x + rad - this.OX) / TS));
      const ty0 = Math.max(0, Math.floor((cam.y - rad - this.OY) / TS)), ty1 = Math.min(this.NTY - 1, Math.floor((cam.y + rad - this.OY) / TS));
      const genBefore = this.stats.genCount;
      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const t = this._getTile(tx, ty, true);
          if (!t) continue;
          const x = this.OX + tx * TS, y = this.OY + ty * TS;
          ctx.drawImage(t.canvas, PAD - 1, PAD - 1, TP + 2, TP + 2, x - PX, y - PX, TS + 2 * PX, TS + 2 * PX);
        }
      }
      // pré-chargement incrémental (budget de temps par image) autour de la position anticipée
      if (car) {
        const px = car.x + (car.vx || 0) * 1.5, py = car.y + (car.vy || 0) * 1.5;
        const budget = this.stats.genCount === genBefore ? 3 : 0.5;
        this._prefetch(px, py, rad + TS * 0.5, performance.now() + budget);
      }
      this._evict();
      this.stats.tiles = this.tiles.size;

      this._drawBrakeBoards(ctx, cam, rad);

      if (ghost && typeof ghost.x === 'number') this.drawCar(ctx, ghost, { ghost: true });
      if (car) this.drawCar(ctx, car, {});
      // calque dynamique du décor (lucioles, passerelles au-dessus des voitures)
      if (this.scene) { const td = performance.now(); this.scene.drawDynamic(ctx, cam, rad); this.stats.dynMs = performance.now() - td; }
      const now = performance.now();
      const fdt = this._lastT == null ? 0 : Math.min(0.1, (now - this._lastT) / 1000);
      this._lastT = now;
      this._drawSparks(ctx, fdt);
      ctx.restore();
    }

    _prefetch(x, y, rad, deadline) {
      while (performance.now() < deadline) {
        if (!this._job) {
          const next = this._pickPrefetch(x, y, rad);
          if (!next) return;
          this._job = this._startTile(next[0], next[1]);
        }
        const job = this._job;
        if (this._runTile(job, deadline)) {
          this._job = null;
          const t = this._finishTile(job);
          t.used = this._frame;
          this.tiles.set(job.tx * 4096 + job.ty, t);
        }
      }
    }

    _pickPrefetch(x, y, rad) {
      const tx0 = Math.max(0, Math.floor((x - rad - this.OX) / TS)), tx1 = Math.min(this.NTX - 1, Math.floor((x + rad - this.OX) / TS));
      const ty0 = Math.max(0, Math.floor((y - rad - this.OY) / TS)), ty1 = Math.min(this.NTY - 1, Math.floor((y + rad - this.OY) / TS));
      let best = null, bd = Infinity;
      for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
        const key = tx * 4096 + ty;
        if (this.tiles.has(key) || this.emptyTiles.has(key)) continue;
        if (this._isEmpty(tx, ty)) { this.emptyTiles.add(key); continue; }
        const cx = this.OX + (tx + 0.5) * TS, cy = this.OY + (ty + 0.5) * TS;
        const d = (cx - x) * (cx - x) + (cy - y) * (cy - y);
        if (d < bd) { bd = d; best = [tx, ty]; }
      }
      return best;
    }

    // Dessine une voiture (contexte en coordonnées monde). pose = car ou ghost {x,y,heading}.
    drawCar(ctx, pose, opts) {
      const ghost = opts && opts.ghost;
      const dims = (pose.params && pose.params.dims) || (TDR.CAR_PARAMS && TDR.CAR_PARAMS.dims) || { length: 5.6, width: 2, wheelbase: 3.6, trackWidth: 1.6 };
      const geom = carGeom(dims, ghost ? null : pose);
      const steer = ghost ? 0 : (pose.steerAngle || 0);
      ctx.save();
      if (ghost) ctx.globalAlpha = 0.42;
      // ombre (décalée dans le repère monde : soleil fixe)
      if (!ghost) {
        ctx.save();
        ctx.translate(pose.x + 0.22, pose.y + 0.3);
        ctx.rotate(pose.heading);
        ctx.fillStyle = 'rgba(0,0,0,0.33)';
        carSilhouette(ctx, geom);
        ctx.fill();
        ctx.restore();
      }
      ctx.translate(pose.x, pose.y);
      ctx.rotate(pose.heading);
      drawCarBody(ctx, geom, steer, ghost ? GHOST_LIVERY : LIVERY);
      ctx.restore();
    }

    // ---------------------------------------------------------------- minimap
    renderMinimap(ctx, rect, car, ghost) {
      const tr = this.track, g = this.geo;
      const tf = ctx.getTransform ? ctx.getTransform() : { a: 1, b: 0 };
      const dpr = Math.hypot(tf.a, tf.b) || 1;
      const pad = Math.max(8, Math.min(rect.w, rect.h) * 0.08);
      let m = this._mini;
      if (!m || m.w !== rect.w || m.h !== rect.h || m.dpr !== dpr) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (let i = 0; i < g.N; i++) {
          minX = Math.min(minX, g.X[i]); maxX = Math.max(maxX, g.X[i]);
          minY = Math.min(minY, g.Y[i]); maxY = Math.max(maxY, g.Y[i]);
        }
        const sc = Math.min((rect.w - 2 * pad) / (maxX - minX), (rect.h - 2 * pad) / (maxY - minY));
        const ox = (rect.w - (maxX - minX) * sc) / 2 - minX * sc, oy = (rect.h - (maxY - minY) * sc) / 2 - minY * sc;
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(rect.w * dpr)); cv.height = Math.max(1, Math.round(rect.h * dpr));
        const c = cv.getContext('2d');
        c.scale(dpr, dpr);
        c.lineJoin = 'round'; c.lineCap = 'round';
        const path = () => {
          c.beginPath();
          for (let i = 0; i < g.N; i++) {
            const x = ox + g.X[i] * sc, y = oy + g.Y[i] * sc;
            if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
          }
          c.closePath();
        };
        const lw = Math.max(2.5, Math.min(rect.w, rect.h) * 0.022);
        path(); c.strokeStyle = 'rgba(0,0,0,0.65)'; c.lineWidth = lw + 3; c.stroke();
        path(); c.strokeStyle = '#d9dde3'; c.lineWidth = lw; c.stroke();
        // secteurs : S1 rouge, S2 bleu, S3 jaune (bandes sur le tracé)
        const secCols = ['#ff4d4d', '#3aa0ff', '#ffd21f'];
        const bounds = [0].concat(tr.sectors || []).concat([tr.length]);
        for (let k = 0; k < 3; k++) {
          c.beginPath();
          const i0 = Math.floor(bounds[k] / g.ds), i1 = Math.min(g.N, Math.floor(bounds[k + 1] / g.ds));
          for (let i = i0; i <= i1; i++) {
            const ii = i % g.N, x = ox + g.X[ii] * sc, y = oy + g.Y[ii] * sc;
            if (i === i0) c.moveTo(x, y); else c.lineTo(x, y);
          }
          c.strokeStyle = secCols[k]; c.globalAlpha = 0.35; c.lineWidth = lw * 0.45; c.stroke();
          c.globalAlpha = 1;
        }
        // ligne de départ
        const sp = tr.poseAt(0, 0), nx = -Math.sin(sp.heading), ny = Math.cos(sp.heading), h = lw * 1.6;
        const sx = ox + sp.x * sc, sy = oy + sp.y * sc;
        c.strokeStyle = '#ffffff'; c.lineWidth = 2.2;
        c.beginPath(); c.moveTo(sx - nx * h, sy - ny * h); c.lineTo(sx + nx * h, sy + ny * h); c.stroke();
        m = this._mini = { w: rect.w, h: rect.h, dpr, cv, sc, ox, oy, lw };
      }
      ctx.drawImage(m.cv, rect.x, rect.y, rect.w, rect.h);
      const dot = (p, fill, r, stroke) => {
        const x = rect.x + m.ox + p.x * m.sc, y = rect.y + m.oy + p.y * m.sc;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = fill; ctx.fill();
        if (stroke) { ctx.lineWidth = 1.5; ctx.strokeStyle = stroke; ctx.stroke(); }
        return [x, y];
      };
      const r = Math.max(3, m.lw * 1.25);
      if (ghost && typeof ghost.x === 'number') dot(ghost, 'rgba(255,255,255,0.55)', r * 0.85);
      if (car && typeof car.x === 'number') {
        const [x, y] = dot(car, '#ff7a1f', r, '#ffffff');
        const h = car.heading || 0;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(h) * r * 2.2, y + Math.sin(h) * r * 2.2);
        ctx.lineTo(x + Math.cos(h + 2.5) * r * 0.9, y + Math.sin(h + 2.5) * r * 0.9);
        ctx.lineTo(x + Math.cos(h - 2.5) * r * 0.9, y + Math.sin(h - 2.5) * r * 0.9);
        ctx.closePath(); ctx.fillStyle = '#ffffff'; ctx.fill();
      }
    }
  }

  TDR.Renderer = Renderer;
})();
