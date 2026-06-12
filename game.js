// ── Error log ──────────────────────────────────────────────────────────────────
const errorLog = document.getElementById('error-log');
function logError(msg) {
  errorLog.style.display = 'block';
  errorLog.textContent += msg + '\n';
}
window.addEventListener('error', e => logError('ERR: ' + e.message + ' (' + e.lineno + ')'));
window.addEventListener('unhandledrejection', e => logError('REJ: ' + e.reason));

// ── Canvas ─────────────────────────────────────────────────────────────────────
const canvas = document.getElementById('c');
const ctx    = canvas.getContext('2d');

const CW = 360, CH = 600;
canvas.width  = CW;
canvas.height = CH;

function resizeCanvas() {
  const maxW = window.innerWidth  - 16;
  const maxH = window.innerHeight - 110;
  const scale = Math.min(maxW / CW, maxH / CH);
  canvas.style.width  = Math.round(CW * scale) + 'px';
  canvas.style.height = Math.round(CH * scale) + 'px';
}
window.addEventListener('resize', resizeCanvas);

// ── Constants ──────────────────────────────────────────────────────────────────
const PADDLE_Y     = CH - 28;
const PADDLE_H     = 10;
const PADDLE_BASE  = 64;
const BALL_R       = 6;
const WALL_W       = 6;
const BRICK_COLS   = 10;
const BRICK_ROWS   = 8;
const PLAY_W       = CW - WALL_W * 2;        // 348
const BRICK_W      = PLAY_W / BRICK_COLS;    // 34.8 → bricks stay inside walls
const BRICK_H      = 16;
const BRICK_TOP    = WALL_W + 42;
const BALL_BASE_SPD = 4.2;
const EXTRA_LIFE_THRESHOLD = 5000;
const LASER_INTERVAL = 400; // ms between shots

// ── Brick tier colors ──────────────────────────────────────────────────────────
// Each tier has a primary fill, a highlight, and a shadow
const TIER_COLORS = [
  null, // index 0 unused
  { fill: '#1a6bbf', hi: '#4da6ff', sh: '#0a3060' }, // 1 hit  - blue
  { fill: '#2e8b57', hi: '#5cdb8f', sh: '#0e3d20' }, // 2 hits - green
  { fill: '#9b5900', hi: '#ffaa33', sh: '#4a2800' }, // 3 hits - orange
  { fill: '#7b1fa2', hi: '#d05ce3', sh: '#3a0050' }, // 4 hits - purple
  { fill: '#b71c1c', hi: '#ff5252', sh: '#5a0000' }, // 5 hits - red
];

// ── Power-up definitions ───────────────────────────────────────────────────────
const PU_TYPES = [
  // Good permanent
  { id: 'multiball',  label: 'MB', color: '#00FF88', bad: false, timed: false },
  { id: 'wide',       label: 'WP', color: '#00FFCC', bad: false, timed: false },
  { id: 'trail',      label: 'TR', color: '#88FFFF', bad: false, timed: false },
  // Good timed
  { id: 'laser',      label: 'LZ', color: '#FFD700', bad: false, timed: true,  dur: 8000  },
  { id: 'slow',       label: 'SL', color: '#AAFFAA', bad: false, timed: true,  dur: 7000  },
  { id: 'magnet',     label: 'MG', color: '#FF88FF', bad: false, timed: true,  dur: 6000  },
  { id: 'shield',     label: 'SH', color: '#4488FF', bad: false, timed: false },
  { id: 'explosive',  label: 'EX', color: '#FF8800', bad: false, timed: true,  dur: 6000  },
  // Bad
  { id: 'shrink',     label: 'SK', color: '#FF4444', bad: true,  timed: false },
  { id: 'fast',       label: 'FT', color: '#FF2222', bad: true,  timed: false },
  { id: 'reverse',    label: 'RV', color: '#FF0088', bad: true,  timed: true,  dur: 5000  },
];
const PU_MAP = {};
PU_TYPES.forEach(p => PU_MAP[p.id] = p);

// Good drop pool (weighted — bad ones also drop)
const PU_GOOD_POOL = ['multiball','multiball','wide','trail','laser','laser','slow','magnet','shield','explosive'];
const PU_BAD_POOL  = ['shrink','fast','reverse'];

// ── Game state ─────────────────────────────────────────────────────────────────
let gameState = 'highscore';
let score     = 0;
let lives     = 3;
let level     = 1;
let combo     = 0;            // bricks hit since last paddle touch

let paddle    = { x: CW/2 - PADDLE_BASE/2, w: PADDLE_BASE };
let balls     = [];
let bricks    = [];
let powerups  = []; // falling icons
let particles = [];
let lasers    = [];
let activeEffects = {}; // id -> { endTime }
let shieldActive  = false;
let trailActive   = false;
let lastLaserTime = 0;
let magnetBall    = null; // ball stuck to paddle

let keys = { left: false, right: false };
let reverseControls = false;

// ── Leaderboard ────────────────────────────────────────────────────────────────
let leaderboard = JSON.parse(localStorage.getItem('prismbreak-leaderboard') || '[]');
const NAME_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ ';
let nameChars = ['A','A','A'], nameCursor = 0;
let lastScore = 0;

