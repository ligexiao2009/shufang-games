/* ==========================================================================
   五子棋 · 人机对战
   你执黑先手，电脑执白；简单 / 中等 / 困难三档棋力
   ========================================================================== */

(function () {
  'use strict';

  const SIZE = 15;
  const CELLS = SIZE * SIZE;
  const EMPTY = 0;
  const HUMAN = 1; // 黑
  const AI = 2;    // 白（电脑）

  const ENGINE = window.GomokuAI;

  const LEVELS = {
    easy: { label: '简单', minThink: 440 },
    medium: { label: '中等', minThink: 520 },
    hard: { label: '困难', minThink: 640 }
  };

  const STORAGE = {
    level: 'yc.gomoku.level.v1',
    sound: 'yc.gomoku.sound.v1',
    stats: 'yc.gomoku.stats.v1'
  };

  const $ = (selector) => document.querySelector(selector);

  const els = {
    soundBtn: $('#soundBtn'),
    helpBtn: $('#helpBtn'),
    turnChip: $('#turnChip'),
    turnText: $('#turnText'),
    moveCount: $('#moveCount'),
    goban: $('#goban'),
    grid: $('#gobanGrid'),
    marks: $('#gobanMarks'),
    stones: $('#gobanStones'),
    ghost: $('#gobanGhost'),
    cursor: $('#gobanCursor'),
    hint: $('#gkHint'),
    undoBtn: $('#undoBtn'),
    restartBtn: $('#restartBtn'),
    tabs: $('#levelTabs'),
    toast: $('#toast'),
    resultOverlay: $('#resultOverlay'),
    resultCard: $('#resultCard'),
    resultKicker: $('#resultKicker'),
    resultTitle: $('#resultTitle'),
    resultSub: $('#resultSub'),
    resultLevel: $('#resultLevel'),
    resultMoves: $('#resultMoves'),
    resultTime: $('#resultTime'),
    resultRecord: $('#resultRecord'),
    againBtn: $('#againBtn'),
    reviewBtn: $('#reviewBtn'),
    helpOverlay: $('#helpOverlay'),
    helpSheet: $('#helpSheet'),
    helpClose: $('#helpClose'),
    helpDone: $('#helpDone'),
    copyUrlBtn: $('#copyUrlBtn'),
    lanUrl: $('#lanUrl'),
    qrImg: $('.qr-card img')
  };

  /* ---------- 本地存储 ---------- */

  function readStore(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return fallback;
      return JSON.parse(raw);
    } catch (error) {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* 忽略隐私模式等禁用存储的情况 */
    }
  }

  /* ---------- 音效 ---------- */

  let soundOn = readStore(STORAGE.sound, true) !== false;

  const Sound = (() => {
    let ctx = null;

    function ensure() {
      if (!soundOn) return null;
      try {
        const Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return null;
        if (!ctx) ctx = new Ctor();
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        return ctx;
      } catch (error) {
        return null;
      }
    }

    function tone(freq, delay, duration, type, peak, slideTo) {
      const audio = ensure();
      if (!audio) return;
      try {
        const start = audio.currentTime + Math.max(0, delay);
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.type = type || 'sine';
        osc.frequency.setValueAtTime(freq, start);
        if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + duration);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak || 0.04), start + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
        osc.connect(gain);
        gain.connect(audio.destination);
        osc.start(start);
        osc.stop(start + duration + 0.04);
      } catch (error) {
        /* 忽略偶发的音频调度错误 */
      }
    }

    function knock(delay, duration, peak, freq) {
      const audio = ensure();
      if (!audio) return;
      try {
        const start = audio.currentTime + Math.max(0, delay);
        const length = Math.max(1, Math.floor(audio.sampleRate * duration));
        const buffer = audio.createBuffer(1, length, audio.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < length; i += 1) {
          data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3);
        }
        const src = audio.createBufferSource();
        src.buffer = buffer;
        const filter = audio.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = freq || 1300;
        filter.Q.value = 0.9;
        const gain = audio.createGain();
        gain.gain.value = peak || 0.03;
        src.connect(filter);
        filter.connect(gain);
        gain.connect(audio.destination);
        src.start(start);
      } catch (error) {
        /* 忽略 */
      }
    }

    return {
      unlock() {
        ensure();
      },
      place() {
        tone(198, 0, 0.07, 'triangle', 0.05, 132);
        knock(0, 0.032, 0.032, 1500);
        tone(560, 0, 0.024, 'sine', 0.014);
      },
      aiPlace() {
        tone(170, 0, 0.075, 'triangle', 0.042, 114);
        knock(0, 0.032, 0.026, 1100);
        tone(430, 0, 0.024, 'sine', 0.011);
      },
      click() {
        tone(620, 0, 0.045, 'sine', 0.018);
      },
      undo() {
        tone(392, 0, 0.075, 'sine', 0.022, 300);
      },
      win() {
        [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((freq, index) => {
          tone(freq, index * 0.1, 0.52, 'triangle', 0.038);
          tone(freq * 2, index * 0.1 + 0.012, 0.3, 'sine', 0.011);
        });
      },
      lose() {
        tone(329.63, 0, 0.22, 'triangle', 0.032, 293.66);
        tone(277.18, 0.16, 0.26, 'triangle', 0.028, 220);
        tone(196, 0.32, 0.4, 'sine', 0.028, 164.81);
      },
      draw() {
        tone(392, 0, 0.16, 'sine', 0.026);
        tone(329.63, 0.14, 0.22, 'sine', 0.024);
      }
    };
  })();

  /* ---------- 游戏状态 ---------- */

  const state = {
    board: new Uint8Array(CELLS),
    moves: [],
    level: 'medium',
    status: 'playing', // playing | thinking | over
    turn: HUMAN,
    winner: 0, // HUMAN / AI / 0（平局）
    winLine: null,
    lastMove: -1,
    startTime: 0,
    elapsed: 0,
    token: 0,
    pendingAi: 0,
    resultTimer: 0,
    recorded: false,
    resultPending: false,
    resultInfo: null,
    cursor: { r: 7, c: 7, shown: false }
  };

  const stoneEls = new Map();

  /* ---------- 悬浮提示 ---------- */

  let toastTimer = 0;

  function showToast(message, duration = 1900) {
    if (!els.toast) return;
    window.clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    toastTimer = window.setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, duration);
  }

  /* ---------- 棋盘网格 ---------- */

  function buildGrid() {
    const pad = 15;
    const step = 30;
    const pos = (i) => pad + i * step;
    const first = pos(0);
    const last = pos(SIZE - 1);
    let html = '';

    for (let i = 0; i < SIZE; i += 1) {
      const p = pos(i);
      const outer = i === 0 || i === SIZE - 1;
      const width = outer ? 2.3 : 1.25;
      html += `<line x1="${first}" y1="${p}" x2="${last}" y2="${p}" stroke="#4b2c15" stroke-width="${width}" />`;
      html += `<line x1="${p}" y1="${first}" x2="${p}" y2="${last}" stroke="#4b2c15" stroke-width="${width}" />`;
    }

    [[3, 3], [11, 3], [3, 11], [11, 11], [7, 7]].forEach(([r, c]) => {
      html += `<circle cx="${pos(c)}" cy="${pos(r)}" r="3.9" fill="#4b2c15" />`;
    });

    els.grid.innerHTML = html;
  }

  /* ---------- 棋子渲染 ---------- */

  function addStone(idx, role, animate = true) {
    const r = Math.floor(idx / SIZE);
    const c = idx % SIZE;
    const el = document.createElement('span');
    el.className = `stone ${role === HUMAN ? 'stone-black' : 'stone-white'}${animate ? ' is-new' : ''}`;
    el.dataset.idx = String(idx);
    el.dataset.role = role === HUMAN ? 'black' : 'white';
    el.style.left = `${((c + 0.5) / SIZE) * 100}%`;
    el.style.top = `${((r + 0.5) / SIZE) * 100}%`;
    el.setAttribute('aria-hidden', 'true');
    els.stones.appendChild(el);
    stoneEls.set(idx, el);
    return el;
  }

  function popStone() {
    const move = state.moves.pop();
    if (!move) return null;
    state.board[move.idx] = EMPTY;
    const el = stoneEls.get(move.idx);
    if (el) el.remove();
    stoneEls.delete(move.idx);
    return move;
  }

  function updateLastMarker() {
    stoneEls.forEach((el) => el.classList.remove('is-last'));
    const el = stoneEls.get(state.lastMove);
    if (el) el.classList.add('is-last');
  }

  function clearWinMarks() {
    stoneEls.forEach((el) => el.classList.remove('is-win'));
    els.marks.replaceChildren();
  }

  function markWinLine(line) {
    if (!line || !line.length) return;
    line.forEach((idx) => {
      const el = stoneEls.get(idx);
      if (el) el.classList.add('is-win');
    });
    const point = (idx) => [15 + (idx % SIZE) * 30, 15 + Math.floor(idx / SIZE) * 30];
    const [x1, y1] = point(line[0]);
    const [x2, y2] = point(line[line.length - 1]);
    els.marks.innerHTML = `<line class="goban-line-win" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" pathLength="1" />`;
  }

  /* ---------- 界面刷新 ---------- */

  function bumpMoveCount() {
    if (!els.moveCount) return;
    els.moveCount.classList.remove('bump');
    void els.moveCount.offsetWidth;
    els.moveCount.classList.add('bump');
  }

  function updateStatusUI() {
    const label = LEVELS[state.level].label;
    let chipState = 'player';
    let text = '轮到你落子';

    if (state.status === 'thinking') {
      chipState = 'ai';
      text = '电脑思考中…';
    } else if (state.status === 'over') {
      if (state.winner === HUMAN) {
        chipState = 'over-win';
        text = '你赢了 · 五子连珠';
      } else if (state.winner === AI) {
        chipState = 'over-lose';
        text = '电脑赢了';
      } else {
        chipState = 'over-draw';
        text = '平局 · 棋盘已满';
      }
    } else if (state.moves.length === 0) {
      text = '轮到你落子 · 执黑先行';
    }

    els.turnChip.dataset.state = chipState;
    els.turnText.textContent = text;
    els.turnChip.setAttribute('aria-label', `${text}，电脑棋力${label}`);
    els.moveCount.textContent = String(state.moves.length);
  }

  function updateHint() {
    let text;
    if (state.status === 'thinking') {
      text = '电脑正在想下一步…';
    } else if (state.status === 'over') {
      if (state.winner === HUMAN) text = '五子连珠，漂亮！';
      else if (state.winner === AI) text = '电脑先连成了五颗，再试一次吧';
      else text = '棋盘下满了，这局平手';
    } else if (state.moves.length === 0) {
      text = '点棋盘交叉点落子，横、竖、斜先连成五颗者胜';
    } else {
      text = '该你了 · 落子前先看看电脑的连线';
    }
    els.hint.textContent = text;
  }

  function updateControls() {
    const locked = state.status === 'over';
    els.undoBtn.disabled = locked || state.moves.length === 0;
    els.undoBtn.setAttribute('aria-disabled', String(els.undoBtn.disabled));
    els.goban.setAttribute('aria-busy', state.status === 'thinking' ? 'true' : 'false');
  }

  function renderLevelTabs() {
    if (!els.tabs) return;
    const buttons = els.tabs.querySelectorAll('.level-tab');
    buttons.forEach((btn) => {
      const active = btn.dataset.level === state.level;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
      btn.tabIndex = active ? 0 : -1;
    });
  }

  function hideGhost() {
    if (els.ghost) els.ghost.hidden = true;
  }

  function showGhostAt(idx) {
    if (!els.ghost) return;
    const r = Math.floor(idx / SIZE);
    const c = idx % SIZE;
    els.ghost.style.left = `${((c + 0.5) / SIZE) * 100}%`;
    els.ghost.style.top = `${((r + 0.5) / SIZE) * 100}%`;
    els.ghost.hidden = false;
  }

  function positionCursor() {
    const r = state.cursor.r;
    const c = state.cursor.c;
    els.cursor.style.left = `${((c + 0.5) / SIZE) * 100}%`;
    els.cursor.style.top = `${((r + 0.5) / SIZE) * 100}%`;
    els.cursor.hidden = false;
    state.cursor.shown = true;
    hideGhost();
  }

  /* ======================================================================
     对局流程
     ====================================================================== */

  function clearPendingAi() {
    if (state.pendingAi) {
      window.clearTimeout(state.pendingAi);
      state.pendingAi = 0;
    }
  }

  function clearResultTimer() {
    if (state.resultTimer) {
      window.clearTimeout(state.resultTimer);
      state.resultTimer = 0;
    }
  }

  function fallbackAiMove() {
    // 优先选已有棋子附近的空点，其次任意空点
    for (let idx = 0; idx < CELLS; idx += 1) {
      if (state.board[idx] !== EMPTY) continue;
      const r = Math.floor(idx / SIZE);
      const c = idx % SIZE;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && state.board[nr * SIZE + nc] !== EMPTY) {
            return idx;
          }
        }
      }
    }
    for (let idx = 0; idx < CELLS; idx += 1) {
      if (state.board[idx] === EMPTY) return idx;
    }
    return -1;
  }

  function scheduleAi() {
    clearPendingAi();
    const token = ++state.token;
    state.status = 'thinking';
    state.turn = AI;
    updateStatusUI();
    updateHint();
    updateControls();
    hideGhost();

    const minThink = LEVELS[state.level].minThink;
    const thinkStart = performance.now();

    state.pendingAi = window.setTimeout(() => {
      state.pendingAi = 0;
      if (token !== state.token || state.status !== 'thinking') return;

      let result = null;
      try {
        if (ENGINE && typeof ENGINE.analyzeMove === 'function') {
          result = ENGINE.analyzeMove(state.board, AI, state.level);
        }
      } catch (error) {
        result = null;
      }
      if (token !== state.token || state.status !== 'thinking') return;

      let move = result && Number.isInteger(result.move) ? result.move : -1;
      if (move < 0 || move >= CELLS || state.board[move] !== EMPTY) move = fallbackAiMove();

      const spent = performance.now() - thinkStart;
      const wait = Math.max(0, minThink - spent);

      state.pendingAi = window.setTimeout(() => {
        state.pendingAi = 0;
        if (token !== state.token || state.status !== 'thinking') return;
        if (move < 0) {
          finishGame(0, null);
          return;
        }
        aiMove(move);
      }, wait);
    }, 200);
  }

  function aiMove(idx) {
    if (state.status !== 'thinking') return;
    if (idx < 0 || idx >= CELLS || state.board[idx] !== EMPTY) idx = fallbackAiMove();
    if (idx < 0) {
      finishGame(0, null);
      return;
    }

    state.board[idx] = AI;
    state.moves.push({ idx, role: AI });
    state.lastMove = idx;
    addStone(idx, AI, true);
    bumpMoveCount();
    Sound.aiPlace();
    updateLastMarker();

    const line = ENGINE ? ENGINE.findWinLine(state.board, idx) : null;
    if (line) {
      finishGame(AI, line);
      return;
    }
    if (ENGINE && ENGINE.isBoardFull(state.board)) {
      finishGame(0, null);
      return;
    }

    state.status = 'playing';
    state.turn = HUMAN;
    updateStatusUI();
    updateHint();
    updateControls();
  }

  function playerMove(idx) {
    if (state.status === 'thinking') {
      showToast('电脑还在思考，稍等一下');
      return;
    }
    if (state.status !== 'playing' || state.turn !== HUMAN) return;
    if (idx < 0 || idx >= CELLS) return;
    if (state.board[idx] !== EMPTY) {
      showToast('这里已经有棋子了，换一处试试');
      return;
    }

    Sound.unlock();
    if (!state.startTime) state.startTime = Date.now();

    state.board[idx] = HUMAN;
    state.moves.push({ idx, role: HUMAN });
    state.lastMove = idx;
    addStone(idx, HUMAN, true);
    bumpMoveCount();
    Sound.place();
    updateLastMarker();

    // 用鼠标/手指落子后隐藏键盘光标
    state.cursor.shown = false;
    els.cursor.hidden = true;

    const line = ENGINE ? ENGINE.findWinLine(state.board, idx) : null;
    if (line) {
      finishGame(HUMAN, line);
      return;
    }
    if (ENGINE && ENGINE.isBoardFull(state.board)) {
      finishGame(0, null);
      return;
    }

    scheduleAi();
  }

  function loadStats() {
    const raw = readStore(STORAGE.stats, null);
    const out = {};
    Object.keys(LEVELS).forEach((key) => {
      const item = raw && typeof raw === 'object' ? raw[key] : null;
      out[key] = {
        wins: item && Number.isFinite(item.wins) ? Math.max(0, Math.floor(item.wins)) : 0,
        losses: item && Number.isFinite(item.losses) ? Math.max(0, Math.floor(item.losses)) : 0,
        draws: item && Number.isFinite(item.draws) ? Math.max(0, Math.floor(item.draws)) : 0
      };
    });
    return out;
  }

  function recordResult(winner) {
    state.resultInfo = null;
    if (state.recorded) return;
    state.recorded = true;

    const stats = loadStats();
    const entry = stats[state.level];
    if (winner === HUMAN) entry.wins += 1;
    else if (winner === AI) entry.losses += 1;
    else entry.draws += 1;
    writeStore(STORAGE.stats, stats);

    const label = LEVELS[state.level].label;
    let recordText = '';
    let first = false;

    if (winner === HUMAN) {
      if (entry.wins === 1) {
        first = true;
        recordText = `首次战胜「${label}」难度`;
      } else {
        recordText = `「${label}」难度战绩：${entry.wins} 胜 · ${entry.losses} 负`;
      }
    } else if (winner === AI) {
      recordText = `「${label}」难度战绩：${entry.wins} 胜 · ${entry.losses} 负${entry.draws ? ` · ${entry.draws} 平` : ''}`;
    } else {
      recordText = `「${label}」难度战绩：${entry.wins} 胜 · ${entry.losses} 负 · ${entry.draws} 平`;
    }

    state.resultInfo = { winner, recordText, first };
  }

  function formatTime(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  function finishGame(winner, line) {
    state.status = 'over';
    state.winner = winner;
    state.winLine = line ? line.slice() : null;
    state.token += 1;
    clearPendingAi();
    state.elapsed = state.startTime ? Math.max(0, Date.now() - state.startTime) : 0;

    if (line) markWinLine(line);
    recordResult(winner);
    updateStatusUI();
    updateHint();
    updateControls();

    if (winner === HUMAN) Sound.win();
    else if (winner === AI) Sound.lose();
    else Sound.draw();

    clearResultTimer();
    state.resultTimer = window.setTimeout(() => {
      state.resultTimer = 0;
      showResult();
    }, 720);
  }

  function undo() {
    if (state.status === 'over') return;
    if (!state.moves.length) return;

    state.token += 1;
    clearPendingAi();

    const wasThinking = state.status === 'thinking';
    let removed = 0;

    if (wasThinking) {
      const last = state.moves[state.moves.length - 1];
      if (last && last.role === HUMAN) {
        popStone();
        removed = 1;
      }
    } else {
      while (state.moves.length > 0) {
        const last = state.moves[state.moves.length - 1];
        popStone();
        removed += 1;
        if (last.role === HUMAN) break;
      }
    }

    state.status = 'playing';
    state.turn = HUMAN;
    state.winner = 0;
    state.winLine = null;
    state.lastMove = state.moves.length ? state.moves[state.moves.length - 1].idx : -1;
    if (state.moves.length === 0) {
      state.startTime = 0;
      state.elapsed = 0;
    }

    clearWinMarks();
    updateLastMarker();
    updateStatusUI();
    updateHint();
    updateControls();
    if (removed > 0) {
      if (state.moves.length > 0) els.hint.textContent = '已悔棋，重新想一想这一步';
      showToast(removed >= 2 ? '已悔棋，撤回你和电脑各一手' : '已悔棋，撤回你刚下的那一手');
    }
    Sound.undo();
  }

  /* ======================================================================
     遮罩：结算与玩法说明
     ====================================================================== */

  const hideTimers = new WeakMap();

  function isOpen(el) {
    return Boolean(el && !el.hidden && el.classList.contains('is-open'));
  }

  function syncBodyScroll() {
    const anyOpen = isOpen(els.resultOverlay) || isOpen(els.helpOverlay);
    document.body.classList.toggle('no-scroll', anyOpen);
  }

  function openOverlay(el, focusEl) {
    if (!el) return;
    const pending = hideTimers.get(el);
    if (pending) {
      window.clearTimeout(pending);
      hideTimers.delete(el);
    }
    el.hidden = false;
    void el.offsetWidth;
    el.classList.add('is-open');
    document.body.classList.add('no-scroll');
    if (focusEl) {
      window.setTimeout(() => {
        try {
          focusEl.focus({ preventScroll: true });
        } catch (error) {
          /* 忽略 */
        }
      }, 40);
    }
  }

  function closeOverlay(el) {
    if (!el || el.hidden) return;
    el.classList.remove('is-open');
    const timer = window.setTimeout(() => {
      hideTimers.delete(el);
      if (!el.classList.contains('is-open')) el.hidden = true;
      syncBodyScroll();
    }, 280);
    hideTimers.set(el, timer);
    syncBodyScroll();
  }

  function showResult() {
    if (state.status !== 'over' || !state.resultInfo) return;
    if (isOpen(els.resultOverlay)) return;
    if (isOpen(els.helpOverlay)) {
      state.resultPending = true;
      return;
    }
    state.resultPending = false;

    const { winner, recordText, first } = state.resultInfo;
    const label = LEVELS[state.level].label;

    els.resultCard.classList.remove('is-win', 'is-lose', 'is-draw');
    if (winner === HUMAN) {
      els.resultCard.classList.add('is-win');
      els.resultKicker.textContent = 'YOU WIN';
      els.resultTitle.textContent = '漂亮的一局';
      els.resultSub.textContent = `你赢了电脑 · ${label}难度`;
    } else if (winner === AI) {
      els.resultCard.classList.add('is-lose');
      els.resultKicker.textContent = 'GOOD GAME';
      els.resultTitle.textContent = '这局电脑赢了';
      els.resultSub.textContent = `电脑先连成五颗 · ${label}难度`;
    } else {
      els.resultCard.classList.add('is-draw');
      els.resultKicker.textContent = 'DRAW';
      els.resultTitle.textContent = '棋盘满了';
      els.resultSub.textContent = `双方下满棋盘 · ${label}难度 · 平局`;
    }

    els.resultLevel.textContent = label;
    els.resultMoves.textContent = String(state.moves.length);
    els.resultTime.textContent = formatTime(state.elapsed);
    els.resultRecord.textContent = recordText;
    els.resultRecord.className = `result-record ${first ? 'is-first' : 'is-plain'}`;
    els.resultRecord.hidden = false;

    openOverlay(els.resultOverlay, els.resultCard);
  }

  function closeResult() {
    state.resultPending = false;
    closeOverlay(els.resultOverlay);
    window.setTimeout(() => {
      if (!isOpen(els.helpOverlay)) {
        try {
          els.restartBtn.focus({ preventScroll: true });
        } catch (error) {
          /* 忽略 */
        }
      }
    }, 290);
  }

  function openHelp() {
    if (isOpen(els.helpOverlay)) return;
    Sound.unlock();
    Sound.click();
    openOverlay(els.helpOverlay, els.helpSheet);
  }

  function closeHelp() {
    if (!isOpen(els.helpOverlay)) return;
    closeOverlay(els.helpOverlay);
    if (state.resultPending) {
      window.setTimeout(() => {
        if (els.helpOverlay.hidden || !isOpen(els.helpOverlay)) showResult();
      }, 300);
    }
  }

  /* ======================================================================
     新开一局 / 切换难度
     ====================================================================== */

  function newGame(options = {}) {
    const { silent = false, toastText = '' } = options;

    state.token += 1;
    clearPendingAi();
    clearResultTimer();
    state.resultPending = false;
    state.resultInfo = null;
    if (!els.resultOverlay.hidden) closeOverlay(els.resultOverlay);

    state.board.fill(EMPTY);
    state.moves = [];
    stoneEls.forEach((el) => el.remove());
    stoneEls.clear();
    els.marks.replaceChildren();

    state.status = 'playing';
    state.turn = HUMAN;
    state.winner = 0;
    state.winLine = null;
    state.lastMove = -1;
    state.startTime = 0;
    state.elapsed = 0;
    state.recorded = false;

    state.cursor.r = 7;
    state.cursor.c = 7;
    state.cursor.shown = false;
    els.cursor.hidden = true;
    hideGhost();

    updateStatusUI();
    updateHint();
    updateControls();

    if (!silent) Sound.click();
    if (toastText) showToast(toastText);
  }

  function setLevel(level) {
    if (!LEVELS[level] || level === state.level) return;
    state.level = level;
    writeStore(STORAGE.level, level);
    renderLevelTabs();
    Sound.unlock();
    newGame({ silent: true });
    Sound.click();
    showToast(`已切换为「${LEVELS[level].label}」难度 · 重新开局`);
  }

  /* ======================================================================
     输入事件
     ====================================================================== */

  const finePointer = Boolean(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);

  function eventToIdx(event) {
    const rect = els.goban.getBoundingClientRect();
    if (!rect.width || !rect.height) return -1;
    const col = Math.min(SIZE - 1, Math.max(0, Math.round(((event.clientX - rect.left) / rect.width) * SIZE - 0.5)));
    const row = Math.min(SIZE - 1, Math.max(0, Math.round(((event.clientY - rect.top) / rect.height) * SIZE - 0.5)));
    return row * SIZE + col;
  }

  function onBoardClick(event) {
    if (document.body.classList.contains('no-scroll')) return;
    const idx = eventToIdx(event);
    if (idx < 0) return;
    hideGhost();
    Sound.unlock();
    playerMove(idx);
  }

  function onBoardPointerMove(event) {
    if (!finePointer || event.pointerType === 'touch') return;
    if (state.status !== 'playing' || document.body.classList.contains('no-scroll')) {
      hideGhost();
      return;
    }
    const idx = eventToIdx(event);
    if (idx < 0 || state.board[idx] !== EMPTY) {
      hideGhost();
      return;
    }
    showGhostAt(idx);
  }

  function onBoardKeydown(event) {
    const key = event.key;
    let handled = true;

    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
      if (!state.cursor.shown) {
        state.cursor.r = 7;
        state.cursor.c = 7;
      }
      if (key === 'ArrowUp') state.cursor.r = Math.max(0, state.cursor.r - 1);
      else if (key === 'ArrowDown') state.cursor.r = Math.min(SIZE - 1, state.cursor.r + 1);
      else if (key === 'ArrowLeft') state.cursor.c = Math.max(0, state.cursor.c - 1);
      else state.cursor.c = Math.min(SIZE - 1, state.cursor.c + 1);
      positionCursor();
    } else if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
      if (!state.cursor.shown) positionCursor();
      Sound.unlock();
      playerMove(state.cursor.r * SIZE + state.cursor.c);
    } else if (key === 'Escape') {
      state.cursor.shown = false;
      els.cursor.hidden = true;
    } else {
      handled = false;
    }

    if (handled) event.preventDefault();
  }

  function onDocumentKeydown(event) {
    if (event.key !== 'Escape') return;
    if (isOpen(els.helpOverlay) || isOpen(els.resultOverlay)) {
      event.preventDefault();
      if (isOpen(els.helpOverlay)) closeHelp();
      else closeResult();
    }
  }

  function bindEvents() {
    els.goban.addEventListener('click', onBoardClick);
    els.goban.addEventListener('pointermove', onBoardPointerMove);
    els.goban.addEventListener('pointerleave', hideGhost);
    els.goban.addEventListener('keydown', onBoardKeydown);
    els.goban.addEventListener('blur', () => {
      state.cursor.shown = false;
      els.cursor.hidden = true;
    });
    els.goban.addEventListener('focus', () => {
      let keyboard = false;
      try {
        keyboard = els.goban.matches(':focus-visible');
      } catch (error) {
        keyboard = false;
      }
      if (keyboard && state.status !== 'over') {
        state.cursor.r = 7;
        state.cursor.c = 7;
        positionCursor();
      }
    });

    els.undoBtn.addEventListener('click', undo);
    els.restartBtn.addEventListener('click', () => {
      Sound.unlock();
      newGame();
    });
    els.againBtn.addEventListener('click', () => {
      Sound.unlock();
      newGame();
    });
    els.reviewBtn.addEventListener('click', closeResult);

    els.tabs.addEventListener('click', (event) => {
      const btn = event.target.closest('.level-tab');
      if (!btn) return;
      Sound.unlock();
      setLevel(btn.dataset.level);
    });
    els.tabs.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const options = Array.from(els.tabs.querySelectorAll('.level-tab'));
      const current = options.findIndex((btn) => btn.classList.contains('is-active'));
      const dir = event.key === 'ArrowRight' ? 1 : -1;
      const next = options[(current + dir + options.length) % options.length];
      Sound.unlock();
      setLevel(next.dataset.level);
      next.focus();
    });

    els.helpBtn.addEventListener('click', openHelp);
    els.helpClose.addEventListener('click', closeHelp);
    els.helpDone.addEventListener('click', closeHelp);
    els.helpOverlay.addEventListener('click', (event) => {
      if (event.target === els.helpOverlay || event.target.closest('.sheet-close') || event.target.closest('.btn-done')) {
        closeHelp();
      }
    });
    els.resultOverlay.addEventListener('click', (event) => {
      if (event.target === els.resultOverlay) closeResult();
    });

    els.soundBtn.addEventListener('click', toggleSound);
    document.addEventListener('keydown', onDocumentKeydown);
  }

  function applySoundUI() {
    els.soundBtn.classList.toggle('is-muted', !soundOn);
    els.soundBtn.setAttribute('aria-pressed', String(soundOn));
    els.soundBtn.setAttribute('aria-label', soundOn ? '关闭音效' : '开启音效');
  }

  function toggleSound() {
    soundOn = !soundOn;
    writeStore(STORAGE.sound, soundOn);
    applySoundUI();
    if (soundOn) {
      Sound.unlock();
      Sound.click();
    }
    showToast(soundOn ? '音效已开启' : '音效已关闭');
  }

  /* ======================================================================
     桌面扫码区
     ====================================================================== */

  function buildQrImage(text) {
    if (typeof window.qrcode !== 'function') return '';
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(text);
      qr.make();

      const count = qr.getModuleCount();
      const margin = 4;
      const side = count + margin * 2;
      let path = '';

      for (let row = 0; row < count; row += 1) {
        for (let col = 0; col < count; col += 1) {
          if (qr.isDark(row, col)) {
            path += `M${col + margin} ${row + margin}h1v1h-1z`;
          }
        }
      }

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><rect width="${side}" height="${side}" fill="#fff9ee"/><path fill="#2b1710" d="${path}"/></svg>`;
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    } catch (error) {
      return '';
    }
  }

  function currentPublicUrl(base) {
    const path = window.location.pathname.replace(/index\.html$/, '');
    const withSlash = path.endsWith('/') ? path : `${path}/`;
    return `${base.replace(/\/$/, '')}${withSlash}`;
  }

  async function refreshLanUrl() {
    // 通过 localhost 打开时向服务端要局域网 IP；直接通过局域网 IP 打开时沿用当前地址
    let base = window.location.origin;
    if (['localhost', '127.0.0.1', '::1'].includes(window.location.hostname)) {
      try {
        const response = await fetch('/api/info', { cache: 'no-store' });
        if (response.ok) {
          const info = await response.json();
          if (info && Array.isArray(info.urls) && info.urls.length > 0) {
            base = info.urls[0].replace(/\/$/, '');
          }
        }
      } catch (error) {
        /* 保留静态兜底地址与二维码 */
      }
    }
    const target = currentPublicUrl(base);
    if (els.lanUrl) els.lanUrl.textContent = target;
    if (els.qrImg) {
      const qrImage = buildQrImage(target);
      if (qrImage) els.qrImg.src = qrImage;
    }
  }

  async function copyLanUrl() {
    const text = (els.lanUrl && els.lanUrl.textContent ? els.lanUrl.textContent : '').trim();
    if (!text) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      showToast('手机访问网址已复制');
    } catch (error) {
      showToast('复制失败，请手动记下上方网址');
    }
  }

  /* ======================================================================
     启动
     ====================================================================== */

  function init() {
    const storedLevel = readStore(STORAGE.level, 'medium');
    state.level = LEVELS[storedLevel] ? storedLevel : 'medium';
    applySoundUI();
    buildGrid();
    bindEvents();
    renderLevelTabs();
    newGame({ silent: true });
    if (els.copyUrlBtn) els.copyUrlBtn.addEventListener('click', copyLanUrl);
    refreshLanUrl();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
