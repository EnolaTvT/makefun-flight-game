// Lumen Courier — Dawn Ring Run
// An original offline flight game: pilot a little dawn courier plane over a
// volcanic archipelago, thread every glowing ring on the route, mind your fuel,
// and bring her home to the island runway. Pure canvas 2D with a software 3D
// projector — no libraries, no network, no assets. Keyboard + mouse.
//
// Controls
//   W / S or Shift / Ctrl   throttle up / down        mouse wheel: throttle
//   Arrow keys / mouse      pitch and roll            A / D: roll, Q / E: rudder
//   B or Space              wheel brakes on ground    C: chase / cockpit camera
//   P or Esc                pause                     M: mute,  R: restart route

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
const SEED = (parseInt(params.get('seed') || '7', 10) || 7) >>> 0;

let W = 1280, H = 720, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, SHOT ? 1 : 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
}
window.addEventListener('resize', resize); resize();

// ---------- deterministic random + value noise ----------
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry(SEED * 2654435761);
function hash2(ix, iz) {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(SEED, 974711);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const smooth = t => t * t * (3 - 2 * t);
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  const u = smooth(fx), v = smooth(fz);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z, oct) {
  let s = 0, amp = 0.55, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) { s += amp * vnoise(x * f, z * f); norm += amp; amp *= 0.5; f *= 2.13; }
  return s / norm;
}
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const lerp = (a, b, t) => a + (b - a) * t;
const DEG = Math.PI / 180;
function angNorm(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }

// ---------- the archipelago ----------
const RUNWAY = { x: 0, z: 0, len: 980, wid: 48, elev: 7 }; // heading 360/180, threshold z=+490
const ISLANDS = [
  { x: 0,     z: 350,   r: 1500, h: 120 },  // home island (runway sits on its shelf)
  { x: -1750, z: -1500, r: 1250, h: 330 },  // big volcanic peak, NW
  { x: 1900,  z: -1250, r: 1050, h: 250 },  // NE ridge island
  { x: 2550,  z: 900,   r: 900,  h: 190 },  // east isle
  { x: -2400, z: 1250,  r: 1100, h: 230 },  // west isle
  { x: 350,   z: -2950, r: 1300, h: 290 },  // far north island
  { x: -900,  z: 2900,  r: 950,  h: 160 },  // south isle
  { x: 2900,  z: -2900, r: 800,  h: 210 },
  { x: -3300, z: -400,  r: 750,  h: 150 },
];
function rawHeight(x, z) {
  let h = -26; // seabed
  for (const isl of ISLANDS) {
    const dx = x - isl.x, dz = z - isl.z;
    const d = Math.sqrt(dx * dx + dz * dz) / isl.r;
    if (d < 1.6) {
      const cone = Math.pow(Math.max(0, 1 - d), 1.55);
      const ridged = 1 - Math.abs(2 * fbm(x * 0.0011 + isl.x * 0.01, z * 0.0011, 4) - 1);
      h = Math.max(h, -14 + isl.h * cone * (0.55 + 0.65 * ridged));
    }
  }
  h += (fbm(x * 0.00045, z * 0.00045, 3) - 0.5) * 26; // broad undulation
  // flatten a shelf for the runway and apron
  const rx = Math.abs(x - RUNWAY.x), rz = Math.abs(z - RUNWAY.z);
  const shelf = Math.max(rx / 190, rz / 760);
  if (shelf < 1.7) {
    const t = smooth(clamp((shelf - 0.62) / 0.85, 0, 1));
    h = lerp(RUNWAY.elev, h, t);
  }
  return h;
}
// precomputed heightmap, bilinear sampled everywhere else
const MAP_EXT = 6400, MAP_STEP = 32, MAP_N = Math.floor(MAP_EXT * 2 / MAP_STEP) + 1;
const heightmap = new Float32Array(MAP_N * MAP_N);
for (let j = 0; j < MAP_N; j++)
  for (let i = 0; i < MAP_N; i++)
    heightmap[j * MAP_N + i] = rawHeight(-MAP_EXT + i * MAP_STEP, -MAP_EXT + j * MAP_STEP);
function groundH(x, z) {
  const fx = clamp((x + MAP_EXT) / MAP_STEP, 0, MAP_N - 1.001);
  const fz = clamp((z + MAP_EXT) / MAP_STEP, 0, MAP_N - 1.001);
  const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
  const a = heightmap[iz * MAP_N + ix], b = heightmap[iz * MAP_N + ix + 1];
  const c = heightmap[(iz + 1) * MAP_N + ix], d = heightmap[(iz + 1) * MAP_N + ix + 1];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
}
const onRunway = (x, z) => Math.abs(x - RUNWAY.x) < RUNWAY.wid / 2 + 6 && Math.abs(z - RUNWAY.z) < RUNWAY.len / 2;

// pine forest + village, scattered once from the seed
const TREES = [], HOUSES = [], ROCKS = [];
{
  const r = mulberry(SEED ^ 0x9e3779b9);
  for (let i = 0; i < 9000 && TREES.length < 2600; i++) {
    const x = (r() * 2 - 1) * 5200, z = (r() * 2 - 1) * 5200, h = groundH(x, z);
    if (h > 9 && h < 150 && !onRunway(x, z) && Math.abs(x) > 90) TREES.push({ x, z, h, s: 7 + r() * 9, tone: r() });
  }
  for (let i = 0; i < 46; i++) { // harbour village east of the strip
    const x = 190 + r() * 420, z = -420 + r() * 900, h = groundH(x, z);
    if (h > 4 && h < 60) HOUSES.push({ x, z, h, w: 16 + r() * 18, d: 14 + r() * 14, ht: 9 + r() * 8, rot: r() * Math.PI, hue: r() });
  }
  for (let i = 0; i < 260; i++) {
    const x = (r() * 2 - 1) * 5000, z = (r() * 2 - 1) * 5000, h = groundH(x, z);
    if (h > -6 && h < 200) ROCKS.push({ x, z, h, s: 3 + r() * 8, rot: r() * 6.28 });
  }
}
const CLOUDS = [];
{
  const r = mulberry(SEED ^ 0x51ab);
  for (let i = 0; i < 90; i++)
    CLOUDS.push({ x: (r() * 2 - 1) * 5600, y: 380 + r() * 430, z: (r() * 2 - 1) * 5600, s: 120 + r() * 240, puffs: 5 + (r() * 4 | 0), seed: r() * 100 });
}
const BIRDS = [];
for (let i = 0; i < 26; i++) BIRDS.push({ cx: (rand() * 2 - 1) * 2600, cz: (rand() * 2 - 1) * 2600, cy: 130 + rand() * 160, r: 120 + rand() * 260, ph: rand() * 6.28, sp: 0.05 + rand() * 0.06 });

// ---------- route of rings ----------
function makeRoute(level) {
  const r = mulberry(SEED + level * 7919);
  const pts = [
    [0, 150, -1250], [-950, 230, -2050], [-2050, 330, -1750], [-2650, 260, -350],
    [-2150, 210, 950], [-950, 300, 2050], [350, 240, 2550], [1650, 300, 1850],
    [2450, 230, 650], [2050, 320, -750], [1050, 260, -1850], [250, 185, -950],
  ];
  return pts.map((p, i) => {
    const q = i === 0 ? [0, 150, 420] : pts[i - 1]; // normal faces the incoming courier
    const dx = p[0] - q[0], dz = p[2] - q[2], m = Math.hypot(dx, dz) || 1;
    return {
      x: p[0] + (r() - 0.5) * 60 * level, y: p[1] + level * 22 + (r() - 0.5) * 30, z: p[2] + (r() - 0.5) * 60 * level,
      nx: dx / m, nz: dz / m, r: Math.max(30, 46 - level * 3), done: false, flash: 0,
    };
  });
}

// ---------- game state ----------
const S = {
  mode: 'title',            // title | flying | paused | crashed | complete
  level: 1, score: 0, best: 0, time: 0, ringIdx: 0, combo: 0, comboT: 0,
  rings: makeRoute(1), msg: '', msgT: 0, shake: 0, camMode: 'chase',
  landed: false, refuelT: 0, crashWhy: '', muted: false, started: false,
};
try { S.best = parseInt(localStorage.getItem('lumen-courier-best') || '0', 10) || 0; } catch (e) { /* private mode */ }
const P = { // the little courier plane
  x: 0, y: RUNWAY.elev + 2.4, z: 400, hdg: 0, pitch: 0, bank: 0,
  speed: 0, vy: 0, throttle: 0, fuel: 100, prop: 0, onGround: true, stall: false,
};
function resetPlane(onStrip = true) {
  P.x = 0; P.z = 400; P.y = RUNWAY.elev + 2.4; P.hdg = 0; P.pitch = 0; P.bank = 0;
  P.speed = 0; P.vy = 0; P.throttle = 0; P.fuel = 100; P.onGround = onStrip; P.stall = false;
  S.landed = false; S.refuelT = 0;
}
function newRoute(level, keepScore) {
  S.level = level; S.rings = makeRoute(level); S.ringIdx = 0; S.combo = 0; S.time = 0;
  if (!keepScore) S.score = 0;
  resetPlane(true); S.mode = 'flying'; S.started = true;
  say(level === 1 ? 'Throttle up (W) — rotate at 65 kt, thread the gold rings!' : `Route ${level}: rings are tighter and higher. Good luck, courier.`);
}
function say(text, secs = 4.5) { S.msg = text; S.msgT = secs; }
const particles = [];
function burst(x, y, z, n, color, spread = 14, up = 6, life = 1.1, size = 3) {
  for (let i = 0; i < n; i++)
    particles.push({ x, y, z, vx: (rand() - 0.5) * spread, vy: rand() * up, vz: (rand() - 0.5) * spread,
                     life: life * (0.5 + rand() * 0.8), t: 0, color, size: size * (0.6 + rand()) });
}