function saveLeaderboard() { localStorage.setItem('prismbreak-leaderboard', JSON.stringify(leaderboard)); }
function qualifiesForLeaderboard(s) {
  return s > 0 && (leaderboard.length < 10 || s > leaderboard[leaderboard.length - 1].score);
}
function addToLeaderboard(name, s) {
  leaderboard.push({ name, score: s });
  leaderboard.sort((a,b) => b.score - a.score);
  if (leaderboard.length > 10) leaderboard.length = 10;
  saveLeaderboard();
}
function cycleNameChar(dir) {
  const i = NAME_CHARS.indexOf(nameChars[nameCursor]);
  nameChars[nameCursor] = NAME_CHARS[(i + dir + NAME_CHARS.length) % NAME_CHARS.length];
}
function advanceNameCursor(dir) {
  if (dir > 0 && nameCursor === 2) { confirmName(); return; }
  nameCursor = Math.max(0, Math.min(2, nameCursor + dir));
}
function confirmName() {
  const name = nameChars.join('').trimEnd() || '???';
  localStorage.setItem('prismbreak-last-name', name);
  addToLeaderboard(name, lastScore);
  gameState = 'highscore';
}

// ── HUD refs ───────────────────────────────────────────────────────────────────
const scoreVal  = document.getElementById('score-val');
const livesVal  = document.getElementById('lives-val');
const messagEl  = document.getElementById('message');

function setMessage(txt) { messagEl.textContent = txt; }
function updateHUD() {
  scoreVal.textContent = score;
  livesVal.textContent = lives;
}

// ── Controls ───────────────────────────────────────────────────────────────────
const isMobile   = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
let controlMode  = isMobile ? 'swipe' : 'keys';

const modeBtn         = document.getElementById('mode-btn');
const helpBtn         = document.getElementById('help-btn');
const helpOverlay     = document.getElementById('help-overlay');
const helpModeHintBtn = document.getElementById('mode-hint-btn');

let swipeStart = null;
let swipeDeltaX = 0;

document.addEventListener('touchstart', e => {
  if (helpOverlay.contains(e.target)) return;
  if (e.target.closest('button')) return;
  e.preventDefault();
  swipeStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  swipeDeltaX = 0;
}, { passive: false });

document.addEventListener('touchmove', e => {
  if (helpOverlay.contains(e.target)) return;
  if (e.target.closest('button')) return;
  e.preventDefault();
  if (!swipeStart || controlMode !== 'swipe') return;
  swipeDeltaX = e.touches[0].clientX - swipeStart.x;
  swipeStart.x = e.touches[0].clientX;
}, { passive: false });

document.addEventListener('touchend', e => {
  if (helpOverlay.contains(e.target)) return;
  if (e.target.closest('button')) return;
  e.preventDefault();
  if (helpOpen) return;
  if (!swipeStart) return;
  const dx = e.changedTouches[0].clientX - swipeStart.x;
  const dy = e.changedTouches[0].clientY - swipeStart.y;
  swipeStart   = null;
  swipeDeltaX  = 0;

  if (gameState === 'nameentry') {
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) { advanceNameCursor(1); }
    else if (Math.abs(dy) > Math.abs(dx)) { cycleNameChar(dy > 0 ? 1 : -1); }
    else { advanceNameCursor(dx > 0 ? 1 : -1); }
    return;
  }
  if (Math.abs(dx) < 10 && Math.abs(dy) < 10) { handleStart(); return; }
}, { passive: false });

document.addEventListener('keydown', e => {
  if (helpOpen) {
    if (e.code === 'Escape') { closeHelp(); e.preventDefault(); }
    return;
  }
  if (e.code === 'Space') { e.preventDefault(); handleStart(); return; }
  if (gameState === 'nameentry') {
    e.preventDefault();
    if (e.code === 'ArrowUp'    || e.code === 'KeyW') cycleNameChar(-1);
    if (e.code === 'ArrowDown'  || e.code === 'KeyS') cycleNameChar(1);
    if (e.code === 'ArrowLeft'  || e.code === 'KeyA') advanceNameCursor(-1);
    if (e.code === 'ArrowRight' || e.code === 'KeyD') advanceNameCursor(1);
    if (e.code === 'Enter') confirmName();
    return;
  }
  if (controlMode !== 'keys') return;
  if (e.code === 'ArrowLeft'  || e.code === 'KeyA') keys.left  = true;
  if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.right = true;
  // Release magnet ball on any key while magnet active
  if (magnetBall && (e.code === 'Space' || e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'KeyA' || e.code === 'KeyD')) {
    releaseMagnetBall();
  }
});
document.addEventListener('keyup', e => {
  if (e.code === 'ArrowLeft'  || e.code === 'KeyA') keys.left  = false;
  if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.right = false;
});

// Tilt
let tiltPermissionGranted = false;
let tiltEventReceived = false, tiltCheckTimer = null;
const tiltIndicator = document.getElementById('tilt-indicator');

async function requestTiltPermission() {
  if (typeof DeviceOrientationEvent === 'undefined') return false;
  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    try { return (await DeviceOrientationEvent.requestPermission()) === 'granted'; }
    catch { return false; }
  }
  return true;
}

let tiltGamma = 0;
function handleOrientation(e) {
  if (controlMode !== 'tilt') return;
  tiltEventReceived = true;
  tiltGamma = e.gamma ?? 0;
  const beta = e.beta ?? 0;
  tiltIndicator.textContent = `b${beta.toFixed(0)} g${tiltGamma.toFixed(0)}`;
}
window.addEventListener('deviceorientation', handleOrientation);
window.addEventListener('deviceorientationabsolute', handleOrientation);

const MODES = ['keys','swipe','tilt'];
const MODE_LABELS = { keys: '⌨ KEYS', swipe: '👆 SWIPE', tilt: '📱 TILT' };
modeBtn.textContent = MODE_LABELS[controlMode];

