const COLORS = [
  '#F5C518', // 1 — IMDB Yellow
  '#FF5C5C', // 2 — Coral
  '#4ECDC4', // 3 — Cyan
  '#C7F464', // 4 — Lime
  '#FF8C42', // 5 — Tangerine
  '#B388FF', // 6 — Violet
  '#FF66B3', // 7 — Hot Pink
  '#6FE7B6', // 8 — Mint
];

const MAX_LIVES = 3;
const TOTAL_SLOTS = 8;
const DEFAULT_ACTIVE = 3;

// Always 8 slots, persistent. First 3 active by default; slots 4-8 are dotted empty placeholders.
let slots = Array.from({ length: TOTAL_SLOTS }, (_, i) => ({
  id: `s${i + 1}`,
  num: i + 1,
  active: i < DEFAULT_ACTIVE,
  lives: MAX_LIVES,
  lastCorrectAt: null,
}));

const timer = {
  durationMin: 0,
  startedAt: null,
  pausedAt: null,
  pausedTotalMs: 0,
  expired: false,
};

let gameOver = false;
let ticker = 0;

// Survive a refresh or an accidentally closed tab
const SAVE_KEY = 'tracker-state-v1';
function save() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ slots, timer, gameOver })); } catch {}
}
try {
  const saved = JSON.parse(localStorage.getItem(SAVE_KEY));
  if (saved && saved.slots.length === TOTAL_SLOTS) {
    slots = saved.slots;
    Object.assign(timer, saved.timer);
    gameOver = saved.gameOver;
  }
} catch {}

const nameFor = s => s.name || `Player ${s.num}`;
function colorFor(num) { return COLORS[(num - 1) % COLORS.length]; }

function timerIsActive() { return timer.durationMin > 0 && timer.startedAt !== null; }
function timerIsRunning() { return timerIsActive() && timer.pausedAt === null && !timer.expired; }

function getTimerRemainingMs() {
  if (timer.durationMin === 0) return null;
  const durationMs = timer.durationMin * 60 * 1000;
  if (!timer.startedAt) return durationMs;
  const now = timer.pausedAt || Date.now();
  const elapsed = now - timer.startedAt - timer.pausedTotalMs;
  return Math.max(0, durationMs - elapsed);
}

