(function () {
  'use strict';
  // Agent MONDE — circuit. Contrat : CONTRACTS.md §2.
  //
  // Moteur générique : les tracés sont décrits dans tracks.js (TDR.TRACK_DEFS / TDR.TRACKS).
  // Ligne centrale : tracé « tortue » (droites + arcs) → points de contrôle tous les ≤ 6 m
  // → spline Catmull-Rom centripète fermée → rééchantillonnage uniforme (~2 m).
  // Requêtes : grille spatiale (cellules 8 m) contenant, pour chaque cellule, uniquement les
  // segments pouvant être les plus proches d'un point de la cellule (élagage exact).
  const TDR = window.TDR;

  // ------------------------------------------------------------------ surfaces
  // Objets partagés (aucune allocation par appel). Ajustables via TDR.SURFACES.
  const SURF = {
    asphalt: { type: 'asphalt', mu: 1.0, rollingRes: 0.015, bump: 0 },
    kerb: { type: 'kerb', mu: 0.85, rollingRes: 0.02, bump: 0.5 },
    grass: { type: 'grass', mu: 0.5, rollingRes: 0.06, bump: 0.3 },
    gravel: { type: 'gravel', mu: 0.35, rollingRes: 0.25, bump: 0.7 },
    wall: { type: 'wall', mu: 0.6, rollingRes: 0.02, bump: 0 },
    // dégagements « habillés » (le type reste dans l'énumération du contrat)
    sidewalk: { type: 'grass', mu: 0.7, rollingRes: 0.03, bump: 0.35 }, // trottoir béton (urbain)
    sand: { type: 'grass', mu: 0.5, rollingRes: 0.06, bump: 0.3 },      // sable/broussailles (désert)
  };
  TDR.SURFACES = SURF;

  const DEG = Math.PI / 180;
  const DS = 2;                 // pas d'échantillonnage visé (m)
  const CELL = 4;               // taille de cellule de la grille (m)
  // paramètres par défaut d'un circuit (surchargés par la définition dans tracks.js)
  const DEFAULTS = {
    width: 14,          // largeur de piste (m)
    runoff: 18,         // dégagement par défaut (m)
    kerb: 1.5,          // largeur de vibreur (m)
    gravelRunoff: 32,   // dégagement gravier à l'extérieur des virages (m)
    grassRunoff: 24,    // dégagement herbe à l'extérieur des virages (m)
    cornerOut: 'gravel',// type de dégagement extérieur par défaut : 'gravel' | 'grass' | 'none'
    verge: 1.5,         // bande d'herbe entre vibreur et gravier (m)
    barrier: 1.0,       // épaisseur visuelle de la barrière (m)
    runoffSurface: 'grass', // surface physique des dégagements non gravier : 'grass' | 'sidewalk' | 'sand'
    kerbLead: 6, kerbTrail: 10,   // vibreurs : avant l'entrée / après la sortie du virage (m)
    outLead: 25, outTrail: 70,    // dégagement extérieur : avant / après (m)
    gridLateral: 3.4,   // décalage latéral des places de grille (m)
    theme: 'vallee',
    brakeCorners: [],
  };

  // ------------------------------------------------------------------ tracé
  function runTurtle(LAYOUT, lens) {
    let x = 0, y = 0, h = 0, ts = 0;
    const pts = [{ x, y, ts }];
    const ranges = [], marks = {}, adjH = {};
    for (let k = 0; k < LAYOUT.length; k++) {
      const e = LAYOUT[k];
      const a0 = ts;
      if (e.S != null) {
        const L = lens[k];
        if (e.adj) adjH[e.adj] = { k, h };
        const n = Math.max(1, Math.ceil(L / 6));
        for (let j = 0; j < n; j++) {
          x += Math.cos(h) * L / n; y += Math.sin(h) * L / n; ts += L / n;
          pts.push({ x, y, ts });
        }
      } else if (e.C) {
        const ang = e.a * DEG, len = e.r * Math.abs(ang);
        const n = Math.max(2, Math.ceil(len / 4), Math.ceil(Math.abs(ang) / (5 * DEG)));
        const dth = ang / n, chord = 2 * e.r * Math.sin(Math.abs(dth) / 2);
        for (let j = 0; j < n; j++) {
          const hm = h + dth / 2;
          x += Math.cos(hm) * chord; y += Math.sin(hm) * chord; h += dth; ts += len / n;
          pts.push({ x, y, ts });
        }
      } else if (e.M) {
        marks[e.M] = ts;
      }
      ranges[k] = { a: a0, b: ts };
    }
    return { pts, ranges, marks, adjH, x, y, h, total: ts };
  }

  function buildCenterline(LAYOUT) {
    const lens = LAYOUT.map((e) => (e.S != null ? e.S : 0));
    let r = runTurtle(LAYOUT, lens);
    if (Math.abs(r.h - 2 * Math.PI) > 1e-6) console.warn('[track] somme des angles ≠ 360° :', r.h / DEG);
    // fermeture : résout dA·a + dB·b = -erreur
    const A = r.adjH.A, B = r.adjH.B;
    const ax = Math.cos(A.h), ay = Math.sin(A.h), bx = Math.cos(B.h), by = Math.sin(B.h);
    const ex = r.x, ey = r.y, det = ax * by - ay * bx;
    const da = (-ex * by + bx * ey) / det, db = (-ax * ey + ex * ay) / det;
    lens[A.k] += da; lens[B.k] += db;
    const closure = { dA: da, dB: db, lenA: lens[A.k], lenB: lens[B.k] };
    r = runTurtle(LAYOUT, lens);
    r.pts.pop(); // dernier point = premier
    r.closure = closure;
    return r;
  }

  // Catmull-Rom centripète fermée (Barry-Goldman) puis rééchantillonnage uniforme
  function splineResample(P, totalTs) {
    const n = P.length, SUB = 6;
    const dx = [], dy = [], dts = [];
    for (let k = 0; k < n; k++) {
      const p0 = P[(k - 1 + n) % n], p1 = P[k], p2 = P[(k + 1) % n], p3 = P[(k + 2) % n];
      const t0 = 0;
      const t1 = t0 + Math.sqrt(Math.hypot(p1.x - p0.x, p1.y - p0.y)) || t0 + 1e-6;
      const t2 = t1 + Math.sqrt(Math.hypot(p2.x - p1.x, p2.y - p1.y)) || t1 + 1e-6;
      const t3 = t2 + Math.sqrt(Math.hypot(p3.x - p2.x, p3.y - p2.y)) || t2 + 1e-6;
      const ts1 = p1.ts, ts2 = k === n - 1 ? totalTs : p2.ts;
      for (let j = 0; j < SUB; j++) {
        const u = j / SUB, t = t1 + (t2 - t1) * u;
        const ev = (c) => {
          const A1 = ((t1 - t) * p0[c] + (t - t0) * p1[c]) / (t1 - t0);
          const A2 = ((t2 - t) * p1[c] + (t - t1) * p2[c]) / (t2 - t1);
          const A3 = ((t3 - t) * p2[c] + (t - t2) * p3[c]) / (t3 - t2);
          const B1 = ((t2 - t) * A1 + (t - t0) * A2) / (t2 - t0);
          const B2 = ((t3 - t) * A2 + (t - t1) * A3) / (t3 - t1);
          return ((t2 - t) * B1 + (t - t1) * B2) / (t2 - t1);
        };
        dx.push(ev('x')); dy.push(ev('y')); dts.push(ts1 + (ts2 - ts1) * u);
      }
    }
    // longueur cumulée de la polyligne dense (fermée)
    const m = dx.length, cum = new Float64Array(m + 1);
    for (let k = 0; k < m; k++) {
      const k2 = (k + 1) % m;
      cum[k + 1] = cum[k] + Math.hypot(dx[k2] - dx[k], dy[k2] - dy[k]);
    }
    const L = cum[m];
    const N = Math.round(L / DS), ds = L / N;
    const X = new Float64Array(N), Y = new Float64Array(N), TS = new Float64Array(N);
    let k = 0;
    for (let i = 0; i < N; i++) {
      const s = i * ds;
      while (cum[k + 1] < s) k++;
      const f = (s - cum[k]) / (cum[k + 1] - cum[k] || 1), k2 = (k + 1) % m;
      X[i] = dx[k] + (dx[k2] - dx[k]) * f;
      Y[i] = dy[k] + (dy[k2] - dy[k]) * f;
      const tsb = k2 === 0 ? totalTs : dts[k2];
      TS[i] = dts[k] + (tsb - dts[k]) * f;
    }
    return { X, Y, TS, N, L, ds };
  }

  // ------------------------------------------------------------------ utilitaires cycliques
  function boxSmooth(arr, N, rad) {
    const out = new Float64Array(N);
    let acc = 0;
    for (let j = -rad; j <= rad; j++) acc += arr[((j % N) + N) % N];
    for (let i = 0; i < N; i++) {
      out[i] = acc / (2 * rad + 1);
      acc += arr[(i + rad + 1) % N] - arr[((i - rad) % N + N) % N];
    }
    return out;
  }
  function minFilter(arr, N, rad) {
    const out = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let m = Infinity;
      for (let j = -rad; j <= rad; j++) { const v = arr[((i + j) % N + N) % N]; if (v < m) m = v; }
      out[i] = m;
    }
    return out;
  }

  // ------------------------------------------------------------------ construction
  TDR.createTrack = function (id) {
    const t0 = performance.now();
    const DEFS = TDR.TRACK_DEFS || {};
    const list = TDR.TRACKS || [];
    let def = DEFS[id];
    if (!def) def = list.length ? DEFS[list[0].id] : DEFS[Object.keys(DEFS)[0]];
    if (!def) throw new Error('[track] aucune définition de circuit (tracks.js doit être chargé avant track.js)');
    const cfg = Object.assign({}, DEFAULTS, def);
    const LAYOUT = def.layout;
    const DEFAULT_W = cfg.width, DEFAULT_RUNOFF = cfg.runoff, DEFAULT_KERB = cfg.kerb;
    const VERGE = cfg.verge, BARRIER = cfg.barrier;
    const SURF_RUNOFF = SURF[cfg.runoffSurface] || SURF.grass;

    const turtle = buildCenterline(LAYOUT);
    const cl = splineResample(turtle.pts, turtle.total);
    const N = cl.N, L = cl.L, ds = cl.ds;
    const X = cl.X, Y = cl.Y;
    const scaleTs = L / turtle.total; // ts → s

    // segments i → i+1
    const S = new Float64Array(N), TX = new Float64Array(N), TY = new Float64Array(N), SL = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const ddx = X[j] - X[i], ddy = Y[j] - Y[i], l = Math.hypot(ddx, ddy) || 1e-9;
      S[i] = i * ds; TX[i] = ddx / l; TY[i] = ddy / l; SL[i] = l;
    }
    // normale droite aux sommets (moyenne des segments adjacents)
    const NX = new Float64Array(N), NY = new Float64Array(N), KAPPA = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const p = (i - 1 + N) % N;
      let tx = TX[p] + TX[i], ty = TY[p] + TY[i];
      const l = Math.hypot(tx, ty) || 1;
      tx /= l; ty /= l;
      NX[i] = -ty; NY[i] = tx;
      const cross = TX[p] * TY[i] - TY[p] * TX[i];
      KAPPA[i] = Math.asin(Math.max(-1, Math.min(1, cross))) / ds; // + = virage à droite
    }

    // ---- attributs par échantillon (via l'abscisse du tracé tortue)
    const elemAt = new Int32Array(N);
    {
      let k = 0;
      for (let i = 0; i < N; i++) {
        const ts = cl.TS[i];
        while (k < LAYOUT.length - 1 && turtle.ranges[k].b <= ts) k++;
        elemAt[i] = k;
      }
    }
    const Wraw = new Float64Array(N), KW = [new Float64Array(N), new Float64Array(N)];
    const RW = [new Float64Array(N), new Float64Array(N)], RT = [new Uint8Array(N), new Uint8Array(N)];
    const cornerOf = new Int16Array(N).fill(-1);
    const RWcap = [new Float64Array(N).fill(Infinity), new Float64Array(N).fill(Infinity)];
    for (let i = 0; i < N; i++) {
      const e = LAYOUT[elemAt[i]];
      Wraw[i] = e.w || DEFAULT_W;
      RW[0][i] = RW[1][i] = DEFAULT_RUNOFF;
    }
    LAYOUT.forEach((e, k) => {
      if (!e.C) return;
      const a = turtle.ranges[k].a * scaleTs, b = turtle.ranges[k].b * scaleTs;
      const outSide = e.a > 0 ? 0 : 1; // extérieur d'un virage à droite = côté gauche
      const kw = e.kerb != null ? e.kerb : e.minor ? 0 : DEFAULT_KERB;
      const outType = e.out || (e.minor ? 'none' : cfg.cornerOut);
      const gravel = outType === 'gravel';
      const ow = outType === 'none' ? 0 : (e.outW || (gravel ? cfg.gravelRunoff : cfg.grassRunoff));
      for (let i = 0; i < N; i++) {
        let s = S[i];
        // distance cyclique signée par rapport à l'intervalle [a, b]
        if (s < a - L / 2) s += L; else if (s > b + L / 2) s -= L;
        if (s >= a - cfg.kerbLead && s <= b + cfg.kerbTrail && kw > 0) {
          KW[0][i] = Math.max(KW[0][i], kw); KW[1][i] = Math.max(KW[1][i], kw);
        }
        if (s >= a && s <= b) cornerOf[i] = k;
        // inW : dégagement intérieur plafonné (ex. décor/mur au cœur d'une épingle)
        if (e.inW != null && s >= a && s <= b) RWcap[1 - outSide][i] = Math.min(RWcap[1 - outSide][i], e.inW);
        if (ow > 0 && s >= a - cfg.outLead && s <= b + cfg.outTrail) {
          RW[outSide][i] = Math.max(RW[outSide][i], ow);
          if (gravel) RT[outSide][i] = 1;
        }
      }
    });
    const HW = boxSmooth(Wraw, N, 12).map((w) => w / 2);
    const KWs = [boxSmooth(KW[0], N, 1), boxSmooth(KW[1], N, 1)];
    for (let sd = 0; sd < 2; sd++) for (let i = 0; i < N; i++) if (KWs[sd][i] < 0.05) KWs[sd][i] = 0;
    for (let sd = 0; sd < 2; sd++) for (let i = 0; i < N; i++) RW[sd][i] = Math.min(RW[sd][i], RWcap[sd][i]);
    // avec plafonds intérieurs : min-filtre pour que le lissage ne les dépasse pas ; sinon lissage historique
    const hasCaps = LAYOUT.some((e) => e.inW != null);
    let RWs = hasCaps
      ? [boxSmooth(minFilter(RW[0], N, 4), N, 4), boxSmooth(minFilter(RW[1], N, 4), N, 4)]
      : [boxSmooth(RW[0], N, 8), boxSmooth(RW[1], N, 8)];

    // distances latérales des bords : KE = fin du vibreur, RE = fin du dégagement (mur)
    const KE = [new Float64Array(N), new Float64Array(N)], RE = [new Float64Array(N), new Float64Array(N)];
    const computeEdges = () => {
      for (let sd = 0; sd < 2; sd++) for (let i = 0; i < N; i++) {
        KE[sd][i] = HW[i] + KWs[sd][i];
        RE[sd][i] = KE[sd][i] + RWs[sd][i];
      }
    };
    computeEdges();
    let maxRE = 0;
    for (let sd = 0; sd < 2; sd++) for (let i = 0; i < N; i++) maxRE = Math.max(maxRE, RE[sd][i]);

    // ---- grille spatiale
    const DIAG = CELL * Math.SQRT2;
    const RQ = maxRE + BARRIER + DIAG + 4; // rayon d'influence d'un segment
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < N; i++) {
      if (X[i] < minX) minX = X[i]; if (X[i] > maxX) maxX = X[i];
      if (Y[i] < minY) minY = Y[i]; if (Y[i] > maxY) maxY = Y[i];
    }
    const GX0 = Math.floor((minX - RQ) / CELL) * CELL, GY0 = Math.floor((minY - RQ) / CELL) * CELL;
    const GW = Math.ceil((maxX + RQ - GX0) / CELL), GH = Math.ceil((maxY + RQ - GY0) / CELL);
    const NC = GW * GH;

    function segDist2(i, px, py) {
      const ax = X[i], ay = Y[i];
      let t = ((px - ax) * TX[i] + (py - ay) * TY[i]);
      if (t < 0) t = 0; else if (t > SL[i]) t = SL[i];
      const qx = ax + TX[i] * t - px, qy = ay + TY[i] * t - py;
      return qx * qx + qy * qy;
    }
    function forSegCells(i, fn) {
      const j = (i + 1) % N;
      const c0 = Math.max(0, Math.floor((Math.min(X[i], X[j]) - RQ - GX0) / CELL));
      const c1 = Math.min(GW - 1, Math.floor((Math.max(X[i], X[j]) + RQ - GX0) / CELL));
      const r0 = Math.max(0, Math.floor((Math.min(Y[i], Y[j]) - RQ - GY0) / CELL));
      const r1 = Math.min(GH - 1, Math.floor((Math.max(Y[i], Y[j]) + RQ - GY0) / CELL));
      for (let r = r0; r <= r1; r++) {
        const cy = GY0 + (r + 0.5) * CELL;
        for (let c = c0; c <= c1; c++) fn(r * GW + c, GX0 + (c + 0.5) * CELL, cy);
      }
    }
    const dmin = new Float64Array(NC).fill(Infinity);
    const RQ2 = RQ * RQ;
    for (let i = 0; i < N; i++) forSegCells(i, (ci, cx, cy) => {
      const d2 = segDist2(i, cx, cy);
      if (d2 < RQ2 && d2 < dmin[ci]) dmin[ci] = d2;
    });
    const thr = new Float64Array(NC);
    for (let ci = 0; ci < NC; ci++) {
      const d = Math.sqrt(dmin[ci]) + DIAG;
      thr[ci] = dmin[ci] === Infinity ? -1 : d * d;
    }
    const cellStart = new Int32Array(NC + 1);
    for (let i = 0; i < N; i++) forSegCells(i, (ci, cx, cy) => {
      if (segDist2(i, cx, cy) <= thr[ci]) cellStart[ci + 1]++;
    });
    for (let ci = 0; ci < NC; ci++) cellStart[ci + 1] += cellStart[ci];
    const cellItems = new Int32Array(cellStart[NC]);
    const fill = cellStart.slice(0, NC);
    for (let i = 0; i < N; i++) forSegCells(i, (ci, cx, cy) => {
      if (segDist2(i, cx, cy) <= thr[ci]) cellItems[fill[ci]++] = i;
    });

    // ---- requête du plus proche segment ; résultat dans q (pas d'allocation)
    const q = { i: 0, t: 0, d2: 0, lat: 0, qx: 0, qy: 0 };
    function testSeg(i, px, py) {
      const ax = X[i], ay = Y[i], tx = TX[i], ty = TY[i];
      const rx = px - ax, ry = py - ay;
      let u = rx * tx + ry * ty;
      if (u < 0) u = 0; else if (u > SL[i]) u = SL[i];
      const qx = ax + tx * u, qy = ay + ty * u;
      const ex = px - qx, ey = py - qy, d2 = ex * ex + ey * ey;
      if (d2 < q.d2) {
        q.d2 = d2; q.i = i; q.t = u / SL[i]; q.qx = qx; q.qy = qy;
        q.lat = (-ty * rx + tx * ry) >= 0 ? Math.sqrt(d2) : -Math.sqrt(d2);
      }
    }
    function cellIndex(px, py) {
      const c = Math.floor((px - GX0) / CELL), r = Math.floor((py - GY0) / CELL);
      if (c < 0 || r < 0 || c >= GW || r >= GH) return -1;
      return r * GW + c;
    }
    function nearestInCell(ci, px, py) {
      q.d2 = Infinity;
      const a = cellStart[ci], b = cellStart[ci + 1];
      for (let k = a; k < b; k++) testSeg(cellItems[k], px, py);
      return b > a;
    }
    function nearestGrid(px, py) {
      const ci = cellIndex(px, py);
      return ci >= 0 && nearestInCell(ci, px, py);
    }
    function nearestBrute(px, py) {
      q.d2 = Infinity;
      for (let i = 0; i < N; i++) testSeg(i, px, py);
      return true;
    }
    function nearestWindow(px, py, i0, rad) {
      q.d2 = Infinity;
      for (let k = -rad; k <= rad; k++) testSeg(((i0 + k) % N + N) % N, px, py);
    }
    const cycDist = (a, b) => { const d = Math.abs(a - b) % L; return Math.min(d, L - d); };

    // ---- limite des dégagements : jamais au-delà de la médiane avec une autre portion du circuit
    for (let sd = 0; sd < 2; sd++) {
      const sign = sd === 0 ? -1 : 1, lim = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        lim[i] = RWs[sd][i];
        for (let t = KE[sd][i] + 1; t <= RE[sd][i] + BARRIER + 3; t += 1) {
          const px = X[i] + NX[i] * sign * t, py = Y[i] + NY[i] * sign * t;
          if (!nearestGrid(px, py)) break;
          if (cycDist(S[q.i], S[i]) > 150) {
            lim[i] = Math.max(2, t - 3 - KE[sd][i] - BARRIER);
            break;
          }
        }
      }
      RWs[sd] = boxSmooth(minFilter(lim, N, 6), N, 6);
    }
    computeEdges();

    // ---- abscisses le long des bords de piste (rayures des vibreurs / barrières)
    const SE = [new Float64Array(N), new Float64Array(N)], SB = [new Float64Array(N), new Float64Array(N)];
    for (let sd = 0; sd < 2; sd++) {
      const sign = sd === 0 ? -1 : 1;
      for (let i = 1; i < N; i++) {
        const p = i - 1;
        const ex0 = X[p] + NX[p] * sign * HW[p], ey0 = Y[p] + NY[p] * sign * HW[p];
        const ex1 = X[i] + NX[i] * sign * HW[i], ey1 = Y[i] + NY[i] * sign * HW[i];
        SE[sd][i] = SE[sd][p] + Math.hypot(ex1 - ex0, ey1 - ey0);
        const bx0 = X[p] + NX[p] * sign * RE[sd][p], by0 = Y[p] + NY[p] * sign * RE[sd][p];
        const bx1 = X[i] + NX[i] * sign * RE[sd][i], by1 = Y[i] + NY[i] * sign * RE[sd][i];
        SB[sd][i] = SB[sd][p] + Math.min(4, Math.hypot(bx1 - bx0, by1 - by0));
      }
    }

    // ---- surfaces
    function classify(i, t, lat) {
      const j = (i + 1) % N, d = lat < 0 ? -lat : lat, sd = lat < 0 ? 0 : 1;
      const hw = HW[i] + (HW[j] - HW[i]) * t;
      if (d <= hw) return SURF.asphalt;
      const ke = KE[sd][i] + (KE[sd][j] - KE[sd][i]) * t;
      if (d <= ke) return SURF.kerb;
      const re = RE[sd][i] + (RE[sd][j] - RE[sd][i]) * t;
      if (d > re) return SURF.wall;
      if (RT[sd][t < 0.5 ? i : j] === 1 && d > ke + VERGE) return SURF.gravel;
      return SURF_RUNOFF;
    }

    function surfaceAt(x, y) {
      if (!nearestGrid(x, y)) return SURF.wall;
      return classify(q.i, q.t, q.lat);
    }

    function wallNormalAt(x, y) {
      if (!nearestGrid(x, y)) nearestBrute(x, y);
      let nx = q.qx - x, ny = q.qy - y;
      const l = Math.hypot(nx, ny);
      if (l < 1e-6) {
        const sg = q.lat < 0 ? 1 : -1;
        return { nx: -TY[q.i] * sg, ny: TX[q.i] * sg };
      }
      return { nx: nx / l, ny: ny / l };
    }

    function progressAt(x, y, hintS) {
      let ok = false;
      if (typeof hintS === 'number' && isFinite(hintS)) {
        const RAD = 25;
        const i0 = Math.floor((((hintS % L) + L) % L) / ds);
        nearestWindow(x, y, i0, RAD);
        const off = ((q.i - i0) % N + N) % N, edge = off === RAD || off === N - RAD;
        const sd = q.lat < 0 ? 0 : 1;
        ok = !edge && Math.abs(q.lat) <= RE[sd][q.i] + 10;
      }
      if (!ok && !nearestGrid(x, y)) nearestBrute(x, y);
      let s = S[q.i] + q.t * SL[q.i];
      if (s >= L) s -= L;
      return { s, lateral: q.lat };
    }

    // pose sur la ligne centrale à l'abscisse s (utilitaire : ghost / IA / rendu)
    function poseAt(s, lateral) {
      s = ((s % L) + L) % L;
      const i = Math.min(N - 1, Math.floor(s / ds)), t = (s - S[i]) / SL[i], j = (i + 1) % N;
      const nx = NX[i] + (NX[j] - NX[i]) * t, ny = NY[i] + (NY[j] - NY[i]) * t;
      const lt = lateral || 0;
      return {
        x: X[i] + TX[i] * t * SL[i] + nx * lt, y: Y[i] + TY[i] * t * SL[i] + ny * lt,
        heading: Math.atan2(TY[i], TX[i]), halfWidth: HW[i] + (HW[j] - HW[i]) * t,
      };
    }

    // grille de départ : emplacements derrière la ligne (s = 0), en quinconce
    const gridSlots = [];
    for (let k = 0; k < 10; k++) {
      const s = L - 12 - 8 * k, i = Math.min(N - 1, Math.floor(s / ds));
      const lat = Math.min(cfg.gridLateral, HW[i] - 2.0);
      gridSlots.push({ s, lateral: k % 2 === 0 ? lat : -lat });
    }
    const p0 = poseAt(gridSlots[0].s, gridSlots[0].lateral);

    const corners = [];
    LAYOUT.forEach((e, k) => {
      if (!e.C || e.minor) return; // minor : simple ondulation, pas un « virage » (panneaux, stats)
      const a = turtle.ranges[k].a * scaleTs, b = turtle.ranges[k].b * scaleTs;
      const last = corners[corners.length - 1];
      if (last && last.name === e.C) { last.b = b; last.minRadius = Math.min(last.minRadius, e.r); last.angle += e.a; }
      else corners.push({ name: e.C, a, b, minRadius: e.r, angle: e.a });
    });

    let bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
    for (let sd = 0; sd < 2; sd++) {
      const sign = sd === 0 ? -1 : 1;
      for (let i = 0; i < N; i++) {
        const o = RE[sd][i] + BARRIER + 2;
        const x = X[i] + NX[i] * sign * o, y = Y[i] + NY[i] * sign * o;
        if (x < bMinX) bMinX = x; if (x > bMaxX) bMaxX = x;
        if (y < bMinY) bMinY = y; if (y > bMaxY) bMaxY = y;
      }
    }

    const track = {
      id: def.id,
      name: def.name,
      length: L,
      startPose: { x: p0.x, y: p0.y, heading: p0.heading },
      sectors: [turtle.marks.s1 * scaleTs, turtle.marks.s2 * scaleTs],
      bounds: { minX: bMinX, minY: bMinY, maxX: bMaxX, maxY: bMaxY },
      surfaceAt, wallNormalAt, progressAt,
      // extras (hors contrat, utiles au rendu / debug)
      poseAt,
      gridSlots,
      corners,
      surfaces: SURF,
      theme: cfg.theme,
      brakeCorners: cfg.brakeCorners.slice(),
      runoffSurface: cfg.runoffSurface,
      geo: {
        N, ds, L, X, Y, S, TX, TY, SL, NX, NY, KAPPA, HW, KE, RE, RT, SE, SB,
        VERGE, BARRIER, CELL, GX0, GY0, GW, GH, cellStart, cellItems,
        q, cellIndex, nearestInCell, nearestGrid, classify,
        closure: turtle.closure, buildMs: 0,
      },
    };
    track.geo.buildMs = performance.now() - t0;
    return track;
  };
})();