modeBtn.addEventListener('click', async () => {
  const next = MODES[(MODES.indexOf(controlMode) + 1) % MODES.length];
  if (next === 'tilt' && !tiltPermissionGranted) {
    tiltPermissionGranted = await requestTiltPermission();
    if (!tiltPermissionGranted) { setMessage('TILT NOT AVAILABLE'); return; }
  }
  controlMode = next;
  modeBtn.textContent = MODE_LABELS[controlMode];
  modeBtn.classList.toggle('tilt-active', controlMode === 'tilt');
  tiltIndicator.textContent = controlMode === 'tilt' ? 'TILT ACTIVE' : '';
  clearTimeout(tiltCheckTimer);
  if (controlMode === 'tilt') {
    tiltEventReceived = false;
    tiltCheckTimer = setTimeout(() => {
      if (controlMode === 'tilt' && !tiltEventReceived)
        tiltIndicator.textContent = 'TILT BLOCKED - CHECK BROWSER SETTINGS';
    }, 2000);
  }
});

// Help
let helpOpen = false;
function openHelp()  {
  helpOpen = true;
  helpModeHintBtn.textContent = modeBtn.textContent;
  modeBtn.classList.add('help-highlight');
  helpOverlay.classList.add('open');
}
function closeHelp() {
  helpOpen = false;
  modeBtn.classList.remove('help-highlight');
  helpOverlay.classList.remove('open');
}
helpBtn.addEventListener('click', openHelp);
document.getElementById('help-close').addEventListener('click', closeHelp);
helpOverlay.addEventListener('click', e => { if (e.target === helpOverlay) closeHelp(); });

// ── Game helpers ───────────────────────────────────────────────────────────────
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function rand(lo, hi) { return lo + Math.random() * (hi - lo); }
function randInt(lo, hi) { return Math.floor(rand(lo, hi + 1)); }
function pick(arr) { return arr[randInt(0, arr.length - 1)]; }

function spawnBall(x, y, vx, vy) {
  balls.push({ x, y, vx, vy, trail: [] });
}

function makeBallVelocity(angle) {
  const spd = BALL_BASE_SPD * (1 + (level - 1) * 0.05);
  return { vx: Math.sin(angle) * spd, vy: -Math.cos(angle) * spd };
}

function resetBall() {
  magnetBall = null;
  const cx = paddle.x + paddle.w / 2;
  balls = [{ x: cx, y: PADDLE_Y - BALL_R - 2, vx: rand(-1.5, 1.5), vy: -(BALL_BASE_SPD * (1 + (level-1)*0.05)), trail: [] }];
  combo = 0;
}

function generateLevel() {
  bricks = [];
  const maxTier = Math.min(level + 1, 5);

  // Weighted random layout pattern
  const patternRoll = Math.random();
  let pattern;
  if (patternRoll < 0.25)      pattern = 'full';
  else if (patternRoll < 0.45) pattern = 'checkerboard';
  else if (patternRoll < 0.6)  pattern = 'diamond';
  else if (patternRoll < 0.75) pattern = 'arch';
  else if (patternRoll < 0.88) pattern = 'fortress';
  else                         pattern = 'sparse';

  for (let row = 0; row < BRICK_ROWS; row++) {
    for (let col = 0; col < BRICK_COLS; col++) {
      if (!shouldPlaceBrick(pattern, row, col)) continue;

      // Higher rows can have tougher bricks
      const tierBias = Math.floor(row / BRICK_ROWS * maxTier);
      const tier = clamp(tierBias + randInt(0, 1), 1, maxTier);

      bricks.push({
        col, row,
        x: WALL_W + col * BRICK_W,
        y: BRICK_TOP + row * BRICK_H,
        tier,
        hp: tier,
        pw: null, // power-up to drop, set on spawn
      });
    }
  }

  // Assign power-up drops (~1 per 8 bricks, mix good/bad)
  const dropCount = Math.max(3, Math.floor(bricks.length / 8));
  const shuffled  = [...bricks].sort(() => Math.random() - 0.5);
  for (let i = 0; i < dropCount && i < shuffled.length; i++) {
    const isBad = Math.random() < 0.3;
    shuffled[i].pw = isBad ? pick(PU_BAD_POOL) : pick(PU_GOOD_POOL);
  }
}

function shouldPlaceBrick(pattern, row, col) {
  const mid  = Math.floor(BRICK_COLS / 2);
  const rMid = Math.floor(BRICK_ROWS / 2);
  switch (pattern) {
    case 'full':         return true;
    case 'checkerboard': return (row + col) % 2 === 0;
    case 'diamond': {
      const dr = Math.abs(row - rMid), dc = Math.abs(col - mid);
      return dr + dc <= rMid + 1;
    }
    case 'arch':
      return row < 4 || Math.abs(col - mid) <= 1;
    case 'fortress':
      return row === 0 || row === BRICK_ROWS-1 || col === 0 || col === BRICK_COLS-1 || (row >= 2 && row <= 5 && col >= 2 && col <= BRICK_COLS-3 && (row + col) % 2 === 0);
    case 'sparse':
      return Math.random() < 0.55;
    default: return true;
  }
}

// ── Active effect helpers ──────────────────────────────────────────────────────
function effectActive(id) {
  if (!activeEffects[id]) return false;
  return Date.now() < activeEffects[id].endTime;
}
function activateEffect(id, dur) {
  activeEffects[id] = { endTime: Date.now() + dur };
}

function currentBallSpeed() {
  let spd = BALL_BASE_SPD * (1 + (level - 1) * 0.05);
  if (effectActive('slow')) spd *= 0.55;
  if (effectActive('fast')) spd *= 1.7;
  return spd;
}

function normalizeBallSpeed(ball) {
  const target = currentBallSpeed();
  const mag    = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
  if (mag < 0.01) { ball.vx = 0; ball.vy = -target; return; }
  ball.vx = (ball.vx / mag) * target;
  ball.vy = (ball.vy / mag) * target;
}

