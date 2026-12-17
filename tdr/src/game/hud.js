(function () {
  'use strict';
  // TDR.HUD — overlay style télémétrie F1, en pixels CSS. Contrat : CONTRACTS.md §3.
  const TDR = window.TDR;
  const U = TDR.util;

  const MONO = 'Consolas, "Roboto Mono", "DejaVu Sans Mono", "Courier New", monospace';
  const SANS = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  const C = {
    panel: 'rgba(12,14,19,0.78)', border: 'rgba(255,255,255,0.10)', text: '#f2f4f8', dim: '#8a93a3',
    purple: '#b44dff', green: '#2fe06b', yellow: '#ffd21f', red: '#ff3b3b', blue: '#3aa0ff', invalid: '#5d636e',
    throttle: '#2fe06b', brake: '#ff3b3b',
  };
  const SECTOR_COLORS = { purple: C.purple, green: C.green, yellow: C.yellow, invalid: C.invalid };

  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : (d || 0));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function rrect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function panel(ctx, x, y, w, h, k) {
    rrect(ctx, x, y, w, h, 6 * k);
    ctx.fillStyle = C.panel; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = C.border; ctx.stroke();
  }
  function text(ctx, s, x, y, size, color, align, font, weight) {
    ctx.font = (weight || '600') + ' ' + Math.round(size) + 'px ' + (font || SANS);
    ctx.fillStyle = color || C.text;
    ctx.textAlign = align || 'left';
    ctx.fillText(s, x, y);
  }
  function fmtDelta(d) { return (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(3); }
  function gearLabel(g) { return typeof g !== 'number' ? '-' : g < 0 ? 'R' : g === 0 ? 'N' : String(g); }
  function gripColor(g) {
    g = clamp(num(g), 0, 1);
    const hue = g < 0.6 ? 130 : g < 0.85 ? 130 - (g - 0.6) / 0.25 * 100 : 30 - (g - 0.85) / 0.15 * 30;
    return 'hsl(' + Math.round(hue) + ',85%,50%)';
  }
  function label(input, action, fallback, n) {
    return input && typeof input.actionLabel === 'function' ? input.actionLabel(action, n) : fallback;
  }

  const HUD = {
    _trail: [],
    _helpAutoDone: false,

    render(ctx, car, race, input, renderer) {
      const W = ctx.canvas.logicalWidth || ctx.canvas.width;
      const H = ctx.canvas.logicalHeight || ctx.canvas.height;
      const k = clamp(Math.min(W / 1280, H / 720), 0.6, 1.6);
      const m = 14 * k;
      const now = performance.now();
      car = car || {};
      race = race || {};
      ctx.save();
      ctx.textBaseline = 'alphabetic';

      if (!race.paused) this._pushTrail(car);

      this._timing(ctx, race, m, m, k);
      this._minimap(ctx, car, race, renderer, W, m, k);
      this._lights(ctx, race, W, k);
      this._message(ctx, race, W, H, k);
      this._dash(ctx, car, race, input, W, H, k, now);
      this._telemetry(ctx, car, m, H, k, now);
      this._toast(ctx, input, W, H, k, now);

      // panneau d'aide du premier lancement : masqué automatiquement 12 s après le départ
      if (input && input.showHelp && !this._helpAutoDone && race.state === 'running' &&
          race.lightsOutAt != null && race.clock - race.lightsOutAt > 12) {
        this._helpAutoDone = true;
        if (typeof input.dismissHelp === 'function') input.dismissHelp(); else input.showHelp = false;
      }
      if (race.paused) this._pause(ctx, race, input, W, H, k);
      else if (input && input.showHelp) this._help(ctx, input, W, H, m, k);

      ctx.restore();
    },

    _pushTrail(car) {
      const t = this._trail;
      t.push({ x: num(car.accelLat) / 9.81, y: num(car.accelLong) / 9.81 });
      if (t.length > 45) t.shift();
    },

    // ---------------------------------------------------------------- chrono
    _timing(ctx, race, x, y, k) {
      const w = 300 * k, pad = 12 * k;
      const h = 206 * k;
      panel(ctx, x, y, w, h, k);
      const running = race.state === 'running';
      let cy = y + pad + 12 * k;

      text(ctx, 'TOUR ' + num(race.lap, 1), x + pad, cy, 13 * k, C.dim, 'left', SANS, '700');
      if (race.lapValid === false) {
        const tw = 74 * k;
        rrect(ctx, x + w - pad - tw, cy - 12 * k, tw, 16 * k, 3 * k);
        ctx.fillStyle = C.red; ctx.fill();
        text(ctx, 'INVALIDE', x + w - pad - tw / 2, cy, 11 * k, '#fff', 'center', SANS, '800');
      } else if (race.state === 'grid') {
        text(ctx, 'DÉPART ARRÊTÉ', x + w - pad, cy, 11 * k, C.yellow, 'right', SANS, '700');
      }

      cy += 34 * k;
      const tCol = race.lapValid === false ? C.invalid : C.text;
      text(ctx, U.formatTime(running ? num(race.currentLapTime) : 0), x + pad, cy, 32 * k, tCol, 'left', MONO, '700');

      // delta
      if (race.delta != null && isFinite(race.delta)) {
        const d = race.delta, col = d <= 0 ? C.green : C.red;
        const bw = 92 * k, bx = x + w - pad - bw, by = cy - 24 * k;
        rrect(ctx, bx, by, bw, 26 * k, 4 * k);
        ctx.fillStyle = d <= 0 ? 'rgba(47,224,107,0.18)' : 'rgba(255,59,59,0.18)'; ctx.fill();
        text(ctx, fmtDelta(d), bx + bw / 2, cy - 4 * k, 17 * k, col, 'center', MONO, '700');
        // barre centrée ±1 s
        const bar = clamp(d, -1, 1) / 1 * (w / 2 - pad);
        ctx.fillStyle = col;
        ctx.fillRect(x + w / 2, cy + 6 * k, bar, 3 * k);
        ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(x + w / 2 - 0.5, cy + 4 * k, 1, 7 * k);
      }

      // secteurs
      cy += 18 * k;
      const gap = 6 * k, sw = (w - 2 * pad - 2 * gap) / 3, sh = 34 * k;
      const times = race.sectorTimes || [], cols = race.sectorColors || [];
      for (let i = 0; i < 3; i++) {
        const sx = x + pad + i * (sw + gap);
        const t = times[i], col = SECTOR_COLORS[cols[i]];
        const active = running && race.sector === i && t == null;
        rrect(ctx, sx, cy, sw, sh, 4 * k);
        ctx.fillStyle = t != null && col ? col : 'rgba(255,255,255,0.06)'; ctx.fill();
        const dark = t != null && (cols[i] === 'yellow' || cols[i] === 'green');
        text(ctx, 'S' + (i + 1), sx + 6 * k, cy + 12 * k, 10 * k, dark ? 'rgba(0,0,0,0.6)' : C.dim, 'left', SANS, '800');
        let s = '--.---', tc = C.dim;
        if (t != null) { s = t.toFixed(3); tc = dark ? '#111' : '#fff'; }
        else if (active) { s = Math.max(0, num(race.currentLapTime) - num(race.sectorStart)).toFixed(1); tc = C.text; }
        text(ctx, s, sx + sw - 6 * k, cy + 28 * k, 14 * k, tc, 'right', MONO, '700');
        if (active) { ctx.fillStyle = C.text; ctx.fillRect(sx, cy + sh - 2 * k, sw, 2 * k); }
      }

      // dernier / meilleur / idéal
      cy += sh + 22 * k;
      const rowL = (lab, val, col, extra) => {
        text(ctx, lab, x + pad, cy, 11 * k, C.dim, 'left', SANS, '700');
        text(ctx, val, x + pad + 86 * k, cy, 16 * k, col, 'left', MONO, '700');
        if (extra) text(ctx, extra, x + w - pad, cy, 11 * k, C.dim, 'right', SANS, '600');
        cy += 22 * k;
      };
      const lastValid = race.lastLapValid !== false;
      rowL('DERNIER', U.formatTime(race.lastLapTime), race.lastLapTime == null ? C.dim : lastValid ? C.text : C.red,
        race.lastLapTime != null && !lastValid ? 'invalide' : '');
      if (race.lastLapTime != null && !lastValid) {
        ctx.fillStyle = C.red; ctx.fillRect(x + pad + 86 * k, cy - 28 * k, 110 * k, 1.5 * k);
      }
      rowL('MEILLEUR', U.formatTime(race.bestLapTime), race.bestLapTime == null ? C.dim : C.purple,
        race.sessionBestLap != null && race.sessionBestLap !== race.bestLapTime ? 'session ' + U.formatTime(race.sessionBestLap) : '');
      const ideal = race.theoreticalBest;
      rowL('IDÉAL', U.formatTime(ideal), ideal == null ? C.dim : '#c9b8ff', '');
    },

    // ---------------------------------------------------------------- minimap
    _minimap(ctx, car, race, renderer, W, m, k) {
      if (!renderer || typeof renderer.renderMinimap !== 'function') return;
      const s = Math.min(230 * k, W * 0.24);
      const rect = { x: W - m - s, y: m, w: s, h: s };
      panel(ctx, rect.x, rect.y, rect.w, rect.h, k);
      ctx.save();
      try { renderer.renderMinimap(ctx, rect, car, race.ghost || null); } catch (e) { /* rendu en cours de dev */ }
      ctx.restore();
    },

    // ---------------------------------------------------------------- feux
    _lights(ctx, race, W, k) {
      const grid = race.state === 'grid';
      const sinceOut = race.lightsOutAt != null ? race.clock - race.lightsOutAt : Infinity;
      if (!grid && sinceOut > 1.0) return;
      const n = 5, pw = 46 * k, gap = 10 * k, ph = 100 * k;
      const total = n * pw + (n - 1) * gap;
      const x0 = W / 2 - total / 2, y0 = 24 * k;
      ctx.save();
      if (!grid) ctx.globalAlpha = clamp(1 - sinceOut, 0, 1);
      for (let i = 0; i < n; i++) {
        const x = x0 + i * (pw + gap);
        rrect(ctx, x, y0, pw, ph, 8 * k);
        ctx.fillStyle = '#0b0c0f'; ctx.fill();
        ctx.strokeStyle = '#2a2d33'; ctx.lineWidth = 2 * k; ctx.stroke();
        const on = grid && i < num(race.lightsOn);
        for (let j = 0; j < 2; j++) {
          const cx = x + pw / 2, cy = y0 + ph * (0.3 + j * 0.42), r = pw * 0.33;
          ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
          if (on) {
            ctx.fillStyle = '#ff2020'; ctx.shadowColor = '#ff2020'; ctx.shadowBlur = 18 * k;
          } else { ctx.fillStyle = '#22252b'; ctx.shadowBlur = 0; }
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }
      ctx.restore();
    },

    _message(ctx, race, W, H, k) {
      const msg = race.message;
      if (!msg || race.clock == null) return;
      const age = race.clock - msg.at;
      if (age < 0 || age > 3) return;
      const a = age < 2.2 ? 1 : 1 - (age - 2.2) / 0.8;
      const y = race.state === 'grid' || (race.lightsOutAt != null && race.clock - race.lightsOutAt < 1) ? 170 * k : 70 * k;
      ctx.save();
      ctx.globalAlpha = clamp(a, 0, 1);
      ctx.font = '800 ' + Math.round(22 * k) + 'px ' + SANS;
      const tw = ctx.measureText(msg.text).width + 36 * k;
      rrect(ctx, W / 2 - tw / 2, y - 26 * k, tw, 38 * k, 6 * k);
      ctx.fillStyle = 'rgba(8,9,12,0.85)'; ctx.fill();
      ctx.fillStyle = msg.color; ctx.fillRect(W / 2 - tw / 2, y + 9 * k, tw, 3 * k);
      text(ctx, msg.text, W / 2, y, 22 * k, msg.color, 'center', SANS, '800');
      ctx.restore();
    },

    // ---------------------------------------------------------------- tableau de bord
    _dash(ctx, car, race, input, W, H, k, now) {
      const w = 440 * k, h = 128 * k;
      const x = W / 2 - w / 2, y = H - h - 14 * k;
      panel(ctx, x, y, w, h, k);
      const pad = 12 * k;
      const maxRpm = num(car.maxRpm, (car.params && car.params.maxRpm) || 1) || 1;
      const r = clamp(num(car.rpm) / maxRpm, 0, 1.05);

      // voyants de shift
      const n = 15, r0 = 0.72, r1 = 0.97;
      const ledW = (w - 2 * pad) / n;
      const flash = r >= r1 && Math.floor(now / 70) % 2 === 0;
      for (let i = 0; i < n; i++) {
        const th = r0 + (i / (n - 1)) * (r1 - r0);
        const lit = r >= th;
        const col = flash ? C.blue : i < 5 ? C.green : i < 10 ? C.red : C.blue;
        const cx = x + pad + ledW * (i + 0.5), cy = y + pad + 6 * k;
        ctx.beginPath(); ctx.arc(cx, cy, 5.5 * k, 0, Math.PI * 2);
        ctx.fillStyle = lit || flash ? col : 'rgba(255,255,255,0.08)';
        if (lit || flash) { ctx.shadowColor = col; ctx.shadowBlur = 8 * k; }
        ctx.fill(); ctx.shadowBlur = 0;
      }

      // barre de régime
      const by = y + pad + 18 * k, bw = w - 2 * pad, bh = 7 * k;
      ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(x + pad, by, bw, bh);
      const grad = ctx.createLinearGradient(x + pad, 0, x + pad + bw, 0);
      grad.addColorStop(0, '#3a7bd5'); grad.addColorStop(0.7, '#e8e8e8'); grad.addColorStop(0.9, '#ff3b3b'); grad.addColorStop(1, '#b44dff');
      ctx.fillStyle = grad; ctx.fillRect(x + pad, by, bw * clamp(r, 0, 1), bh);
      this._pills(ctx, car, input, x + pad, by + bh + 4 * k, k, now);
      text(ctx, Math.round(num(car.rpm)) + ' tr/min', x + w - pad, by + bh + 13 * k, 10 * k, C.dim, 'right', MONO, '600');

      // vitesse
      const speed = Math.round(U.msToKmh(Math.abs(num(car.speed))));
      const baseY = y + h - 22 * k;
      text(ctx, String(speed), x + pad + 120 * k, baseY, 48 * k, C.text, 'right', MONO, '700');
      text(ctx, 'KM/H', x + pad + 124 * k, baseY, 11 * k, C.dim, 'left', SANS, '700');

      // rapport
      const gx = x + w / 2 + 8 * k;
      rrect(ctx, gx - 34 * k, baseY - 56 * k, 68 * k, 66 * k, 6 * k);
      ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fill();
      text(ctx, gearLabel(car.gear), gx, baseY, 58 * k, r >= r1 ? C.blue : C.text, 'center', MONO, '800');
      const auto = input && input.autoGear;
      text(ctx, auto ? 'AUTO' : 'MANUELLE', gx, baseY + 14 * k, 9 * k, auto ? C.yellow : C.dim, 'center', SANS, '800');

      // accélérateur / frein
      const pw = 14 * k, ph = 62 * k, py = baseY - ph + 6 * k;
      const px = x + w - pad - 2 * pw - 8 * k;
      const bars = [[num(car.brake), C.brake, 'F'], [num(car.throttle), C.throttle, 'A']];
      bars.forEach((b, i) => {
        const bx = px + i * (pw + 8 * k);
        ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(bx, py, pw, ph);
        const v = clamp(b[0], 0, 1);
        ctx.fillStyle = b[1]; ctx.fillRect(bx, py + ph * (1 - v), pw, ph * v);
        text(ctx, b[2], bx + pw / 2, py + ph + 12 * k, 9 * k, C.dim, 'center', SANS, '800');
      });
      const src = input && input.source === 'gamepad' ? 'MANETTE' : 'CLAVIER';
      text(ctx, src, px - 10 * k, py + ph + 12 * k, 9 * k, C.dim, 'right', SANS, '700');

      // alerte hors piste
      if (race.offTrack && Math.floor(now / 250) % 2 === 0) {
        text(ctx, 'HORS PISTE', W / 2, y - 10 * k, 14 * k, C.red, 'center', SANS, '800');
      }
    },

    // voyants : TC (état / intervention), rupteur, frein assisté clavier
    _pills(ctx, car, input, x, y, k, now) {
      const tcOn = !!(input && input.tcEnabled);
      const tcAct = tcOn && num(car.tcCut) > 0.05;
      const blink = Math.floor(now / 110) % 2 === 0;
      const pills = [
        { t: 'TC', on: tcOn, col: tcAct ? (blink ? '#ff9f1a' : '#7a4a0a') : C.green },
        { t: 'LIM', on: !!car.limiter, col: C.red },
      ];
      if (input && input.brakeAssist && input.source !== 'gamepad') pills.push({ t: 'FREIN ASS.', on: true, col: C.blue });
      ctx.font = '800 ' + Math.round(9 * k) + 'px ' + SANS;
      let px = x;
      pills.forEach((p) => {
        const w = ctx.measureText(p.t).width + 10 * k, hh = 13 * k;
        rrect(ctx, px, y, w, hh, 3 * k);
        if (p.on) { ctx.fillStyle = p.col; ctx.fill(); }
        else { ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.lineWidth = 1; ctx.stroke(); }
        text(ctx, p.t, px + w / 2, y + 9.5 * k, 9 * k, p.on ? '#0b0c0f' : C.dim, 'center', SANS, '800');
        px += w + 5 * k;
      });
    },

    // ---------------------------------------------------------------- G-mètre + pneus
    _telemetry(ctx, car, m, H, k, now) {
      const w = 300 * k, h = 160 * k;
      const x = m, y = H - h - 14 * k;
      panel(ctx, x, y, w, h, k);

      // G-mètre
      const R = 62 * k, cx = x + 12 * k + R, cy = y + h / 2 + 4 * k, maxG = 5;
      ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1;
      for (let g = 1; g <= maxG; g++) { ctx.beginPath(); ctx.arc(cx, cy, R * g / maxG, 0, Math.PI * 2); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
      text(ctx, 'G', x + 10 * k, y + 16 * k, 11 * k, C.dim, 'left', SANS, '800');
      text(ctx, 'ACC', cx, cy - R - 3 * k, 8 * k, C.dim, 'center', SANS, '700');
      text(ctx, 'FREIN', cx, cy + R + 10 * k, 8 * k, C.dim, 'center', SANS, '700');
      const toPt = (p) => {
        let gx = p.x, gy = p.y;
        const mag = Math.hypot(gx, gy);
        if (mag > maxG) { gx *= maxG / mag; gy *= maxG / mag; }
        return [cx + gx / maxG * R, cy - gy / maxG * R];
      };
      const tr = this._trail;
      for (let i = 1; i < tr.length; i++) {
        const a = toPt(tr[i - 1]), b = toPt(tr[i]);
        ctx.strokeStyle = 'rgba(255,210,31,' + (0.05 + 0.6 * i / tr.length).toFixed(3) + ')';
        ctx.lineWidth = 2 * k;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      const cur = tr.length ? tr[tr.length - 1] : { x: 0, y: 0 };
      const p = toPt(cur);
      ctx.beginPath(); ctx.arc(p[0], p[1], 5 * k, 0, Math.PI * 2);
      ctx.fillStyle = C.yellow; ctx.shadowColor = C.yellow; ctx.shadowBlur = 8 * k; ctx.fill(); ctx.shadowBlur = 0;
      text(ctx, Math.hypot(cur.x, cur.y).toFixed(1) + ' G', cx + R, y + 16 * k, 11 * k, C.text, 'right', MONO, '700');

      // pneus
      const tx = x + 12 * k + 2 * R + 22 * k, tw = w - (tx - x) - 12 * k;
      const bodyW = 34 * k, bodyH = 84 * k, bcx = tx + tw / 2, bcy = y + 18 * k + bodyH / 2 + 6 * k;
      rrect(ctx, bcx - bodyW / 4, bcy - bodyH / 2, bodyW / 2, bodyH, 6 * k);
      ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fill();
      const wheels = Array.isArray(car.wheels) ? car.wheels : [];
      const tyW = 16 * k, tyH = 26 * k;
      const pos = [[-1, -1], [1, -1], [-1, 1], [1, 1]]; // AVG, AVD, ARG, ARD (avant en haut)
      const blink = Math.floor(now / 90) % 2 === 0;
      for (let i = 0; i < 4; i++) {
        const wh = wheels[i] || {};
        const wx = bcx + pos[i][0] * (bodyW / 2 + 6 * k) - tyW / 2;
        const wy = bcy + pos[i][1] * (bodyH / 2 - tyH / 2 - 2 * k) - tyH / 2;
        rrect(ctx, wx, wy, tyW, tyH, 4 * k);
        ctx.fillStyle = wh.locked && blink ? '#ffffff' : gripColor(wh.grip);
        ctx.fill();
        const st = wh.surface && wh.surface.type;
        if (st && st !== 'asphalt' && st !== 'kerb') { ctx.strokeStyle = '#a07040'; ctx.lineWidth = 2 * k; ctx.stroke(); }
        if (wh.locked) { ctx.strokeStyle = C.red; ctx.lineWidth = 2 * k; ctx.stroke(); }
        const pct = Math.round(clamp(num(wh.grip), 0, 1.5) * 100);
        text(ctx, pct + '%', wx + tyW / 2 + pos[i][0] * (tyW / 2 + 16 * k), wy + tyH / 2 + 4 * k, 9 * k, C.dim, 'center', MONO, '600');
      }
      text(ctx, 'PNEUS', tx, y + 16 * k, 11 * k, C.dim, 'left', SANS, '800');
      if (typeof car.downforce === 'number' && isFinite(car.downforce) && car.downforce > 0) {
        text(ctx, 'APPUI ' + Math.round(car.downforce / 9.81) + ' kg', bcx, y + h - 10 * k, 10 * k, C.text, 'center', MONO, '700');
      }
    },

    _toast(ctx, input, W, H, k, now) {
      if (!input || !input.config || !(now - input.lastSettingChange < 2200)) return;
      const c = input.config;
      const s = 'TC ' + (input.tcEnabled ? 'ON' : 'OFF') + '  ·  Fantôme ' + (input.ghostEnabled ? 'ON' : 'OFF') + '  ·  Frein assisté ' + (input.brakeAssist ? 'ON' : 'OFF') + '  ·  Boîte ' + (input.autoGear ? 'AUTO' : 'MANUELLE') + '  ·  Zone morte ' + c.padDeadzone.toFixed(2) + '  ·  Courbe ' + c.padCurve.toFixed(1);
      ctx.font = '700 ' + Math.round(13 * k) + 'px ' + SANS;
      const tw = ctx.measureText(s).width + 24 * k, y = H - 170 * k;
      rrect(ctx, W / 2 - tw / 2, y - 18 * k, tw, 26 * k, 5 * k);
      ctx.fillStyle = 'rgba(8,9,12,0.85)'; ctx.fill();
      text(ctx, s, W / 2, y, 13 * k, C.yellow, 'center', SANS, '700');
    },

    // ---------------------------------------------------------------- aide / pause
    _controls(input) {
      const L = (a, f, n) => label(input, a, f, n);
      return [
        ['Accélérateur', L('throttle', '↑ / Z'), 'RT'],
        ['Frein', L('brake', '↓ / S'), 'LT'],
        ['Direction', L('left', '← / Q') + '   ' + L('right', '→ / D'), 'Stick gauche'],
        ['Demi-gaz', L('half', 'Maj', 1), '—'],
        ['Rapport +', L('shiftUp', 'E', 2), 'RB / A'],
        ['Rapport −', L('shiftDown', 'A', 2), 'LB / X'],
        ['Boîte auto / manuelle', L('autoGear', 'G'), 'Croix ↑'],
        ['Antipatinage (TC)', L('tc', 'T'), 'B'],
        ['Frein assisté clavier', L('brakeAssist', 'F'), '—'],
        ['Caméra', L('camera', 'C'), 'Y / R3'],
        ['Recommencer', L('reset', 'R'), 'View / Back'],
        ['Pause', L('pause', 'Échap'), 'Menu / Start'],
        ['Aide', L('help', 'H', 1), 'Croix ↓'],
        ['Fantôme on / off', L('ghost', 'K'), 'Y (en pause)'],
        ['Zone morte − / +', L('dzDown', '1') + ' / ' + L('dzUp', '2'), 'Croix ← / → (en course)'],
        ['Courbe stick − / +', L('curveDown', '3') + ' / ' + L('curveUp', '4'), '—'],
      ];
    },

    _help(ctx, input, W, H, m, k) {
      const L = (a, f, n) => label(input, a, f, n);
      const rows = [
        ['Accél. / Frein', L('throttle', '↑ Z') + '  ·  ' + L('brake', '↓ S')],
        ['Direction', L('left', '← Q') + '  ·  ' + L('right', '→ D')],
        ['Demi-gaz', L('half', 'Maj', 1)],
        ['Rapports', L('shiftUp', 'E', 1) + ' +  ·  ' + L('shiftDown', 'A', 1) + ' −'],
        ['Boîte auto · TC', L('autoGear', 'G') + '  ·  ' + L('tc', 'T')],
        ['Caméra · Reset', L('camera', 'C') + '  ·  ' + L('reset', 'R')],
        ['Pause', L('pause', 'Échap', 1)],
        ['Manette', 'RT/LT · stick · RB/LB'],
      ];
      const w = 290 * k, lh = 19 * k, h = 40 * k + rows.length * lh + 18 * k;
      const minimapBottom = m + Math.min(230 * k, W * 0.24);
      const x = W - m - w, y = minimapBottom + 10 * k;
      if (y + h > H - 160 * k && H < 600) return;
      panel(ctx, x, y, w, h, k);
      text(ctx, 'COMMANDES', x + 12 * k, y + 22 * k, 12 * k, C.yellow, 'left', SANS, '800');
      rows.forEach((r, i) => {
        const ry = y + 44 * k + i * lh;
        text(ctx, r[0], x + 12 * k, ry, 11 * k, C.dim, 'left', SANS, '600');
        text(ctx, r[1], x + w - 12 * k, ry, 11 * k, C.text, 'right', SANS, '700');
      });
      text(ctx, L('help', 'H', 1) + ' : masquer / afficher', x + w / 2, y + h - 10 * k, 10 * k, C.dim, 'center', SANS, '600');
    },

    // choix du circuit + fantôme (état lu à chaque frame : input / race courants, aucune référence gardée)
    _trackMenu(ctx, race, input, x, y, w, h, k) {
      rrect(ctx, x, y, w, h, 5 * k);
      ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fill();
      let list = [];
      try { list = input && typeof input.trackList === 'function' ? input.trackList() : []; } catch (e) { list = []; }
      if (!list.length && race.track) list = [{ id: race.track.id, name: race.track.name || 'Circuit', length: race.L }];
      const n = list.length;
      const sel = n && input && typeof input.trackSel === 'number' ? clamp(input.trackSel, 0, n - 1) : 0;
      const cur = n && input && typeof input.currentTrackIndex === 'function' ? input.currentTrackIndex() : 0;
      const t = list[sel] || { name: '—' };
      const pad = 14 * k, cy = y + 26 * k;
      const multi = n > 1;

      text(ctx, 'CIRCUIT', x + pad, cy, 11 * k, C.yellow, 'left', SANS, '800');
      const name = (multi ? '◀  ' : '') + (t.name || t.id || '—') + (multi ? '  ▶' : '');
      text(ctx, name, x + w / 2, cy + 2 * k, 20 * k, C.text, 'center', SANS, '800');
      if (multi) text(ctx, (sel + 1) + ' / ' + n, x + w - pad, cy, 11 * k, C.dim, 'right', SANS, '700');

      // ligne 2 : longueur · record · description
      let best = null;
      try { best = TDR.Race && TDR.Race.bestFor ? TDR.Race.bestFor(t) : null; } catch (e) { best = null; }
      const lenKm = t.lengthKm > 0 ? t.lengthKm : t.length > 0 ? t.length / 1000 : null;
      const info = [];
      if (lenKm) info.push(lenKm.toFixed(2).replace('.', ',') + ' km');
      if (t.description) info.push(t.description);
      const y2 = cy + 22 * k;
      text(ctx, 'RECORD ' + (best != null ? U.formatTime(best) : '—'), x + pad, y2, 12 * k, best != null ? C.purple : C.dim, 'left', MONO, '700');
      if (info.length) {
        ctx.font = '600 ' + Math.round(11 * k) + 'px ' + SANS;
        let s = info.join('  ·  ');
        const maxW = w - 2 * pad - 170 * k;
        while (s.length > 4 && ctx.measureText(s).width > maxW) s = s.slice(0, -2);
        if (s !== info.join('  ·  ')) s = s.replace(/\s+$/, '') + '…';
        text(ctx, s, x + w - pad, y2, 11 * k, C.dim, 'right', SANS, '600');
      }

      // ligne 3 : action + fantôme
      const y3 = y2 + 20 * k;
      let hint = 'Circuit actuel';
      if (multi) hint = sel === cur ? 'Circuit actuel  ·  ←/→ ou croix pour changer' : 'Entrée / A : charger ce circuit';
      text(ctx, hint, x + pad, y3, 11 * k, sel === cur ? C.dim : C.green, 'left', SANS, '700');
      const gOn = !!(input && input.ghostEnabled);
      const src = race.ghostSource === 'best' ? 'meilleur tour' : race.ghostSource === 'last' ? 'dernier tour' : 'aucun tour';
      text(ctx, 'FANTÔME ' + (gOn ? 'ACTIVÉ' : 'DÉSACTIVÉ') + (gOn ? '  (' + src + ')' : '') + '  ·  K / Y',
        x + w - pad, y3, 11 * k, gOn ? C.text : C.dim, 'right', SANS, '700');
    },

    _pause(ctx, race, input, W, H, k) {
      ctx.fillStyle = 'rgba(5,6,9,0.72)';
      ctx.fillRect(0, 0, W, H);
      const rows = this._controls(input);
      const lh = 22 * k, menuH = 86 * k;
      const w = Math.min(W - 40 * k, 760 * k), h = 104 * k + menuH + rows.length * lh + 70 * k;
      const x = W / 2 - w / 2, y = Math.max(10 * k, H / 2 - h / 2);
      panel(ctx, x, y, w, h, k);
      text(ctx, 'PAUSE', W / 2, y + 42 * k, 32 * k, C.text, 'center', SANS, '800');
      text(ctx, 'Échap / Start pour reprendre', W / 2, y + 64 * k, 12 * k, C.dim, 'center', SANS, '600');

      this._trackMenu(ctx, race, input, x + 20 * k, y + 78 * k, w - 40 * k, menuH - 8 * k, k);

      const c1 = x + 28 * k, c2 = x + w * 0.42, c3 = x + w * 0.72;
      let cy = y + 92 * k + menuH;
      text(ctx, 'ACTION', c1, cy, 11 * k, C.yellow, 'left', SANS, '800');
      text(ctx, 'CLAVIER', c2, cy, 11 * k, C.yellow, 'left', SANS, '800');
      text(ctx, 'MANETTE', c3, cy, 11 * k, C.yellow, 'left', SANS, '800');
      cy += 8 * k;
      ctx.fillStyle = C.border; ctx.fillRect(c1, cy, w - 56 * k, 1);
      rows.forEach((r) => {
        cy += lh;
        text(ctx, r[0], c1, cy, 13 * k, C.dim, 'left', SANS, '600');
        text(ctx, r[1], c2, cy, 13 * k, C.text, 'left', SANS, '700');
        text(ctx, r[2], c3, cy, 13 * k, C.text, 'left', SANS, '700');
      });
      cy += 34 * k;
      const cfg = input && input.config;
      const s = cfg ? 'Boîte : ' + (input.autoGear ? 'AUTO' : 'MANUELLE') + '    TC : ' + (input.tcEnabled ? 'ON' : 'OFF') + '    Frein assisté : ' + (input.brakeAssist ? 'ON' : 'OFF') + '    Zone morte : ' + cfg.padDeadzone.toFixed(2) +
        '    Courbe : ' + cfg.padCurve.toFixed(1) + '    Entrée : ' + (input.source === 'gamepad' ? 'manette' : 'clavier') : '';
      text(ctx, s, W / 2, cy, 12 * k, C.text, 'center', SANS, '600');
      const laps = (race.laps || []).slice(-5).reverse();
      if (laps.length) {
        cy += 22 * k;
        const ls = laps.map((l) => 'T' + l.lap + ' ' + U.formatTime(l.time) + (l.valid ? '' : '*')).join('    ');
        text(ctx, ls, W / 2, cy, 12 * k, C.dim, 'center', MONO, '600');
      }
    },
  };

  TDR.HUD = HUD;
})();
