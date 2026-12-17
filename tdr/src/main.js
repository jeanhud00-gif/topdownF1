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

  const track = TDR.createTrack();
  const car = new TDR.Car();
  car.reset(track.startPose);
  const input = new TDR.Input();
  const race = new TDR.Race(track);
  const camera = new TDR.Camera();
  const renderer = new TDR.Renderer(track);
  if (camera.snap) camera.snap(car);
  if (input.setCar) input.setCar(car);
  if (input.setRace) input.setRace(race);

  // exposé pour debug console
  TDR.game = { track, car, input, race, camera, renderer };

  const h = 1 / TDR.CONFIG.physicsHz;
  let acc = 0;
  let last = performance.now();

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