function getCurrentPaddleW() {
  let w = paddle.w;
  return w;
}

// ── Collect power-up ──────────────────────────────────────────────────────────
function collectPowerup(type) {
  addScore(50);
  spawnCollectParticles(paddle.x + paddle.w/2, PADDLE_Y, PU_MAP[type].color, 10);

  switch (type) {
    case 'multiball': {
      const existing = balls.filter(b => b !== magnetBall);
      const src = existing[0] || { x: CW/2, y: CH/2, vx: 1, vy: -1 };
      const spd = currentBallSpeed();
      const angle = Math.atan2(src.vx, -src.vy);
      spawnBall(src.x, src.y, Math.sin(angle + 0.4) * spd, -Math.cos(angle + 0.4) * spd);
      if (balls.length < 4) spawnBall(src.x, src.y, Math.sin(angle - 0.4) * spd, -Math.cos(angle - 0.4) * spd);
      break;
    }
    case 'wide':
      paddle.w = Math.min(paddle.w + 20, PADDLE_BASE * 2.2);
      break;
    case 'trail':
      trailActive = true;
      break;
    case 'laser':
      activateEffect('laser', PU_MAP['laser'].dur);
      break;
    case 'slow':
      activateEffect('slow', PU_MAP['slow'].dur);
      balls.forEach(normalizeBallSpeed);
      break;
    case 'magnet':
      activateEffect('magnet', PU_MAP['magnet'].dur);
      break;
    case 'shield':
      shieldActive = true;
      break;
    case 'explosive':
      activateEffect('explosive', PU_MAP['explosive'].dur);
      break;
    case 'shrink':
      paddle.w = Math.max(paddle.w - 20, PADDLE_BASE * 0.45);
      break;
    case 'fast':
      activateEffect('fast', 7000);
      balls.forEach(normalizeBallSpeed);
      break;
    case 'reverse':
      activateEffect('reverse', PU_MAP['reverse'].dur);
      break;
  }
}

function releaseMagnetBall() {
  if (!magnetBall) return;
  const spd = currentBallSpeed();
  // Launch at slight angle toward center
  const cx = paddle.x + paddle.w/2;
  const offsetNorm = (magnetBall.x - cx) / (paddle.w / 2);
  const angle = offsetNorm * 0.8;
  magnetBall.vx = Math.sin(angle) * spd;
  magnetBall.vy = -Math.cos(Math.abs(angle)) * spd;
  magnetBall = null;
}

// ── Scoring ────────────────────────────────────────────────────────────────────
function addScore(pts) {
  const prev = score;
  score += pts;
  // Extra life every EXTRA_LIFE_THRESHOLD points
  const milestones = Math.floor(score / EXTRA_LIFE_THRESHOLD);
  const prevMilestones = Math.floor(prev / EXTRA_LIFE_THRESHOLD);
  if (milestones > prevMilestones) {
    lives++;
    setMessage('EXTRA LIFE!');
    setTimeout(() => { if (gameState === 'playing') setMessage(''); }, 1500);
  }
  updateHUD();
}

// ── Particle system ────────────────────────────────────────────────────────────
function spawnBrickParticles(bx, by, color) {
  for (let i = 0; i < 8; i++) {
    const angle = rand(0, Math.PI * 2);
    const spd   = rand(1, 4);
    particles.push({
      x: bx + BRICK_W/2, y: by + BRICK_H/2,
      vx: Math.cos(angle) * spd, vy: Math.sin(angle) * spd,
      life: 1, decay: rand(0.03, 0.07),
      color, r: rand(2, 5)
    });
  }
}

function spawnCollectParticles(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const angle = rand(0, Math.PI * 2);
    const spd   = rand(0.5, 3);
    particles.push({ x, y, vx: Math.cos(angle)*spd, vy: Math.sin(angle)*spd, life: 1, decay: rand(0.04, 0.08), color, r: 3 });
  }
}

function spawnScorePopup(x, y, pts, color) {
  particles.push({ x, y, vx: 0, vy: -0.7, life: 1, decay: 0.025, color: color || '#fff', r: 0, text: '+' + pts });
}

// ── Brick hit ──────────────────────────────────────────────────────────────────
function hitBrick(brick, ball) {
  combo++;
  const hitPts = 1 * combo;
  addScore(hitPts);
  spawnScorePopup(brick.x + BRICK_W/2, brick.y, hitPts, combo > 1 ? '#FFD700' : '#fff');

  if (effectActive('explosive')) {
    explodeAround(brick);
  }

  brick.hp--;
  if (brick.hp <= 0) {
    const breakPts = 10 * brick.tier;
    addScore(breakPts);
    spawnScorePopup(brick.x + BRICK_W/2, brick.y - 10, breakPts, TIER_COLORS[brick.tier]?.hi || '#fff');
    spawnBrickParticles(brick.x, brick.y, TIER_COLORS[brick.tier]?.hi || '#fff');
    // Drop power-up
    if (brick.pw) {
      const def = PU_MAP[brick.pw];
      powerups.push({
        x: brick.x + BRICK_W/2 - 12,
        y: brick.y,
        vy: 1.8,
        type: brick.pw,
        color: def.color,
        label: def.label,
        bad: def.bad,
      });
    }
    bricks = bricks.filter(b => b !== brick);
    if (bricks.length === 0) triggerLevelClear();
  } else {
    spawnBrickParticles(brick.x, brick.y, TIER_COLORS[brick.tier]?.hi || '#888');
  }
}

