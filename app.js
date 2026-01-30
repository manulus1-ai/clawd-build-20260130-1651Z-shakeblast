const el = (id)=>document.getElementById(id);
const ui = {
  btnStart: el('btnStart'),
  bigWrap: el('bigWrap'),
  big: el('big'),
  sub: el('sub'),
  mode: el('mode'),
  score: el('score'),
  toast: el('toast'),
  bg: el('bg'),
  fx: el('fx'),
};

const STORAGE_KEY = 'shakeblast_v2';

const state = {
  mode: 'idle', // idle | countdown | go | done
  score: 0,
  energy: 0,
  energySmooth: 0,
  peakG: 0,
  samples: 0,
  goMs: 5000,
  countdownFrom: 3,
  // high-pass filter
  ema: 0,
  emaAlpha: 0.10,
  lastT: 0,
  haveMotion: false,
  motionAttached: false,
  highs: [], // stored, not shown (can be used later)
};

function setMode(m){
  state.mode = m;
  ui.mode.textContent = m;
}

function toast(msg){
  ui.toast.textContent = msg;
  ui.toast.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(()=>ui.toast.classList.remove('on'), 2200);
}

function loadStore(){
  try{
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    if (Array.isArray(d.highs)) state.highs = d.highs;
  }catch{}
}
function saveStore(){
  try{ localStorage.setItem(STORAGE_KEY, JSON.stringify({ highs: state.highs.slice(-30) })); }catch{}
}

function formatScore(n){
  return Math.round(n).toLocaleString();
}

async function ensureFullscreen(){
  try{
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
  } catch {
    // ignore
  }
}

async function requestMotionPermission(){
  // iOS requires explicit request from a user gesture.
  if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function'){
    const res = await DeviceMotionEvent.requestPermission();
    if (res !== 'granted') throw new Error('motion_permission_denied');
  }
}

function attachMotion(){
  if (state.motionAttached) return;
  state.motionAttached = true;
  window.addEventListener('devicemotion', onMotion, { passive:true });
  state.haveMotion = true;
}

function gFromAccel(ax, ay, az){
  const mag = Math.sqrt(ax*ax + ay*ay + az*az);
  return mag / 9.80665;
}

function energyFromG(g){
  // High-pass via EMA to remove slow drift.
  state.ema = (1 - state.emaAlpha) * state.ema + state.emaAlpha * g;
  const hp = Math.max(0, g - state.ema);
  // Nonlinear boost: rewards fast movement.
  return hp * hp;
}

function onMotion(ev){
  const acc = ev.accelerationIncludingGravity || ev.acceleration || null;
  if (!acc) return;

  const ax = Number(acc.x || 0);
  const ay = Number(acc.y || 0);
  const az = Number(acc.z || 0);
  const g = gFromAccel(ax, ay, az);

  state.samples++;
  state.peakG = Math.max(state.peakG, g);

  const t = performance.now();
  const dt = state.lastT ? Math.min(0.05, Math.max(0.001, (t - state.lastT) / 1000)) : 0.016;
  state.lastT = t;

  const e = energyFromG(g);
  state.energy = e;
  state.energySmooth = state.energySmooth * 0.86 + e * 0.14;

  if (state.mode === 'go'){
    state.score += e * (dt * 1000);
    ui.score.textContent = formatScore(state.score);
  }
}

function resetRun(){
  state.score = 0;
  state.energy = 0;
  state.energySmooth = 0;
  state.peakG = 0;
  state.samples = 0;
  state.ema = 0;
  state.lastT = 0;
  ui.score.textContent = '0';
}

// --- Confetti + background FX ---
const bgCtx = ui.bg.getContext('2d');
const fxCtx = ui.fx.getContext('2d');
let W=1,H=1,DPR=1;

function resize(){
  DPR = Math.min(2, window.devicePixelRatio || 1);
  const r = document.body.getBoundingClientRect();
  W = Math.max(1, Math.floor(r.width * DPR));
  H = Math.max(1, Math.floor(r.height * DPR));
  ui.bg.width = W; ui.bg.height = H;
  ui.fx.width = W; ui.fx.height = H;
}
window.addEventListener('resize', resize);

const sparks = [];
const confetti = [];

function spawnSparks(intensity){
  const n = Math.floor(2 + 22 * Math.min(1.4, intensity));
  for (let i=0;i<n;i++){
    const ang = Math.random()*Math.PI*2;
    const sp = (120 + 580*intensity) * (0.3 + Math.random()*0.9);
    sparks.push({
      x: W/2 + (Math.random()-0.5)*50,
      y: H/2 + (Math.random()-0.5)*50,
      vx: Math.cos(ang)*sp,
      vy: Math.sin(ang)*sp,
      life: 0,
      ttl: 0.35 + Math.random()*0.6,
      r: 2 + Math.random()*6,
      hue: 180 + Math.random()*120,
    });
  }
}

function popConfetti(){
  const colors = ['#7cd4ff','#7dffb2','#ffcc66','#ff6b8b','#caa0ff','#ffffff'];
  const bursts = 180;
  for (let i=0;i<bursts;i++){
    const a = (-Math.PI/2) + (Math.random()-0.5)*1.2;
    const sp = 520 + Math.random()*980;
    confetti.push({
      x: W/2,
      y: H*0.35,
      vx: Math.cos(a)*sp,
      vy: Math.sin(a)*sp,
      g: 1400,
      rot: Math.random()*Math.PI,
      vr: (Math.random()-0.5)*18,
      w: 6 + Math.random()*10,
      h: 10 + Math.random()*18,
      life: 0,
      ttl: 2.6 + Math.random()*1.8,
      c: colors[(Math.random()*colors.length)|0],
    });
  }
}

