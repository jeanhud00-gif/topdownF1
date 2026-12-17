# TDR — Top-Down Racer (simu F1) — Contrats d'interface
Superviseur : session principale. Toute modification d'un contrat ci-dessous passe par le superviseur.

## Stack
- HTML5 Canvas + JavaScript **classique** (pas de modules ES, pas de build : `index.html` doit s'ouvrir en `file://`).
- Tout vit dans le namespace global `window.TDR`. Chaque fichier est une IIFE : `(function(){ ... })();`
- Ordre de chargement fixé dans `index.html` (géré par le superviseur). Besoin d'un nouveau fichier → le créer dans ton dossier et demander au superviseur de l'ajouter.

## Conventions
- Unités SI partout : mètres, secondes, kg, N, rad. Vitesses en m/s (conversion km/h uniquement à l'affichage).
- Monde 2D : `x` vers la droite, `y` vers le BAS (repère canvas).
- `heading` (rad) : 0 = voiture orientée vers +x ; angle croissant = rotation horaire à l'écran. Avant de la voiture = `(cos h, sin h)`. Droite de la voiture = `(-sin h, cos h)`.
- Physique à pas fixe : `TDR.CONFIG.physicsHz` (240 Hz). `dt` reçu par `step` est constant.
- Aucun `Math.random()` dans la physique (déterminisme → ghost/replay).

## Propriété des fichiers (ne pas éditer ceux des autres)
| Propriétaire | Fichiers |
|---|---|
| Superviseur | `index.html`, `src/core.js`, `src/main.js`, `CONTRACTS.md` |
| Agent PHYSIQUE | `src/physics/*` |
| Agent MONDE (circuit + rendu) | `src/world/*` |
| Agent GAMEPLAY (input, course, HUD) | `src/game/*` |

---

## 1. PHYSIQUE — `TDR.Car` (src/physics/)
```js
const car = new TDR.Car(params?)   // params par défaut : TDR.CAR_PARAMS
car.reset(pose)                     // pose = {x, y, heading} ; vitesse nulle, 1re vitesse
car.step(dt, input, track)          // input : voir §3 ; track : voir §2
```
État public lu par les autres (mettre à jour à chaque step) :
```js
car.x, car.y, car.heading           // position du CdG, orientation
car.vx, car.vy                      // vitesse monde (m/s)
car.vLong, car.vLat                 // vitesse repère voiture (avant / droite)
car.yawRate                         // rad/s
car.speed                           // |v| m/s
car.gear                            // -1 = R, 0 = N, 1..8
car.rpm, car.maxRpm
car.steerAngle                      // angle roues avant (rad)
car.throttle, car.brake             // entrées effectivement appliquées (0..1)
car.accelLong, car.accelLat         // m/s² repère voiture (pour G-mètre : /9.81)
car.downforce, car.drag             // N
car.wheels[4]                       // ordre : 0=AVG, 1=AVD, 2=ARG, 3=ARD
  .x, .y                            // position monde du contact
  .load                             // charge verticale N
  .slipRatio, .slipAngle            // longitudinal (-), latéral (rad)
  .fx, .fy                          // forces repère roue (N)
  .grip                             // 0..1 utilisation du grip (|F| / Fmax) → pour skidmarks / HUD
  .surface                          // objet surface renvoyé par track.surfaceAt
  .locked                           // bool roue bloquée
car.params.dims = { length, width, wheelbase, trackWidth } // m — utilisé par le rendu
```
La voiture interroge `track.surfaceAt(wheel.x, wheel.y)` pour chaque roue et applique `surface.mu`, `surface.rollingRes`, `surface.bump`.
Contact mur : si `surface.type === 'wall'`, la physique gère la collision (`track.wallNormalAt(x,y)` fourni).

## 2. MONDE — `TDR.createTrack()` + `TDR.Camera` + `TDR.Renderer` (src/world/)
```js
TDR.TRACKS                          // [{id, name, lengthKm?, description?}] — 1er = défaut
const track = TDR.createTrack(id?)  // id absent/inconnu → TDR.TRACKS[0]
track.id, track.name                // id stable (clé de sauvegarde des records), nom affiché
track.length                        // m, longueur ligne centrale
track.startPose                     // {x, y, heading} sur la grille
track.sectors                       // [s1, s2] abscisses (m) des fins de secteurs 1 et 2 (secteur 3 finit à la ligne)
track.surfaceAt(x, y)               // → { type: 'asphalt'|'kerb'|'grass'|'gravel'|'wall', mu, rollingRes, bump }
track.wallNormalAt(x, y)            // → {nx, ny} normale sortante du mur (vers la piste)
track.progressAt(x, y, hintS?)      // → { s, lateral } : abscisse curviligne [0,length) + écart latéral signé (m)
                                    //   hintS = dernier s connu (accélère/fiabilise la recherche)
track.bounds                        // {minX, minY, maxX, maxY}

const camera = new TDR.Camera()
camera.update(car, dt)              // suivi + anticipation + zoom selon vitesse
camera.x, camera.y, camera.rotation, camera.zoom   // zoom = pixels par mètre

const renderer = new TDR.Renderer(track)
renderer.recordSkids(car)           // appelé à chaque pas physique
renderer.render(ctx, camera, car, ghost?)  // dessine monde + voiture (+ ghost {x,y,heading} optionnel)
renderer.renderMinimap(ctx, rect, car, ghost?) // rect = {x,y,w,h} en pixels écran
```

## 3. GAMEPLAY — `TDR.Input`, `TDR.Race`, `TDR.HUD` (src/game/)
```js
const input = new TDR.Input()
input.poll(dt) → {
  throttle: 0..1, brake: 0..1, steer: -1..1 (négatif = gauche),
  shiftUp: bool, shiftDown: bool,   // FRONTS (true une seule frame)
  reset: bool, pause: bool,         // FRONTS
  camera: bool,                     // FRONT — bascule de mode caméra
  source: 'keyboard' | 'gamepad'
}
```
Au clavier, `steer`/`throttle`/`brake` doivent être lissés (rampe) pour ne pas exploser la physique.
```js
const race = new TDR.Race(track)
race.reset()
race.update(dt, car)                // tours, secteurs, invalidation (4 roues hors piste)
race.lap, race.currentLapTime, race.lastLapTime, race.bestLapTime
race.sectorTimes, race.bestSectors, race.lapValid
race.ghost                          // null ou {x, y, heading} position du ghost au temps courant
race.paused

TDR.HUD.render(ctx, car, race, input, renderer)   // tout l'overlay écran (+ appelle renderer.renderMinimap)
```

## Changement de circuit
`TDR.game.loadTrack(id)` (main.js) reconstruit track + race + renderer, replace la voiture sur la grille et mémorise l'id (localStorage `tdr.trackId`). Le menu (GAMEPLAY) l'appelle ; ne jamais garder de référence au track/race/renderer d'avant : toujours relire `TDR.game.track/race/renderer`, ou recevoir les nouveaux via setRace.

## Écran
Taille écran en pixels CSS : `ctx.canvas.logicalWidth`, `ctx.canvas.logicalHeight`. Le DPR est déjà appliqué par main.js : dessiner en pixels CSS.

## 4. Boucle (src/main.js, superviseur)
input.poll → (si pause: skip physique) → N × [car.step, race.update, renderer.recordSkids] → camera.update → renderer.render → HUD.render.
Les fronts (shiftUp/Down) ne sont transmis qu'au premier sous-pas de la frame.
