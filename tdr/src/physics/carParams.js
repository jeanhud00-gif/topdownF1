(function () {
  'use strict';
  // =====================================================================
  //  TDR.CAR_PARAMS — monoplace type F1 (agent PHYSIQUE)
  //  Unités SI : m, kg, s, N, N·m, rad (sauf mention contraire).
  //  Tous les paramètres sont relus à chaque pas : on peut les régler en
  //  live depuis la console (TDR.game.car.params.xxx = ...).
  // =====================================================================
  const DEG = Math.PI / 180;

  window.TDR.CAR_PARAMS = {
    // ---- Géométrie (utilisée aussi par le rendu) ----
    dims: {
      length: 5.6,      // m, longueur hors tout
      width: 2.0,       // m, largeur hors tout
      wheelbase: 3.6,   // m, empattement
      trackWidth: 1.6,  // m, voie (entre centres des contacts pneus)
    },
    overhangFront: 1.1, // m, aileron avant devant l'essieu avant (sondes de collision)
    overhangRear: 0.9,  // m, arrière derrière l'essieu arrière

    // ---- Masse / inertie ----
    mass: 800,          // kg, voiture + pilote + carburant partiel
    yawInertia: 1100,   // kg·m², inertie en lacet
    weightFront: 0.455, // -, part du poids statique sur l'essieu avant (CdG à 54,5 % de l'empattement depuis l'avant)
    cgHeight: 0.28,     // m, hauteur du CdG → transfert de charge
    rollDistFront: 0.52,// -, part du transfert latéral reprise par l'avant (>0.5 = plus de sous-virage)
    loadTransferTau: 0.04, // s, retard du transfert de charge (« suspension »). Plus court = plus nerveux

    // ---- Aéro (F = 0.5·rho·C·A·v²) ----
    aero: {
      clA: 6.4,          // m², portance négative × surface → ≈3,5× le poids à 300 km/h
      cdA: 1.25,         // m², traînée × surface → Vmax ≈ 335-340 km/h
      balanceFront: 0.42,// -, part de l'appui sur l'avant (< weightFront = sous-virage à haute vitesse)
    },

    // ---- Pneus : Pacejka normalisée + glissement combiné ----
    // F = D·f(s), s = √((κ/κp)² + (tanα/αp)²), f = sin(C·atan(B·s − E·(B·s − atan(B·s)))), B calculé pour pic à s=1.
    // D = mu_surface · mu · Fref · (Fz/Fref)^loadExp   (sensibilité à la charge : grip croît moins vite que la charge)
    tyre: {
      radius: 0.355,        // m, rayon sous charge
      inertiaFront: 1.0,    // kg·m², roue + disque avant
      inertiaRear: 1.3,     // kg·m², roue + disque arrière (hors transmission)
      mu: 1.75,             // -, coefficient de pic à la charge de référence (≈1,1 G de motricité au départ)
      muFrontScale: 1.0,    // -, multiplicateur grip avant (équilibre)
      muRearScale: 1.15,    // -, multiplicateur grip arrière (pneus AR plus larges). ↓ = patinage/survirage de puissance dans plus de rapports
      loadRef: 1960,        // N, charge de référence (≈ charge statique par roue)
      loadExp: 0.8,         // -, exposant de sensibilité à la charge (1 = aucune perte). ↓ = moins de G à haute vitesse
      C: 1.35,              // -, facteur de forme (1<C<2). Glisse pure = sin(C·π/2) ≈ 0.86 du pic. ↑ = décrochage plus sec
      E: 0.3,               // -, courbure (<1). Négatif = pic plus pointu, positif = chute après le pic plus douce
      peakSlipRatio: 0.10,  // -, κ au pic d'effort longitudinal
      peakSlipFront: 0.10,  // rad, angle de dérive au pic, avant
      peakSlipRear: 0.09,   // rad, angle de dérive au pic, arrière (plus rigide = plus stable)
      relaxLong: 0.15,      // m, longueur de relaxation longitudinale
      relaxLat: 0.25,       // m, longueur de relaxation latérale
      lowSpeed: 3.0,        // m/s, vitesse plancher du calcul de glissement (anti-vibration à l'arrêt)
    },
    bumpAmp: 0.35,          // -, amplitude des variations de charge sur surface.bump = 1

    // ---- Direction ----
    steering: {
      maxAngle: 20 * DEG,   // rad, braquage max des roues
      speedSensitive: true, // limitation douce selon la vitesse
      refSpeed: 40,         // m/s, vitesse où le braquage max est divisé par 2
      minAngle: 7 * DEG,    // rad, braquage max plancher à haute vitesse
    },

    // ---- Moteur (V6 hybride ~1000 ch) ----
    engine: {
      idleRpm: 4000,        // tr/min
      maxRpm: 12500,        // tr/min, rupteur (coupure d'injection)
      limiterHyst: 150,     // tr/min, hystérésis du rupteur
      launchRpm: 9000,      // tr/min, régime de patinage d'embrayage à plein gaz au départ
      launchMaxGear: 2,     // -, rapports où l'embrayage patine au régime de départ (au-delà : anti-calage au ralenti seulement)
      torqueTau: 0.06,      // s, temps de réponse du couple moteur à la pédale (adoucit les coups de gaz)
      inertia: 0.03,        // kg·m², inertie vilebrequin (ramenée aux roues × rapport²)
      throttleGamma: 1.0,   // -, cartographie pédale : couple demandé = throttle^gamma (>1 = plus progressif en début de course)
      // couple pleine charge [tr/min, N·m] (thermique + MGU-K). Pic de puissance ≈ 754 kW (1010 ch) à 12000
      torqueCurve: [[0, 300], [4000, 380], [6000, 480], [8000, 580], [10000, 640], [11000, 640], [12000, 600], [12500, 575], [13500, 500]],
      frictionBase: 20,     // N·m, frein moteur pied levé (constante)
      frictionPerKrpm: 8,   // N·m par 1000 tr/min (frein moteur + récupération)
    },

    // ---- Boîte séquentielle 8 rapports ----
    // rapports globaux (moteur/roue). V au rupteur = maxRpm·2π/60·radius/ratio :
    // 1:95  2:130  3:160  4:190  5:222  6:256  7:295  8:345 km/h
    gearbox: {
      ratios: [17.61, 12.87, 10.46, 8.80, 7.54, 6.53, 5.67, 4.85],
      reverse: 30.0,        // marche arrière : ≈55 km/h au rupteur
      efficiency: 0.93,     // -, rendement de transmission
      shiftTime: 0.05,      // s, durée de coupure au passage
      auto: false,          // boîte auto (aussi modifiable via car.autoShift)
      autoUpRpm: 12200,     // tr/min
      autoDownRpm: 7000,    // tr/min
      overRevMargin: 200,   // tr/min, rétrogradage refusé si le régime dépasserait maxRpm + marge
    },

    // ---- Différentiel à glissement limité (arrière) ----
    diff: {
      preload: 150,         // N·m, couple de blocage permanent
      powerLock: 0.30,      // -, blocage en traction (fraction du couple d'entrée)
      coastLock: 0.20,      // -, blocage au lever de pied / frein moteur
    },

    // ---- Freins ----
    brakes: {
      maxTorque: 9000,      // N·m, couple total (4 roues) à pédale pleine. ↑ = freinage plus fort mais blocage plus tôt
                            //   (9000 : ≈4,3 G à 300 km/h, l'avant bloque sous ≈170 km/h à pédale pleine)
      biasFront: 0.57,      // -, répartition avant
    },

    // ---- Antipatinage (désactivé par défaut : F1 réglementaire) ----
    // Agit sur le glissement COMBINÉ arrière : κ autorisé = κp·max(minFrac, √(slipTarget² − (tanα/αp)²)).
    tc: {
      enabled: false,
      slipTarget: 1.0,      // -, glissement combiné normalisé visé (1 = pic de grip). ↑ = plus permissif
      window: 0.5,          // -, en multiples de κp : coupure totale à κ_autorisé + window·κp
      minFrac: 0.3,         // -, κ toujours autorisé (en κp) même quand la dérive arrière est saturée
      tau: 0.005,           // s, réactivité
    },

    // ---- Murs ----
    walls: {
      restitution: 0.2,     // -, rebond
      friction: 0.45,       // -, frottement de raclage
    },

    substeps: 4,            // sous-pas internes par step (240 Hz × 4 = 960 Hz)
  };
})();