// ---------- input: keyboard + mouse ----------
const keys = {};
let mouseX = 0.5, mouseY = 0.5, mouseSteer = false, mouseSeen = false;
window.addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  keys[e.code] = true; initAudio();
  if (e.code === 'Enter' && (S.mode === 'title' || S.mode === 'complete' || S.mode === 'crashed')) advance();
  if (e.code === 'KeyR' && S.mode !== 'title') newRoute(S.level, false);
  if ((e.code === 'KeyP' || e.code === 'Escape') && (S.mode === 'flying' || S.mode === 'paused'))
    S.mode = S.mode === 'flying' ? 'paused' : 'flying';
  if (e.code === 'KeyC') { S.camMode = S.camMode === 'chase' ? 'cockpit' : 'chase'; say(S.camMode === 'chase' ? 'Chase camera' : 'Cockpit camera', 1.6); }
  if (e.code === 'KeyM') { S.muted = !S.muted; if (master) master.gain.value = S.muted ? 0 : 0.9; }
});
window.addEventListener('keyup', e => { keys[e.code] = false; });
canvas.addEventListener('mousemove', e => {
  mouseX = e.clientX / W; mouseY = e.clientY / H;
  if (mouseSeen && Math.abs(mouseX - 0.5) + Math.abs(mouseY - 0.5) > 0.06) mouseSteer = true;
  mouseSeen = true;
});
canvas.addEventListener('wheel', e => { e.preventDefault(); P.throttle = clamp(P.throttle - Math.sign(e.deltaY) * 0.06, 0, 1); }, { passive: false });
canvas.addEventListener('mousedown', e => {
  initAudio();
  const x = e.clientX, y = e.clientY;
  for (const b of buttons) if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) { b.fn(); return; }
  mouseSteer = true;
});
let buttons = [];
function advance() {
  if (S.mode === 'title') newRoute(1, false);
  else if (S.mode === 'complete') newRoute(S.level + 1, true);
  else if (S.mode === 'crashed') newRoute(S.level, false);
}

// ---------- synthesized audio (WebAudio, no files) ----------
let AC = null, master = null, engOsc = null, engGain = null, windGain = null;
function initAudio() {
  if (AC || SHOT) return;
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    master = AC.createGain(); master.gain.value = S.muted ? 0 : 0.9; master.connect(AC.destination);
    engOsc = AC.createOscillator(); engOsc.type = 'sawtooth'; engOsc.frequency.value = 52;
    const engFilter = AC.createBiquadFilter(); engFilter.type = 'lowpass'; engFilter.frequency.value = 420;
    engGain = AC.createGain(); engGain.gain.value = 0;
    engOsc.connect(engFilter).connect(engGain).connect(master); engOsc.start();
    const len = AC.sampleRate * 2, buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const wind = AC.createBufferSource(); wind.buffer = buf; wind.loop = true;
    const wf = AC.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 700; wf.Q.value = 0.6;
    windGain = AC.createGain(); windGain.gain.value = 0;
    wind.connect(wf).connect(windGain).connect(master); wind.start();
  } catch (e) { AC = null; }
}
function tone(freq, t0, dur, vol = 0.16, type = 'sine') {
  if (!AC) return;
  const o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime + t0;
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.05);
}
const sfx = {
  ring(combo) { [660, 880, 1320].forEach((f, i) => tone(f * (1 + combo * 0.04), i * 0.07, 0.5, 0.15, 'triangle')); },
  thud() { tone(64, 0, 0.7, 0.5, 'sine'); tone(41, 0.02, 0.9, 0.4, 'triangle'); },
  squeak() { tone(1180, 0, 0.16, 0.07, 'sawtooth'); tone(940, 0.1, 0.2, 0.06, 'sawtooth'); },
  fanfare() { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.13, 0.8, 0.16, 'triangle')); },
  warn() { tone(980, 0, 0.12, 0.08, 'square'); tone(980, 0.18, 0.12, 0.08, 'square'); },
};
let warnT = 0;
function audioFrame() {
  if (!AC) return;
  const running = S.mode === 'flying' && P.fuel > 0;
  engGain.gain.value = running ? 0.015 + P.throttle * 0.075 : 0;
  engOsc.frequency.value = 50 + P.throttle * 95 + P.speed * 0.12;
  windGain.gain.value = S.mode === 'flying' ? clamp(P.speed / 90, 0, 1) * 0.11 : 0;
}

// ---------- flight model ----------
let elapsed = 0;
function step(dt) {
  elapsed += dt;
  if (S.msgT > 0) S.msgT -= dt;
  for (const r of S.rings) if (r.flash > 0) r.flash -= dt;
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i]; p.t += dt;
    if (p.t > p.life) { particles.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vy -= 3.5 * dt;
  }
  if (S.mode !== 'flying') { P.prop += dt * (S.mode === 'title' ? 2.2 : 0.4); return; }
  S.time += dt;
  if (S.comboT > 0) { S.comboT -= dt; if (S.comboT <= 0) S.combo = 0; }

  // controls
  if (keys.KeyW || keys.ShiftLeft || keys.ShiftRight) P.throttle = clamp(P.throttle + dt * 0.55, 0, 1);
  if (keys.KeyS || keys.ControlLeft || keys.ControlRight) P.throttle = clamp(P.throttle - dt * 0.55, 0, 1);
  let pitchIn = 0, rollIn = 0;
  if (keys.ArrowUp) pitchIn -= 1;            // push: nose down
  if (keys.ArrowDown) pitchIn += 1;          // pull: nose up
  if (keys.ArrowLeft || keys.KeyA) rollIn -= 1;
  if (keys.ArrowRight || keys.KeyD) rollIn += 1;
  if (mouseSteer && !keys.ArrowUp && !keys.ArrowDown && !keys.ArrowLeft && !keys.ArrowRight && !keys.KeyA && !keys.KeyD) {
    rollIn = clamp((mouseX - 0.5) * 3.2, -1, 1);
    pitchIn = clamp((0.5 - mouseY) * 3.0, -1, 1) * -1; // mouse up = climb
    if (Math.abs(rollIn) < 0.07) rollIn = 0;
    if (Math.abs(pitchIn) < 0.07) pitchIn = 0;
  }
  const authority = clamp(P.speed / 34, 0, 1);
  const gust = Math.sin(elapsed * 0.9 + P.x * 0.004) * Math.cos(elapsed * 0.63 + P.z * 0.003);
  P.bank += (rollIn * 1.9 * authority + gust * 0.10 * (P.onGround ? 0 : 1) - P.bank * (rollIn === 0 ? 1.5 : 0.25)) * dt;
  P.bank = clamp(P.bank, -1.25, 1.25);
  P.pitch += (pitchIn * 0.85 * authority - P.pitch * 0.12) * dt;
  P.pitch = clamp(P.pitch, -0.62, 0.55);
  if (keys.KeyQ) P.hdg -= 0.35 * dt * authority;
  if (keys.KeyE) P.hdg += 0.35 * dt * authority;

  // energy: thrust, drag, gravity along the flight path
  const engineOn = P.fuel > 0;
  const thrust = engineOn ? P.throttle * 12.2 : 0;
  const drag = 0.0026 * P.speed * P.speed + (P.onGround ? 0.35 : 0);
  P.speed += (thrust - drag - 9.81 * Math.sin(P.pitch) * (P.onGround ? 0 : 1)) * dt;
  if ((keys.KeyB || keys.Space) && P.onGround) P.speed -= 14 * dt;
  P.speed = clamp(P.speed, 0, 92);
  if (engineOn) P.fuel = Math.max(0, P.fuel - dt * (0.10 + P.throttle * 0.42));
  P.prop += dt * (2 + P.throttle * 46) * (engineOn ? 1 : 0.25);

  // stall: too slow with the nose up, she mushes and drops a wing
  P.stall = !P.onGround && P.speed < 23 && P.pitch > -0.05;
  if (P.stall) { P.pitch -= 0.55 * dt; P.bank += Math.sin(elapsed * 7) * 0.5 * dt; S.shake = Math.max(S.shake, 0.35); }

  // heading turns with bank, like a real aeroplane
  if (!P.onGround && P.speed > 8) P.hdg += (9.81 * Math.tan(P.bank) / Math.max(P.speed, 18)) * dt;
  if (P.onGround) P.hdg += rollIn * clamp(P.speed / 30, 0, 1) * 0.30 * dt;

  const fx = Math.sin(P.hdg), fz = -Math.cos(P.hdg);
  const prev = { x: P.x, y: P.y, z: P.z };
  const windX = 2.2 + gust * 1.6, windZ = 1.1;
  P.x += (fx * P.speed * Math.cos(P.pitch) + (P.onGround ? 0 : windX)) * dt;
  P.z += (fz * P.speed * Math.cos(P.pitch) + (P.onGround ? 0 : windZ)) * dt;
  const liftSink = P.onGround ? 0 : clamp((26 - P.speed) * 0.55, 0, 11);
  P.vy = P.onGround ? 0 : P.speed * Math.sin(P.pitch) - liftSink;
  P.y += P.vy * dt;
  P.y = Math.min(P.y, 1150);

  // ground contact: landing, refuelling, or the end of the story
  const g = groundH(P.x, P.z), gearY = Math.max(g, 0) + 2.4;
  if (P.y <= gearY) {
    const wasAir = !P.onGround;
    P.y = gearY;
    if (wasAir) {
      const aligned = Math.abs(angNorm(P.hdg)) < 0.45 || Math.abs(angNorm(P.hdg - Math.PI)) < 0.45;
      const gentle = P.vy > -6.5 && Math.abs(P.bank) < 0.45 && P.pitch > -0.22 && P.pitch < 0.34;
      if (g < 1.5) return crash('You ditched in the bay. The parcels are soggy.');
      if (onRunway(P.x, P.z) && aligned && gentle && P.speed < 58) {
        P.onGround = true; S.landed = true; sfx.squeak();
        burst(P.x, P.y - 1.6, P.z, 26, 'rgba(235,225,205,0.8)', 9, 3, 0.9, 3.4);
        if (S.ringIdx >= S.rings.length) return completeRoute();
        S.score += 150; say('Touchdown! +150 — hold still to refuel, then roll again.');
      } else if (gentle && P.speed < 34 && g > 2) {
        P.onGround = true; say('Rough-field landing. Taxi carefully — or press R to restart.');
      } else return crash(onRunway(P.x, P.z) ? 'Hard arrival on the strip. She deserved better.' : 'You met the island the fast way.');
    }
    P.onGround = true; P.pitch = lerp(P.pitch, 0, dt * 4); P.bank = lerp(P.bank, 0, dt * 4);
    if (P.speed > 33 && pitchIn > 0.25) { P.onGround = false; P.y += 0.4; S.landed = false; }
  } else if (P.y > gearY + 1.2) P.onGround = false;

  if (S.landed && P.onGround && P.speed < 2.5 && P.fuel < 100) {
    P.fuel = Math.min(100, P.fuel + dt * 16); S.refuelT += dt;
    if (P.fuel >= 100 && S.refuelT > 0.5) { say('Tanks full. Throttle up and finish the route!'); S.refuelT = 0; }
  }
  if (P.fuel < 18 && P.fuel > 0) { warnT -= dt; if (warnT <= 0) { warnT = 2.4; sfx.warn(); } }
  if (P.fuel <= 0 && !P.onGround && S.msgT <= 0) say('Tanks dry — glide her home, courier.');

  checkRing(prev);
  // exhaust / prop-wash trail
  if (!P.onGround && P.speed > 20 && rand() < 0.75)
    particles.push({ x: P.x - fx * 7, y: P.y - 0.4, z: P.z - fz * 7, vx: -fx * 6, vy: -0.6, vz: -fz * 6,
                     life: 0.85, t: 0, color: 'rgba(255,244,224,0.55)', size: 2.6 });
  if (P.onGround && P.speed > 18 && rand() < 0.8)
    particles.push({ x: P.x - fx * 6, y: P.y - 1.8, z: P.z - fz * 6, vx: -fx * 4, vy: 1.6, vz: -fz * 4,
                     life: 0.7, t: 0, color: 'rgba(226,205,170,0.6)', size: 3.2 });
  S.shake = Math.max(0, S.shake - dt * 1.6);
}
function checkRing(prev) {
  const ring = S.rings[S.ringIdx];
  if (!ring || P.onGround) return;
  const d0 = (prev.x - ring.x) * ring.nx + (prev.z - ring.z) * ring.nz;
  const d1 = (P.x - ring.x) * ring.nx + (P.z - ring.z) * ring.nz;
  if (d0 === 0 || Math.sign(d0) === Math.sign(d1)) return;
  const t = Math.abs(d0) / (Math.abs(d0) + Math.abs(d1));
  const cx = lerp(prev.x, P.x, t) - ring.x, cy = lerp(prev.y, P.y, t) - ring.y, cz = lerp(prev.z, P.z, t) - ring.z;
  const lateral = Math.hypot(cx - ring.nx * (cx * ring.nx + cz * ring.nz), cy, cz - ring.nz * (cx * ring.nx + cz * ring.nz));
  if (lateral < ring.r - 3) {
    ring.done = true; ring.flash = 1; S.ringIdx++;
    S.combo = S.comboT > 0 ? S.combo + 1 : 1; S.comboT = 14;
    const pts = 100 + (S.combo - 1) * 40 + Math.round(clamp(ring.r - lateral, 0, 40));
    S.score += pts; sfx.ring(S.combo);
    burst(ring.x, ring.y, ring.z, 60, 'rgba(255,205,92,0.95)', 26, 9, 1.25, 3.6);
    burst(ring.x, ring.y, ring.z, 30, 'rgba(140,240,225,0.9)', 18, 6, 1.0, 2.8);
    say(S.ringIdx >= S.rings.length ? `Last ring! +${pts} — now land on the home strip.` : `Ring ${S.ringIdx}/${S.rings.length}  +${pts}${S.combo > 1 ? '  combo x' + S.combo : ''}`, 3);
  } else if (lateral < ring.r + 26) {
    say('So close — clip the gold ring, not its shadow.', 2.2);
  }
}
function crash(why) {
  S.mode = 'crashed'; S.crashWhy = why; S.shake = 1; sfx.thud();
  burst(P.x, P.y, P.z, 90, 'rgba(255,150,70,0.95)', 30, 15, 1.5, 4.4);
  burst(P.x, P.y, P.z, 50, 'rgba(70,66,74,0.85)', 18, 11, 2.0, 5.2);
  saveBest();
}
function completeRoute() {
  const timeBonus = Math.max(0, Math.round(900 - S.time * 2.2));
  const fuelBonus = Math.round(P.fuel * 2);
  S.score += 400 + timeBonus + fuelBonus;
  S.mode = 'complete'; S.landed = true; sfx.fanfare(); saveBest();
  burst(P.x, P.y + 8, P.z, 110, 'rgba(255,215,110,0.95)', 34, 18, 1.7, 3.8);
}
function saveBest() {
  if (S.score > S.best) { S.best = S.score; try { localStorage.setItem('lumen-courier-best', String(S.best)); } catch (e) { /* ignore */ } }
}