function draw(){
  const t = performance.now()/1000;

  // bg
  bgCtx.clearRect(0,0,W,H);
  bgCtx.fillStyle = 'rgba(0,0,0,0.12)';
  bgCtx.fillRect(0,0,W,H);

  // center pulse
  const intensity = Math.min(1.8, state.energySmooth * 2.1);
  const pulse = 50 + 220*intensity;
  bgCtx.save();
  bgCtx.translate(W/2, H/2);
  for (let i=0;i<3;i++){
    bgCtx.beginPath();
    const r = pulse*(0.55+i*0.35) + 10*Math.sin(t*3+i);
    bgCtx.strokeStyle = `rgba(124,212,255,${0.22/(i+1)})`;
    bgCtx.lineWidth = (10 - i*3) * DPR;
    bgCtx.arc(0,0,r,0,Math.PI*2);
    bgCtx.stroke();
  }
  bgCtx.restore();

  // sparks while GO
  if (state.mode === 'go' && intensity > 0.06) spawnSparks(intensity);

  // fx layer
  fxCtx.clearRect(0,0,W,H);

  // sparks update
  for (let i=sparks.length-1;i>=0;i--){
    const p = sparks[i];
    p.life += 1/60;
    const a = 1 - p.life/p.ttl;
    p.vx *= 0.94;
    p.vy *= 0.94;
    p.x += p.vx*(1/60);
    p.y += p.vy*(1/60);

    fxCtx.globalAlpha = Math.max(0, a);
    fxCtx.fillStyle = `hsla(${p.hue}, 95%, 60%, ${0.95*a})`;
    fxCtx.beginPath();
    fxCtx.arc(p.x,p.y,p.r*DPR,0,Math.PI*2);
    fxCtx.fill();

    if (p.life >= p.ttl) sparks.splice(i,1);
  }

  // confetti update
  for (let i=confetti.length-1;i>=0;i--){
    const c = confetti[i];
    c.life += 1/60;
    const a = 1 - c.life/c.ttl;
    c.vy += c.g*(1/60);
    c.vx *= 0.995;
    c.vy *= 0.995;
    c.x += c.vx*(1/60);
    c.y += c.vy*(1/60);
    c.rot += c.vr*(1/60);

    fxCtx.save();
    fxCtx.translate(c.x,c.y);
    fxCtx.rotate(c.rot);
    fxCtx.globalAlpha = Math.max(0, a);
    fxCtx.fillStyle = c.c;
    fxCtx.fillRect(-c.w*0.5*DPR, -c.h*0.5*DPR, c.w*DPR, c.h*DPR);
    fxCtx.restore();

    if (c.life >= c.ttl || c.y > H + 100*DPR) confetti.splice(i,1);
  }

  // subtle shake on big text during GO
  if (state.mode === 'go'){
    const shake = Math.min(14, 120*state.energySmooth);
    ui.bigWrap.style.transform = `translate(${(Math.random()-0.5)*shake}px, ${(Math.random()-0.5)*shake}px)`;
  } else {
    ui.bigWrap.style.transform = 'translate(0,0)';
  }

  requestAnimationFrame(draw);
}

function sleep(ms){ return new Promise(r=>setTimeout(r, ms)); }
function nextFrame(){ return new Promise(r=>requestAnimationFrame(r)); }

let starting = false;
async function start(){
  if (starting) return;
  if (state.mode !== 'idle') return;
  starting = true;

  // UI transition
  ui.btnStart.classList.add('hidden');
  ui.bigWrap.classList.remove('hidden');

  resetRun();

  // Must be in user gesture: request permission + fullscreen.
  try{
    await requestMotionPermission();
    attachMotion();
  } catch (e) {
    console.error(e);
    toast('Motion permission is required. Please allow Motion & Orientation Access.');
    // Restore start button
    ui.bigWrap.classList.add('hidden');
    ui.btnStart.classList.remove('hidden');
    setMode('idle');
    starting = false;
    return;
  }

  await ensureFullscreen();

  // Countdown
  setMode('countdown');
  ui.big.classList.remove('go');
  ui.sub.textContent = 'Get ready…';

  for (let i = state.countdownFrom; i >= 1; i--){
    ui.big.textContent = String(i);
    await sleep(900);
  }

  // GO
  setMode('go');
  ui.big.textContent = 'GO';
  ui.big.classList.add('go');
  ui.sub.textContent = 'SHAKE!';

  const tStart = performance.now();
  while (performance.now() - tStart < state.goMs){
    // show live score during GO
    ui.big.textContent = formatScore(state.score);
    await nextFrame();
  }

  // DONE
  setMode('done');
  ui.big.classList.remove('go');
  const final = Math.round(state.score);
  ui.big.textContent = formatScore(final);
  ui.sub.textContent = 'Nice. Tap to play again.';

  // record highscore silently
  state.highs.push({ ts: Date.now(), score: final, peakG: state.peakG });
  state.highs = state.highs.slice(-30);
  saveStore();

  popConfetti();

  // Tap anywhere to restart
  const restart = () => {
    window.removeEventListener('pointerdown', restart);
    ui.sub.textContent = '';
    ui.big.textContent = '3';
    ui.btnStart.classList.remove('hidden');
    ui.bigWrap.classList.add('hidden');
    setMode('idle');
    starting = false;
  };
  window.addEventListener('pointerdown', restart, { once:true });
}

// Some mobile browsers are finicky about click; support multiple.
ui.btnStart.addEventListener('pointerup', start);
ui.btnStart.addEventListener('click', start);

// init
loadStore();
resize();
draw();
setMode('idle');
