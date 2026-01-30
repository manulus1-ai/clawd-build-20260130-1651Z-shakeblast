const el = (id)=>document.getElementById(id);
const ui = {
  btnStart: el('btnStart'),
  btnRequest: el('btnRequest'),
  btnFull: el('btnFull'),
  btnReset: el('btnReset'),
  score: el('score'),
  high: el('high'),
  mode: el('mode'),
  motion: el('motion'),
  samples: el('samples'),
  peak: el('peak'),
  window: el('window'),
  count: el('count'),
  hint: el('hint'),
  board: el('board'),
  toast: el('toast'),
  algo: el('algo'),
  canvas: el('c'),
};

const STORAGE_KEY = 'shakeblast_v1';

const state = {
  mode: 'idle', // idle | countdown | go | done
  haveMotion: false,
  permission: 'unknown',
  score: 0,
  peakG: 0,
  samples: 0,
  goMs: 5000,
  countdownFrom: 3,
  t0: 0,
  lastT: 0,
  // high-pass filter
  ema: 0,
  emaAlpha: 0.08,
  // smoothing for visual punch
  energy: 0,
  energySmooth: 0,
  // for leaderboard
  highs: [], // [{ts,score,peakG}]
};

function toast(msg){
  ui.toast.textContent = msg;
  ui.toast.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(()=>ui.toast.classList.remove('on'), 2400);
}

function loadStore(){
  try{
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    if (Array.isArray(d.highs)) state.highs = d.highs.slice(0,10);
  }catch{}
}
function saveStore(){
  try{ localStorage.setItem(STORAGE_KEY, JSON.stringify({ highs: state.highs })); }catch{}
}

function formatScore(n){
  return Math.round(n).toLocaleString();
}

function updateBoard(){
  const hs = state.highs.slice().sort((a,b)=>b.score-a.score).slice(0,10);
  const rows = hs.map((h,i)=>{
    const d = new Date(h.ts);
    const t = d.toLocaleString(undefined,{month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit'});
    return `${String(i+1).padStart(2,'0')}. ${formatScore(h.score)}  (peak ${h.peakG.toFixed(2)}g)  —  ${t}`;
  });
  ui.board.innerHTML = rows.length ? `<pre class="mono" style="margin:0">${rows.join('\n')}</pre>` : '<span class="small">No scores yet. Hit Start.</span>';
  ui.high.textContent = hs.length ? formatScore(hs[0].score) : '0';
}

function setMode(m){
  state.mode = m;
  ui.mode.textContent = m;
}

async function requestMotionPermission(){
  // iOS requires explicit request
  if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function'){
    try{
      const r = await DeviceMotionEvent.requestPermission();
      state.permission = r;
      if (r === 'granted'){
        toast('Motion permission granted');
        attachMotion();
      } else {
        toast('Motion permission not granted');
      }
      return;
    }catch(e){
      console.error(e);
      toast('Permission request failed');
      return;
    }
  }
  // Android/desktop: no permission flow
  attachMotion();
}

let motionAttached = false;
function attachMotion(){
  if (motionAttached) return;
  motionAttached = true;
  window.addEventListener('devicemotion', onMotion, { passive: true });
  state.haveMotion = true;
  ui.motion.textContent = 'listening';
  toast('Motion listener active');
}

function gFromAccel(ax, ay, az){
  // Prefer accelerationIncludingGravity for availability.
  // Convert magnitude (m/s^2) to g.
  const mag = Math.sqrt(ax*ax + ay*ay + az*az);
  return mag / 9.80665;
}

function energyFromG(g){
  // High-pass: remove slow drift using EMA.
  state.ema = (1 - state.emaAlpha) * state.ema + state.emaAlpha * g;
  const hp = Math.max(0, g - state.ema);
  // Nonlinear boost to reward fast shaking.
  return hp * hp;
}

function onMotion(ev){
  const accG = ev.accelerationIncludingGravity || ev.acceleration || null;
  if (!accG) return;

  const ax = Number(accG.x || 0);
  const ay = Number(accG.y || 0);
  const az = Number(accG.z || 0);
  const g = gFromAccel(ax, ay, az);

  state.samples++;
  ui.samples.textContent = String(state.samples);

  state.peakG = Math.max(state.peakG, g);
  ui.peak.textContent = state.peakG.toFixed(2);

  const t = performance.now();
  const dt = state.lastT ? Math.min(0.05, Math.max(0.001, (t - state.lastT) / 1000)) : 0.016;
  state.lastT = t;

  const e = energyFromG(g);
  // For visuals
  state.energy = e;
  state.energySmooth = state.energySmooth * 0.85 + e * 0.15;

  if (state.mode === 'go'){
    // Integrate energy over time
    state.score += e * (dt * 1000);
    ui.score.textContent = formatScore(state.score);
  }
}

function resetRun(){
  state.score = 0;
  state.peakG = 0;
  state.samples = 0;
  state.ema = 0;
  state.energy = 0;
  state.energySmooth = 0;
  state.lastT = 0;
  ui.score.textContent = '0';
  ui.peak.textContent = '0.00';
  ui.samples.textContent = '0';
}

async function startGame(){
  if (!motionAttached){
    toast('Enable motion first');
  }
  resetRun();
  setMode('countdown');
  ui.hint.textContent = 'Get ready… shake as soon as it says GO.';

  // Fullscreen attempt (works best from user gesture)
  try{ if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); }catch{}

  for (let i = state.countdownFrom; i >= 1; i--){
    ui.count.textContent = String(i);
    ui.count.classList.remove('go');
    await sleep(900);
  }

  ui.count.textContent = 'GO';
  ui.count.classList.add('go');
  ui.hint.textContent = 'SHAKE!';
  setMode('go');

  const tStart = performance.now();
  while (performance.now() - tStart < state.goMs){
    ui.window.textContent = `${((performance.now()-tStart)/1000).toFixed(1)}s / ${(state.goMs/1000).toFixed(0)}s`;
    await nextFrame();
  }

  setMode('done');
  ui.count.textContent = 'DONE';
  ui.count.classList.remove('go');
  ui.hint.textContent = 'Nice. Hit Start to try again.';
  ui.window.textContent = `${(state.goMs/1000).toFixed(0)}s / ${(state.goMs/1000).toFixed(0)}s`;

  const finalScore = Math.round(state.score);
  state.highs.push({ ts: Date.now(), score: finalScore, peakG: state.peakG });
  state.highs = state.highs.slice(-30);
  saveStore();
  updateBoard();

  toast(finalScore > 0 ? `Score: ${formatScore(finalScore)}` : 'No motion detected — try enabling motion');
}