function formatTime(ms) {
  if (ms === null) return '--:--';
  const totalSec = Math.ceil(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

function activeSlots() { return slots.filter(s => s.active); }

function getLastCorrectPlayer() {
  let max = 0;
  let winner = null;
  for (const s of slots) {
    if (s.active && s.lastCorrectAt && s.lastCorrectAt > max) {
      max = s.lastCorrectAt;
      winner = s;
    }
  }
  return winner;
}

function getSurvivorWinner() {
  const active = activeSlots();
  if (active.length < 2) return null;
  const alive = active.filter(s => s.lives > 0);
  return alive.length === 1 ? alive[0] : null;
}

function resolveTimerWinner() {
  const lc = getLastCorrectPlayer();
  if (lc) return lc;
  const alive = activeSlots().filter(s => s.lives > 0);
  if (alive.length === 0) return null;
  alive.sort((a, b) => b.lives - a.lives || a.num - b.num);
  return alive[0];
}

const grid = document.getElementById('players');
const statusEl = document.getElementById('status-text');
const resetBtn = document.getElementById('reset-btn');
const timerToggle = document.getElementById('timer-toggle');
const timerPanel = document.getElementById('timer-panel');
const timerDisplay = document.getElementById('timer-display');
const timerTimeEl = document.getElementById('timer-time');
const timerStartBtn = document.getElementById('timer-start');
const timerStartLabel = document.getElementById('timer-start-label');
const timerStartIcon = document.getElementById('timer-start-icon');
const timerResetBtn = document.getElementById('timer-reset');
const durationRow = document.getElementById('duration-row');
const gameOverEl = document.getElementById('game-over');
const goTitleEl = document.getElementById('go-title');
const goLabelEl = document.getElementById('go-label');
const goWinnerNameEl = document.getElementById('go-winner-name');
const goWinnerDotEl = document.getElementById('go-winner-dot');
const goSubnoteEl = document.getElementById('go-subnote');

const rendered = new Map(); // slot id -> { el, key }

function render() {
  const active = activeSlots();
  const aliveCount = active.filter(s => s.lives > 0).length;
  const livesTotal = active.reduce((sum, s) => sum + s.lives, 0);

  statusEl.innerHTML = active.length === 0
    ? 'EMPTY HOUSE · TAP A SLOT'
    : `<strong>${aliveCount}</strong> OF ${active.length} · ${livesTotal} TAKES`;

  const lcPlayer = getLastCorrectPlayer();
  const winner = getSurvivorWinner();
  slots.forEach(s => renderSlot(s, winner === s, lcPlayer === s));

  renderTimer();
  renderDurationButtons();
  renderTimerControls();
  save();
}

// A card is built once when a slot opens or closes; taps only patch what changed.
function renderSlot(s, isWinner, isLastCorrect) {
  let entry = rendered.get(s.id);
  if (!entry || entry.active !== s.active) {
    const t = document.createElement('template');
    t.innerHTML = (s.active ? renderActiveCard(s) : renderEmptySlot(s)).trim();
    const el = t.content.firstChild;
    const focused = entry && entry.el.contains(document.activeElement);
    entry ? entry.el.replaceWith(el) : grid.append(el);
    if (focused) el.querySelector('button').focus();
    entry = { el, active: s.active };
    rendered.set(s.id, entry);
  }
  if (!s.active) return;

  const { el } = entry;
  const out = s.lives === 0;
  const $ = sel => el.querySelector(sel);
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const nameInput = $('.player-label');
  if (nameInput.value !== (s.name || '')) nameInput.value = s.name || '';
  $('.remove-btn').setAttribute('aria-label', `Remove ${nameFor(s)}`);
  el.classList.toggle('eliminated', out);
  el.classList.toggle('winner', isWinner);
  setText($('.counter-number'), out ? 'OUT' : String(s.lives).padStart(2, '0'));
  setText($('.counter-label'), out ? 'Fade Out' : 'Takes Left');
  el.querySelectorAll('.seg').forEach((seg, i) => seg.classList.toggle('filled', i < s.lives));
  const chip = $('.correct-chip');
  chip.classList.toggle('active', isLastCorrect);
  chip.disabled = out;
  chip.setAttribute('aria-pressed', isLastCorrect);
  setText(chip, isLastCorrect ? 'Last Correct' : 'Mark Correct');
  $('.minus').disabled = out;
  $('.plus').disabled = s.lives === MAX_LIVES;
  setText($('.plus .btn-sub'), out ? 'Revive' : 'Clutch');
}

function renderActiveCard(s) {
  const color = colorFor(s.num);
  return `
    <article class="card" style="--player-color: ${color}">
      <div class="card-head">
        <div class="player-tag">
          <span class="player-num">P${String(s.num).padStart(2, '0')}</span>
          <input class="player-label" data-id="${s.id}" maxlength="16" autocomplete="off" autocapitalize="words" enterkeyhint="done" spellcheck="false" placeholder="Player ${s.num}" aria-label="Name for Player ${s.num}">
        </div>
        <button class="remove-btn" data-action="remove" data-id="${s.id}" aria-label="Remove Player ${s.num}" title="Cut player">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="M18 6L6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>
      <div class="counter">
        <div class="counter-number"></div>
        <div class="counter-label"></div>
      </div>
      <div class="segments">${'<span class="seg"></span>'.repeat(MAX_LIVES)}</div>
      <button class="correct-chip" data-action="correct" data-id="${s.id}"></button>
      <div class="controls">
        <button class="life-btn minus" data-action="dec" data-id="${s.id}" aria-label="Lose a take">
          −<span class="btn-sub">Miss</span>
        </button>
        <button class="life-btn plus" data-action="inc" data-id="${s.id}" aria-label="Gain a take">
          +<span class="btn-sub"></span>
        </button>
      </div>
    </article>
  `;
}

function renderEmptySlot(s) {
  const color = colorFor(s.num);
  return `
    <article class="slot-empty" style="--player-color: ${color}">
      <button class="slot-activate" data-action="activate" data-id="${s.id}" aria-label="Cast Player ${s.num}">
        <span class="slot-tag">
          <span class="slot-num">P${String(s.num).padStart(2, '0')}</span>
          <span class="slot-dot"></span>
        </span>
        <span class="slot-label">
          <span class="plus">+</span>
          <span>Cast Player ${s.num}</span>
        </span>
      </button>
    </article>
  `;
}

function renderTimer() {
  if (timer.durationMin === 0) {
    timerDisplay.classList.remove('show', 'running', 'paused', 'warning');
    return;
  }
  timerDisplay.classList.add('show');
  const remaining = getTimerRemainingMs();
  const label = formatTime(remaining);
  if (timerTimeEl.textContent !== label) timerTimeEl.textContent = label;
  timerDisplay.classList.toggle('running', timerIsRunning());
  timerDisplay.classList.toggle('paused', timerIsActive() && timer.pausedAt !== null && !timer.expired);
  timerDisplay.classList.toggle('warning', timerIsRunning() && remaining !== null && remaining < 60000);
}

function renderDurationButtons() {
  durationRow.querySelectorAll('.duration-btn').forEach(btn => {
    const min = parseInt(btn.dataset.min);
    btn.classList.toggle('active', min === timer.durationMin);
  });
}

function renderTimerControls() {
  const noTimer = timer.durationMin === 0;
  clearInterval(ticker);
  if (timerIsRunning()) ticker = setInterval(tick, 250);
  timerStartBtn.disabled = noTimer || timer.expired;
  timerResetBtn.disabled = noTimer || (!timer.startedAt && !timer.expired);

  if (timerIsRunning()) {
    timerStartLabel.textContent = 'Cut';
    timerStartIcon.innerHTML = '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>';
  } else {
    timerStartLabel.textContent = timer.pausedAt && !timer.expired ? 'Roll Again' : 'Roll';
    timerStartIcon.innerHTML = '<path d="M8 5v14l11-7z"/>';
  }
}

function tick() {
  if (!timerIsRunning()) return;
  if (getTimerRemainingMs() <= 0) {
    timer.expired = true;
    timer.pausedAt = Date.now();
    clearInterval(ticker);
    triggerGameOver('timer');
    return;
  }
  renderTimer();
}

function triggerGameOver(reason) {
  gameOver = true;
  document.body.classList.add('flash');
  setTimeout(() => document.body.classList.remove('flash'), 700);

  const winner = reason === 'timer' ? resolveTimerWinner() : getSurvivorWinner();

  if (reason === 'timer') {
    goLabelEl.textContent = "Time's Up";
    goTitleEl.textContent = 'Wrap';
  } else {
    goLabelEl.textContent = 'Game Over';
    goTitleEl.textContent = 'Cut';
  }

  if (winner) {
    goWinnerNameEl.textContent = nameFor(winner);
    goWinnerDotEl.style.setProperty('--winner-color', colorFor(winner.num));
    if (winner.lastCorrectAt) {
      goSubnoteEl.textContent = 'with the last correct guess.';
    } else if (reason === 'timer') {
      goSubnoteEl.textContent = 'most takes standing — no correct guesses marked.';
    } else {
      goSubnoteEl.textContent = 'last star left in the house.';
    }
  } else {
    goWinnerNameEl.textContent = 'No One';
    goWinnerDotEl.style.setProperty('--winner-color', 'var(--text-dim)');
    goSubnoteEl.textContent = 'everyone faded out at the same beat.';
  }

  gameOverEl.classList.add('show');
  render();
}

function dismissGameOver() {
  gameOverEl.classList.remove('show');
}

function fullReset() {
  document.dispatchEvent(new Event('game:reset'));
  activeSlots().forEach(s => { s.lives = MAX_LIVES; s.lastCorrectAt = null; });
  timer.startedAt = null;
  timer.pausedAt = null;
  timer.pausedTotalMs = 0;
  timer.expired = false;
  gameOver = false;
  gameOverEl.classList.remove('show');
  render();
}

grid.addEventListener('click', (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) return;

  const action = target.dataset.action;
  const id = target.dataset.id;
  const slot = slots.find(s => s.id === id);
  if (!slot) return;

  if (action === 'activate') {
    slot.active = true;
    slot.lives = MAX_LIVES;
    slot.lastCorrectAt = null;
    render();
  } else if (action === 'remove') {
    // Deactivate: turn the active card back into a dotted empty slot
    slot.active = false;
    slot.lives = MAX_LIVES;
    slot.lastCorrectAt = null;
    slot.name = '';
    render();
  } else if (action === 'inc') {
    if (slot.lives < MAX_LIVES) {
      slot.lives++;
      render();
    }
  } else if (action === 'dec') {
    if (slot.lives > 0) {
      slot.lives--;
      document.dispatchEvent(new Event('take:lost'));
      slot.lastCorrectAt = null;
      render();
      if (getSurvivorWinner() && !gameOver) {
        if (timerIsRunning()) timer.pausedAt = Date.now();
        triggerGameOver('survivor');
      }
    }
  } else if (action === 'correct') {
    if (slot.lives === 0) return;
    slot.lastCorrectAt = Date.now();
    render();
  }
});

grid.addEventListener('input', e => {
  const slot = slots.find(s => s.id === e.target.dataset.id);
  if (!slot) return;
  slot.name = e.target.value.trim();
  save();
});
grid.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('.player-label')) e.target.blur();
});