function explodeAround(centerBrick) {
  const cr = centerBrick.row, cc = centerBrick.col;
  bricks
    .filter(b => Math.abs(b.row - cr) <= 1 && Math.abs(b.col - cc) <= 1 && b !== centerBrick)
    .forEach(b => {
      b.hp--;
      spawnBrickParticles(b.x, b.y, '#FF8800');
      if (b.hp <= 0) {
        addScore(10 * b.tier);
        bricks = bricks.filter(x => x !== b);
        if (bricks.length === 0) triggerLevelClear();
      }
    });
}

// ── Level clear / start ────────────────────────────────────────────────────────
function triggerLevelClear() {
  gameState = 'levelclear';
  setMessage('LEVEL ' + level + ' CLEAR!  SPACE TO CONTINUE');
}

function startLevel() {
  generateLevel();
  resetBall();
  powerups  = [];
  lasers    = [];
  particles = [];
  activeEffects = {};
  shieldActive  = false;
  // Reset bad effects but keep permanent good ones
  reverseControls = false;
  gameState = 'playing';
  setMessage('');
}

function startGame() {
  score    = 0;
  lives    = 3;
  level    = 1;
  paddle.w = PADDLE_BASE;
  paddle.x = CW/2 - PADDLE_BASE/2;
  trailActive     = false;
  nameChars = [
    localStorage.getItem('prismbreak-last-name')?.[0] || 'A',
    localStorage.getItem('prismbreak-last-name')?.[1] || 'A',
    localStorage.getItem('prismbreak-last-name')?.[2] || 'A',
  ];
  nameCursor = 0;
  updateHUD();
  startLevel();
}

function handleStart() {
  if (gameState === 'dying') {
    gameState = 'playing';
    setMessage('');
    return;
  }
  if (gameState === 'highscore') { startGame(); return; }
  if (gameState === 'levelclear') { level++; startLevel(); return; }
  if (gameState === 'gameover') {
    if (qualifiesForLeaderboard(lastScore)) {
      gameState = 'nameentry';
      setMessage('');
    } else {
      gameState = 'highscore';
    }
    return;
  }
  if (gameState === 'playing' && magnetBall) { releaseMagnetBall(); return; }
}

// ── Update ─────────────────────────────────────────────────────────────────────
function update(dt) {
  updatePaddle(dt);
  updateBalls(dt);
  updatePowerupDrops(dt);
  updateLasers(dt);
  updateParticles();
  updateEffects();
}

function updatePaddle(dt) {
  const spd = 5.5;
  const pw  = paddle.w;
  let dx = 0;

  if (controlMode === 'keys') {
    const l = keys.left, r = keys.right;
    if (effectActive('reverse')) {
      if (l) dx += spd; if (r) dx -= spd;
    } else {
      if (l) dx -= spd; if (r) dx += spd;
    }
  } else if (controlMode === 'swipe' && swipeDeltaX !== 0) {
    // Map CSS pixels to canvas pixels
    const scaleX = CW / canvas.getBoundingClientRect().width;
    dx = swipeDeltaX * scaleX * (effectActive('reverse') ? -1 : 1);
    swipeDeltaX = 0;
  } else if (controlMode === 'tilt') {
    const TILT_SENS = 0.22;
    dx = tiltGamma * TILT_SENS * (effectActive('reverse') ? -1 : 1);
  }

  paddle.x = clamp(paddle.x + dx, WALL_W, CW - WALL_W - pw);

  // Keep magnet ball with paddle
  if (magnetBall) {
    magnetBall.x = clamp(magnetBall.x + dx, BALL_R, CW - BALL_R);
  }

  // Fire lasers
  if (effectActive('laser') && gameState === 'playing') {
    const now = Date.now();
    if (now - lastLaserTime > LASER_INTERVAL) {
      lastLaserTime = now;
      const cx = paddle.x + pw/2;
      lasers.push({ x: cx - 8, y: PADDLE_Y - 2, vy: -9 });
      lasers.push({ x: cx + 4, y: PADDLE_Y - 2, vy: -9 });
    }
  }
}

