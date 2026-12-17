(function () {
  'use strict';
  // Agent MONDE — définitions des circuits (données pures). Le moteur générique est track.js.
  // Doit être chargé AVANT track.js.
  //
  // Tracé « tortue » : S = droite (m) ; C = virage {r rayon de ligne centrale (m), a angle ° (+ = droite)} ;
  // M = marqueur de fin de secteur ('s1', 's2'). Somme des angles = +360 (sens horaire).
  // adj: 'A' / 'B' = deux droites NON parallèles dont la longueur est ajustée pour fermer la boucle.
  // Options par élément : w (largeur m), kerb (largeur vibreur m, 0 = aucun),
  //   out ('gravel' | 'grass' | 'none') = dégagement à l'extérieur du virage, outW (largeur m).
  // Options par circuit (défauts = Vallée) : voir DEFAULTS dans track.js.
  const TDR = window.TDR;

  const DEFS = [
    // ------------------------------------------------------------------ 1. Vallée (défaut)
    {
      id: 'vallee',
      name: 'Circuit de la Vallée',
      description: 'Circuit permanent équilibré : grosse épingle, esses rapides, chicane, virage à rayon décroissant.',
      width: 14, runoff: 18, kerb: 1.5, gravelRunoff: 32, grassRunoff: 24, cornerOut: 'gravel',
      runoffSurface: 'grass',
      theme: 'vallee',
      brakeCorners: ['T1', 'T6', 'T8', 'T9', 'T12'],
      layout: [
        { S: 430, w: 15 },                                               // ligne droite des stands (départ à s = 0)
        { C: 'T1', r: 55, a: 95, w: 15, outW: 40, kerb: 1.6 },          // gros freinage, droite moyenne
        { S: 130 },
        { C: 'T2', r: 210, a: -32, out: 'grass' },                      // esses rapides
        { C: 'T3', r: 170, a: 60 },
        { C: 'T4', r: 180, a: -58 },
        { C: 'T5', r: 230, a: 30 },
        { S: 120 }, { M: 's1' }, { S: 120 },
        { C: 'T6', r: 32, a: -55, w: 13, kerb: 2.4, out: 'grass', outW: 22 }, // chicane
        { S: 10, w: 13 },
        { C: 'T7', r: 32, a: 55, w: 13, kerb: 2.4, out: 'grass', outW: 22 },
        { S: 220 },
        { C: 'T8', r: 95, a: 85 },
        { S: 420 }, { M: 's2' }, { S: 560 },                            // ligne droite opposée (~1 km)
        { C: 'T9', r: 18, a: 165, w: 15, outW: 45, kerb: 1.6 },         // épingle
        { S: 160 },
        { C: 'T10', r: 110, a: -75 },
        { S: 500, adj: 'B' },
        { C: 'T11', r: 500, a: -20, kerb: 0, out: 'grass' },            // courbe rapide à fond
        { S: 250 },
        { C: 'T12', r: 170, a: 37, outW: 36 },                          // rayon décroissant
        { C: 'T12', r: 105, a: 37, outW: 36 },
        { C: 'T12', r: 60, a: 36, outW: 36 },
        { S: 300, w: 15, adj: 'A' },
      ],
    },

    // ------------------------------------------------------------------ 2. Port (urbain)
    {
      id: 'port',
      name: 'Circuit du Port',
      description: 'Circuit urbain étroit et technique entre les murs : virages à angle droit, épingle, chicane.',
      width: 10.5, runoff: 2.2, kerb: 1.0, grassRunoff: 9, cornerOut: 'none',
      runoffSurface: 'sidewalk',
      kerbLead: 4, kerbTrail: 6, outLead: 12, outTrail: 30,
      theme: 'port',
      brakeCorners: ['T1', 'T4', 'T10'],
      layout: [
        { S: 560, w: 12 },                                              // quai : la seule vraie ligne droite
        { C: 'T1', r: 18, a: 90, w: 11, out: 'grass', outW: 12 },        // gros freinage, échappatoire
        { S: 150 },
        { C: 'T2', r: 22, a: -90 },
        { S: 120 },
        { C: 'T3', r: 20, a: 90 },
        { S: 170 },
        { C: 'T4', r: 16, a: 55, kerb: 1.6 },                           // chicane
        { S: 6 },
        { C: 'T5', r: 16, a: -55, kerb: 1.6 },
        { S: 140 }, { M: 's1' }, { S: 40 },
        { C: 'T6', r: 26, a: 90 },
        { S: 220 },
        { C: 'T7', r: 22, a: 90 },
        { S: 120 },
        { C: 'T8', r: 20, a: -90 },
        { S: 170 },
        { C: 'T9', r: 22, a: -90 },
        { S: 150 }, { M: 's2' }, { S: 20 },
        { C: 'T10', r: 15, a: 180, w: 12, out: 'grass', outW: 10 },     // épingle
        { S: 200 },
        { C: 'T11', r: 25, a: -90 },
        { S: 140 },
        { C: 'T12', r: 20, a: 90 },
        { S: 110 },
        { C: 'T13', r: 20, a: -90 },
        { S: 200, adj: 'B' },
        { C: 'T14', r: 22, a: 90 },
        { S: 200, adj: 'A' },
        { C: 'T15', r: 30, a: 90, w: 12 },
        { S: 200, w: 12 },                                              // grille de départ (avant la ligne)
      ],
    },

    // ------------------------------------------------------------------ 3. Dunes (rapide)
    {
      id: 'dunes',
      name: 'Circuit des Dunes',
      description: 'Circuit très rapide dans le désert : grandes courbes à fort appui, deux longues lignes droites, larges dégagements.',
      width: 15, runoff: 30, kerb: 1.6, gravelRunoff: 45, grassRunoff: 36, cornerOut: 'gravel',
      runoffSurface: 'sand',
      outLead: 40, outTrail: 110,
      theme: 'dunes',
      brakeCorners: ['T1', 'T9'],
      layout: [
        { S: 1000, w: 16, adj: 'A' },                                   // ligne droite des stands
        { C: 'T1', r: 45, a: 100, w: 16, outW: 60 },                    // très gros freinage
        { S: 150 },
        { C: 'T2', r: 300, a: -40 },
        { C: 'T3', r: 350, a: 70 },
        { S: 200 }, { M: 's1' },
        { C: 'T4', r: 220, a: 60 },                                     // enchaînement de grandes courbes
        { C: 'T5', r: 240, a: -50 },
        { S: 120 },
        { C: 'T6', r: 280, a: 60 },
        { C: 'T7', r: 200, a: -45 },
        { C: 'T8', r: 260, a: 45 },
        { S: 450 }, { M: 's2' }, { S: 500 },                            // ligne droite opposée
        { C: 'T9', r: 30, a: 110, outW: 60 },                           // gros freinage
        { S: 250, adj: 'B' },
        { C: 'T10', r: 180, a: -40 },
        { C: 'T11', r: 250, a: 50 },
        { S: 200 },
        { C: 'T12', r: 120, a: 40 },
        { S: 100 },
      ],
    },

    // ------------------------------------------------------------------ 4. Féerie (goofy)
    {
      id: 'feerie',
      name: 'Circuit du Champignon qui Ronfle',
      description: 'Forêt enchantée en sucre : ligne droite qui ondule, serpentin, épingle autour d\'un champignon géant, escargot qui se resserre.',
      width: 14, runoff: 16, kerb: 1.5, gravelRunoff: 28, grassRunoff: 22, cornerOut: 'gravel',
      runoffSurface: 'grass',
      theme: 'feerie',
      brakeCorners: ['T1', 'T9', 'T10'],
      // décor spécial : champignon géant au cœur de l'épingle T9 (dessiné par le rendu)
      landmarks: [{ kind: 'giantMushroom', corner: 'T9' }],
      layout: [
        { S: 60, w: 14 },                                               // ligne droite qui ondule
        { C: 'o1', r: 600, a: 5, minor: true }, { S: 40 },
        { C: 'o2', r: 600, a: -10, minor: true }, { S: 40 },
        { C: 'o3', r: 600, a: 10, minor: true }, { S: 40 },
        { C: 'o4', r: 600, a: -10, minor: true }, { S: 40 },
        { C: 'o5', r: 600, a: 5, minor: true },
        { S: 40 },
        { C: 'T1', r: 30, a: 90, outW: 34 },
        { S: 100 },
        { C: 'T2', r: 60, a: -45 },                                     // serpentin régulier
        { C: 'T3', r: 60, a: 90 },
        { C: 'T4', r: 60, a: -90 },
        { C: 'T5', r: 60, a: 90 }, { M: 's1' },
        { C: 'T6', r: 60, a: -90 },
        { C: 'T7', r: 60, a: 45 },
        { S: 120 },
        { C: 'T8', r: 35, a: 90 },
        { S: 300, adj: 'B' },
        { C: 'T9', r: 20, a: -180, inW: 3, outW: 36 },                  // épingle autour du champignon géant
        { S: 80 },
        { C: 'T10', r: 110, a: 90 },                                  // l'escargot : spirale qui se resserre
        { C: 'T10', r: 70, a: 90 },
        { C: 'T10', r: 40, a: 90 },
        { C: 'T11', r: 25, a: -90 }, { M: 's2' },
        { S: 450 },
        { C: 'T12', r: 30, a: 90 },
        { S: 150, adj: 'A' },                                           // remontée en vaguelettes
        { C: 'n1', r: 500, a: -6, minor: true }, { S: 60 },
        { C: 'n2', r: 500, a: 12, minor: true }, { S: 60 },
        { C: 'n3', r: 500, a: -6, minor: true },
        { S: 120 },
        { C: 'T13', r: 30, a: 90 },
        { S: 120, w: 14 },                                              // grille de départ
      ],
    },
  ];

  TDR.TRACK_DEFS = {};
  DEFS.forEach((d) => { TDR.TRACK_DEFS[d.id] = d; });
  // longueurs (km) mesurées sur la ligne centrale construite (mises à jour par track.js à la construction)
  const LEN = { vallee: 4.91, port: 3.45, dunes: 5.87, feerie: 3.9 };
  TDR.TRACKS = DEFS.map((d) => ({ id: d.id, name: d.name, lengthKm: LEN[d.id], description: d.description }));
})();
