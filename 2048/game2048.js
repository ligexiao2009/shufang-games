/* ==========================================================================
   2048 · 木牌合数
   滑动 / 方向键 / WASD 推动木牌，相同数字合并，目标 2048
   ========================================================================== */

(function () {
  'use strict';

  const ENGINE = window.Game2048Engine;
  const TARGET = 2048;

  const STORAGE = {
    best: 'yc.2048.best.v1',
    sound: 'yc.2048.sound.v1'
  };

  const SLIDE_MS = 135;       // 与 CSS 中 .tile 的 left/top 过渡时长保持一致
  const WIN_DELAY = 460;      // 合出 2048 后稍等一拍再弹提示
  const OVER_DELAY = 560;     // 无路可走后稍等一拍再弹结算
  const OVERLAY_HIDE_MS = 280;
  const SWIPE_MIN = 20;       // 判定为滑动的最小位移（px）
  const DIAGONAL_BIAS = 0;

  const HINT_DEFAULT = '滑动或按方向键，相同的木牌相撞会合成一块';
  const HINT_OVER = '没有可以移动的木牌了';
  const HINT_OVER_UNDO = '没有可以移动的木牌了 · 点「撤回」可以回退一步';

  const KEY_DIRS = {
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
    w: 'up',
    s: 'down',
    a: 'left',
    d: 'right',
    W: 'up',
    S: 'down',
    A: 'left',
    D: 'right'
  };

  const $ = (selector) => document.querySelector(selector);

  const els = {
    soundBtn: $('#soundBtn'),
    helpBtn: $('#helpBtn'),
    board: $('#board'),
    slots: $('#boardSlots'),
    tiles: $('#boardTiles'),
    scoreBox: $('#scoreBox'),
    bestBox: $('#bestBox'),
    scoreValue: $('#scoreValue'),
    bestValue: $('#bestValue'),
    hint: $('#hint'),
    undoBtn: $('#undoBtn'),
    restartBtn: $('#restartBtn'),
    goalTile: $('#goalTile'),
    goalFill: $('#goalFill'),
    toast: $('#toast'),
    resultOverlay: $('#resultOverlay'),
    resultCard: $('#resultCard'),
    resultKicker: $('#resultKicker'),
    resultTitle: $('#resultTitle'),
    resultSub: $('#resultSub'),
    resultScore: $('#resultScore'),
    resultMax: $('#resultMax'),
    resultMoves: $('#resultMoves'),
    resultRecord: $('#resultRecord'),
    resultPrimary: $('#resultPrimary'),
    resultGhost: $('#resultGhost'),
    helpOverlay: $('#helpOverlay'),
    helpSheet: $('#helpSheet'),
    helpClose: $('#helpClose'),
    helpDone: $('#helpDone'),
    copyUrlBtn: $('#copyUrlBtn'),
    lanUrl: $('#lanUrl'),
    qrImg: $('.qr-card img')
  };

  /* ======================================================================
     本地存储
     ====================================================================== */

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

  let best = (() => {
    const stored = Number(readStore(STORAGE.best, 0));
    return Number.isFinite(stored) && stored > 0 ? Math.floor(stored) : 0;
  })();

  let soundOn = readStore(STORAGE.sound, true) !== false;

  function formatNumber(value) {
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /* ======================================================================
     音效（Web Audio 实时合成，不依赖音频文件）
     ====================================================================== */

  const Sound = (() => {
    let ctx = null;
    let noiseSeed = 0x9e3779b9;

    /* 自带小噪声发生器，不消耗 Math.random，避免和发牌随机数互相干扰 */
    function nextNoise() {
      noiseSeed = (Math.imul(noiseSeed, 1664525) + 1013904223) >>> 0;
      return noiseSeed / 2147483648 - 1;
    }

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
          data[i] = nextNoise() * Math.pow(1 - i / length, 3);
        }
        const src = audio.createBufferSource();
        src.buffer = buffer;
        const filter = audio.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = freq || 1200;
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

    /* 木牌数字越大，合并音越高（4 → 523Hz 起，逐级上行） */
    const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760, 1975.53, 2093];

    return {
      unlock() {
        ensure();
      },
      click() {
        tone(620, 0, 0.045, 'sine', 0.018);
      },
      slide() {
        knock(0, 0.03, 0.036, 1000);
        tone(196, 0, 0.055, 'triangle', 0.03, 150);
      },
      bump() {
        tone(130, 0, 0.06, 'sine', 0.02, 96);
        knock(0, 0.02, 0.016, 520);
      },
      merge(values) {
        const top = values.length ? Math.max.apply(null, values) : 4;
        const step = Math.max(0, Math.min(SCALE.length - 1, Math.round(Math.log2(top)) - 2));
        knock(0, 0.03, 0.04, 1700);
        tone(SCALE[step], 0, 0.17, 'triangle', 0.048);
        tone(SCALE[step] * 2, 0.012, 0.1, 'sine', 0.012);
        if (values.length > 1) {
          tone(SCALE[Math.min(SCALE.length - 1, step + 2)], 0.055, 0.14, 'sine', 0.022);
        }
      },
      record(after) {
        const offset = after || 0;
        [880, 1174.66, 1567.98].forEach((freq, index) => {
          tone(freq, offset + index * 0.075, 0.24, 'sine', 0.028);
        });
      },
      undo() {
        tone(440, 0, 0.08, 'sine', 0.026, 330);
        tone(330, 0.07, 0.1, 'sine', 0.022, 247);
      },
      win() {
        [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98].forEach((freq, index) => {
          tone(freq, index * 0.1, 0.52, 'triangle', 0.038);
          tone(freq * 2, index * 0.1 + 0.012, 0.3, 'sine', 0.011);
        });
      },
      over() {
        tone(392, 0, 0.2, 'triangle', 0.032, 349.23);
        tone(311.13, 0.16, 0.26, 'triangle', 0.028, 261.63);
        tone(196, 0.32, 0.44, 'sine', 0.03, 164.81);
      }
    };
  })();

  /* 页面逻辑里只有规则引擎会消耗 Math.random，
     注入固定随机数时整局发牌序列是完全可复现的（测试用）。 */

  /* ======================================================================
     运行状态
     ====================================================================== */

  let game = null;
  const tileEls = new Map();   // tile id → 元素
  let mergeTimer = 0;
  let pendingFinish = null;    // 滑动结束后的收尾（移除幽灵牌、目标牌翻倍并弹一下）
  let dialogTimer = 0;
  let pendingDialog = null;    // 'win' | 'over'：已触发、等待弹出
  let deferredResult = null;   // 帮助面板挡在前面时，稍后再弹的结果
  let resultMode = null;       // 当前结果弹层：'win' | 'over'
  let toastTimer = 0;
  let recordBaseline = 0;      // 本局开始时的历史最佳
  let recordToasted = false;   // 本局是否已经提示过「刷新纪录」

  /* ======================================================================
     悬浮提示与提示条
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

  function setHint(text) {
    if (els.hint && els.hint.textContent !== text) els.hint.textContent = text;
  }

  /* ======================================================================
     弹层通用
     ====================================================================== */

  const hideTimers = new WeakMap();

  function isOpen(el) {
    return Boolean(el && !el.hidden && el.classList.contains('is-open'));
  }

  function hasOpenOverlay() {
    return isOpen(els.resultOverlay) || isOpen(els.helpOverlay);
  }

  function syncBodyScroll() {
    document.body.classList.toggle('no-scroll', hasOpenOverlay());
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
    }, OVERLAY_HIDE_MS);
    hideTimers.set(el, timer);
    syncBodyScroll();
  }

  /* ======================================================================
     棋盘与木牌渲染
     ====================================================================== */

  function buildSlots() {
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < 16; i += 1) {
      const slot = document.createElement('span');
      slot.className = 'board-slot';
      fragment.appendChild(slot);
    }
    els.slots.replaceChildren(fragment);
  }

  function fitTileFont() {
    if (!els.board || !els.tiles) return;
    const width = els.tiles.clientWidth;
    if (!width) return;
    els.board.style.setProperty('--tile-unit', `${(width * 0.108).toFixed(2)}px`);
  }

  function placeTile(el, r, c) {
    el.style.setProperty('--r', String(r));
    el.style.setProperty('--c', String(c));
    el.dataset.r = String(r);
    el.dataset.c = String(c);
  }

  function setTileValue(el, value) {
    const text = String(value);
    el.dataset.value = text;
    el.textContent = text;
    el.classList.remove('d1', 'd2', 'd3', 'd4', 'd5', 'is-ancient');
    el.classList.add(`d${Math.min(5, text.length)}`);
    if (value >= 8192) el.classList.add('is-ancient');
  }

  function createTileEl(tile) {
    const el = document.createElement('div');
    el.className = 'tile';
    el.dataset.id = String(tile.id);
    setTileValue(el, tile.value);
    placeTile(el, tile.r, tile.c);
    els.tiles.appendChild(el);
    tileEls.set(tile.id, el);
    return el;
  }

  function rebuildBoard(tiles, animate) {
    dropPendingVisuals();
    els.tiles.replaceChildren();
    tileEls.clear();
    tiles.forEach((tile) => {
      const el = createTileEl(tile);
      if (animate) el.classList.add('is-new');
    });
  }

  /* ---------- 滑动 / 合并动画的收尾控制 ---------- */

  function dropPendingVisuals() {
    window.clearTimeout(mergeTimer);
    mergeTimer = 0;
    pendingFinish = null;
  }

  function finalizePending() {
    window.clearTimeout(mergeTimer);
    mergeTimer = 0;
    if (pendingFinish) {
      const finish = pendingFinish;
      pendingFinish = null;
      finish();
    }
    tileEls.forEach((el) => el.classList.remove('is-new'));
  }

  function animateMove(res) {
    const st = game.getState();
    const spawnId = res.spawned ? res.spawned.id : -1;

    // 1. 仍在盘面上的木牌滑到新位置（目标牌此刻先保持旧数字，滑动结束后再翻倍）
    for (const tile of st.tiles) {
      if (tile.id === spawnId) continue;
      let el = tileEls.get(tile.id);
      if (!el) {
        el = createTileEl(tile);
        continue;
      }
      placeTile(el, tile.r, tile.c);
    }

    // 2. 被吞并的木牌：滑到目标格后移除
    const ghosts = [];
    res.merges.forEach((merge) => {
      const el = tileEls.get(merge.moverId);
      if (!el) return;
      tileEls.delete(merge.moverId);
      placeTile(el, merge.r, merge.c);
      el.classList.add('is-ghost');
      ghosts.push(el);
    });

    // 3. 新木牌（入场动画自带 85ms 延迟，落位后轻轻弹出）
    if (res.spawned) {
      const el = createTileEl(res.spawned);
      el.classList.add('is-new');
    }

    // 4. 滑动结束：移除幽灵牌，目标牌翻倍并弹一下
    const finish = () => {
      ghosts.forEach((el) => el.remove());
      res.merges.forEach((merge) => {
        const el = tileEls.get(merge.targetId);
        if (!el) return;
        setTileValue(el, merge.value);
        el.classList.remove('is-merged');
        void el.offsetWidth;
        el.classList.add('is-merged');
      });
      mergeTimer = 0;
      pendingFinish = null;
    };
    pendingFinish = finish;
    mergeTimer = window.setTimeout(finish, SLIDE_MS);
  }

  /* ======================================================================
     界面刷新
     ====================================================================== */

  function bump(el) {
    if (!el) return;
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  function bumpBoard() {
    if (!els.board) return;
    els.board.classList.remove('is-bump');
    void els.board.offsetWidth;
    els.board.classList.add('is-bump');
  }

  function updateScoreUI(options = {}) {
    const st = game.getState();
    els.scoreValue.textContent = formatNumber(st.score);
    els.bestValue.textContent = formatNumber(best);

    const isRecord = st.score > 0 && st.score >= best;
    els.bestBox.classList.toggle('is-record', isRecord);

    if (options.bumpScore) bump(els.scoreValue);
    if (options.bumpBest) bump(els.bestValue);

    const max = st.maxTile || 0;
    const text = String(max);
    els.goalTile.textContent = text;
    els.goalTile.dataset.value = String(max || 2);
    els.goalTile.dataset.digits = String(text.length);
    els.goalTile.classList.toggle('is-ancient', max >= 8192);
    if (options.bumpGoal) bump(els.goalTile);

    const progress = max > 1 ? Math.min(1, Math.log2(max) / Math.log2(TARGET)) : 0;
    els.goalFill.style.width = `${Math.max(6, Math.round(progress * 100))}%`;

    els.undoBtn.disabled = !st.canUndo || Boolean(pendingDialog);
  }

  /* ======================================================================
     开局 / 撤回
     ====================================================================== */

  function clearPendingDialog() {
    window.clearTimeout(dialogTimer);
    dialogTimer = 0;
    pendingDialog = null;
  }

  function scheduleDialog(mode, delay) {
    window.clearTimeout(dialogTimer);
    dialogTimer = window.setTimeout(() => {
      dialogTimer = 0;
      pendingDialog = null;
      showResult(mode);
    }, delay);
  }

  function newGame(options = {}) {
    const { silent = false, toastText = '', animate = true } = options;

    clearPendingDialog();
    deferredResult = null;
    resultMode = null;
    if (isOpen(els.resultOverlay)) closeOverlay(els.resultOverlay);

    game.newGame();
    recordBaseline = best;
    recordToasted = false;
    rebuildBoard(game.getState().tiles, animate);
    setHint(HINT_DEFAULT);
    updateScoreUI();
    if (!silent) Sound.click();
    if (toastText) showToast(toastText);
  }

  function performMove(dir) {
    if (!game || hasOpenOverlay() || pendingDialog) return false;
    finalizePending();
    Sound.unlock();

    const beforeMax = game.getState().maxTile;
    const beforeBest = best;
    const res = game.move(dir);

    if (!res.moved) {
      bumpBoard();
      Sound.bump();
      return false;
    }

    const st = game.getState();
    if (st.score > best) {
      best = st.score;
      writeStore(STORAGE.best, best);
    }
    const newRecord = !recordToasted && st.score > recordBaseline;
    if (newRecord) recordToasted = true;

    animateMove(res);
    updateScoreUI({
      bumpScore: res.gained > 0,
      bumpBest: best > beforeBest,
      bumpGoal: st.maxTile > beforeMax
    });

    if (res.merges.length) Sound.merge(res.merges.map((m) => m.value));
    else Sound.slide();

    if (newRecord) {
      Sound.record(0.14);
      showToast('刷新了最佳纪录！');
    }

    if (res.milestone) {
      pendingDialog = 'win';
      setHint(`合出了 ${res.milestone}！`);
      scheduleDialog('win', WIN_DELAY);
    } else if (res.over) {
      pendingDialog = 'over';
      setHint(HINT_OVER);
      scheduleDialog('over', OVER_DELAY);
    } else {
      setHint(HINT_DEFAULT);
    }

    els.undoBtn.disabled = !game.getState().canUndo || Boolean(pendingDialog);
    return true;
  }

  function undoMove() {
    if (!game || hasOpenOverlay() || pendingDialog) return false;
    if (!game.getState().canUndo) return false;
    Sound.unlock();

    const back = game.undo();
    if (!back) return false;

    rebuildBoard(back.tiles, false);
    setHint(HINT_DEFAULT);
    updateScoreUI();
    Sound.undo();
    showToast('已撤回一步');
    return true;
  }

  /* ======================================================================
     达成 2048 / 无路可走
     ====================================================================== */

  function showResult(mode) {
    if (hasOpenOverlay()) {
      deferredResult = mode;
      return;
    }
    resultMode = mode;
    const st = game.getState();

    els.resultCard.classList.remove('is-win', 'is-over');
    els.resultCard.classList.add(mode === 'win' ? 'is-win' : 'is-over');

    if (mode === 'win') {
      els.resultKicker.textContent = 'YOU MADE IT';
      els.resultTitle.textContent = `合出 ${st.maxTile}！`;
      els.resultSub.textContent = st.over
        ? '木牌合到了目标 · 棋盘已满，继续前先撤回一步'
        : '木牌合到了目标 · 还能继续往上挑战';
      els.resultPrimary.textContent = '继续挑战';
      els.resultGhost.textContent = '再来一局';
      Sound.win();
    } else {
      els.resultKicker.textContent = 'GAME OVER';
      els.resultTitle.textContent = '无路可走啦';
      els.resultSub.textContent = '棋盘满了，没有能合并的木牌';
      els.resultPrimary.textContent = '再来一局';
      els.resultGhost.textContent = '撤回一步';
      Sound.over();
    }

    els.resultScore.textContent = formatNumber(st.score);
    els.resultMax.textContent = String(st.maxTile);
    els.resultMoves.textContent = String(st.moves);

    let recordText = '';
    let recordClass = 'is-plain';
    if (st.score > 0 && st.score >= best) {
      recordText = `新的最佳纪录 · ${formatNumber(best)} 分`;
      recordClass = 'is-first';
    } else if (best > 0) {
      recordText = `历史最佳 · ${formatNumber(best)} 分`;
    }
    els.resultRecord.textContent = recordText;
    els.resultRecord.className = `result-record ${recordClass}`;
    els.resultRecord.hidden = !recordText;

    openOverlay(els.resultOverlay, els.resultCard);
    updateScoreUI();
  }

  function continueAfterWin() {
    if (resultMode !== 'win') return;
    closeOverlay(els.resultOverlay);
    resultMode = null;
    game.acknowledge();

    const st = game.getState();
    if (st.over) {
      setHint(HINT_OVER);
      pendingDialog = 'over';
      scheduleDialog('over', 340);
    } else {
      setHint(`已合出 ${st.maxTile} · 继续挑战更大的数字`);
    }
    updateScoreUI();
  }

  function dismissOverDialog() {
    if (resultMode !== 'over') return;
    closeOverlay(els.resultOverlay);
    resultMode = null;
    setHint(HINT_OVER_UNDO);
    updateScoreUI();
  }

  function dismissResult() {
    if (!isOpen(els.resultOverlay)) return;
    if (resultMode === 'win') continueAfterWin();
    else dismissOverDialog();
  }

  function onResultPrimary() {
    Sound.unlock();
    if (resultMode === 'win') {
      Sound.click();
      continueAfterWin();
    } else {
      newGame();
    }
  }

  function onResultGhost() {
    Sound.unlock();
    if (resultMode === 'win') {
      newGame();
      return;
    }
    // 无路可走 → 从结算里直接撤回一步
    closeOverlay(els.resultOverlay);
    resultMode = null;
    undoMove();
  }

  /* ======================================================================
     玩法说明
     ====================================================================== */

  function openHelp() {
    if (isOpen(els.helpOverlay)) return;
    Sound.unlock();
    Sound.click();
    openOverlay(els.helpOverlay, els.helpSheet);
  }

  function closeHelp() {
    if (!isOpen(els.helpOverlay)) return;
    closeOverlay(els.helpOverlay);
    if (deferredResult) {
      const mode = deferredResult;
      deferredResult = null;
      window.setTimeout(() => {
        if (!isOpen(els.helpOverlay)) showResult(mode);
      }, OVERLAY_HIDE_MS + 20);
    }
  }

  /* ======================================================================
     输入事件
     ====================================================================== */

  const drag = { active: false, pointerId: -1, x: 0, y: 0, fired: false };

  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (hasOpenOverlay() || pendingDialog) return;
    Sound.unlock();
    drag.active = true;
    drag.pointerId = event.pointerId;
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.fired = false;
    try {
      els.board.setPointerCapture(event.pointerId);
    } catch (error) {
      /* 忽略 */
    }
  }

  function handleDrag(event) {
    if (!drag.active || drag.fired || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (Math.max(ax, ay) < SWIPE_MIN) return;
    drag.fired = true;
    if (ax + DIAGONAL_BIAS >= ay) performMove(dx > 0 ? 'right' : 'left');
    else performMove(dy > 0 ? 'down' : 'up');
  }

  function onPointerMove(event) {
    handleDrag(event);
  }

  function onPointerUp(event) {
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    handleDrag(event);
    drag.active = false;
    drag.pointerId = -1;
    drag.fired = false;
  }

  function onPointerCancel(event) {
    if (event.pointerId !== drag.pointerId) return;
    drag.active = false;
    drag.pointerId = -1;
    drag.fired = false;
  }

  function onDocumentKeydown(event) {
    if (event.key === 'Escape') {
      if (isOpen(els.helpOverlay)) {
        event.preventDefault();
        closeHelp();
        return;
      }
      if (isOpen(els.resultOverlay)) {
        event.preventDefault();
        dismissResult();
      }
      return;
    }

    if (event.metaKey || event.ctrlKey) {
      const lower = String(event.key).toLowerCase();
      if (lower === 'z' && !event.altKey && !event.shiftKey) {
        if (!hasOpenOverlay() && !pendingDialog) {
          event.preventDefault();
          undoMove();
        }
      }
      return;
    }
    if (event.altKey || hasOpenOverlay()) return;

    const dir = KEY_DIRS[event.key];
    if (dir) {
      event.preventDefault();
      performMove(dir);
      return;
    }

    if (String(event.key).toLowerCase() === 'z' && !event.shiftKey) {
      event.preventDefault();
      if (!pendingDialog) undoMove();
    }
  }

  function bindEvents() {
    els.board.addEventListener('pointerdown', onPointerDown);
    els.board.addEventListener('pointermove', onPointerMove);
    els.board.addEventListener('pointerup', onPointerUp);
    els.board.addEventListener('pointercancel', onPointerCancel);
    els.board.addEventListener('contextmenu', (event) => event.preventDefault());

    els.undoBtn.addEventListener('click', () => {
      Sound.unlock();
      undoMove();
    });
    els.restartBtn.addEventListener('click', () => {
      Sound.unlock();
      newGame();
    });

    els.resultPrimary.addEventListener('click', onResultPrimary);
    els.resultGhost.addEventListener('click', onResultGhost);
    els.resultOverlay.addEventListener('click', (event) => {
      if (event.target === els.resultOverlay) dismissResult();
    });

    els.helpBtn.addEventListener('click', openHelp);
    els.helpClose.addEventListener('click', closeHelp);
    els.helpDone.addEventListener('click', closeHelp);
    els.helpOverlay.addEventListener('click', (event) => {
      if (event.target === els.helpOverlay) closeHelp();
    });

    els.soundBtn.addEventListener('click', toggleSound);
    document.addEventListener('keydown', onDocumentKeydown);
    window.addEventListener('resize', fitTileFont);
    if (els.copyUrlBtn) els.copyUrlBtn.addEventListener('click', copyLanUrl);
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
     桌面扫码区（局域网网址与二维码）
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
    applySoundUI();
    buildSlots();
    bindEvents();
    fitTileFont();
    if (window.ResizeObserver) {
      try {
        const observer = new ResizeObserver(fitTileFont);
        observer.observe(els.board);
      } catch (error) {
        /* 忽略 */
      }
    }

    game = ENGINE.createGame();
    recordBaseline = best;
    rebuildBoard(game.getState().tiles, true);
    setHint(HINT_DEFAULT);
    updateScoreUI();
    refreshLanUrl();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