function updateBalls(dt) {
  // Process each ball
  for (let bi = balls.length - 1; bi >= 0; bi--) {
    const ball = balls[bi];
    if (ball === magnetBall) continue;

    normalizeBallSpeed(ball);

    // Trail
    if (trailActive) {
      ball.trail.push({ x: ball.x, y: ball.y });
      if (ball.trail.length > 8) ball.trail.shift();
    } else {
      ball.trail = [];
    }

    ball.x += ball.vx;
    ball.y += ball.vy;

    // Wall collisions
    if (ball.x - BALL_R < WALL_W) { ball.x = WALL_W + BALL_R; ball.vx = Math.abs(ball.vx); }
    if (ball.x + BALL_R > CW - WALL_W) { ball.x = CW - WALL_W - BALL_R; ball.vx = -Math.abs(ball.vx); }
    if (ball.y - BALL_R < WALL_W) { ball.y = WALL_W + BALL_R; ball.vy = Math.abs(ball.vy); }

    // Paddle collision
    if (
      ball.vy > 0 &&
      ball.y + BALL_R >= PADDLE_Y &&
      ball.y - BALL_R <= PADDLE_Y + PADDLE_H &&
      ball.x >= paddle.x - BALL_R &&
      ball.x <= paddle.x + paddle.w + BALL_R
    ) {
      combo = 0; // reset combo on paddle touch
      const cx    = paddle.x + paddle.w / 2;
      const rel   = (ball.x - cx) / (paddle.w / 2);
      const angle = rel * (Math.PI / 3); // max 60 degrees
      const spd   = currentBallSpeed();
      ball.vx = Math.sin(angle) * spd;
      ball.vy = -Math.abs(Math.cos(angle) * spd);
      ball.y  = PADDLE_Y - BALL_R;

      // Magnet catches
      if (effectActive('magnet') && !magnetBall) {
        ball.vx = 0; ball.vy = 0;
        magnetBall = ball;
        setTimeout(() => { if (magnetBall === ball) releaseMagnetBall(); }, 2000);
      }
    }

    // Brick collisions
    for (const brick of [...bricks]) {
      const bx = brick.x, by = brick.y;
      const bx2 = bx + BRICK_W, by2 = by + BRICK_H;

      const closestX = clamp(ball.x, bx + 1, bx2 - 1);
      const closestY = clamp(ball.y, by + 1, by2 - 1);
      const dx = ball.x - closestX;
      const dy = ball.y - closestY;

      if (dx * dx + dy * dy < BALL_R * BALL_R) {
        hitBrick(brick, ball);
        // Reflect
        const overlapX = BALL_R - Math.abs(dx);
        const overlapY = BALL_R - Math.abs(dy);
        if (overlapX < overlapY) {
          ball.vx = dx > 0 ? Math.abs(ball.vx) : -Math.abs(ball.vx);
        } else {
          ball.vy = dy > 0 ? Math.abs(ball.vy) : -Math.abs(ball.vy);
        }
        break; // one brick per frame per ball
      }
    }

    // Ball lost
    if (ball.y - BALL_R > CH) {
      if (shieldActive) {
        shieldActive = false;
        ball.vy = -Math.abs(ball.vy);
        ball.y  = CH - BALL_R - 2;
      } else {
        balls.splice(bi, 1);
        if (ball === magnetBall) magnetBall = null;
      }
    }
  }

  // All balls lost
  if (balls.length === 0 && gameState === 'playing') {
    lives--;
    updateHUD();
    if (lives <= 0) {
      gameState = 'gameover';
      lastScore = score;
      setMessage('GAME OVER  SPACE TO CONTINUE');
    } else {
      resetBall();
      setMessage('BALL LOST — SPACE TO LAUNCH');
      gameState = 'dying';
    }
  }

}

function updatePowerupDrops(dt) {
  for (let i = powerups.length - 1; i >= 0; i--) {
    const p = powerups[i];
    p.y += p.vy;

    // Check paddle collect
    if (
      p.y + 12 >= PADDLE_Y &&
      p.y <= PADDLE_Y + PADDLE_H + 4 &&
      p.x + 24 >= paddle.x &&
      p.x <= paddle.x + paddle.w
    ) {
      collectPowerup(p.type);
      powerups.splice(i, 1);
      continue;
    }

    if (p.y > CH + 20) powerups.splice(i, 1);
  }
}

function updateLasers(dt) {
  for (let i = lasers.length - 1; i >= 0; i--) {
    const l = lasers[i];
    l.y += l.vy;
    if (l.y < -10) { lasers.splice(i, 1); continue; }

    let hit = false;
    for (const brick of [...bricks]) {
      if (l.x >= brick.x && l.x <= brick.x + BRICK_W && l.y >= brick.y && l.y <= brick.y + BRICK_H) {
        hitBrick(brick, null);
        lasers.splice(i, 1);
        hit = true;
        break;
      }
    }
  }
}

function updateParticles() {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx; p.y += p.vy;
    p.life -= p.decay;
    if (p.life <= 0) particles.splice(i, 1);
  }
}

function updateEffects() {
  const now = Date.now();
  reverseControls = effectActive('reverse');
  // Expire timed effects
  for (const id of Object.keys(activeEffects)) {
    if (now >= activeEffects[id].endTime) delete activeEffects[id];
  }
}


// ── Render ─────────────────────────────────────────────────────────────────────
function render() {
  ctx.fillStyle = '#0a0a0f';
  ctx.fillRect(0, 0, CW, CH);

  if (gameState === 'highscore' || gameState === 'nameentry') {
    renderHighscore();
    return;
  }

  renderWalls();
  renderBricks();
  renderPowerupDrops();
  renderBalls();
  renderLasers();
  renderPaddle();
  renderShield();
  renderParticles();
  renderHUDCanvas();
  renderEffectTimers();

  if (gameState === 'levelclear') renderLevelClearOverlay();
  if (gameState === 'gameover')   renderGameOverOverlay();
}

function renderWalls() {
  const W = WALL_W;
  const segH = 18, gap = 4;

  // Solid base
  ctx.fillStyle = '#0d1a2a';
  ctx.fillRect(0, 0, W, CH);
  ctx.fillRect(CW - W, 0, W, CH);
  ctx.fillRect(0, 0, CW, W);

  // Segmented cyan glow strips
  const innerEdgeL = W - 1;
  const innerEdgeR = CW - W;
  const innerEdgeT = W - 1;

  ctx.strokeStyle = '#00FFFF';
  ctx.lineWidth   = 1;

  // Left wall segments
  for (let y = gap; y < CH; y += segH + gap) {
    const h = Math.min(segH, CH - y);
    ctx.strokeRect(1, y, W - 2, h);
    ctx.fillStyle = 'rgba(0,255,255,0.08)';
    ctx.fillRect(1, y, W - 2, h);
  }

  // Right wall segments
  for (let y = gap; y < CH; y += segH + gap) {
    const h = Math.min(segH, CH - y);
    ctx.strokeRect(CW - W + 1, y, W - 2, h);
    ctx.fillStyle = 'rgba(0,255,255,0.08)';
    ctx.fillRect(CW - W + 1, y, W - 2, h);
  }

  // Top wall segments
  for (let x = gap; x < CW; x += segH + gap) {
    const w = Math.min(segH, CW - x);
    ctx.strokeRect(x, 1, w, W - 2);
    ctx.fillStyle = 'rgba(0,255,255,0.08)';
    ctx.fillRect(x, 1, w, W - 2);
  }

  // Bright inner edge lines
  ctx.fillStyle = '#00FFFF';
  ctx.fillRect(innerEdgeL, 0, 1, CH);
  ctx.fillRect(innerEdgeR, 0, 1, CH);
  ctx.fillRect(0, innerEdgeT, CW, 1);

  // Corner accents
  ctx.fillStyle = '#00FFFF';
  ctx.fillRect(0, 0, W, W);
  ctx.fillRect(CW - W, 0, W, W);
  ctx.fillStyle = '#0a0a0f';
  ctx.fillRect(1, 1, W - 2, W - 2);
  ctx.fillRect(CW - W + 1, 1, W - 2, W - 2);
}