// ---------- 3D projection (software renderer) ----------
const SUN = { az: 0.82, el: 0.15 }; // dawn sun, east-north-east
const cam = { x: 0, y: 20, z: 430, fx: 0, fy: 0, fz: -1, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, focal: 800 };
function setupCamera() {
  const cp = Math.cos(P.pitch), sp = Math.sin(P.pitch);
  const fx = Math.sin(P.hdg) * cp, fy = sp, fz = -Math.cos(P.hdg) * cp;
  let rx = -fz, rz = fx; const rm = Math.hypot(rx, rz) || 1; rx /= rm; rz /= rm;
  // right0 = norm(cross(f, up)) horizontally; up0 = cross(right0, f)
  let ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
  const um = Math.hypot(ux, uy, uz) || 1; ux /= um; uy /= um; uz /= um;
  const roll = P.bank * (S.camMode === 'cockpit' ? 0.92 : 0.58);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  cam.fx = fx; cam.fy = fy; cam.fz = fz;
  cam.rx = rx * cr - ux * sr; cam.ry = -uy * sr; cam.rz = rz * cr - uz * sr;
  cam.ux = rx * sr + ux * cr; cam.uy = uy * cr; cam.uz = rz * sr + uz * cr;
  const back = S.camMode === 'cockpit' ? -1.5 : 31, up = S.camMode === 'cockpit' ? 2.1 : 4.4;
  const shakeA = S.shake * 0.5;
  cam.x = P.x - fx * back + cam.ux * up + (rand() - 0.5) * shakeA;
  cam.y = P.y - fy * back + cam.uy * up + (rand() - 0.5) * shakeA;
  cam.z = P.z - fz * back + cam.uz * up;
  cam.focal = H * (1.02 + clamp(P.speed, 0, 90) / 90 * 0.10);
}
function project(x, y, z) {
  const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
  const cz = dx * cam.fx + dy * cam.fy + dz * cam.fz;
  if (cz < 1.6) return null;
  const cx = dx * cam.rx + dy * cam.ry + dz * cam.rz;
  const cy = dx * cam.ux + dy * cam.uy + dz * cam.uz;
  return { x: W / 2 + cx / cz * cam.focal, y: H / 2 - cy / cz * cam.focal, z: cz, s: cam.focal / cz };
}
function clipProject(pts3) {
  // Sutherland–Hodgman against the camera near plane, then project
  let poly3 = pts3.map(([x, y, z]) => {
    const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
    return [dx * cam.rx + dy * cam.ry + dz * cam.rz,
            dx * cam.ux + dy * cam.uy + dz * cam.uz,
            dx * cam.fx + dy * cam.fy + dz * cam.fz];
  });
  const NEAR = 2.2, out = [];
  for (let i = 0; i < poly3.length; i++) {
    const a = poly3[i], b = poly3[(i + 1) % poly3.length];
    if (a[2] >= NEAR) out.push(a);
    if ((a[2] >= NEAR) !== (b[2] >= NEAR)) {
      const t = (NEAR - a[2]) / (b[2] - a[2]);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]);
    }
  }
  poly3 = out;
  if (poly3.length < 3) return null;
  return poly3.map(([cx, cy, cz]) => ({ x: W / 2 + cx / cz * cam.focal, y: H / 2 - cy / cz * cam.focal, z: cz, s: cam.focal / cz }));
}
function poly(pts, fill) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
}
const FOG = [246, 196, 152];
function fogged(rgb, dist) {
  const t = clamp((dist - 900) / 3400, 0, 0.88);
  return `rgb(${Math.round(lerp(rgb[0], FOG[0], t))},${Math.round(lerp(rgb[1], FOG[1], t))},${Math.round(lerp(rgb[2], FOG[2], t))})`;
}

// dawn palette by altitude
function terrainColor(h, slope, x, z) {
  const n = vnoise(x * 0.02, z * 0.02) * 14 - 7;
  let c;
  if (h < 0.25) c = [74, 128, 128];                       // shallows
  else if (h < 1.6) c = [214, 186, 138];                  // wet sand
  else if (h < 26) c = [96, 148, 84];                     // meadow
  else if (h < 78) c = [62, 116, 70];                     // pine forest
  else if (h < 145) c = [96, 104, 86];                    // high scrub
  else if (h < 215) c = [128, 112, 104];                  // volcanic rock
  else c = [236, 232, 228];                               // snow cap
  const shade = clamp(1.12 - slope * 1.5, 0.55, 1.18);
  return [clamp((c[0] + n) * shade, 0, 255), clamp((c[1] + n) * shade, 0, 255), clamp((c[2] + n) * shade, 0, 255)];
}

function drawSky() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#2c3763'); g.addColorStop(0.34, '#5d5a8f'); g.addColorStop(0.58, '#c07a84');
  g.addColorStop(0.76, '#f2996b'); g.addColorStop(0.92, '#ffd9a0'); g.addColorStop(1, '#ffe9bd');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // fading stars up top
  ctx.fillStyle = 'rgba(255,250,235,0.8)';
  for (let i = 0; i < 90; i++) {
    const sx = hash2(i, 31) * W, sy = hash2(i, 77) * H * 0.34;
    ctx.globalAlpha = (1 - sy / (H * 0.34)) * (0.35 + 0.65 * hash2(i, 7));
    ctx.fillRect(sx, sy, 1.7, 1.7);
  }
  ctx.globalAlpha = 1;
  // the sun, projected from its fixed dawn bearing
  const sd = { x: Math.sin(SUN.az) * Math.cos(SUN.el), y: Math.sin(SUN.el), z: -Math.cos(SUN.az) * Math.cos(SUN.el) };
  const sp = project(cam.x + sd.x * 9000, cam.y + sd.y * 9000, cam.z + sd.z * 9000);
  if (sp) {
    const glow = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, H * 0.55);
    glow.addColorStop(0, 'rgba(255,214,150,0.85)'); glow.addColorStop(0.25, 'rgba(255,170,110,0.38)');
    glow.addColorStop(1, 'rgba(255,160,110,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
    ctx.beginPath(); ctx.arc(sp.x, sp.y, H * 0.045, 0, 6.29);
    ctx.fillStyle = '#fff3d0'; ctx.fill();
    ctx.beginPath(); ctx.arc(sp.x, sp.y, H * 0.036, 0, 6.29);
    ctx.fillStyle = '#fffbe9'; ctx.fill();
  }
  // distant island silhouettes for depth, drifting with heading parallax
  ctx.fillStyle = 'rgba(84,72,110,0.55)';
  for (let i = 0; i < 7; i++) {
    const az = i * 0.93 + 0.4, rel = angNorm(az - P.hdg);
    if (Math.abs(rel) > 1.25) continue;
    const cx = W / 2 + Math.tan(rel) * cam.focal, base = H * 0.635 + Math.sin(P.pitch) * cam.focal * 0.9;
    const wdt = W * (0.16 + hash2(i, 3) * 0.16), hgt = H * (0.05 + hash2(i, 9) * 0.085);
    ctx.beginPath();
    ctx.moveTo(cx - wdt, base);
    ctx.quadraticCurveTo(cx - wdt * 0.35, base - hgt, cx, base - hgt * (0.75 + hash2(i, 5) * 0.4));
    ctx.quadraticCurveTo(cx + wdt * 0.4, base - hgt * 0.8, cx + wdt, base);
    ctx.closePath(); ctx.fill();
  }
}

