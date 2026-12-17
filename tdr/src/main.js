(function () {
  'use strict';
  const TDR = window.TDR;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    canvas.logicalWidth = window.innerWidth;
    canvas.logicalHeight = window.innerHeight;
  }
  window.addEventListener('resize', resize);
  resize();

  const TRACK_KEY = 'tdr.trackId';
  const car = new TDR.Car();
  const input = new TDR.Input();
  const camera = new TDR.Camera();
  let track, race, renderer;

  const h = 1 / TDR.CONFIG.physicsHz;
  let acc = 0;
  let last = performance.now();

  // exposé pour debug console + pour le menu (TDR.game.loadTrack)
  TDR.game = { car, input, camera, loadTrack };

  function savedTrackId() {
    try { return window.localStorage.getItem(TRACK_KEY); } catch (e) { return null; }
  }

  // (Re)construit circuit + course + rendu. id inconnu/absent → circuit par défaut.
  function loadTrack(id) {
    const list = TDR.TRACKS || [];
    if (!list.some((t) => t.id === id)) id = list.length ? list[0].id : undefined;
    if (renderer && renderer.dispose) renderer.dispose();
    track = TDR.createTrack(id);
    race = new TDR.Race(track);
    renderer = new TDR.Renderer(track);
    car.reset(track.startPose);
    if (camera.snap) camera.snap(car);
    if (input.setCar) input.setCar(car);
    if (input.setRace) input.setRace(race);
    try { if (track.id) window.localStorage.setItem(TRACK_KEY, track.id); } catch (e) { /* */ }
    TDR.game.track = track; TDR.game.race = race; TDR.game.renderer = renderer;
    acc = 0;
    return track;
  }
  loadTrack(savedTrackId());

  function frame(now) {
    const dt = Math.min((now - last) / 1000, TDR.CONFIG.maxFrameDt);
    last = now;

    const inp = input.poll(dt);
    if (inp.pause) race.paused = !race.paused;
    if (inp.camera && camera.toggleMode) camera.toggleMode();
    if (inp.reset) {
      car.reset(track.startPose);
      race.reset();
      if (camera.snap) camera.snap(car);
      acc = 0;
    }

    if (!race.paused) {
      acc += dt;
      let first = true;
      while (acc >= h) {
        const stepInput = first ? inp : Object.assign({}, inp, { shiftUp: false, shiftDown: false });
        car.step(h, stepInput, track);
        race.update(h, car);
        renderer.recordSkids(car);
        acc -= h;
        first = false;
      }
    }

    camera.update(car, dt);

    ctx.save();
    ctx.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0);
    ctx.clearRect(0, 0, canvas.logicalWidth, canvas.logicalHeight);
    renderer.render(ctx, camera, car, race.ghost);
    TDR.HUD.render(ctx, car, race, input, renderer);
    ctx.restore();

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