function renderBricks() {
  for (const b of bricks) {
    const tc = TIER_COLORS[b.tier] || TIER_COLORS[1];
    const crack = b.hp < b.tier; // damaged

    ctx.fillStyle = tc.fill;
    ctx.fillRect(b.x + 1, b.y + 1, BRICK_W - 2, BRICK_H - 2);

    // Highlight top/left
    ctx.fillStyle = tc.hi;
    ctx.fillRect(b.x + 1, b.y + 1, BRICK_W - 2, 2);
    ctx.fillRect(b.x + 1, b.y + 1, 2, BRICK_H - 2);

    // Shadow bottom/right
    ctx.fillStyle = tc.sh;
    ctx.fillRect(b.x + 1, b.y + BRICK_H - 3, BRICK_W - 2, 2);
    ctx.fillRect(b.x + BRICK_W - 3, b.y + 1, 2, BRICK_H - 2);

    // Crack lines for damaged bricks
    if (crack) {
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const mx = b.x + BRICK_W/2, my = b.y + BRICK_H/2;
      ctx.moveTo(mx - 4, my - 3); ctx.lineTo(mx + 2, my + 4);
      ctx.moveTo(mx + 3, my - 4); ctx.lineTo(mx - 1, my + 3);
      ctx.stroke();
    }

    // Tier dots (small squares showing remaining hp)
    for (let d = 0; d < b.hp; d++) {
      ctx.fillStyle = tc.hi;
      ctx.fillRect(b.x + 4 + d * 5, b.y + BRICK_H - 5, 3, 3);
    }
  }
}

function renderPaddle() {
  const px = paddle.x, py = PADDLE_Y, pw = paddle.w;
  const isReverse = effectActive('reverse');
  const isLaser   = effectActive('laser');
  const fillColor = isReverse ? '#FF0088' : isLaser ? '#FFD700' : '#00FFFF';

  ctx.fillStyle = fillColor;
  ctx.fillRect(px, py, pw, PADDLE_H);
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(px, py, pw, 3);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(px, py + PADDLE_H - 3, pw, 3);

  if (isLaser) {
    ctx.fillStyle = '#FFD700';
    ctx.fillRect(px + 2, py - 4, 4, 4);
    ctx.fillRect(px + pw - 6, py - 4, 4, 4);
  }
}