function drawWorld() {
  const quads = [];
  // terrain mesh snapped around the camera
  const step = 72, ext = 2952;
  const gx0 = Math.round((cam.x - ext) / step) * step, gz0 = Math.round((cam.z - ext) / step) * step;
  const n = Math.floor(ext * 2 / step);
  const hv = new Float32Array((n + 1) * (n + 1));
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) hv[j * (n + 1) + i] = groundH(gx0 + i * step, gz0 + j * step);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = gx0 + i * step, z = gz0 + j * step;
    const h00 = hv[j * (n + 1) + i], h10 = hv[j * (n + 1) + i + 1];
    const h01 = hv[(j + 1) * (n + 1) + i], h11 = hv[(j + 1) * (n + 1) + i + 1];
    const hMax = Math.max(h00, h10, h01, h11);
    if (hMax < 0.9) continue; // open sea: water quads cover it
    const cx = x + step / 2, cz = z + step / 2, ch = (h00 + h10 + h01 + h11) / 4;
    const d = Math.hypot(cx - cam.x, cz - cam.z);
    if (d > 4300) continue;
    const slope = Math.max(Math.abs(h10 - h00), Math.abs(h01 - h00), Math.abs(h11 - h10)) / step;
    quads.push({ d, pts: [[x, h00, z], [x + step, h10, z], [x + step, h11, z + step], [x, h01, z + step]],
                 color: fogged(terrainColor(Math.max(ch, 0.4), slope, cx, cz), d) });
  }
  // water: broad quads, dawn glitter toward the sun
  const wStep = 390, wExt = 4680;
  const wx0 = Math.round((cam.x - wExt) / wStep) * wStep, wz0 = Math.round((cam.z - wExt) / wStep) * wStep;
  const wn = Math.floor(wExt * 2 / wStep);
  for (let j = 0; j < wn; j++) for (let i = 0; i < wn; i++) {
    const x = wx0 + i * wStep, z = wz0 + j * wStep, cx = x + wStep / 2, cz = z + wStep / 2;
    const d = Math.hypot(cx - cam.x, cz - cam.z);
    if (d > 6200) continue;
    const toSun = clamp(((cx - cam.x) * Math.sin(SUN.az) - (cz - cam.z) * Math.cos(SUN.az)) / (d || 1), 0, 1);
    const sparkle = vnoise(cx * 0.008 + elapsed * 0.7, cz * 0.008) * 26 + (hash2(cx / wStep | 0, cz / wStep | 0) - 0.5) * 14;
    const base = [30 + toSun * 110 + sparkle, 72 + toSun * 80 + sparkle * 0.8, 112 + toSun * 40];
    quads.push({ d: d + 40, pts: [[x, 0, z], [x + wStep, 0, z], [x + wStep, 0, z + wStep], [x, 0, z + wStep]],
                 color: fogged(base, d) });
  }
  quads.sort((a, b) => b.d - a.d);
  for (const q of quads) {
    const pts = clipProject(q.pts);
    if (pts) poly(pts, q.color);
  }
  drawRunway(); drawVillage(); drawTrees(); drawRocks();
}