function sleep(ms){ return new Promise(r=>setTimeout(r, ms)); }
function nextFrame(){ return new Promise(r=>requestAnimationFrame(r)); }

// --- visuals ---
const ctx = ui.canvas.getContext('2d');
let w=0,h=0;
function resize(){
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = ui.canvas.getBoundingClientRect();
  w = Math.max(1, Math.floor(rect.width * dpr));
  h = Math.max(1, Math.floor(rect.height * dpr));
  ui.canvas.width = w; ui.canvas.height = h;
}
window.addEventListener('resize', resize);

const particles = [];
function spawn(n, intensity){
  for (let i=0;i<n;i++){
    const ang = Math.random()*Math.PI*2;
    const sp = (0.6 + Math.random()*1.8) * (20 + 180*intensity);
    particles.push({
      x: w/2 + (Math.random()-0.5)*40,
      y: h/2 + (Math.random()-0.5)*40,
      vx: Math.cos(ang)*sp,
      vy: Math.sin(ang)*sp,
      life: 0,
      ttl: 0.5 + Math.random()*0.8,
      r: 2 + Math.random()*6,
      hue: 190 + Math.random()*90,
    });
  }
}

function draw(){
  const t = performance.now()/1000;
  const intensity = Math.min(1.6, state.energySmooth * 2.2);

  // background
  ctx.clearRect(0,0,w,h);
  const g = ctx.createRadialGradient(w*0.5, h*0.55, 10, w*0.5, h*0.55, Math.max(w,h)*0.7);
  g.addColorStop(0, `rgba(124,212,255,${0.10+0.10*intensity})`);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(0,0,w,h);
  ctx.fillStyle = g;
  ctx.fillRect(0,0,w,h);

  // center pulse
  const pulse = 40 + 170*intensity;
  ctx.save();
  ctx.translate(w/2, h/2);
  ctx.globalAlpha = 0.9;
  for (let i=0;i<3;i++){
    ctx.beginPath();
    const r = pulse*(0.55+i*0.35) + 12*Math.sin(t*3+i);
    ctx.strokeStyle = `rgba(125,255,178,${0.25/(i+1)})`;
    ctx.lineWidth = 8 - i*2;
    ctx.arc(0,0,r,0,Math.PI*2);
    ctx.stroke();
  }
  ctx.restore();

  // particles
  if (state.mode === 'go'){
    if (intensity > 0.08) spawn(Math.floor(2 + 16*intensity), intensity);
  }

  for (let i=particles.length-1;i>=0;i--){
    const p = particles[i];
    p.life += 1/60;
    const a = 1 - p.life/p.ttl;
    p.vx *= 0.96;
    p.vy *= 0.96;
    p.x += p.vx*(1/60);
    p.y += p.vy*(1/60);

    ctx.globalAlpha = Math.max(0, a);
    ctx.fillStyle = `hsla(${p.hue}, 90%, 60%, ${0.9*a})`;
    ctx.beginPath();
    ctx.arc(p.x,p.y,p.r*(0.7+0.8*(1-a)),0,Math.PI*2);
    ctx.fill();

    if (p.life >= p.ttl) particles.splice(i,1);
  }

  // footer hint
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = 'rgba(255,255,255,.10)';
  ctx.fillRect(14, h-46, Math.min(w-28, 420), 32);
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(238,242,255,.85)';
  ctx.font = `${Math.floor(Math.min(w,h)*0.02)+10}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillText(state.mode === 'go' ? 'SHAKE HARD → more particles → higher score' : 'Tap Start. Enable motion on iOS.', 24, h-24);

  requestAnimationFrame(draw);
}

function updateAlgoText(){
  ui.algo.textContent = `energy(t) = max(0, |a_g| - EMA(|a_g|))^2;\nscore = ∫ energy(t) dt over GO window (ms).\n|a_g| uses accelerationIncludingGravity magnitude / 9.80665.`;
}

ui.btnRequest.addEventListener('click', requestMotionPermission);
ui.btnStart.addEventListener('click', startGame);
ui.btnFull.addEventListener('click', async () => {
  try{ if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); else await document.exitFullscreen(); }
  catch{ toast('Fullscreen not available'); }
});
ui.btnReset.addEventListener('click', () => {
  if (!confirm('Reset highscore list on this device?')) return;
  state.highs = [];
  saveStore();
  updateBoard();
  toast('Highscores reset');
});

// init
loadStore();
updateBoard();
updateAlgoText();
resize();
draw();

// auto attach on non-iOS (where permission not required)
if (!(typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function')){
  // attach immediately; user may still need to allow sensor access in browser settings.
  attachMotion();
}