function renderBalls() {
  for (const ball of balls) {
    if (trailActive && ball.trail.length) {
      for (let i = 0; i < ball.trail.length; i++) {
        const alpha = (i / ball.trail.length) * 0.5;
        const r     = BALL_R * (i / ball.trail.length) * 0.8;
        ctx.beginPath();
        ctx.arc(ball.trail[i].x, ball.trail[i].y, r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(0,255,255,${alpha})`;
        ctx.fill();
      }
    }

    ctx.beginPath();
    ctx.arc(ball.x, ball.y, BALL_R, 0, Math.PI * 2);
    const grad = ctx.createRadialGradient(ball.x - 1, ball.y - 1, 1, ball.x, ball.y, BALL_R);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(1, '#00FFFF');
    ctx.fillStyle = grad;
    ctx.fill();

    if (effectActive('explosive')) {
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, BALL_R + 3, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,136,0,0.6)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
}

function renderLasers() {
  ctx.fillStyle = '#FFD700';
  for (const l of lasers) {
    ctx.fillRect(l.x, l.y, 3, 10);
  }
}

function renderShield() {
  if (!shieldActive) return;
  ctx.fillStyle = 'rgba(68,136,255,0.35)';
  ctx.fillRect(0, CH - 4, CW, 4);
  ctx.fillStyle = 'rgba(68,136,255,0.7)';
  ctx.fillRect(0, CH - 4, CW, 1);
}

function renderPowerupDrops() {
  for (const p of powerups) {
    ctx.fillStyle = p.bad ? '#1a0010' : '#001a0a';
    ctx.fillRect(p.x, p.y, 24, 18);
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(p.x, p.y, 24, 18);

    ctx.fillStyle = p.color;
    ctx.font = '6px "Press Start 2P"';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.label, p.x + 12, p.y + 9);
  }
}

function renderParticles() {
  for (const p of particles) {
    if (p.text) {
      ctx.globalAlpha = p.life;
      ctx.fillStyle   = p.color;
      ctx.font        = '7px "Press Start 2P"';
      ctx.textAlign   = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.text, p.x, p.y);
      ctx.globalAlpha = 1;
    } else {
      ctx.globalAlpha = p.life;
      ctx.fillStyle   = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
}

function renderHUDCanvas() {
  // Combo display
  if (combo >= 2) {
    ctx.fillStyle = '#FFD700';
    ctx.font = '8px "Press Start 2P"';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('COMBO x' + combo, CW/2, 8);
  }

  // Level display
  ctx.fillStyle = '#444466';
  ctx.font = '7px "Press Start 2P"';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText('LV ' + level, CW - 6, 6);
}

function renderEffectTimers() {
  const now = Date.now();
  const timed = PU_TYPES.filter(p => p.timed && activeEffects[p.id]);
  if (!timed.length) return;

  let tx = 4;
  const ty = CH - 20;

  for (const def of timed) {
    const eff  = activeEffects[def.id];
    const frac = Math.max(0, (eff.endTime - now) / def.dur);

    ctx.fillStyle = '#111';
    ctx.fillRect(tx, ty, 28, 8);
    ctx.fillStyle = def.bad ? '#FF4444' : def.color;
    ctx.fillRect(tx, ty, Math.round(28 * frac), 8);
    ctx.strokeStyle = def.color;
    ctx.lineWidth = 1;
    ctx.strokeRect(tx, ty, 28, 8);

    ctx.fillStyle = '#fff';
    ctx.font = '5px "Press Start 2P"';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(def.label, tx + 14, ty + 4);

    tx += 32;
  }
}

function renderLevelClearOverlay() {
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, 0, CW, CH);
  ctx.fillStyle = '#00FFFF';
  ctx.font = '14px "Press Start 2P"';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('LEVEL ' + level, CW/2, CH/2 - 20);
  ctx.fillStyle = '#FFD700';
  ctx.font = '8px "Press Start 2P"';
  ctx.fillText('CLEARED!', CW/2, CH/2 + 4);
  ctx.fillStyle = '#888';
  ctx.font = '7px "Press Start 2P"';
  ctx.fillText('SPACE TO CONTINUE', CW/2, CH/2 + 24);
}

function renderGameOverOverlay() {
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.fillRect(0, 0, CW, CH);
  ctx.fillStyle = '#FF4444';
  ctx.font = '14px "Press Start 2P"';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('GAME OVER', CW/2, CH/2 - 14);
  ctx.fillStyle = '#fff';
  ctx.font = '8px "Press Start 2P"';
  ctx.fillText('SCORE: ' + lastScore, CW/2, CH/2 + 8);
  ctx.fillStyle = '#888';
  ctx.font = '7px "Press Start 2P"';
  ctx.fillText('SPACE TO CONTINUE', CW/2, CH/2 + 26);
}

function renderHighscore() {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (gameState === 'nameentry') {
    ctx.fillStyle = '#00FFFF';
    ctx.font = '10px "Press Start 2P"';
    ctx.fillText('NEW HIGH SCORE!', CW/2, 80);
    ctx.fillStyle = '#fff';
    ctx.font = '8px "Press Start 2P"';
    ctx.fillText('SCORE: ' + lastScore, CW/2, 110);
    ctx.fillStyle = '#FFD700';
    ctx.font = '8px "Press Start 2P"';
    ctx.fillText('ENTER NAME', CW/2, 150);

    for (let i = 0; i < 3; i++) {
      const cx = CW/2 - 24 + i * 24;
      ctx.fillStyle = i === nameCursor ? '#FFD700' : '#444';
      ctx.fillRect(cx - 10, 168, 20, 22);
      ctx.fillStyle = i === nameCursor ? '#000' : '#fff';
      ctx.font = '10px "Press Start 2P"';
      ctx.fillText(nameChars[i], cx, 180);
    }
    ctx.fillStyle = '#555';
    ctx.font = '6px "Press Start 2P"';
    ctx.fillText('← → SELECT  ↑ ↓ CHANGE  ENTER CONFIRM', CW/2, 204);
    return;
  }

  // Highscore screen
  ctx.fillStyle = '#00FFFF';
  ctx.font = '16px "Press Start 2P"';
  ctx.fillText('PRISM BREAK', CW/2, 48);

  ctx.fillStyle = '#FFD700';
  ctx.font = '8px "Press Start 2P"';
  ctx.fillText('HIGH SCORES', CW/2, 88);

  const top = leaderboard.slice(0, 8);
  for (let i = 0; i < top.length; i++) {
    const isLast = lastScore > 0 && top[i].score === lastScore;
    ctx.fillStyle = isLast ? '#FFD700' : (i === 0 ? '#00FFFF' : '#fff');
    ctx.font = '7px "Press Start 2P"';
    const rankStr  = (i + 1 + '.').padEnd(3);
    const nameStr  = top[i].name.padEnd(4);
    const scoreStr = String(top[i].score).padStart(7);
    ctx.fillText(rankStr + ' ' + nameStr + ' ' + scoreStr, CW/2, 112 + i * 20);
  }

  if (!top.length) {
    ctx.fillStyle = '#444';
    ctx.font = '7px "Press Start 2P"';
    ctx.fillText('NO SCORES YET', CW/2, 140);
  }

  ctx.fillStyle = '#00FFFF';
  ctx.font = '8px "Press Start 2P"';
  ctx.fillText('PRESS SPACE', CW/2, CH - 60);
  ctx.fillStyle = '#444';
  ctx.font = '6px "Press Start 2P"';
  ctx.fillText('OR TAP TO START', CW/2, CH - 44);
}

// ── Game loop ──────────────────────────────────────────────────────────────────
let lastTime = 0;
function loop(ts) {
  requestAnimationFrame(loop);
  const dt = ts - lastTime;
  if (dt < 14) return;
  lastTime = ts;
  if (gameState === 'playing' && !helpOpen) update(dt);
  render();
}

document.fonts.ready.then(() => {
  try {
    resizeCanvas();
    // Init display
    nameChars = ['A','A','A'];
    updateHUD();
    requestAnimationFrame(loop);
  } catch(e) { logError('BOOT: ' + e.message); }
}).catch(e => logError('FONTS: ' + e.message));