function groundQuad(x0, z0, x1, z1, y, fill) {
  const pts = clipProject([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]]);
  if (pts) poly(pts, fill);
}
function drawRunway() {
  const { x, z, len, wid, elev } = RUNWAY, y = elev + 0.35;
  groundQuad(x - wid / 2 - 9, z - len / 2 - 14, x + wid / 2 + 9, z + len / 2 + 14, y - 0.1, '#5d6b57'); // shoulder
  groundQuad(x - wid / 2, z - len / 2, x + wid / 2, z + len / 2, y, '#3c4048');                          // asphalt
  groundQuad(x - wid / 2, z - len / 2, x - wid / 2 + 1.6, z + len / 2, y + 0.05, '#e8e2d2');
  groundQuad(x + wid / 2 - 1.6, z - len / 2, x + wid / 2, z + len / 2, y + 0.05, '#e8e2d2');
  for (let i = 0; i < 11; i++) { // centreline dashes
    const cz = z - len / 2 + 70 + i * 84;
    groundQuad(x - 1.1, cz, x + 1.1, cz + 34, y + 0.06, '#f6efdc');
  }
  for (const end of [-1, 1]) for (let i = -3; i <= 3; i++) // threshold piano keys
    groundQuad(x + i * 6.4 - 1.7, z + end * (len / 2 - 46), x + i * 6.4 + 1.7, z + end * (len / 2 - 12), y + 0.06, '#f6efdc');
  // edge lights, lit for dawn
  const blink = (elapsed % 1.6) < 0.9;
  for (let i = 0; i <= 12; i++) for (const side of [-1, 1]) {
    const s = project(x + side * (wid / 2 + 4), y + 1.1, z - len / 2 + i * (len / 12));
    if (s && s.z < 2600) {
      ctx.beginPath(); ctx.arc(s.x, s.y, clamp(s.s * 0.55, 1.1, 4.5), 0, 6.29);
      ctx.fillStyle = blink ? '#ffe9a8' : '#c9a45c'; ctx.fill();
    }
  }
  // approach light gantry at the south threshold
  for (let i = 1; i <= 5; i++) {
    const s = project(x, y + 1.4, z + len / 2 + i * 42);
    if (s) { ctx.beginPath(); ctx.arc(s.x, s.y, clamp(s.s * 0.7, 1.2, 5), 0, 6.29); ctx.fillStyle = '#fff6cf'; ctx.fill(); }
  }
}
function box(x, y, z, w, h, d, rot, wall, roof) {
  const c = Math.cos(rot), s = Math.sin(rot);
  const corner = (lx, ly, lz) => project(x + lx * c - lz * s, y + ly, z + lx * s + lz * c);
  const faces = [
    { pts: [[-w/2,0,-d/2],[w/2,0,-d/2],[w/2,h,-d/2],[-w/2,h,-d/2]], col: wall },
    { pts: [[w/2,0,-d/2],[w/2,0,d/2],[w/2,h,d/2],[w/2,h,-d/2]], col: wall },
    { pts: [[w/2,0,d/2],[-w/2,0,d/2],[-w/2,h,d/2],[w/2,h,d/2]], col: wall },
    { pts: [[-w/2,0,d/2],[-w/2,0,-d/2],[-w/2,h,-d/2],[-w/2,h,d/2]], col: wall },
  ];
  const drawn = [];
  for (const f of faces) {
    const pts = f.pts.map(p => corner(p[0], p[1], p[2]));
    if (pts.every(Boolean)) drawn.push({ pts, z: pts[0].z, col: f.col });
  }
  drawn.sort((a, b) => b.z - a.z);
  for (const f of drawn) poly(f.pts, f.col);
  const ridge = [corner(-w/2, h, 0), corner(w/2, h, 0), corner(w/2, h + h * 0.42, 0), corner(-w/2, h + h * 0.42, 0)];
  const eaveA = [corner(-w/2 - 1, h, -d/2 - 1), corner(w/2 + 1, h, -d/2 - 1), ridge[1], ridge[0]];
  const eaveB = [corner(w/2 + 1, h, d/2 + 1), corner(-w/2 - 1, h, d/2 + 1), ridge[3], ridge[2]];
  if (eaveA.every(Boolean)) poly(eaveA, roof);
  if (eaveB.every(Boolean)) poly(eaveB, roof);
}
function drawVillage() {
  const items = [];
  for (const hs of HOUSES) {
    const d = Math.hypot(hs.x - cam.x, hs.z - cam.z);
    if (d < 3400) items.push({ d, hs });
  }
  items.sort((a, b) => b.d - a.d);
  const wallTones = [[232, 220, 196], [223, 201, 168], [217, 226, 228], [230, 205, 187]];
  const roofTones = [[156, 74, 56], [125, 90, 67], [93, 110, 122], [168, 95, 61]];
  for (const { hs, d } of items) {
    const k = (hs.hue * 4) | 0;
    box(hs.x, hs.h - 1, hs.z, hs.w, hs.ht, hs.d, hs.rot, fogged(wallTones[k], d), fogged(roofTones[k], d));
    const win = project(hs.x, hs.h + hs.ht * 0.55, hs.z);
    if (win && d < 1500) { // lamplit windows
      ctx.fillStyle = 'rgba(255,205,110,0.95)';
      const s = clamp(win.s * 1.5, 1, 5);
      ctx.fillRect(win.x - s, win.y, s, s * 1.2); ctx.fillRect(win.x + s * 0.6, win.y, s, s * 1.2);
    }
  }
  // hangar + control tower by the apron
  if (Math.hypot(cam.x + 150, cam.z - 260) < 3600) {
    box(-150, RUNWAY.elev, 260, 74, 20, 52, 0.12, '#8b97a3', '#5d6e7a');
    box(-150, RUNWAY.elev, 160, 16, 34, 16, 0, '#e8e0cc', '#9c4a38');
    const cab = project(-150, RUNWAY.elev + 37, 160);
    if (cab) { ctx.fillStyle = 'rgba(160,225,235,0.95)'; const s = clamp(cab.s * 5, 2, 16); ctx.fillRect(cab.x - s, cab.y - s * 0.5, s * 2, s); }
    // windsock, showing the dawn breeze
    const pole = project(70, RUNWAY.elev, 430), tip = project(70, RUNWAY.elev + 13, 430);
    if (pole && tip) {
      ctx.strokeStyle = '#d8d2c2'; ctx.lineWidth = Math.max(1, pole.s * 0.3);
      ctx.beginPath(); ctx.moveTo(pole.x, pole.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
      const sockEnd = project(70 + 11 + Math.sin(elapsed * 2.4) * 1.6, RUNWAY.elev + 12.2, 430 + 5);
      if (sockEnd) { ctx.strokeStyle = '#e8763a'; ctx.lineWidth = Math.max(1.4, tip.s * 0.8);
        ctx.beginPath(); ctx.moveTo(tip.x, tip.y); ctx.lineTo(sockEnd.x, sockEnd.y); ctx.stroke(); }
    }
  }
}
function drawTrees() {
  const vis = [];
  for (const t of TREES) {
    const dx = t.x - cam.x, dz = t.z - cam.z, d2 = dx * dx + dz * dz;
    if (d2 < 1750 * 1750) vis.push({ t, d: Math.sqrt(d2) });
  }
  vis.sort((a, b) => b.d - a.d);
  for (const { t, d } of vis) {
    const base = project(t.x, t.h - 0.5, t.z), top = project(t.x, t.h + t.s, t.z);
    if (!base || !top) continue;
    const wdt = clamp(base.s * t.s * 0.34, 0.7, 26);
    ctx.beginPath();
    ctx.moveTo(base.x - wdt, base.y); ctx.lineTo(top.x, top.y); ctx.lineTo(base.x + wdt, base.y);
    ctx.closePath();
    ctx.fillStyle = fogged(t.tone > 0.82 ? [168, 104, 52] : [38 + t.tone * 26, 86 + t.tone * 34, 52], d);
    ctx.fill();
  }
}
function drawRocks() {
  for (const r of ROCKS) {
    const d = Math.hypot(r.x - cam.x, r.z - cam.z);
    if (d > 2000) continue;
    const a = project(r.x - r.s, r.h, r.z), b = project(r.x, r.h + r.s * 0.8, r.z), c = project(r.x + r.s, r.h, r.z);
    if (a && b && c) poly([a, b, c], fogged([116, 106, 100], d));
  }
}

function drawRings() {
  const sorted = S.rings.map((r, i) => ({ r, i, d: Math.hypot(r.x - cam.x, r.y - cam.y, r.z - cam.z) }))
    .sort((a, b) => b.d - a.d);
  for (const { r, i, d } of sorted) {
    if (d > 5200) continue;
    const isNext = i === S.ringIdx, done = r.done;
    // ring circle stands perpendicular to the route direction
    const px = -r.nz, pz = r.nx;
    const pts = [];
    for (let k = 0; k <= 42; k++) {
      const a = k / 42 * Math.PI * 2;
      const s = project(r.x + px * Math.cos(a) * r.r, r.y + Math.sin(a) * r.r, r.z + pz * Math.cos(a) * r.r);
      if (!s) { pts.length = 0; break; }
      pts.push(s);
    }
    if (!pts.length) continue;
    const centre = project(r.x, r.y, r.z);
    const pulse = isNext ? 1 + Math.sin(elapsed * 4.2) * 0.10 : 1;
    const col = done ? 'rgba(120,220,170,' : isNext ? 'rgba(255,196,64,' : 'rgba(110,225,215,';
    if (centre && isNext) { // translucent disc + light pillar so the target reads from afar
      ctx.beginPath();
      pts.forEach((p, k) => k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      ctx.closePath(); ctx.fillStyle = 'rgba(255,205,92,0.13)'; ctx.fill();
      const top = project(r.x, r.y + 330, r.z), bot = project(r.x, Math.max(groundH(r.x, r.z), 0), r.z);
      if (top && bot) {
        const grd = ctx.createLinearGradient(0, top.y, 0, bot.y);
        grd.addColorStop(0, 'rgba(255,205,92,0)'); grd.addColorStop(0.75, 'rgba(255,205,92,0.20)'); grd.addColorStop(1, 'rgba(255,205,92,0.05)');
        ctx.strokeStyle = grd; ctx.lineWidth = clamp(centre.s * 7, 2, 26);
        ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(bot.x, bot.y); ctx.stroke();
      }
    }
    for (const [width, alpha] of [[7.5, 0.20], [3.6, 0.55], [1.8, 0.98]]) {
      ctx.beginPath();
      pts.forEach((p, k) => k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      ctx.closePath();
      ctx.strokeStyle = col + (alpha * (done ? 0.45 : 1)) + ')';
      ctx.lineWidth = clamp((centre ? centre.s : 1) * width * pulse, 1.1, 15);
      ctx.stroke();
    }
    if (centre && isNext && d > 130) { // bobbing chevron over the target
      const bob = Math.sin(elapsed * 3.4) * 7, s = clamp(centre.s * 9, 7, 30);
      ctx.fillStyle = 'rgba(255,214,110,0.95)';
      ctx.beginPath();
      ctx.moveTo(centre.x - s, centre.y - s * 2.6 + bob);
      ctx.lineTo(centre.x + s, centre.y - s * 2.6 + bob);
      ctx.lineTo(centre.x, centre.y - s * 1.55 + bob);
      ctx.closePath(); ctx.fill();
    }
    if (r.flash > 0 && centre) {
      ctx.beginPath(); ctx.arc(centre.x, centre.y, (1 - r.flash) * 190 + 24, 0, 6.29);
      ctx.strokeStyle = `rgba(255,226,150,${r.flash * 0.8})`; ctx.lineWidth = 5; ctx.stroke();
    }
  }
}
function drawClouds() {
  const vis = CLOUDS.map(c => ({ c, d: Math.hypot(c.x - cam.x, c.z - cam.z) }))
    .filter(o => o.d < 6000).sort((a, b) => b.d - a.d);
  for (const { c, d } of vis) {
    const centre = project(c.x, c.y, c.z);
    if (!centre) continue;
    const scale = centre.s;
    for (let i = 0; i < c.puffs; i++) {
      const ox = (hash2(i, c.seed | 0) - 0.5) * c.s * 1.7, oy = (hash2(i, (c.seed | 0) + 40) - 0.5) * c.s * 0.34;
      const px = centre.x + ox * scale, py = centre.y + oy * scale;
      const rad = c.s * (0.30 + hash2(i, 3) * 0.26) * scale;
      if (rad < 2) continue;
      const g = ctx.createRadialGradient(px, py - rad * 0.35, rad * 0.1, px, py, rad);
      const warm = clamp(1 - d / 5200, 0.25, 1);
      g.addColorStop(0, `rgba(255,${Math.round(232 - (1 - warm) * 40)},${Math.round(214 - (1 - warm) * 30)},0.34)`);
      g.addColorStop(0.65, 'rgba(246,205,196,0.18)');
      g.addColorStop(1, 'rgba(240,200,200,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(px, py, rad * 1.45, rad * 0.62, 0, 0, 6.29); ctx.fill();
    }
  }
}
function drawBirds() {
  ctx.strokeStyle = 'rgba(46,42,66,0.85)'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
  for (const b of BIRDS) {
    const a = elapsed * b.sp + b.ph;
    const x = b.cx + Math.cos(a) * b.r, z = b.cz + Math.sin(a) * b.r;
    const s = project(x, b.cy + Math.sin(elapsed * 1.3 + b.ph) * 6, z);
    if (!s || s.z > 2400) continue;
    const w = clamp(s.s * 3.4, 2.5, 15), flap = Math.sin(elapsed * 9 + b.ph * 7) * w * 0.55;
    ctx.beginPath();
    ctx.moveTo(s.x - w, s.y - flap); ctx.quadraticCurveTo(s.x - w * 0.3, s.y + w * 0.22, s.x, s.y);
    ctx.quadraticCurveTo(s.x + w * 0.3, s.y + w * 0.22, s.x + w, s.y - flap);
    ctx.stroke();
  }
}
function drawParticles() {
  const vis = particles.map(p => ({ p, s: project(p.x, p.y, p.z) })).filter(o => o.s)
    .sort((a, b) => b.s.z - a.s.z);
  for (const { p, s } of vis) {
    const a = clamp(1 - p.t / p.life, 0, 1);
    ctx.globalAlpha = a * 0.55;
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(s.x, s.y, clamp(s.s * p.size * (0.7 + p.t), 0.8, 11), 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// the courier herself, drawn from behind-above in chase view
function drawPlane() {
  if (S.camMode === 'cockpit') return drawCockpit();
  const s = project(P.x, P.y, P.z);
  if (!s) return;
  const u = H / 720 * 0.80;                // design unit at 720p
  const bankVis = P.bank * 0.46, pitchVis = clamp(-P.pitch, -0.4, 0.45);
  ctx.save();
  ctx.translate(s.x, s.y + pitchVis * 46 * u);
  ctx.rotate(bankVis);
  ctx.scale(u, u);
  // soft shadow blob handled by a projected ground marker in drawShadow()
  const cream = '#f3e7cf', teal = '#177e7a', coral = '#e4572e', dark = '#2c3140';
  // wings (behind fuselage), ailerons deflect with roll input
  const ail = clamp(P.bank, -1, 1) * 7;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 14, 6);
    ctx.lineTo(side * 148, -16 - side * ail * 0.4);
    ctx.quadraticCurveTo(side * 156, -12, side * 150, -2);
    ctx.lineTo(side * 20, 26);
    ctx.closePath();
    const wg = ctx.createLinearGradient(0, -20, 0, 28);
    wg.addColorStop(0, '#fbf2dc'); wg.addColorStop(0.55, cream); wg.addColorStop(1, '#d9c49c');
    ctx.fillStyle = wg; ctx.fill();
    ctx.strokeStyle = 'rgba(90,70,50,0.35)'; ctx.lineWidth = 1.4; ctx.stroke();
    // coral tip + teal stripe
    ctx.beginPath();
    ctx.moveTo(side * 118, -12.5); ctx.lineTo(side * 148, -16 - side * ail * 0.4);
    ctx.quadraticCurveTo(side * 156, -12, side * 150, -2); ctx.lineTo(side * 122, 3);
    ctx.closePath(); ctx.fillStyle = coral; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(side * 40, 1); ctx.lineTo(side * 112, -11); ctx.lineTo(side * 114, -4); ctx.lineTo(side * 42, 10);
    ctx.closePath(); ctx.fillStyle = teal; ctx.fill();
    // nav light: red port, green starboard, blinking strobe
    const blink = (elapsed % 1.1) < 0.12;
    ctx.beginPath(); ctx.arc(side * 150, -8, blink ? 5 : 3.2, 0, 6.29);
    ctx.fillStyle = side < 0 ? '#ff4b4b' : '#3dff8e'; ctx.fill();
    if (blink) { ctx.beginPath(); ctx.arc(side * 150, -8, 11, 0, 6.29); ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.fill(); }
  }
  // tailplane + fin
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 8, 66); ctx.lineTo(side * 58, 52); ctx.lineTo(side * 60, 62); ctx.lineTo(side * 10, 80);
    ctx.closePath(); ctx.fillStyle = cream; ctx.fill();
    ctx.strokeStyle = 'rgba(90,70,50,0.3)'; ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(-3, 84); ctx.quadraticCurveTo(-2, 40, 0, 30); ctx.quadraticCurveTo(4, 44, 5, 84);
  ctx.closePath(); ctx.fillStyle = coral; ctx.fill();
  ctx.beginPath(); ctx.arc(0, 74, 3.4, 0, 6.29); ctx.fillStyle = '#fff6da'; ctx.fill(); // tail lamp
  // fuselage: tapered body from spinner (top) to tail (bottom of sprite)
  const fg = ctx.createLinearGradient(-26, 0, 26, 0);
  fg.addColorStop(0, '#cdbb96'); fg.addColorStop(0.38, '#fdf6e3'); fg.addColorStop(0.62, '#f3e7cf'); fg.addColorStop(1, '#bfa87f');
  ctx.beginPath();
  ctx.moveTo(0, -74);
  ctx.quadraticCurveTo(24, -62, 25, -18);
  ctx.quadraticCurveTo(24, 34, 11, 78);
  ctx.quadraticCurveTo(0, 90, -11, 78);
  ctx.quadraticCurveTo(-24, 34, -25, -18);
  ctx.quadraticCurveTo(-24, -62, 0, -74);
  ctx.closePath(); ctx.fillStyle = fg; ctx.fill();
  ctx.strokeStyle = 'rgba(90,70,50,0.4)'; ctx.lineWidth = 1.5; ctx.stroke();
  // cheatline stripes
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 23, -30); ctx.quadraticCurveTo(side * 24, 20, side * 12, 72);
    ctx.lineTo(side * 7, 72); ctx.quadraticCurveTo(side * 17, 18, side * 16, -30);
    ctx.closePath(); ctx.fillStyle = teal; ctx.fill();
  }
  // canopy glass with dawn reflection
  const cg = ctx.createLinearGradient(-16, -52, 16, -8);
  cg.addColorStop(0, '#ffe3b0'); cg.addColorStop(0.45, '#7fc4cf'); cg.addColorStop(1, '#274b63');
  ctx.beginPath();
  ctx.moveTo(0, -56);
  ctx.quadraticCurveTo(16, -50, 16, -26);
  ctx.quadraticCurveTo(15, -6, 0, -2);
  ctx.quadraticCurveTo(-15, -6, -16, -26);
  ctx.quadraticCurveTo(-16, -50, 0, -56);
  ctx.closePath(); ctx.fillStyle = cg; ctx.fill();
  ctx.strokeStyle = dark; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -56); ctx.lineTo(0, -3);
  ctx.strokeStyle = 'rgba(44,49,64,0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.beginPath(); ctx.ellipse(-6, -40, 4.5, 10, 0.35, 0, 6.29);
  ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fill();
  // engine cowling + spinning prop disc
  ctx.beginPath(); ctx.ellipse(0, -70, 17, 9, 0, 0, 6.29); ctx.fillStyle = coral; ctx.fill();
  ctx.strokeStyle = 'rgba(90,50,30,0.5)'; ctx.stroke();
  const propR = 44, blur = clamp(0.10 + P.throttle * 0.16, 0.1, 0.3);
  ctx.beginPath(); ctx.ellipse(0, -76, propR, 8.5, 0, 0, 6.29);
  ctx.fillStyle = `rgba(40,38,48,${blur})`; ctx.fill();
  ctx.strokeStyle = `rgba(240,230,210,${blur + 0.12})`; ctx.lineWidth = 1.6; ctx.stroke();
  for (let i = 0; i < 2; i++) {
    const a = P.prop + i * Math.PI;
    ctx.beginPath();
    ctx.moveTo(0, -76);
    ctx.lineTo(Math.cos(a) * propR, -76 + Math.sin(a) * 8.5);
    ctx.strokeStyle = 'rgba(52,46,44,0.75)'; ctx.lineWidth = 4.4; ctx.lineCap = 'round'; ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(0, -76, 5, 0, 6.29); ctx.fillStyle = '#f6d488'; ctx.fill();
  // landing gear hint when slow / on the strip
  if (P.onGround || P.speed < 30) {
    ctx.fillStyle = dark;
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(side * 30, 30, 6, 9, side * 0.2, 0, 6.29); ctx.fill(); }
    ctx.beginPath(); ctx.ellipse(0, -52, 4.4, 7, 0, 0, 6.29); ctx.fill();
  }
  ctx.restore();
}
function drawShadow() {
  if (P.onGround) return;
  const g = Math.max(groundH(P.x, P.z), 0);
  const s = project(P.x, g + 0.4, P.z);
  if (!s) return;
  const alt = P.y - g, a = clamp(0.34 - alt / 1400, 0.04, 0.34);
  ctx.beginPath();
  ctx.ellipse(s.x, s.y, clamp(s.s * 15, 4, 90), clamp(s.s * 4.4, 1.5, 26), 0, 0, 6.29);
  ctx.fillStyle = `rgba(24,26,40,${a})`; ctx.fill();
}
function drawCockpit() {
  const u = H / 720;
  // nose + spinner ahead
  ctx.save(); ctx.translate(W / 2, H * 0.78); ctx.scale(u, u);
  const ng = ctx.createLinearGradient(-90, 0, 90, 0);
  ng.addColorStop(0, '#bfa87f'); ng.addColorStop(0.5, '#fdf6e3'); ng.addColorStop(1, '#bfa87f');
  ctx.beginPath();
  ctx.moveTo(-96, 150); ctx.quadraticCurveTo(-70, -30, 0, -64); ctx.quadraticCurveTo(70, -30, 96, 150);
  ctx.closePath(); ctx.fillStyle = ng; ctx.fill();
  ctx.beginPath(); ctx.ellipse(0, -58, 30, 13, 0, 0, 6.29); ctx.fillStyle = '#e4572e'; ctx.fill();
  ctx.beginPath(); ctx.ellipse(0, -66, 128, 15, 0, 0, 6.29);
  ctx.fillStyle = `rgba(40,38,48,${0.10 + P.throttle * 0.15})`; ctx.fill();
  ctx.restore();
  // instrument panel, lamps lit
  const panelY = H - 148 * u;
  ctx.fillStyle = '#22262f';
  ctx.beginPath();
  ctx.moveTo(0, H); ctx.lineTo(0, panelY + 34 * u);
  ctx.quadraticCurveTo(W / 2, panelY - 26 * u, W, panelY + 34 * u);
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(246,212,136,0.5)'; ctx.lineWidth = 2; ctx.stroke();
  drawGauges(W / 2, panelY + 74 * u, u, true);
}

// ---------- HUD: compass, tapes, gauges, minimap ----------
const knots = () => Math.round(P.speed * 1.944);
const feet = () => Math.round(Math.max(P.y, 0) * 3.281);
const headingDeg = () => ((Math.round(P.hdg / DEG) % 360) + 360) % 360;
function panel(x, y, w, h, r = 12) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = 'rgba(18,22,36,0.58)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,226,170,0.35)'; ctx.lineWidth = 1.2; ctx.stroke();
}
function text(str, x, y, size, color = '#fff4dc', align = 'center', weight = 700, font = 'Georgia, serif') {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(20,16,28,0.55)';
  ctx.fillText(str, x + 1.5, y + 1.5);
  ctx.fillStyle = color; ctx.fillText(str, x, y);
}
function drawCompass(u) {
  const w = 430 * u, x = W / 2 - w / 2, y = 16 * u;
  panel(x, y, w, 52 * u, 14 * u);
  const hdg = headingDeg();
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x + 4, y + 4, w - 8, 44 * u, 10 * u); ctx.clip();
  const pxPerDeg = w / 110;
  for (let d = Math.floor((hdg - 70) / 5) * 5; d <= hdg + 70; d += 5) {
    const deg = ((d % 360) + 360) % 360;
    const tx = W / 2 + (d - hdg) * pxPerDeg;
    const major = deg % 30 === 0;
    ctx.strokeStyle = major ? '#ffe2aa' : 'rgba(255,240,214,0.55)';
    ctx.lineWidth = major ? 2.2 : 1.2;
    ctx.beginPath(); ctx.moveTo(tx, y + (major ? 30 : 36) * u); ctx.lineTo(tx, y + 46 * u); ctx.stroke();
    if (major) {
      const label = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : String(deg / 10).padStart(2, '0');
      text(label, tx, y + 18 * u, 17 * u, deg % 90 === 0 ? '#ffd98a' : '#fff4dc');
    }
  }
  ctx.restore();
  ctx.fillStyle = '#ffb347';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 8 * u, y + 2); ctx.lineTo(W / 2 + 8 * u, y + 2); ctx.lineTo(W / 2, y + 13 * u);
  ctx.closePath(); ctx.fill();
  text(String(hdg).padStart(3, '0') + '°', W / 2, y + 66 * u, 19 * u, '#ffe9bd');
}
function drawTape(side, u) {
  const w = 104 * u, h = 300 * u, x = side < 0 ? 18 * u : W - 18 * u - w, y = H / 2 - h / 2;
  panel(x, y, w, h, 14 * u);
  const isSpeed = side < 0;
  const value = isSpeed ? knots() : feet();
  const stepV = isSpeed ? 10 : 200, pxPer = isSpeed ? 1.55 * u : 0.085 * u;
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x + 3, y + 3, w - 6, h - 6, 11 * u); ctx.clip();
  const base = Math.round(value / stepV) * stepV;
  for (let v = base - stepV * 12; v <= base + stepV * 12; v += stepV) {
    if (v < 0) continue;
    const ty = H / 2 - (v - value) * pxPer;
    if (ty < y || ty > y + h) continue;
    ctx.strokeStyle = 'rgba(255,240,214,0.75)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    if (isSpeed) { ctx.moveTo(x + w - 22 * u, ty); ctx.lineTo(x + w - 8 * u, ty); }
    else { ctx.moveTo(x + 8 * u, ty); ctx.lineTo(x + 22 * u, ty); }
    ctx.stroke();
    text(String(v), isSpeed ? x + w - 30 * u : x + 30 * u, ty, 15 * u, '#f7ecd2', isSpeed ? 'right' : 'left', 600, 'Verdana, sans-serif');
  }
  if (isSpeed) { // stall band
    const ty = H / 2 - (45 - value) * pxPer;
    ctx.fillStyle = 'rgba(255,80,70,0.5)';
    ctx.fillRect(x + w - 9 * u, Math.max(ty, y), 5 * u, y + h - Math.max(ty, y));
  }
  ctx.restore();
  // centre readout box
  const bw = 92 * u, bx = side < 0 ? x + w - bw + 6 * u : x - 6 * u;
  ctx.beginPath(); ctx.roundRect(bx, H / 2 - 24 * u, bw, 48 * u, 9 * u);
  ctx.fillStyle = 'rgba(24,28,44,0.92)'; ctx.fill();
  ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 1.8; ctx.stroke();
  text(String(value), bx + bw / 2, H / 2 - 6 * u, 26 * u, '#ffffff', 'center', 800, 'Verdana, sans-serif');
  text(isSpeed ? 'KNOTS' : 'FEET', bx + bw / 2, H / 2 + 15 * u, 11 * u, '#ffd98a', 'center', 700, 'Verdana, sans-serif');
  if (!isSpeed) {
    const vs = Math.round(P.vy * 196.85);
    text((vs >= 0 ? '▲ ' : '▼ ') + Math.abs(vs) + ' fpm', x + w / 2, y + h + 18 * u, 14 * u, vs < -700 ? '#ff9d8a' : '#cfe8d8', 'center', 700, 'Verdana, sans-serif');
  }
}
function gauge(cx, cy, r, frac, label, valueText, color) {
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.29);
  ctx.fillStyle = 'rgba(16,20,32,0.88)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,226,170,0.65)'; ctx.lineWidth = 2; ctx.stroke();
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + i / 10 * Math.PI * 1.5;
    ctx.strokeStyle = i >= 9 ? '#ff8a70' : 'rgba(255,240,214,0.8)'; ctx.lineWidth = i % 5 === 0 ? 2.4 : 1.3;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r * 0.80, cy + Math.sin(a) * r * 0.80);
    ctx.lineTo(cx + Math.cos(a) * r * 0.93, cy + Math.sin(a) * r * 0.93);
    ctx.stroke();
  }
  const a = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
  ctx.strokeStyle = color; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * r * 0.78, cy + Math.sin(a) * r * 0.78); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.11, 0, 6.29); ctx.fillStyle = '#f6d488'; ctx.fill();
  text(label, cx, cy + r * 0.52, r * 0.30, '#ffd98a', 'center', 700, 'Verdana, sans-serif');
  text(valueText, cx, cy - r * 0.42, r * 0.36, '#ffffff', 'center', 800, 'Verdana, sans-serif');
}
function drawGauges(cx, cy, u, inPanel = false) {
  const r = (inPanel ? 52 : 46) * u, gap = (inPanel ? 128 : 112) * u;
  // artificial horizon
  const hx = cx, hy = cy;
  ctx.save();
  ctx.beginPath(); ctx.arc(hx, hy, r, 0, 6.29); ctx.clip();
  ctx.translate(hx, hy); ctx.rotate(-P.bank);
  const pitchPx = clamp(P.pitch, -0.6, 0.6) * r * 1.15;
  ctx.fillStyle = '#5d84b8'; ctx.fillRect(-r * 1.5, -r * 1.5 + pitchPx, r * 3, r * 1.5);
  ctx.fillStyle = '#8a6a48'; ctx.fillRect(-r * 1.5, pitchPx, r * 3, r * 1.5);
  ctx.fillStyle = '#ffe9bd'; ctx.fillRect(-r * 1.5, pitchPx - 1.4, r * 3, 2.8);
  ctx.restore();
  ctx.beginPath(); ctx.arc(hx, hy, r, 0, 6.29);
  ctx.strokeStyle = 'rgba(255,226,170,0.65)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(hx - r * 0.62, hy); ctx.lineTo(hx - r * 0.22, hy); ctx.lineTo(hx - r * 0.22, hy + r * 0.14);
  ctx.moveTo(hx + r * 0.62, hy); ctx.lineTo(hx + r * 0.22, hy); ctx.lineTo(hx + r * 0.22, hy + r * 0.14);
  ctx.stroke();
  ctx.beginPath(); ctx.arc(hx, hy, 3.4, 0, 6.29); ctx.fillStyle = '#ffb347'; ctx.fill();
  gauge(cx - gap, cy, r, knots() / 180, 'KNOTS', String(knots()), '#8ee6d8');
  gauge(cx + gap, cy, r, (feet() % 1000) / 1000, 'ALT ×1000', String(feet()), '#ffd98a');
  gauge(cx - gap * 2, cy, r * 0.86, P.fuel / 100, 'FUEL', Math.round(P.fuel) + '%', P.fuel < 18 ? '#ff8a70' : '#a8e6a1');
  gauge(cx + gap * 2, cy, r * 0.86, P.throttle, 'THROTTLE', Math.round(P.throttle * 100) + '%', '#ffb347');
}
function drawMinimap(u) {
  const r = 86 * u, cx = W - r - 24 * u, cy = r + 24 * u, scale = r / 3600;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.29); ctx.clip();
  ctx.fillStyle = 'rgba(30,62,92,0.82)'; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  // islands as soft blobs, centred on the plane
  for (const isl of ISLANDS) {
    const ix = cx + (isl.x - P.x) * scale, iy = cy + (isl.z - P.z) * scale;
    const ir = isl.r * scale * 0.82;
    const g = ctx.createRadialGradient(ix, iy, 0, ix, iy, ir);
    g.addColorStop(0, 'rgba(110,152,96,0.85)'); g.addColorStop(0.75, 'rgba(88,128,82,0.65)'); g.addColorStop(1, 'rgba(96,140,88,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ix, iy, ir, 0, 6.29); ctx.fill();
  }
  // runway
  ctx.save();
  ctx.translate(cx + (RUNWAY.x - P.x) * scale, cy + (RUNWAY.z - P.z) * scale);
  ctx.fillStyle = '#f2ead2'; ctx.fillRect(-2.2 * u, -RUNWAY.len / 2 * scale, 4.4 * u, RUNWAY.len * scale);
  ctx.restore();
  // route + rings
  ctx.strokeStyle = 'rgba(255,220,150,0.55)'; ctx.lineWidth = 1.6; ctx.setLineDash([5, 5]);
  ctx.beginPath();
  S.rings.forEach((ring, i) => {
    const x = cx + (ring.x - P.x) * scale, y = cy + (ring.z - P.z) * scale;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.stroke(); ctx.setLineDash([]);
  S.rings.forEach((ring, i) => {
    const x = cx + (ring.x - P.x) * scale, y = cy + (ring.z - P.z) * scale;
    ctx.beginPath(); ctx.arc(x, y, i === S.ringIdx ? 6.5 * u : 4.4 * u, 0, 6.29);
    ctx.fillStyle = ring.done ? '#7fe0aa' : i === S.ringIdx ? '#ffc440' : 'rgba(140,230,220,0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(20,24,40,0.7)'; ctx.lineWidth = 1.2; ctx.stroke();
  });
  // the plane, a little arrow
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(P.hdg);
  ctx.beginPath();
  ctx.moveTo(0, -11 * u); ctx.lineTo(7 * u, 8 * u); ctx.lineTo(0, 4 * u); ctx.lineTo(-7 * u, 8 * u);
  ctx.closePath(); ctx.fillStyle = '#ffffff'; ctx.fill();
  ctx.strokeStyle = '#e4572e'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.restore();
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.29);
  ctx.strokeStyle = 'rgba(255,226,170,0.55)'; ctx.lineWidth = 2; ctx.stroke();
  text('N', cx, cy - r + 13 * u, 14 * u, '#ffe9bd');
}
function drawHUD() {
  const u = H / 720;
  drawCompass(u); drawMinimap(u);
  if (S.mode === 'flying' || S.mode === 'paused') { drawTape(-1, u); drawTape(1, u); }
  if (S.camMode === 'chase') drawGauges(W / 2, H - 62 * u, u * 0.92);
  // score block, top-left
  if (S.mode !== 'flying' && S.mode !== 'paused') { /* menu panel carries the story */ }
  else {
  panel(18 * u, 16 * u, 252 * u, 104 * u, 14 * u);
  text('SCORE ' + S.score, 36 * u, 42 * u, 25 * u, '#ffffff', 'left', 800, 'Verdana, sans-serif');
  const mm = String(Math.floor(S.time / 60)).padStart(2, '0'), ss = String(Math.floor(S.time % 60)).padStart(2, '0');
  text(`Rings ${Math.min(S.ringIdx, S.rings.length)}/${S.rings.length}   ⏱ ${mm}:${ss}`, 36 * u, 72 * u, 17 * u, '#ffe9bd', 'left', 700, 'Verdana, sans-serif');
  text(S.combo > 1 ? `Combo x${S.combo}  ·  Route ${S.level}` : `Route ${S.level}  ·  Best ${Math.max(S.best, S.score)}`,
       36 * u, 98 * u, 15 * u, '#bfe3d8', 'left', 600, 'Verdana, sans-serif');
  }
  // next-ring guide arrow under the compass
  const ring = S.rings[S.ringIdx];
  if (ring && S.mode === 'flying') {
    const bearing = Math.atan2(ring.x - P.x, -(ring.z - P.z));
    const rel = angNorm(bearing - P.hdg);
    const dist = Math.hypot(ring.x - P.x, ring.z - P.z);
    const ax = W / 2 + clamp(Math.sin(rel), -1, 1) * 150 * u, ay = 118 * u;
    ctx.save(); ctx.translate(ax, ay); ctx.rotate(clamp(rel, -1.2, 1.2));
    ctx.beginPath();
    ctx.moveTo(0, -13 * u); ctx.lineTo(9 * u, 9 * u); ctx.lineTo(0, 4 * u); ctx.lineTo(-9 * u, 9 * u);
    ctx.closePath(); ctx.fillStyle = '#ffc440'; ctx.fill();
    ctx.restore();
    text((dist / 1000).toFixed(1) + ' km', ax, ay + 26 * u, 14 * u, '#ffe9bd', 'center', 700, 'Verdana, sans-serif');
  } else if (S.mode === 'flying' && S.ringIdx >= S.rings.length) {
    text('Route done — land on the home strip ▼', W / 2, 118 * u, 18 * u, '#a8e6a1');
  }
  // warnings + message line
  if (P.stall && S.mode === 'flying' && (elapsed % 0.7) < 0.45)
    text('⚠ STALL — nose down, add power', W / 2, H * 0.30, 30 * u, '#ff9d8a', 'center', 800, 'Verdana, sans-serif');
  else if (P.fuel < 18 && P.fuel > 0 && S.mode === 'flying' && !P.onGround)
    text('⚠ LOW FUEL — land to refuel', W / 2, H * 0.30, 26 * u, '#ffd98a', 'center', 800, 'Verdana, sans-serif');
  if (S.msgT > 0 && S.msg) {
    ctx.globalAlpha = clamp(S.msgT, 0, 1);
    panel(W / 2 - 360 * u, 146 * u, 720 * u, 42 * u, 21 * u);
    text(S.msg, W / 2, 167 * u, 19 * u, '#fff4dc');
    ctx.globalAlpha = 1;
  }
  // ground-speed / rotate hint on the strip
  if (P.onGround && S.mode === 'flying')
    text(knots() < 62 ? 'Roll… rotate at 65 kt (pull ↓ / mouse up)' : 'ROTATE — pull back!',
         W / 2, H * 0.36, 22 * u, '#ffe9bd');
}

// ---------- title / pause / end overlays ----------
function bigButton(cx, cy, w, h, label, fn, u) {
  const x = cx - w / 2, y = cy - h / 2;
  const hover = mouseSeen && mouseX * W >= x && mouseX * W <= x + w && mouseY * H >= y && mouseY * H <= y + h;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2);
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, hover ? '#ffb35c' : '#f08a3c'); g.addColorStop(1, hover ? '#e4572e' : '#c94a26');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(255,240,210,0.85)'; ctx.lineWidth = 2; ctx.stroke();
  text(label, cx, cy + 1, 23 * u, '#fffaf0', 'center', 800, 'Verdana, sans-serif');
  buttons.push({ x, y, w, h, fn });
}
function drawOverlay() {
  const u = H / 720;
  buttons = [];
  if (S.mode === 'flying') return;
  if (S.mode === 'paused') {
    ctx.fillStyle = 'rgba(14,16,30,0.55)'; ctx.fillRect(0, 0, W, H);
    text('Paused', W / 2, H * 0.40, 54 * u, '#fff4dc');
    text('P / Esc to resume · R to restart the route · C camera · M mute', W / 2, H * 0.40 + 52 * u, 19 * u, '#e8dcc0');
    return;
  }
  // side panel so the dawn scene stays visible behind the menu
  const pw = Math.min(560 * u, W * 0.46), px = 44 * u, py = H * 0.10, ph = H * 0.80;
  ctx.beginPath(); ctx.roundRect(px, py, pw, ph, 26 * u);
  ctx.fillStyle = 'rgba(16,20,36,0.72)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,205,130,0.45)'; ctx.lineWidth = 1.6; ctx.stroke();
  const cx = px + pw / 2;
  if (S.mode === 'title') {
    text('✦ LUMEN COURIER ✦', cx, py + 58 * u, 21 * u, '#ffd98a', 'center', 700, 'Verdana, sans-serif');
    text('Dawn Ring Run', cx, py + 112 * u, 52 * u, '#fff6e0');
    const lines = [
      'First light over the Ember Isles. Twelve rings of',
      'morning light mark the courier route — thread',
      'them all, mind the fuel gauge, and bring her',
      'home to the island strip before the tanks run dry.',
    ];
    lines.forEach((l, i) => text(l, cx, py + (162 + i * 27) * u, 18.5 * u, '#e8dcc0', 'center', 500));
    const controls = [
      ['W / S · wheel', 'throttle'], ['Mouse / ← → ↑ ↓', 'pitch & roll'],
      ['A D · Q E', 'roll · rudder'], ['B / Space', 'brakes on ground'],
      ['C', 'chase / cockpit'], ['P · M · R', 'pause · mute · restart'],
    ];
    controls.forEach((c, i) => {
      const y = py + (292 + i * 28) * u;
      text(c[0], cx - 26 * u, y, 16.5 * u, '#ffd98a', 'right', 700, 'Verdana, sans-serif');
      text(c[1], cx + 8 * u, y, 16.5 * u, '#f2ead2', 'left', 500, 'Verdana, sans-serif');
    });
    bigButton(cx, py + ph - 58 * u, 300 * u, 58 * u, '▶  Take off  (Enter)', () => advance(), u);
    if (S.best > 0) text('Best score ' + S.best, cx, py + ph - 108 * u, 16 * u, '#bfe3d8', 'center', 600, 'Verdana, sans-serif');
  } else if (S.mode === 'crashed') {
    text('✦ FLIGHT ENDED ✦', cx, py + 70 * u, 20 * u, '#ff9d8a', 'center', 700, 'Verdana, sans-serif');
    text('Down, but not forgotten', cx, py + 124 * u, 38 * u, '#fff6e0');
    text(S.crashWhy, cx, py + 182 * u, 18 * u, '#e8dcc0', 'center', 500);
    text(`Rings ${S.ringIdx}/${S.rings.length}   ·   Score ${S.score}   ·   Best ${S.best}`, cx, py + 238 * u, 20 * u, '#ffe9bd', 'center', 700, 'Verdana, sans-serif');
    text('The isles forgive a courier who tries again.', cx, py + 284 * u, 17 * u, '#cfe0d8', 'center', 500);
    bigButton(cx, py + ph - 58 * u, 320 * u, 58 * u, '↻  Fly the route again', () => advance(), u);
  } else if (S.mode === 'complete') {
    text('✦ ROUTE COMPLETE ✦', cx, py + 70 * u, 20 * u, '#a8e6a1', 'center', 700, 'Verdana, sans-serif');
    text('Home before breakfast', cx, py + 124 * u, 40 * u, '#fff6e0');
    const mm = String(Math.floor(S.time / 60)).padStart(2, '0'), ss = String(Math.floor(S.time % 60)).padStart(2, '0');
    const rows = [
      ['Route', String(S.level)], ['Time', `${mm}:${ss}`],
      ['Fuel remaining', Math.round(P.fuel) + '%'], ['Score', String(S.score)], ['Best', String(S.best)],
    ];
    rows.forEach((r, i) => {
      const y = py + (196 + i * 38) * u;
      text(r[0], cx - 24 * u, y, 18 * u, '#cfe0d8', 'right', 600, 'Verdana, sans-serif');
      text(r[1], cx + 10 * u, y, 20 * u, '#ffe9bd', 'left', 800, 'Verdana, sans-serif');
    });
    text('Next route: tighter rings, higher line, same dawn.', cx, py + 410 * u, 16.5 * u, '#e8dcc0', 'center', 500);
    bigButton(cx, py + ph - 58 * u, 330 * u, 58 * u, `▶  Route ${S.level + 1}  (Enter)`, () => advance(), u);
  }
}