resetBtn.addEventListener('click', () => {
  document.dispatchEvent(new Event('game:reset'));
  activeSlots().forEach(s => { s.lives = MAX_LIVES; s.lastCorrectAt = null; });
  timer.startedAt = null;
  timer.pausedAt = null;
  timer.pausedTotalMs = 0;
  timer.expired = false;
  gameOver = false;
  gameOverEl.classList.remove('show');
  render();
});

timerToggle.addEventListener('click', () => {
  timerPanel.classList.toggle('open');
  timerToggle.classList.toggle('active', timerPanel.classList.contains('open'));
});

timerDisplay.addEventListener('click', () => {
  timerPanel.classList.add('open');
  timerToggle.classList.add('active');
});

durationRow.addEventListener('click', (e) => {
  const btn = e.target.closest('.duration-btn');
  if (!btn) return;
  const min = parseInt(btn.dataset.min);
  timer.durationMin = min;
  timer.startedAt = null;
  timer.pausedAt = null;
  timer.pausedTotalMs = 0;
  timer.expired = false;
  render();
});

timerStartBtn.addEventListener('click', () => {
  if (timer.durationMin === 0 || timer.expired) return;
  if (!timer.startedAt) {
    timer.startedAt = Date.now();
    timer.pausedAt = null;
    timer.pausedTotalMs = 0;
  } else if (timer.pausedAt) {
    timer.pausedTotalMs += Date.now() - timer.pausedAt;
    timer.pausedAt = null;
  } else {
    timer.pausedAt = Date.now();
  }
  render();
});

timerResetBtn.addEventListener('click', () => {
  timer.startedAt = null;
  timer.pausedAt = null;
  timer.pausedTotalMs = 0;
  timer.expired = false;
  render();
});

document.getElementById('go-new-game').addEventListener('click', fullReset);
document.getElementById('go-dismiss').addEventListener('click', dismissGameOver);

render();
tick(); // a saved timer may have run out while the page was closed
