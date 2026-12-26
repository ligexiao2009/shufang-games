(() => {
  'use strict';

  /* ======================================================================
     配置
     ====================================================================== */

  const LEVELS = {
    3: {
      label: '初窥门径',
      tier: '入门',
      total: 8,
      shuffleWalk: 130,
      minCorrect: 2,
      maxCorrect: 4,
      radius: 14,
      gapFactor: 0.044,
      winLine: '3×3 初窥门径 · 小试锋芒'
    },
    4: {
      label: '渐入佳境',
      tier: '进阶',
      total: 15,
      shuffleWalk: 320,
      minCorrect: 3,
      maxCorrect: 7,
      radius: 11,
      gapFactor: 0.036,
      winLine: '4×4 渐入佳境 · 步步为营'
    },
    5: {
      label: '登峰造极',
      tier: '大师',
      total: 24,
      shuffleWalk: 560,
      minCorrect: 2,
      maxCorrect: 10,
      radius: 9,
      gapFactor: 0.031,
      winLine: '5×5 登峰造极 · 方寸宗师'
    }
  };

  const STORAGE = {
    best: 'hrd.best.v1',
    sound: 'hrd.sound.v1',
    size: 'hrd.size.v1'
  };

  const SWIPE_THRESHOLD = 22;
  const CLICK_AFTER_SWIPE_MS = 350;

  /* ======================================================================
    工具
     ====================================================================== */

  const $ = (selector, root = document) => root.querySelector(selector);

  function readStore(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (error) {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* 无痕模式或存储已满时静默降级 */
    }
  }

  function normalizeBest(raw) {
    const result = {};
    if (!raw || typeof raw !== 'object') return result;
    [3, 4, 5].forEach((n) => {
      const value = Number(raw[n]);
      if (Number.isFinite(value) && value > 0) result[n] = Math.floor(value);
    });
    return result;
  }

  function vibrate(pattern) {
    if (typeof navigator.vibrate !== 'function') return;
    try {
      navigator.vibrate(pattern);
    } catch (error) {
      /* 部分浏览器会因权限策略拒绝震动 */
    }
  }

  function formatTime(ms) {
    const totalSeconds = ms > 0 ? Math.max(1, Math.round(ms / 1000)) : 0;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  /* ======================================================================
    元素引用
     ====================================================================== */

  const els = {
    board: $('#board'),
    slots: $('#slots'),
    tiles: $('#tiles'),
    stepCount: $('#stepCount'),
    correctCount: $('#correctCount'),
    hint: $('#hint'),
    hintBtn: $('#hintBtn'),
    autoBtn: $('#autoBtn'),
    autoLabel: $('#autoLabel'),
    shuffleBtn: $('#shuffleBtn'),
    difficultyBtn: $('#difficultyBtn'),
    diffCurrent: $('#diffCurrent'),
    soundBtn: $('#soundBtn'),
    helpBtn: $('#helpBtn'),
    winOverlay: $('#winOverlay'),
    winCard: $('#winCard'),
    confetti: $('#confetti'),
    winSub: $('#winSub'),
    winMoves: $('#winMoves'),
    winTime: $('#winTime'),
    winBest: $('#winBest'),
    recordBadge: $('#recordBadge'),
    winAgainBtn: $('#winAgainBtn'),
    winNextBtn: $('#winNextBtn'),
    sheetOverlay: $('#sheetOverlay'),
    sheet: $('#sheet'),
    sheetTitle: $('#sheetTitle'),
    sheetKicker: $('#sheetKicker'),
    sheetClose: $('#sheetClose'),
    difficultyView: $('#difficultyView'),
    helpView: $('#helpView'),
    levelList: $('#levelList'),
    helpDoneBtn: $('#helpDoneBtn'),
    toast: $('#toast'),
    lanUrl: $('#lanUrl'),
    qrImg: $('.qr-card img'),
    copyUrlBtn: $('#copyUrlBtn')
  };

  /* ======================================================================
     状态
     ====================================================================== */

  let size = 3;
  let tiles = [];          // 位置 → 数字，0 表示空格
  let blank = 8;           // 空格所在位置
  let moves = 0;
  let solved = false;
  let startedAt = null;    // 第一次滑动时的时间戳
  let finalMs = 0;
  let roundId = 0;
  let tileEls = new Map(); // 数字 → 按钮元素
  let metrics = { w: 0, gap: 12, tile: 92 };
  let best = normalizeBest(readStore(STORAGE.best, {}));
  let soundOn = readStore(STORAGE.sound, true) !== false;

  let toastTimer = 0;
  let winTimer = 0;
  let confettiTimer = 0;
  let shuffleIconTimer = 0;
  let lastSwipeAt = -Infinity;
  let swipeStart = null;
  let lastFocused = null;
  const overlayTimers = new WeakMap();

  /* 提示：hint 保存从某局面出发的已知解法（数字块值序列），activeHint 是当前高亮的下一步 */
  let hint = null;         // { key: 局面签名, moves: [数字块值, ...] }
  let activeHint = null;   // { value, dir }

  /* 自动：按解法一步步滑入空格；autoState: idle | running | paused */
  let autoState = 'idle';
  let autoPlan = null;     // { moves, index, round, replans }
  let autoTimer = 0;
  let autoUsed = false;    // 本局是否使用过自动（不计入个人最佳）

  /* ======================================================================
     音效：Web Audio 合成，不依赖任何音频文件
     ====================================================================== */

  const Sound = (() => {
    let ctx = null;

    function ensure() {
      if (!soundOn) return null;
      try {
        const AudioCtor = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtor) return null;
        if (!ctx) ctx = new AudioCtor();
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        return ctx;
      } catch (error) {
        return null;
      }
    }

    function tone(freq, delay, duration, type = 'sine', peak = 0.04) {
      const audio = ensure();
      if (!audio) return;
      try {
        const start = audio.currentTime + Math.max(0, delay);
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
        osc.connect(gain);
        gain.connect(audio.destination);
        osc.start(start);
        osc.stop(start + duration + 0.04);
      } catch (error) {
        /* 忽略偶发的音频调度错误 */
      }
    }

    return {
      unlock() {
        ensure();
      },
      slide(count = 1) {
        const base = count > 1 ? 248 : 305;
        tone(base, 0, 0.07, 'triangle', 0.032);
        tone(base * 1.5, 0.012, 0.055, 'sine', 0.012);
        if (count > 1) tone(base * 1.22, 0.045, 0.075, 'triangle', 0.024);
      },
      correct() {
        tone(659.25, 0, 0.15, 'sine', 0.034);
        tone(987.77, 0.075, 0.22, 'sine', 0.03);
      },
      shuffle() {
        tone(196, 0, 0.09, 'sine', 0.026);
        tone(261.63, 0.055, 0.11, 'sine', 0.022);
        tone(329.63, 0.11, 0.15, 'sine', 0.018);
      },
      tick() {
        tone(880, 0, 0.09, 'sine', 0.03);
      },
      win() {
        const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
        notes.forEach((freq, index) => {
          tone(freq, index * 0.11, 0.56, 'triangle', 0.042);
          tone(freq * 2, index * 0.11 + 0.012, 0.34, 'sine', 0.012);
        });
      }
    };
  })();

  /* ======================================================================
     提示条
     ====================================================================== */

  function showToast(message, duration = 1900) {
    if (!els.toast) return;
    window.clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    toastTimer = window.setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, duration);
  }

  function hideToast() {
    window.clearTimeout(toastTimer);
    els.toast.classList.remove('is-visible');
  }

  function bump(el) {
    if (!el) return;
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
    window.setTimeout(() => el.classList.remove('bump'), 320);
  }

  /* ======================================================================
     棋盘构建、测量与渲染
     ====================================================================== */

  function buildBoard() {
    const total = size * size;
    const level = LEVELS[size];

    tileEls.clear();
    els.tiles.replaceChildren();
    els.slots.replaceChildren();
    els.board.style.setProperty('--n', String(size));
    els.board.style.setProperty('--radius', `${level.radius}px`);
    els.board.setAttribute('aria-label', `${size}乘${size}数字华容道棋盘`);

    const slotFragment = document.createDocumentFragment();
    for (let i = 0; i < total; i += 1) {
      const slot = document.createElement('span');
      slot.className = 'slot';
      slotFragment.appendChild(slot);
    }
    els.slots.appendChild(slotFragment);

    const tileFragment = document.createDocumentFragment();
    for (let value = 1; value < total; value += 1) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tile';
      button.dataset.value = String(value);
      button.style.setProperty('--enter-i', String(value - 1));
      button.innerHTML = `<span class="tile-face"><span class="tile-num">${value}</span></span>`;
      button.addEventListener('click', onTileClick);
      tileEls.set(value, button);
      tileFragment.appendChild(button);
    }
    els.tiles.appendChild(tileFragment);
  }

  function measureBoard() {
    const width = els.board.clientWidth;
    if (!width) return;

    const level = LEVELS[size];
    const gap = Math.max(5, width * level.gapFactor);
    const tile = (width - gap * (size - 1)) / size;
    const font = tile * (size === 3 ? 0.305 : size === 4 ? 0.3 : 0.285);

    metrics = { w: width, gap, tile };

    els.board.classList.add('no-anim');
    els.board.style.setProperty('--gap', `${gap.toFixed(2)}px`);
    els.board.style.setProperty('--tile', `${tile.toFixed(2)}px`);
    els.board.style.setProperty('--tile-font', `${font.toFixed(2)}px`);
    renderPositions();
    void els.board.offsetWidth;
    els.board.classList.remove('no-anim');
  }

  function renderPositions() {
    if (!metrics.tile) return;
    const stride = metrics.tile + metrics.gap;

    for (let pos = 0; pos < tiles.length; pos += 1) {
      const value = tiles[pos];
      if (!value) continue;
      const el = tileEls.get(value);
      if (!el) continue;

      const row = Math.floor(pos / size);
      const col = pos % size;
      const x = col * stride;
      const y = row * stride;

      el.dataset.pos = String(pos);
      el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      el.setAttribute(
        'aria-label',
        `数字 ${value}，第 ${row + 1} 行第 ${col + 1} 列${pos === value - 1 ? '，已归位' : ''}`
      );
    }
  }

  /* ======================================================================
     打乱：从复原状态做随机合法移动，保证一定有解
     ====================================================================== */

  function neighborPositions(index) {
    const n = size;
    const row = Math.floor(index / n);
    const col = index % n;
    const list = [];
    if (row > 0) list.push(index - n);
    if (row < n - 1) list.push(index + n);
    if (col > 0) list.push(index - 1);
    if (col < n - 1) list.push(index + 1);
    return list;
  }

  function generateShuffle() {
    const n = size;
    const total = n * n;
    const level = LEVELS[size];
    let fallback = null;

    for (let attempt = 0; attempt < 120; attempt += 1) {
      const arr = Array.from({ length: total }, (_, index) => (index === total - 1 ? 0 : index + 1));
      let blankPos = total - 1;
      let previousBlank = -1;

      for (let step = 0; step < level.shuffleWalk; step += 1) {
        const options = neighborPositions(blankPos).filter((pos) => pos !== previousBlank);
        const pick = options[Math.floor(Math.random() * options.length)];
        arr[blankPos] = arr[pick];
        arr[pick] = 0;
        previousBlank = blankPos;
        blankPos = pick;
      }

      let correct = 0;
      for (let pos = 0; pos < total; pos += 1) {
        if (arr[pos] === pos + 1) correct += 1;
      }

      const isDone = blankPos === total - 1 && correct === total - 1;
      if (isDone) continue;

      if (correct >= level.minCorrect && correct <= level.maxCorrect) {
        return { arr, blank: blankPos };
      }

      if (!fallback) {
        fallback = { arr: arr.slice(), blank: blankPos };
      }
    }

    if (fallback) return fallback;

    /* 理论上不会执行到这里：从终局做一步合法移动，保证有解且未完成 */
    const arr = Array.from({ length: total }, (_, index) => (index === total - 1 ? 0 : index + 1));
    const options = neighborPositions(total - 1);
    const pick = options[Math.floor(Math.random() * options.length)];
    arr[total - 1] = arr[pick];
    arr[pick] = 0;
    return { arr, blank: pick };
  }

  /* ======================================================================
     新一局
     ====================================================================== */

  function newRound(nextSize = size) {
    window.clearTimeout(winTimer);
    stopAuto({ resetHint: false });
    roundId += 1;
    resetHintState();
    autoUsed = false;

    size = LEVELS[nextSize] ? nextSize : 3;
    solved = false;
    moves = 0;
    startedAt = null;
    finalMs = 0;
    lastSwipeAt = -Infinity;
    swipeStart = null;

    const shuffled = generateShuffle();
    tiles = shuffled.arr;
    blank = shuffled.blank;

    buildBoard();
    measureBoard();
    applyCorrectStates();
    updateCounters();
    updateLevelUI();

    writeStore(STORAGE.size, size);

    try {
      const url = new URL(window.location.href);
      if (size === 3) url.searchParams.delete('size');
      else url.searchParams.set('size', String(size));
      window.history.replaceState(null, '', url);
    } catch (error) {
      /* file:// 等环境可能不允许修改地址 */
    }
  }

  function updateCounters() {
    const correct = countCorrect();
    els.stepCount.textContent = String(moves);
    els.correctCount.textContent = `${correct}/${size * size - 1}`;
  }

  function countCorrect() {
    let count = 0;
    for (let pos = 0; pos < tiles.length; pos += 1) {
      if (tiles[pos] === pos + 1) count += 1;
    }
    return count;
  }

  function collectCorrect() {
    const set = new Set();
    for (let pos = 0; pos < tiles.length; pos += 1) {
      if (tiles[pos] === pos + 1) set.add(tiles[pos]);
    }
    return set;
  }

  function applyCorrectStates() {
    for (let pos = 0; pos < tiles.length; pos += 1) {
      const value = tiles[pos];
      if (!value) continue;
      const el = tileEls.get(value);
      if (!el) continue;
      el.classList.toggle('is-correct', value === pos + 1);
    }
  }

  function defaultHintText() {
    return `点数字块滑入空格，把 1-${LEVELS[size].total} 复原`;
  }

  function updateLevelUI() {
    const level = LEVELS[size];
    els.hint.textContent = defaultHintText();
    els.hint.classList.remove('is-hint');
    els.diffCurrent.textContent = `${size}×${size} · ${level.label}`;
    els.difficultyBtn.setAttribute('aria-label', `当前难度 ${size}乘${size}${level.label}，点击挑战其他难度`);

    els.levelList.querySelectorAll('.level-option').forEach((option) => {
      const active = Number(option.dataset.size) === size;
      option.classList.toggle('is-active', active);
      option.setAttribute('aria-pressed', String(active));
    });
  }

  /* ======================================================================
     移动逻辑
     ====================================================================== */

  function isSolved() {
    if (blank !== tiles.length - 1) return false;
    for (let pos = 0; pos < tiles.length - 1; pos += 1) {
      if (tiles[pos] !== pos + 1) return false;
    }
    return true;
  }

  function attemptMove(pos) {
    if (solved || !Number.isInteger(pos) || pos < 0 || pos >= tiles.length) return false;
    if (pos === blank) return false;

    const n = size;
    const blankRow = Math.floor(blank / n);
    const blankCol = blank % n;
    const row = Math.floor(pos / n);
    const col = pos % n;
    let count = 0;
    const movedValues = [];

    if (row === blankRow) {
      const direction = col > blankCol ? 1 : -1;
      for (let c = blankCol + direction; ; c += direction) {
        const from = row * n + c;
        const to = row * n + c - direction;
        movedValues.push(tiles[from]);
        tiles[to] = tiles[from];
        count += 1;
        if (from === pos) break;
      }
      tiles[pos] = 0;
    } else if (col === blankCol) {
      const direction = row > blankRow ? 1 : -1;
      for (let r = blankRow + direction; ; r += direction) {
        const from = r * n + col;
        const to = (r - direction) * n + col;
        movedValues.push(tiles[from]);
        tiles[to] = tiles[from];
        count += 1;
        if (from === pos) break;
      }
      tiles[pos] = 0;
    } else {
      nudgeTile(pos);
      return false;
    }

    const beforeCorrect = collectCorrect();

    blank = pos;
    moves += count;
    if (startedAt === null) startedAt = performance.now();

    renderPositions();
    handleHintAfterMove(count, movedValues);
    const newlyCorrect = refreshCorrectStates(beforeCorrect);

    bump(els.stepCount);
    if (newlyCorrect > 0) bump(els.correctCount);
    els.stepCount.textContent = String(moves);
    els.correctCount.textContent = `${countCorrect()}/${n * n - 1}`;

    Sound.slide(count);
    vibrate(count > 1 ? 10 : 6);
    if (newlyCorrect > 0) Sound.correct();

    if (isSolved()) handleSolved();
    return true;
  }

  function refreshCorrectStates(previousCorrect = null) {
    let newlyCorrect = 0;

    for (let pos = 0; pos < tiles.length; pos += 1) {
      const value = tiles[pos];
      if (!value) continue;
      const el = tileEls.get(value);
      if (!el) continue;

      const isCorrect = value === pos + 1;
      el.classList.toggle('is-correct', isCorrect);

      if (isCorrect && previousCorrect && !previousCorrect.has(value)) {
        newlyCorrect += 1;
        el.classList.remove('just-correct');
        void el.offsetWidth;
        el.classList.add('just-correct');
        window.setTimeout(() => el.classList.remove('just-correct'), 500);
      }
    }

    return newlyCorrect;
  }

  function nudgeTile(pos) {
    const value = tiles[pos];
    if (!value) return;
    const el = tileEls.get(value);
    if (!el) return;
    el.classList.remove('is-blocked');
    void el.offsetWidth;
    el.classList.add('is-blocked');
    window.setTimeout(() => el.classList.remove('is-blocked'), 320);
  }

  function swipeMove(direction) {
    if (solved) return;
    if (autoState !== 'idle') stopAuto();
    const n = size;
    const row = Math.floor(blank / n);
    const col = blank % n;
    let target = -1;

    if (direction === 'left' && col < n - 1) target = blank + 1;
    else if (direction === 'right' && col > 0) target = blank - 1;
    else if (direction === 'up' && row < n - 1) target = blank + n;
    else if (direction === 'down' && row > 0) target = blank - n;

    if (target >= 0) attemptMove(target);
  }

  function onTileClick(event) {
    if (performance.now() - lastSwipeAt < CLICK_AFTER_SWIPE_MS) return;
    if (autoState !== 'idle') stopAuto();
    const pos = Number(event.currentTarget.dataset.pos);
    Sound.unlock();
    attemptMove(pos);
  }

  /* ======================================================================
     提示：根据当前排列求解，高亮下一步该滑的数字块
     ====================================================================== */

  const DIR_LABEL = { left: '左', right: '右', up: '上', down: '下' };
  const HINT_ARROW_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12h14"/><path d="m12.5 6 6 6-6 6"/></svg>';

  function boardKey() {
    return tiles.join(',');
  }

  function resetHintState() {
    hint = null;
    activeHint = null;
    if (els.hint) els.hint.classList.remove('is-hint');
    if (els.hintBtn) els.hintBtn.classList.remove('is-active');
  }

  function clearHintVisual() {
    if (activeHint) {
      const el = tileEls.get(activeHint.value);
      if (el) {
        el.classList.remove('is-hint');
        delete el.dataset.hintDir;
        const arrow = el.querySelector('.hint-arrow');
        if (arrow) arrow.remove();
      }
      activeHint = null;
    }
    if (els.hintBtn) els.hintBtn.classList.remove('is-active');
    if (els.hint) {
      els.hint.classList.remove('is-hint');
      els.hint.textContent = defaultHintText();
    }
  }

  function handleHintAfterMove(count, movedValues) {
    if (!hint && !activeHint) return;

    let followed = false;
    if (hint && Array.isArray(hint.moves) && count <= hint.moves.length) {
      followed = true;
      for (let i = 0; i < count; i += 1) {
        if (movedValues[i] !== hint.moves[i]) {
          followed = false;
          break;
        }
      }
    }

    if (followed) {
      /* 玩家正好按提示走了：直接截短已知解法，下一步提示无需重新计算 */
      hint.moves.splice(0, count);
      hint.key = boardKey();
    } else {
      hint = null;
    }

    clearHintVisual();
  }

  function showHint() {
    if (solved) {
      showToast('已经复原啦，重新打乱再挑战吧');
      return;
    }
    if (autoState === 'running') {
      showToast('自动进行中，先暂停再点提示');
      return;
    }
    if (autoState === 'paused') stopAuto();

    const key = boardKey();

    if (!hint || hint.key !== key || !Array.isArray(hint.moves) || hint.moves.length === 0) {
      if (!window.HrdSolver || typeof window.HrdSolver.solve !== 'function') {
        showToast('提示功能加载失败，请刷新页面重试');
        return;
      }

      let result = null;
      try {
        result = window.HrdSolver.solve(size, tiles.slice());
      } catch (error) {
        result = null;
      }

      if (!result || !Array.isArray(result.moves) || result.moves.length === 0) {
        if (isSolved()) {
          showToast('已经复原啦，重新打乱再挑战吧');
        } else {
          showToast('暂时没算出提示，请再试一次');
        }
        return;
      }

      hint = { key, moves: result.moves.slice() };
    }

    const value = hint.moves[0];
    const pos = tiles.indexOf(value);
    let dir = null;

    if (pos >= 0 && pos !== blank) {
      const dRow = Math.floor(blank / size) - Math.floor(pos / size);
      const dCol = (blank % size) - (pos % size);
      if (dRow === 0 && dCol === 1) dir = 'right';
      else if (dRow === 0 && dCol === -1) dir = 'left';
      else if (dCol === 0 && dRow === 1) dir = 'down';
      else if (dCol === 0 && dRow === -1) dir = 'up';
    }

    if (!dir) {
      hint = null;
      showToast('提示出了点小差，请再试一次');
      return;
    }

    const repeated = Boolean(activeHint && activeHint.value === value && activeHint.dir === dir);
    clearHintVisual();

    const el = tileEls.get(value);
    if (el) {
      el.dataset.hintDir = dir;
      el.classList.add('is-hint');
      const face = el.querySelector('.tile-face');
      if (face) {
        const arrow = document.createElement('span');
        arrow.className = 'hint-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.innerHTML = HINT_ARROW_SVG;
        face.appendChild(arrow);
      }
    }

    activeHint = { value, dir };
    els.hint.textContent = `下一步：把 ${value} 向${DIR_LABEL[dir]}滑`;
    els.hint.classList.add('is-hint');
    els.hintBtn.classList.add('is-active');

    Sound.tick();
    vibrate(6);
    if (repeated) showToast(`先按提示滑动高亮的 ${value} 哦`);
  }

  /* ======================================================================
     自动：从当前局面求解，按固定节奏一步步滑入空格
     ====================================================================== */

  function autoRemaining() {
    if (!autoPlan || !Array.isArray(autoPlan.moves)) return 0;
    return Math.max(0, autoPlan.moves.length - autoPlan.index);
  }

  function updateAutoUI() {
    if (!els.autoBtn || !els.autoLabel) return;
    const running = autoState === 'running';
    const paused = autoState === 'paused';
    els.autoBtn.classList.toggle('is-active', running);
    els.autoBtn.classList.toggle('is-running', running);
    els.autoBtn.classList.toggle('is-paused', paused);
    els.autoBtn.setAttribute('aria-pressed', String(running));
    els.autoLabel.textContent = running ? '暂停' : paused ? '继续' : '自动';
    const label = running ? '暂停自动复原' : paused ? '继续自动复原' : '自动复原';
    els.autoBtn.setAttribute('aria-label', label);
    els.autoBtn.title = `${label}（快捷键 A）`;
  }

  function updateAutoHint() {
    if (autoState === 'idle') return;
    const hasPlan = Boolean(autoPlan && Array.isArray(autoPlan.moves));
    if (autoState === 'running') {
      els.hint.textContent = hasPlan ? `自动复原中 · 还剩 ${autoRemaining()} 步` : '自动复原中 · 正在规划…';
    } else {
      els.hint.textContent = hasPlan ? `自动已暂停 · 还剩 ${autoRemaining()} 步` : '自动已暂停';
    }
    els.hint.classList.remove('is-hint');
  }

  function clearAutoTimer() {
    if (autoTimer) {
      window.clearTimeout(autoTimer);
      autoTimer = 0;
    }
  }

  function autoStepDelay() {
    // 所有难度统一节奏：每步 520ms，和 3×3 一致
    return 520;
  }

  function scheduleAuto(delay) {
    clearAutoTimer();
    const round = roundId;
    autoTimer = window.setTimeout(() => {
      autoTimer = 0;
      if (autoState !== 'running' || !autoPlan || autoPlan.round !== round || round !== roundId) return;
      if (solved) {
        finishAuto();
        return;
      }
      if (!Array.isArray(autoPlan.moves)) planAuto();
      else stepAuto();
    }, Math.max(0, delay));
  }

  function planAuto() {
    if (autoState !== 'running' || !autoPlan || autoPlan.round !== roundId) return;
    if (!window.HrdSolver || typeof window.HrdSolver.solve !== 'function') {
      stopAuto({ notice: '自动功能加载失败，请刷新页面重试' });
      return;
    }

    let result = null;
    try {
      result = window.HrdSolver.solve(size, tiles.slice());
    } catch (error) {
      result = null;
    }

    if (autoState !== 'running' || !autoPlan || autoPlan.round !== roundId) return;

    if (!result || !Array.isArray(result.moves) || result.moves.length === 0) {
      if (isSolved()) finishAuto();
      else stopAuto({ notice: '暂时没算出解法，请再试一次' });
      return;
    }

    autoPlan.moves = result.moves.slice();
    autoPlan.index = 0;
    updateAutoHint();
    scheduleAuto(Math.min(320, autoStepDelay()));
  }

  function stepAuto() {
    if (autoState !== 'running' || !autoPlan || autoPlan.round !== roundId || solved) return;

    const moves = autoPlan.moves;
    if (!Array.isArray(moves) || autoPlan.index >= moves.length) {
      if ((autoPlan.replans || 0) >= 2) {
        stopAuto({ notice: '自动中断了，请再试一次' });
        return;
      }
      autoPlan.replans = (autoPlan.replans || 0) + 1;
      autoPlan.moves = null;
      autoPlan.index = 0;
      planAuto();
      return;
    }

    const value = moves[autoPlan.index];
    const pos = tiles.indexOf(value);
    const blankRow = Math.floor(blank / size);
    const blankCol = blank % size;
    const row = pos >= 0 ? Math.floor(pos / size) : -2;
    const col = pos >= 0 ? pos % size : -2;
    const adjacent = pos >= 0 && pos !== blank && Math.abs(row - blankRow) + Math.abs(col - blankCol) === 1;

    if (!adjacent) {
      if ((autoPlan.replans || 0) >= 2) {
        stopAuto({ notice: '自动中断了，请再试一次' });
        return;
      }
      autoPlan.replans = (autoPlan.replans || 0) + 1;
      autoPlan.moves = null;
      autoPlan.index = 0;
      planAuto();
      return;
    }

    if (!autoUsed) autoUsed = true;
    const moved = attemptMove(pos);
    if (!moved) {
      stopAuto({ notice: '自动中断了，请再试一次' });
      return;
    }

    autoPlan.index += 1;
    if (solved) {
      finishAuto();
      return;
    }
    if (autoState !== 'running') return;

    updateAutoHint();
    scheduleAuto(autoStepDelay());
  }

  function startAuto() {
    if (solved) {
      showToast('已经复原啦，重新打乱再挑战吧');
      return;
    }

    let precomputed = null;
    if (hint && hint.key === boardKey() && Array.isArray(hint.moves) && hint.moves.length > 0) {
      precomputed = hint.moves.slice();
    }

    clearHintVisual();
    hint = null;

    autoState = 'running';
    autoPlan = { moves: precomputed, index: 0, round: roundId, replans: 0 };
    updateAutoUI();
    updateAutoHint();
    Sound.unlock();
    vibrate(6);
    scheduleAuto(precomputed ? Math.min(300, autoStepDelay()) : 30);
  }

  function pauseAuto(showNotice = true) {
    if (autoState !== 'running') return;
    clearAutoTimer();
    autoState = 'paused';
    updateAutoUI();
    updateAutoHint();
    if (showNotice) showToast('已暂停自动，点「继续」接着拼');
  }

  function resumeAuto() {
    if (autoState !== 'paused') return;
    autoState = 'running';
    updateAutoUI();
    updateAutoHint();
    if (autoPlan && Array.isArray(autoPlan.moves)) scheduleAuto(Math.min(240, autoStepDelay()));
    else scheduleAuto(30);
  }

  function finishAuto() {
    clearAutoTimer();
    autoState = 'idle';
    autoPlan = null;
    updateAutoUI();
    if (!hint && !activeHint) {
      els.hint.textContent = defaultHintText();
      els.hint.classList.remove('is-hint');
    }
  }

  function stopAuto({ notice = '', resetHint = true } = {}) {
    clearAutoTimer();
    autoState = 'idle';
    autoPlan = null;
    updateAutoUI();
    if (resetHint && !hint && !activeHint) {
      els.hint.textContent = defaultHintText();
      els.hint.classList.remove('is-hint');
    }
    if (notice) showToast(notice);
  }

  function toggleAuto() {
    Sound.unlock();
    if (autoState === 'running') {
      pauseAuto(true);
      return;
    }
    if (autoState === 'paused') {
      resumeAuto();
      return;
    }
    startAuto();
  }

  /* ======================================================================
     通关处理
     ====================================================================== */

  function handleSolved() {
    solved = true;
    finalMs = startedAt === null ? 0 : Math.max(0, performance.now() - startedAt);

    const previousBest = Object.prototype.hasOwnProperty.call(best, size) ? best[size] : null;
    const usedAuto = autoUsed;
    const isRecord = !usedAuto && (previousBest === null || moves < previousBest);
    if (isRecord) {
      best[size] = moves;
      writeStore(STORAGE.best, best);
      renderBestLabels();
    }

    const currentRound = roundId;
    window.clearTimeout(winTimer);
    winTimer = window.setTimeout(() => {
      if (currentRound !== roundId) return;
      openWinDialog({ isRecord, previousBest, usedAuto });
    }, 520);
  }

  function openWinDialog({ isRecord, previousBest, usedAuto = false }) {
    els.winMoves.textContent = String(moves);
    els.winTime.textContent = formatTime(finalMs);
    els.winBest.textContent = best[size] ? `${best[size]} 步` : '暂无';
    els.winSub.textContent = LEVELS[size].winLine;
    els.winNextBtn.textContent = size < 5 ? `挑战 ${size + 1}×${size + 1}` : '更换难度';

    els.recordBadge.hidden = false;
    if (usedAuto) {
      els.recordBadge.className = 'record-badge is-plain';
      els.recordBadge.textContent = '含自动步骤 · 不计入个人最佳';
    } else if (isRecord) {
      els.recordBadge.className = 'record-badge is-record';
      els.recordBadge.textContent = previousBest === null
        ? '首次通关 · 已记录最佳成绩'
        : `新纪录 · 比之前少了 ${previousBest - moves} 步`;
    } else {
      els.recordBadge.className = 'record-badge is-plain';
      els.recordBadge.textContent = `距离个人最佳还差 ${moves - best[size]} 步`;
    }

    openOverlay(els.winOverlay, els.winCard);
    launchConfetti();
    Sound.win();
    vibrate([16, 40, 22, 40, 34]);
  }

  function launchConfetti() {
    els.confetti.replaceChildren();
    window.clearTimeout(confettiTimer);

    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const colors = ['#f6cc7d', '#e9a34b', '#a9c96b', '#fff1d2', '#d77b41', '#c98d4e'];
    const count = window.innerWidth < 520 ? 34 : 54;
    const fragment = document.createDocumentFragment();

    for (let i = 0; i < count; i += 1) {
      const piece = document.createElement('i');
      const round = Math.random() < 0.26;
      const width = round ? 7 + Math.random() * 5 : 5 + Math.random() * 5;
      const height = round ? width : 10 + Math.random() * 8;

      piece.className = 'confetti-piece';
      piece.style.setProperty('--x', `${(Math.random() * 100).toFixed(2)}%`);
      piece.style.setProperty('--w', `${width.toFixed(1)}px`);
      piece.style.setProperty('--h', `${height.toFixed(1)}px`);
      piece.style.setProperty('--br', round ? '50%' : '2px');
      piece.style.setProperty('--c', colors[i % colors.length]);
      piece.style.setProperty('--dur', `${(2300 + Math.random() * 1500).toFixed(0)}ms`);
      piece.style.setProperty('--delay', `${(Math.random() * 420).toFixed(0)}ms`);
      piece.style.setProperty('--drift', `${((Math.random() - 0.5) * 240).toFixed(0)}px`);
      piece.style.setProperty('--spin', `${((Math.random() > 0.5 ? 1 : -1) * (360 + Math.random() * 880)).toFixed(0)}deg`);
      fragment.appendChild(piece);
    }

    els.confetti.appendChild(fragment);
    confettiTimer = window.setTimeout(() => {
      els.confetti.replaceChildren();
    }, 4600);
  }

  /* ======================================================================
     遮罩层与底部面板
     ====================================================================== */

  function syncBodyScroll() {
    const anyOpen =
      (!els.winOverlay.hidden && els.winOverlay.classList.contains('is-open')) ||
      (!els.sheetOverlay.hidden && els.sheetOverlay.classList.contains('is-open'));
    document.body.classList.toggle('no-scroll', anyOpen);
  }

  function openOverlay(overlay, focusTarget) {
    window.clearTimeout(overlayTimers.get(overlay));
    hideToast();
    const active = document.activeElement;
    lastFocused = active instanceof HTMLElement ? active : null;

    const wasHidden = overlay.hidden;
    overlay.hidden = false;
    if (wasHidden) void overlay.offsetWidth;
    overlay.classList.add('is-open');
    syncBodyScroll();

    if (focusTarget) {
      window.setTimeout(() => {
        if (!overlay.hidden) {
          try {
            focusTarget.focus({ preventScroll: true });
          } catch (error) {
            /* 忽略聚焦失败 */
          }
        }
      }, 70);
    }
  }

  function closeOverlay(overlay) {
    if (overlay.hidden) return;
    overlay.classList.remove('is-open');
    syncBodyScroll();

    const timer = window.setTimeout(() => {
      overlay.hidden = true;
      if (overlay === els.winOverlay) els.confetti.replaceChildren();
      syncBodyScroll();
      if (overlay === els.sheetOverlay) {
        const canRestore = lastFocused && document.contains(lastFocused) && lastFocused.offsetParent !== null;
        const target = canRestore ? lastFocused : els.difficultyBtn;
        if (target) {
          try {
            target.focus({ preventScroll: true });
          } catch (error) {
            /* 忽略聚焦失败 */
          }
        }
      }
    }, 310);

    overlayTimers.set(overlay, timer);
  }

  function openSheet(mode) {
    if (autoState === 'running') pauseAuto(false);
    const isDifficulty = mode === 'difficulty';
    els.difficultyView.hidden = !isDifficulty;
    els.helpView.hidden = isDifficulty;
    els.sheetKicker.textContent = isDifficulty ? '难度选择' : '玩法说明';
    els.sheetTitle.textContent = isDifficulty ? '挑战全难度' : '快速上手';
    els.sheet.scrollTop = 0;

    let focusTarget = els.sheetClose;
    if (isDifficulty) {
      focusTarget = els.levelList.querySelector('.level-option.is-active') || els.sheetClose;
    } else {
      focusTarget = els.helpDoneBtn;
    }

    Sound.unlock();
    openOverlay(els.sheetOverlay, focusTarget);
  }

  function closeSheet() {
    closeOverlay(els.sheetOverlay);
  }

  /* ======================================================================
     难度列表与最佳成绩
     ====================================================================== */

  function miniGrid(n) {
    const total = n * n;
    let cells = '';
    for (let i = 0; i < total; i += 1) {
      let cls = '';
      if (i === total - 1) cls = ' class="is-blank"';
      else if (i === total - 2) cls = ' class="is-green"';
      cells += `<i${cls}></i>`;
    }
    return `<span class="level-grid" style="--n:${n}" aria-hidden="true">${cells}</span>`;
  }

  function renderLevelList() {
    els.levelList.innerHTML = [3, 4, 5].map((n) => {
      const level = LEVELS[n];
      return `
        <button class="level-option" type="button" data-size="${n}" aria-pressed="false">
          ${miniGrid(n)}
          <span class="level-info">
            <span class="level-top"><strong>${level.label}</strong><em>${level.tier}</em></span>
            <span class="level-desc">${n}×${n} 棋盘 · 复原 1-${level.total}</span>
            <span class="level-best" data-best-for="${n}"></span>
          </span>
          <span class="level-check" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.3 4.3L19 7"/></svg>
          </span>
        </button>`;
    }).join('');
  }

  function renderBestLabels() {
    els.levelList.querySelectorAll('[data-best-for]').forEach((node) => {
      const n = Number(node.dataset.bestFor);
      node.textContent = best[n] ? `个人最佳 ${best[n]} 步` : '暂无通关记录';
    });
  }

  /* ======================================================================
     音效开关
     ====================================================================== */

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
      Sound.tick();
      showToast('音效已开启');
    } else {
      showToast('音效已关闭');
    }
  }

  /* ======================================================================
     事件绑定
     ====================================================================== */

  function bindEvents() {
    els.hintBtn.addEventListener('click', () => {
      Sound.unlock();
      showHint();
    });

    els.autoBtn.addEventListener('click', toggleAuto);

    els.shuffleBtn.addEventListener('click', () => {
      Sound.unlock();
      newRound(size);
      Sound.shuffle();
      vibrate(8);

      els.shuffleBtn.classList.remove('is-spinning');
      void els.shuffleBtn.offsetWidth;
      els.shuffleBtn.classList.add('is-spinning');
      window.clearTimeout(shuffleIconTimer);
      shuffleIconTimer = window.setTimeout(() => els.shuffleBtn.classList.remove('is-spinning'), 560);

      showToast('已重新打乱，步数已清零');
    });

    els.difficultyBtn.addEventListener('click', () => openSheet('difficulty'));
    els.helpBtn.addEventListener('click', () => openSheet('help'));
    els.sheetClose.addEventListener('click', closeSheet);
    els.helpDoneBtn.addEventListener('click', closeSheet);

    els.levelList.addEventListener('click', (event) => {
      const option = event.target.closest('.level-option');
      if (!option) return;
      const nextSize = Number(option.dataset.size);
      if (!LEVELS[nextSize]) return;

      if (nextSize === size) {
        closeSheet();
        showToast(`当前已是 ${size}×${size} · ${LEVELS[size].label}`);
        return;
      }

      Sound.unlock();
      newRound(nextSize);
      closeSheet();
      Sound.shuffle();
      vibrate(8);
      showToast(`已切换至 ${nextSize}×${nextSize} · ${LEVELS[nextSize].label}`);
    });

    els.soundBtn.addEventListener('click', toggleSound);

    els.sheetOverlay.addEventListener('click', (event) => {
      if (event.target === els.sheetOverlay) closeSheet();
    });

    els.winAgainBtn.addEventListener('click', () => {
      Sound.unlock();
      closeOverlay(els.winOverlay);
      newRound(size);
      Sound.shuffle();
      showToast('新的一局，开始吧');
    });

    els.winNextBtn.addEventListener('click', () => {
      Sound.unlock();
      if (size < 5) {
        const nextSize = size + 1;
        closeOverlay(els.winOverlay);
        newRound(nextSize);
        Sound.shuffle();
        showToast(`已切换至 ${nextSize}×${nextSize} · ${LEVELS[nextSize].label}`);
      } else {
        closeOverlay(els.winOverlay);
        window.setTimeout(() => openSheet('difficulty'), 300);
      }
    });

    els.copyUrlBtn.addEventListener('click', copyLanUrl);

    /* 指针滑动 */
    els.board.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      swipeStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });

    window.addEventListener('pointerup', (event) => {
      if (!swipeStart || event.pointerId !== swipeStart.id) return;
      const start = swipeStart;
      swipeStart = null;

      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD) return;

      lastSwipeAt = performance.now();
      if (!els.winOverlay.hidden || !els.sheetOverlay.hidden) return;

      const direction = Math.abs(dx) >= Math.abs(dy)
        ? (dx < 0 ? 'left' : 'right')
        : (dy < 0 ? 'up' : 'down');

      Sound.unlock();
      swipeMove(direction);
    });

    window.addEventListener('pointercancel', (event) => {
      if (swipeStart && event.pointerId === swipeStart.id) swipeStart = null;
    });

    /* 首次交互时唤醒音频上下文 */
    window.addEventListener('pointerdown', () => Sound.unlock(), { capture: true, passive: true });

    /* 切到后台时暂停自动，回来后可手动继续 */
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && autoState === 'running') pauseAuto(false);
    });

    /* 键盘 */
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (!els.sheetOverlay.hidden) closeSheet();
        return;
      }

      if (!els.winOverlay.hidden || !els.sheetOverlay.hidden) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const keyMap = {
        ArrowLeft: 'left',
        ArrowRight: 'right',
        ArrowUp: 'up',
        ArrowDown: 'down'
      };

      if (keyMap[event.key]) {
        event.preventDefault();
        Sound.unlock();
        swipeMove(keyMap[event.key]);
        return;
      }

      if (event.key === 'h' || event.key === 'H') {
        event.preventDefault();
        els.hintBtn.click();
        return;
      }

      if (event.key === 'a' || event.key === 'A') {
        event.preventDefault();
        els.autoBtn.click();
        return;
      }

      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        els.shuffleBtn.click();
      }
    });
  }

  async function copyLanUrl() {
    const text = (els.lanUrl.textContent || '').trim();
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
        /* 使用当前地址 */
      }
    }
    const pathPart = window.location.pathname.replace(/index\.html$/, '');
    const target = `${base.replace(/\/$/, '')}${pathPart}${pathPart.endsWith('/') ? '' : '/'}`;
    els.lanUrl.textContent = target;

    /* 路由器重新分配 IP 后，桌面端二维码也跟着更新 */
    if (els.qrImg) {
      const qrImage = buildQrImage(target);
      if (qrImage) els.qrImg.src = qrImage;
    }
  }

  /* ======================================================================
     尺寸监听
     ====================================================================== */

  function watchResize() {
    if ('ResizeObserver' in window) {
      let rafId = 0;
      const observer = new ResizeObserver(() => {
        window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => measureBoard());
      });
      observer.observe(els.board);
    } else {
      window.addEventListener('resize', () => measureBoard());
    }
  }

  /* ======================================================================
     启动
     ====================================================================== */

  function init() {
    applySoundUI();
    renderLevelList();
    renderBestLabels();
    bindEvents();

    const params = new URLSearchParams(window.location.search);
    const querySize = Number(params.get('size'));
    const storedSize = Number(readStore(STORAGE.size, 3));
    const initialSize = LEVELS[querySize] ? querySize : (LEVELS[storedSize] ? storedSize : 3);

    newRound(initialSize);
    renderBestLabels();
    watchResize();
    refreshLanUrl();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