// ---------- render + main loop ----------
function render() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  setupCamera();
  drawSky();
  drawWorld();
  drawRings();
  drawClouds();
  drawBirds();
  drawShadow();
  drawParticles();
  drawPlane();
  // gentle dawn vignette
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.98);
  vg.addColorStop(0, 'rgba(30,20,40,0)'); vg.addColorStop(1, 'rgba(30,20,40,0.30)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  drawHUD();
  drawOverlay();
  audioFrame();
}
let lastT = performance.now(), acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min((now - lastT) / 1000, 0.1);
  lastT = now;
  if (SHOT) { elapsed += dt; P.prop += dt * 30; render(); return; }
  acc += dt;
  const h = 1 / 120;
  let guard = 0;
  while (acc >= h && guard++ < 24) { step(h); acc -= h; }
  render();
}

// ---------- deterministic screenshot scenes (?shot=title|ring|bank|approach) ----------
function setupShot(name) {
  S.msgT = 0;
  if (name === 'title') {
    S.mode = 'title'; resetPlane(true);
    P.throttle = 0.18; P.speed = 0; elapsed = 12.4;
    S.score = 0; S.ringIdx = 0; S.time = 0;
  } else if (name === 'ring') {
    S.mode = 'flying'; S.started = true;
    P.x = -40; P.y = 168; P.z = -780; P.hdg = 0.03; P.pitch = 0.045; P.bank = 0.16;
    P.speed = 52; P.throttle = 0.78; P.fuel = 86; P.onGround = false;
    S.score = 0; S.ringIdx = 0; S.time = 47; elapsed = 47.3;
    say('Ring 1 ahead — fly through the gold!', 9);
  } else if (name === 'bank') {
    S.mode = 'flying'; S.started = true;
    P.x = -330; P.y = 525; P.z = 180; P.hdg = -0.88; P.pitch = 0.02; P.bank = -0.62;
    P.speed = 58; P.throttle = 0.66; P.fuel = 64; P.onGround = false;
    S.rings.forEach((r, i) => { r.done = i < 2; });
    S.score = 430; S.ringIdx = 2; S.combo = 2; S.time = 132; elapsed = 132.6;
    say('Banking around the volcano — ring 3 next', 9);
  } else if (name === 'approach') {
    S.mode = 'flying'; S.started = true;
    P.x = 30; P.y = 92; P.z = 1180; P.hdg = 0.015; P.pitch = -0.06; P.bank = -0.05;
    P.speed = 34; P.throttle = 0.30; P.fuel = 23; P.onGround = false;
    S.rings.forEach(r => { r.done = true; });
    S.score = 1980; S.ringIdx = S.rings.length; S.time = 268; elapsed = 268.2;
    say('Final approach — ease her onto the strip', 9);
  }
  // seed a pretty particle trail for the airborne scenes
  if (name !== 'title') {
    const fx = Math.sin(P.hdg), fz = -Math.cos(P.hdg);
    for (let i = 0; i < 26; i++)
      particles.push({ x: P.x - fx * (8 + i * 3.4), y: P.y - 0.5 - i * 0.16, z: P.z - fz * (8 + i * 3.4),
                       vx: 0, vy: 0, vz: 0, life: 2.4, t: i * 0.05, color: 'rgba(255,244,224,0.55)', size: 2.6 });
  }
}
window.__lumen = { S, P }; // tiny handle for play-testing
if (SHOT) setupShot(SHOT);
requestAnimationFrame(frame);
