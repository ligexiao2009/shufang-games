/* ==========================================================================
   象棋 · 人机对战
   你执红先行（下方），电脑执黑（上方）；简单 / 中等 / 困难三档棋力
   ========================================================================== */

(function () {
  'use strict';

  const E = window.XiangqiEngine;
  const AI = window.XiangqiAI;
  const RED = E.RED;
  const BLACK = E.BLACK;

  const LEVELS = {
    easy: { label: '简单', minThink: 460 },
    medium: { label: '中等', minThink: 560 },
    hard: { label: '困难', minThink: 700 }
  };

  const STORAGE = {
    level: 'yc.xiangqi.level.v1',
    sound: 'yc.xiangqi.sound.v1',
    stats: 'yc.xiangqi.stats.v1'
  };

  // 棋盘几何：与 SVG viewBox 0 0 412 456 对应
  const GEO = { w: 412, h: 456, pad: 30, cell: 44 };
  const DRAW_PLIES = 120; // 连续 60 回合（双方各 60 步）无吃子判和

  const CHAR = {
    1: '帅', 2: '仕', 3: '相', 4: '马', 5: '车', 6: '炮', 7: '兵',
    9: '将', 10: '士', 11: '象', 12: '马', 13: '车', 14: '砲', 15: '卒'
  };
  const TYPE_LETTER = 'KABNRCP';

  const $ = (selector) => document.querySelector(selector);

  const els = {
    soundBtn: $('#soundBtn'),
    helpBtn: $('#helpBtn'),
    turnChip: $('#turnChip'),
    turnText: $('#turnText'),
    moveCount: $('#moveCount'),
    board: $('#board'),
    lines: $('#boardLines'),
    marks: $('#markLayer'),
    pieces: $('#pieceLayer'),
    hint: $('#xqHint'),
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

  /* ---------- 音效与语音 ----------
     落子、吃子的木头声由 WebAudio 现场合成；
     提示语音（将军 / 吃 / 胜负 / 和棋）用预录的 Edge 神经语音，与斗地主同一套音色：
     你（红方）= 晓伊，电脑（黑方）= 云健，文件在 voice/*.mp3。
  ------------------------------------ */

  let soundOn = readStore(STORAGE.sound, true) !== false;

  const Sound = (() => {
    let ctx = null;

    const VOICE_KEYS = [
      'check-red', 'check-black',
      'capture-red', 'capture-black',
      'win', 'lose', 'draw'
    ];
    const voiceBufs = {};     // 已解码的 AudioBuffer
    const voiceLoading = {};  // 正在下载的
    const voiceFailed = {};   // 下载或解码失败的，不再重试
    let voiceStarted = false; // 是否已经开始整批预加载
    let voiceNode = null;     // 当前正在播的那一条
    const VOICE_GAIN = 0.95;

    function ensure() {
      if (!soundOn) return null;
      try {
        const Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return null;
        if (!ctx) ctx = new Ctor();
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        preloadVoices();
        return ctx;
      } catch (error) {
        return null;
      }
    }

    /* ---------- 木头声：现场合成 ---------- */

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

    function clack(delay, weight) {
      // 木头棋子落在木盘上的「嗒」声
      const w = weight || 1;
      knock(delay, 0.045, 0.062 * w, 1650);
      tone(215, delay, 0.065, 'triangle', 0.042 * w, 155);
      knock((delay || 0) + 0.012, 0.03, 0.026 * w, 900);
    }

    /* ---------- 提示语音：预录 mp3，预解码后即点即响 ---------- */

    function decodeVoice(key, data) {
      if (!ctx) return;
      try {
        const pending = ctx.decodeAudioData(data, (buffer) => {
          voiceBufs[key] = buffer;
        }, () => {
          voiceFailed[key] = true;
        });
        if (pending && typeof pending.catch === 'function') {
          pending.catch(() => { voiceFailed[key] = true; });
        }
      } catch (error) {
        voiceFailed[key] = true;
      }
    }

    function fetchVoice(key) {
      if (voiceBufs[key] || voiceLoading[key] || voiceFailed[key] || !ctx) return;
      voiceLoading[key] = true;
      const url = `voice/${key}.mp3`;
      const done = (data) => {
        delete voiceLoading[key];
        decodeVoice(key, data);
      };
      const fail = () => {
        delete voiceLoading[key];
        voiceFailed[key] = true;
      };
      try {
        if (window.fetch) {
          window.fetch(url).then((res) => {
            if (!res.ok) throw new Error(`voice ${res.status}`);
            return res.arrayBuffer();
          }).then(done, fail);
        } else {
          const xhr = new XMLHttpRequest();
          xhr.open('GET', url, true);
          xhr.responseType = 'arraybuffer';
          xhr.onload = () => {
            if ((xhr.status >= 200 && xhr.status < 300) || xhr.status === 0) done(xhr.response);
            else fail();
          };
          xhr.onerror = fail;
          xhr.send();
        }
      } catch (error) {
        fail();
      }
    }

    // 第一次解锁出声后把 7 条提示语音（合计约 42KB）全部拉下来
    function preloadVoices() {
      if (voiceStarted || !ctx) return;
      voiceStarted = true;
      VOICE_KEYS.forEach((key) => fetchVoice(key));
    }

    function stopVoice() {
      if (!voiceNode) return;
      const node = voiceNode;
      voiceNode = null;
      node.onended = null;
      try { node.stop(0); } catch (error) { /* 还没开始播或已结束 */ }
      try { node.disconnect(); } catch (error) { /* 忽略 */ }
    }

    function playVoice(key) {
      const audio = ensure();
      if (!audio) return;
      stopVoice();
      const buffer = voiceBufs[key];
      if (!buffer) {
        // 还没下完 / 解码完：这一声先略过，顺手补拉
        fetchVoice(key);
        return;
      }
      const source = audio.createBufferSource();
      source.buffer = buffer;
      const gain = audio.createGain();
      gain.gain.value = VOICE_GAIN;
      source.connect(gain);
      gain.connect(audio.destination);
      source.onended = () => {
        if (voiceNode === source) voiceNode = null;
      };
      voiceNode = source;
      try {
        source.start(0);
      } catch (error) {
        voiceNode = null;
      }
    }

    return {
      unlock() {
        ensure();
      },
      resume() {
        if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
      },
      stop() {
        stopVoice();
      },
      select() {
        knock(0, 0.026, 0.028, 1900);
      },
      click() {
        knock(0, 0.02, 0.02, 1500);
      },
      move() {
        clack(0, 1);
      },
      aiMove() {
        clack(0, 0.84);
      },
      // 吃子但不报「吃」时（如被将军 / 绝杀那一手）只留木头声
      impact() {
        clack(0, 1.18);
        knock(0, 0.09, 0.08, 1200);
      },
      // side 为吃子的一方：红方（你）晓伊报「吃」，电脑云健报「吃」
      capture(side) {
        clack(0, 1.18);
        knock(0, 0.09, 0.08, 1200);
        playVoice(side === RED ? 'capture-red' : 'capture-black');
      },
      // side 为将军的一方：你将军电脑由晓伊报「将军」，电脑将军你由云健报「将军」
      check(side) {
        playVoice(side === RED ? 'check-red' : 'check-black');
      },
      win() {
        playVoice('win');
      },
      lose() {
        playVoice('lose');
      },
      draw() {
        playVoice('draw');
      },
      undo() {
        knock(0, 0.026, 0.024, 1700);
        knock(0.055, 0.02, 0.016, 1400);
      }
    };
  })();

  /* ---------- 游戏状态 ---------- */

  const state = {
    board: E.initialBoard(),
    moves: [],          // { mv, from, to, piece, cap, quietBefore }
    turn: RED,
    status: 'playing',  // playing | thinking | over
    selected: -1,
    targets: [],
    checked: 0,         // 0 或正在被将军的阵营
    lastMove: null,     // { from, to }
    level: 'medium',
    winner: 0,
    winReason: '',
    quietPlies: 0,
    startTime: 0,
    elapsed: 0,
    token: 0,
    pendingAi: 0,
    resultTimer: 0,
    recorded: false,
    resultPending: false,
    resultInfo: null,
    cursor: { r: 7, c: 4, shown: false }
  };

  const pieceEls = new Map(); // idx -> DOM element

  /* ---------- 几何辅助 ---------- */

  function leftPct(idx) {
    return `${(((GEO.pad + (idx % 9) * GEO.cell) / GEO.w) * 100).toFixed(3)}%`;
  }

  function topPct(idx) {
    return `${(((GEO.pad + Math.floor(idx / 9) * GEO.cell) / GEO.h) * 100).toFixed(3)}%`;
  }

  function pieceLabel(idx) {
    const p = state.board[idx];
    if (!p) return '';
    return `${E.sideOf(p) === RED ? '红' : '黑'}${CHAR[p]}`;
  }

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

  /* ---------- 棋盘线格（SVG 静态层） ---------- */

  function buildBoardSvg() {
    const pts = (r, c) => [GEO.pad + c * GEO.cell, GEO.pad + r * GEO.cell];
    let html = '';

    // 外框装饰线
    html += '<rect x="19" y="19" width="374" height="418" rx="5" fill="none" stroke="#5a3517" stroke-width="2.4" opacity="0.72" />';

    // 横线（10 条贯穿）
    for (let r = 0; r < 10; r += 1) {
      const y = pts(r, 0)[1];
      const sw = (r === 0 || r === 9) ? 2.2 : 1.3;
      html += `<line x1="${pts(r, 0)[0]}" y1="${y}" x2="${pts(r, 8)[0]}" y2="${y}" stroke="#55321a" stroke-width="${sw}" stroke-linecap="round" />`;
    }

    // 竖线（边线贯穿，内侧 7 条在楚河汉界处断开）
    for (let c = 0; c < 9; c += 1) {
      const x = pts(0, c)[0];
      if (c === 0 || c === 8) {
        html += `<line x1="${x}" y1="${pts(0, c)[1]}" x2="${x}" y2="${pts(9, c)[1]}" stroke="#55321a" stroke-width="2.2" stroke-linecap="round" />`;
      } else {
        html += `<line x1="${x}" y1="${pts(0, c)[1]}" x2="${x}" y2="${pts(4, c)[1]}" stroke="#55321a" stroke-width="1.3" />`;
        html += `<line x1="${x}" y1="${pts(5, c)[1]}" x2="${x}" y2="${pts(9, c)[1]}" stroke="#55321a" stroke-width="1.3" />`;
      }
    }

    // 九宫斜线
    [[0, 3, 2, 5], [0, 5, 2, 3], [7, 3, 9, 5], [7, 5, 9, 3]].forEach(([r1, c1, r2, c2]) => {
      html += `<line x1="${pts(r1, c1)[0]}" y1="${pts(r1, c1)[1]}" x2="${pts(r2, c2)[0]}" y2="${pts(r2, c2)[1]}" stroke="#55321a" stroke-width="1.3" />`;
    });

    // 炮位与兵位的角标
    const marks = [
      [2, 1], [2, 7], [7, 1], [7, 7],
      [3, 0], [3, 2], [3, 4], [3, 6], [3, 8],
      [6, 0], [6, 2], [6, 4], [6, 6], [6, 8]
    ];
    marks.forEach(([r, c]) => {
      const [x, y] = pts(r, c);
      for (const dx of [-1, 1]) {
        if ((c === 0 && dx < 0) || (c === 8 && dx > 0)) continue;
        for (const dy of [-1, 1]) {
          const gx = x + dx * 5;
          const gy = y + dy * 5;
          html += `<path d="M${gx + dx * 8} ${gy} H${gx} V${gy + dy * 8}" fill="none" stroke="#55321a" stroke-width="1.4" stroke-linecap="square" />`;
        }
      }
    });

    // 楚河汉界（分别居中在河界左右两半：左半中心为第 2 列，右半中心为第 6 列）
    html += `<text x="${pts(0, 2)[0]}" y="237" text-anchor="middle" font-size="19" font-weight="700" letter-spacing="3" fill="#6b431f" opacity="0.86" font-family="Kaiti SC, STKaiti, KaiTi, Songti SC, serif">楚 河</text>`;
    html += `<text x="${pts(0, 6)[0]}" y="237" text-anchor="middle" font-size="19" font-weight="700" letter-spacing="3" fill="#6b431f" opacity="0.86" font-family="Kaiti SC, STKaiti, KaiTi, Songti SC, serif">漢 界</text>`;

    els.lines.innerHTML = html;
  }

  /* ---------- 棋子渲染 ---------- */

  function createPieceEl(idx, code) {
    const el = document.createElement('div');
    el.className = `xq-piece ${code < 8 ? 'is-red' : 'is-black'}`;
    el.dataset.idx = String(idx);
    el.dataset.code = String(code);
    el.dataset.side = code < 8 ? 'red' : 'black';
    el.dataset.type = TYPE_LETTER[(code & 7) - 1];
    el.style.left = leftPct(idx);
    el.style.top = topPct(idx);
    el.textContent = CHAR[code] || '';
    return el;
  }

  function rebuildPieces() {
    pieceEls.clear();
    els.pieces.replaceChildren();
    const frag = document.createDocumentFragment();
    for (let idx = 0; idx < 90; idx += 1) {
      const code = state.board[idx];
      if (!code) continue;
      const el = createPieceEl(idx, code);
      pieceEls.set(idx, el);
      frag.appendChild(el);
    }
    els.pieces.appendChild(frag);
  }

  function applyHighlights() {
    const targetSet = new Set(state.targets);
    pieceEls.forEach((el, idx) => {
      const code = state.board[idx];
      const type = code ? code & 7 : 0;
      el.classList.toggle('is-sel', idx === state.selected);
      el.classList.toggle('is-cap-target', targetSet.has(idx));
      el.classList.toggle('is-check', type === E.K && state.checked !== 0 && E.sideOf(code) === state.checked);
    });

    let html = '';
    if (state.lastMove) {
      html += `<span class="xq-last is-from" data-idx="${state.lastMove.from}" style="left:${leftPct(state.lastMove.from)};top:${topPct(state.lastMove.from)}"></span>`;
      html += `<span class="xq-last is-to" data-idx="${state.lastMove.to}" style="left:${leftPct(state.lastMove.to)};top:${topPct(state.lastMove.to)}"></span>`;
    }
    state.targets.forEach((to) => {
      if (state.board[to]) return;
      html += `<span class="xq-target" data-idx="${to}" style="left:${leftPct(to)};top:${topPct(to)}"></span>`;
    });
    if (state.cursor.shown && state.status !== 'over') {
      const cidx = state.cursor.r * 9 + state.cursor.c;
      html += `<span class="xq-cursor" data-idx="${cidx}" style="left:${leftPct(cidx)};top:${topPct(cidx)}"></span>`;
    }
    els.marks.innerHTML = html;
  }

  /* ---------- 状态栏 / 提示 / 按钮 ---------- */

  function updateStatusUI() {
    let data = 'player';
    let text = '轮到你走棋 · 执红先行';
    if (state.status === 'over') {
      if (state.winner === RED) {
        data = 'over-win';
        text = '你赢了 · 对局结束';
      } else if (state.winner === BLACK) {
        data = 'over-lose';
        text = '电脑赢了 · 对局结束';
      } else {
        data = 'over-draw';
        text = '和棋 · 对局结束';
      }
    } else if (state.status === 'thinking') {
      data = 'ai';
      text = '电脑正在思考…';
    } else if (state.checked === RED) {
      data = 'check';
      text = '你被将军了 · 快应将';
    } else if (state.moves.length === 0) {
      data = 'player';
      text = '轮到你走棋 · 执红先行';
    } else {
      data = 'player';
      text = '轮到你走棋';
    }
    els.turnChip.dataset.state = data;
    els.turnText.textContent = text;
    els.moveCount.textContent = String(state.moves.length);
  }

  function updateHint(message) {
    if (typeof message === 'string') {
      els.hint.textContent = message;
      return;
    }
    let text;
    if (state.status === 'over') {
      if (state.winner === RED) {
        text = state.winReason === 'stalemate' ? '电脑被困毙，无子可走 · 你赢了' : '将死电脑 · 你赢了';
      } else if (state.winner === BLACK) {
        text = state.winReason === 'stalemate' ? '你被困毙，无子可走 · 再来一盘' : '电脑将死了你 · 再来一盘';
      } else {
        text = '连续六十回合无吃子 · 和棋';
      }
    } else if (state.status === 'thinking') {
      if (state.checked === BLACK) text = '电脑被将军了，正在想办法应将…';
      else if (state.moves.length < 2) text = '电脑正在思考第一步…';
      else text = '电脑正在思考…';
    } else if (state.checked === RED) {
      text = '将军！你被将军了——只能走能化解将军的棋';
    } else if (state.selected >= 0) {
      if (!state.targets.length) text = `选中的${pieceLabel(state.selected)}暂时走不动，换一颗试试`;
      else text = `已选中${pieceLabel(state.selected)} · 点亮点落子，或点别的红子换一颗`;
    } else if (state.moves.length === 0) {
      text = '点自己的棋子，再点亮起的落点 · 红方先行';
    } else {
      text = '轮到你走棋 · 点自己的棋子选子';
    }
    els.hint.textContent = text;
  }

  function updateControls() {
    if (els.undoBtn) els.undoBtn.disabled = state.status === 'over' || state.moves.length === 0;
  }

  function bumpMoveCount() {
    els.moveCount.textContent = String(state.moves.length);
    els.moveCount.classList.remove('bump');
    void els.moveCount.offsetWidth;
    els.moveCount.classList.add('bump');
  }

  function clearSelection() {
    state.selected = -1;
    state.targets = [];
  }

  /* ---------- 落子与流程 ---------- */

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

  // 把一步棋真正落到棋盘上（同步更新棋盘、DOM、状态；不处理音效与胜负）
  function commitMove(mv) {
    const from = mv >> 7;
    const to = mv & 127;
    const piece = state.board[from];
    const cap = state.board[to];
    const side = E.sideOf(piece);
    const quietBefore = state.quietPlies;

    // DOM：被吃的棋子移除，走子棋子复用元素以产生滑动动画
    const movedEl = pieceEls.get(from);
    const capEl = pieceEls.get(to);
    if (capEl) {
      capEl.remove();
      pieceEls.delete(to);
    }
    if (movedEl) {
      pieceEls.delete(from);
      pieceEls.set(to, movedEl);
      movedEl.dataset.idx = String(to);
      movedEl.classList.remove('is-sel', 'is-cap-target');
      movedEl.style.left = leftPct(to);
      movedEl.style.top = topPct(to);
    } else {
      rebuildPieces();
    }

    const appliedCap = E.applyMove(state.board, mv);
    state.moves.push({ mv, from, to, piece, cap: appliedCap, quietBefore });
    state.lastMove = { from, to };
    state.quietPlies = appliedCap ? 0 : state.quietPlies + 1;
    state.turn = E.opponent(side);
    state.checked = E.inCheck(state.board, state.turn) ? state.turn : 0;

    bumpMoveCount();
    applyHighlights();
    updateStatusUI();
    updateHint();
    updateControls();
    return appliedCap;
  }

  function scheduleAi() {
    clearPendingAi();
    const token = ++state.token;
    state.status = 'thinking';
    state.turn = BLACK;
    state.cursor.shown = false;
    updateStatusUI();
    updateHint();
    updateControls();
    applyHighlights();

    const minThink = LEVELS[state.level].minThink;
    const thinkStart = performance.now();

    state.pendingAi = window.setTimeout(() => {
      state.pendingAi = 0;
      if (token !== state.token || state.status !== 'thinking') return;

      let move = -1;
      try {
        if (AI && typeof AI.analyzeMove === 'function') {
          const res = AI.analyzeMove(state.board, BLACK, state.level);
          if (res && Number.isInteger(res.move)) move = res.move;
        }
      } catch (error) {
        move = -1;
      }
      if (token !== state.token || state.status !== 'thinking') return;

      const legal = E.legalMoves(state.board, BLACK);
      if (!legal.length) {
        finishGame(RED, state.checked === BLACK ? 'checkmate' : 'stalemate');
        return;
      }
      if (move < 0 || !legal.includes(move)) move = fallbackAiMove(legal);

      const spent = performance.now() - thinkStart;
      const wait = Math.max(0, minThink - spent);
      state.pendingAi = window.setTimeout(() => {
        state.pendingAi = 0;
        if (token !== state.token || state.status !== 'thinking') return;
        applyAiMove(move);
      }, wait);
    }, 160);
  }

  function fallbackAiMove(legal) {
    let best = legal[0];
    let bestVal = -1;
    for (let i = 0; i < legal.length; i += 1) {
      const cap = state.board[legal[i] & 127];
      const val = cap ? AI.VALUE[cap & 7] * 16 - AI.VALUE[state.board[legal[i] >> 7] & 7] : 0;
      if (val > bestVal) {
        bestVal = val;
        best = legal[i];
      }
    }
    return best;
  }

  function applyAiMove(mv) {
    if (state.status !== 'thinking') return;
    state.status = 'playing';
    const cap = commitMove(mv);

    // 电脑将死 / 困毙你：不报「吃」，直接走结算语音
    if (!E.hasLegalMove(state.board, RED)) {
      if (cap) Sound.impact(); else Sound.aiMove();
      finishGame(BLACK, state.checked === RED ? 'checkmate' : 'stalemate');
      return;
    }
    if (state.quietPlies >= DRAW_PLIES) {
      if (cap) Sound.impact(); else Sound.aiMove();
      finishGame(0, 'draw');
      return;
    }
    // 将军优先报「将军」，不再叠一句「吃」
    if (state.checked === RED) {
      if (cap) Sound.impact(); else Sound.aiMove();
      Sound.check(BLACK);
      return;
    }
    if (cap) Sound.capture(BLACK);
    else Sound.aiMove();
    // 回到玩家回合：commitMove 已经刷新状态栏与提示
  }

  function doPlayerMove(from, to) {
    const mv = E.encode(from, to);
    if (!E.isLegal(state.board, mv, RED)) {
      clearSelection();
      applyHighlights();
      updateHint();
      return;
    }
    clearSelection();
    if (!state.startTime) state.startTime = Date.now();
    const cap = commitMove(mv);

    // 你绝杀 / 困毙电脑：不报「吃」，直接走结算语音
    if (!E.hasLegalMove(state.board, BLACK)) {
      if (cap) Sound.impact(); else Sound.move();
      finishGame(RED, state.checked === BLACK ? 'checkmate' : 'stalemate');
      return;
    }
    if (state.quietPlies >= DRAW_PLIES) {
      if (cap) Sound.impact(); else Sound.move();
      finishGame(0, 'draw');
      return;
    }
    // 将军优先报「将军」，不再叠一句「吃」
    if (state.checked === BLACK) {
      if (cap) Sound.impact(); else Sound.move();
      Sound.check(RED);
    } else if (cap) {
      Sound.capture(RED);
    } else {
      Sound.move();
    }
    scheduleAi();
  }

  function handlePoint(idx) {
    if (idx < 0 || idx > 89) return;
    if (document.body.classList.contains('no-scroll')) return;
    if (state.status === 'over') return;
    if (state.status === 'thinking') {
      showToast('电脑还在思考，稍等一下');
      return;
    }

    const piece = state.board[idx];

    // 已选中棋子且点到亮点：落子
    if (state.selected >= 0 && state.targets.includes(idx)) {
      Sound.unlock();
      doPlayerMove(state.selected, idx);
      return;
    }

    // 点到自己的红子：选中 / 取消 / 切换
    if (piece && E.sideOf(piece) === RED) {
      if (state.selected === idx) {
        clearSelection();
        Sound.click();
      } else {
        state.selected = idx;
        state.targets = E.movesFor(state.board, idx);
        state.cursor.r = Math.floor(idx / 9);
        state.cursor.c = idx % 9;
        state.cursor.shown = false;
        Sound.unlock();
        Sound.select();
      }
      applyHighlights();
      updateHint();
      return;
    }

    // 还没选子就点黑子
    if (piece && state.selected < 0) {
      showToast('这是电脑的黑子，先选自己的红子');
      return;
    }

    // 点到不能走的位置：取消选中
    if (state.selected >= 0) {
      if (piece) showToast('这一步到不了那里');
      clearSelection();
      Sound.click();
      applyHighlights();
      updateHint();
    }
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
    if (winner === RED) entry.wins += 1;
    else if (winner === BLACK) entry.losses += 1;
    else entry.draws += 1;
    writeStore(STORAGE.stats, stats);

    const label = LEVELS[state.level].label;
    let recordText = '';
    let first = false;
    if (winner === RED) {
      if (entry.wins === 1) {
        first = true;
        recordText = `首次战胜「${label}」难度`;
      } else {
        recordText = `「${label}」难度战绩：${entry.wins} 胜 · ${entry.losses} 负${entry.draws ? ` · ${entry.draws} 平` : ''}`;
      }
    } else if (winner === BLACK) {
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

  function finishGame(winner, reason) {
    state.status = 'over';
    state.winner = winner;
    state.winReason = reason || '';
    state.token += 1;
    clearPendingAi();
    clearSelection();
    state.cursor.shown = false;
    state.elapsed = state.startTime ? Math.max(0, Date.now() - state.startTime) : 0;

    recordResult(winner);
    applyHighlights();
    updateStatusUI();
    updateHint();
    updateControls();

    if (winner === RED) Sound.win();
    else if (winner === BLACK) Sound.lose();
    else Sound.draw();

    clearResultTimer();
    state.resultTimer = window.setTimeout(() => {
      state.resultTimer = 0;
      showResult();
    }, 780);
  }

  function popMove() {
    const m = state.moves.pop();
    state.board[m.from] = m.piece;
    state.board[m.to] = m.cap;
    state.quietPlies = m.quietBefore;
  }

  function undo() {
    if (state.status === 'over' || !state.moves.length) return;

    state.token += 1;
    clearPendingAi();
    const wasThinking = state.status === 'thinking';
    let removed = 0;

    if (wasThinking) {
      // 电脑还没落子：只撤回复刚走的那一步
      const last = state.moves[state.moves.length - 1];
      if (last && E.sideOf(last.piece) === RED) {
        popMove();
        removed = 1;
      }
    } else {
      // 撤回到轮到玩家：先撤电脑一步，再撤自己一步
      while (state.moves.length > 0) {
        const m = state.moves[state.moves.length - 1];
        popMove();
        removed += 1;
        if (E.sideOf(m.piece) === RED) break;
      }
    }

    state.status = 'playing';
    state.turn = RED;
    state.winner = 0;
    state.winReason = '';
    clearSelection();
    state.cursor.shown = false;
    state.lastMove = state.moves.length ? { from: state.moves[state.moves.length - 1].from, to: state.moves[state.moves.length - 1].to } : null;
    state.checked = E.inCheck(state.board, RED) ? RED : 0;
    if (state.moves.length === 0) {
      state.startTime = 0;
      state.elapsed = 0;
    }

    rebuildPieces();
    applyHighlights();
    updateStatusUI();
    updateHint();
    updateControls();
    Sound.undo();
    if (removed > 0) {
      showToast(removed >= 2 ? '已悔棋，撤回你和电脑各一步' : '已悔棋，撤回你刚走的那一步');
    }
  }

  /* ---------- 遮罩：结算与玩法说明 ---------- */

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
    if (winner === RED) {
      els.resultCard.classList.add('is-win');
      els.resultKicker.textContent = 'YOU WIN';
      els.resultTitle.textContent = '将军！你赢了';
      els.resultSub.textContent = state.winReason === 'stalemate'
        ? `电脑被困毙无子可走 · ${label}难度`
        : `将死电脑 · ${label}难度`;
    } else if (winner === BLACK) {
      els.resultCard.classList.add('is-lose');
      els.resultKicker.textContent = 'GOOD GAME';
      els.resultTitle.textContent = '这局电脑赢了';
      els.resultSub.textContent = state.winReason === 'stalemate'
        ? `你被困毙无子可走 · ${label}难度`
        : `电脑将死了你 · ${label}难度`;
    } else {
      els.resultCard.classList.add('is-draw');
      els.resultKicker.textContent = 'DRAW';
      els.resultTitle.textContent = '和棋';
      els.resultSub.textContent = `连续六十回合无吃子 · ${label}难度`;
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

  /* ---------- 新开一局 / 切换难度 ---------- */

  function newGame(options = {}) {
    const { silent = false, toastText = '' } = options;

    state.token += 1;
    clearPendingAi();
    clearResultTimer();
    state.resultPending = false;
    state.resultInfo = null;
    if (!els.resultOverlay.hidden) closeOverlay(els.resultOverlay);

    state.board = E.initialBoard();
    state.moves = [];
    state.turn = RED;
    state.status = 'playing';
    state.winner = 0;
    state.winReason = '';
    clearSelection();
    state.checked = 0;
    state.lastMove = null;
    state.quietPlies = 0;
    state.startTime = 0;
    state.elapsed = 0;
    state.recorded = false;
    state.cursor = { r: 7, c: 4, shown: false };

    rebuildPieces();
    applyHighlights();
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
    showToast(`已切换为「${LEVELS[level].label}」难度 · 重新摆棋`);
  }

  function renderLevelTabs() {
    const buttons = Array.from(els.tabs.querySelectorAll('.level-tab'));
    buttons.forEach((btn) => {
      const active = btn.dataset.level === state.level;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
      btn.tabIndex = active ? 0 : -1;
    });
  }

  /* ---------- 输入事件 ---------- */

  function eventToIdx(event) {
    const rect = els.board.getBoundingClientRect();
    if (!rect.width || !rect.height) return -1;
    const x = ((event.clientX - rect.left) / rect.width) * GEO.w;
    const y = ((event.clientY - rect.top) / rect.height) * GEO.h;
    const c = Math.round((x - GEO.pad) / GEO.cell);
    const r = Math.round((y - GEO.pad) / GEO.cell);
    if (r < 0 || r > 9 || c < 0 || c > 8) return -1;
    if (Math.abs(x - (GEO.pad + c * GEO.cell)) > GEO.cell * 0.62) return -1;
    if (Math.abs(y - (GEO.pad + r * GEO.cell)) > GEO.cell * 0.62) return -1;
    return r * 9 + c;
  }

  function onBoardClick(event) {
    if (document.body.classList.contains('no-scroll')) return;
    const idx = eventToIdx(event);
    if (idx < 0) return;
    handlePoint(idx);
  }

  function onBoardKeydown(event) {
    const key = event.key;
    let handled = true;

    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
      if (!state.cursor.shown) {
        state.cursor.r = 7;
        state.cursor.c = 4;
      }
      if (key === 'ArrowUp') state.cursor.r = Math.max(0, state.cursor.r - 1);
      else if (key === 'ArrowDown') state.cursor.r = Math.min(9, state.cursor.r + 1);
      else if (key === 'ArrowLeft') state.cursor.c = Math.max(0, state.cursor.c - 1);
      else state.cursor.c = Math.min(8, state.cursor.c + 1);
      state.cursor.shown = true;
      applyHighlights();
    } else if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
      state.cursor.shown = true;
      applyHighlights();
      Sound.unlock();
      handlePoint(state.cursor.r * 9 + state.cursor.c);
      // 键盘选子后让光标停在所选棋子上，方向键才能接着移到落点
      if (state.selected >= 0 && state.status !== 'over') {
        state.cursor.shown = true;
        applyHighlights();
      }
    } else if (key === 'Escape') {
      state.cursor.shown = false;
      clearSelection();
      applyHighlights();
      updateHint();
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
    els.board.addEventListener('click', onBoardClick);
    els.board.addEventListener('keydown', onBoardKeydown);
    els.board.addEventListener('blur', () => {
      if (!state.cursor.shown) return;
      state.cursor.shown = false;
      applyHighlights();
    });
    els.board.addEventListener('focus', () => {
      let keyboard = false;
      try {
        keyboard = els.board.matches(':focus-visible');
      } catch (error) {
        keyboard = false;
      }
      if (keyboard && state.status !== 'over') {
        if (state.selected >= 0) {
          state.cursor.r = Math.floor(state.selected / 9);
          state.cursor.c = state.selected % 9;
        } else {
          state.cursor.r = 7;
          state.cursor.c = 4;
        }
        state.cursor.shown = true;
        applyHighlights();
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

    // 第一次触摸/点击/按键时唤醒音频（必须发生在用户手势里）
    document.addEventListener('pointerdown', () => Sound.unlock(), { capture: true, passive: true });
    document.addEventListener('keydown', () => Sound.unlock(), { capture: true });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) Sound.resume();
    });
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
    } else {
      Sound.stop();
    }
    showToast(soundOn ? '音效已开启' : '音效已关闭');
  }

  /* ---------- 桌面扫码区 ---------- */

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

  function adaptAsideCopy() {
    const host = window.location.hostname;
    const isLan = ['localhost', '127.0.0.1', '::1'].includes(host) ||
      /^192\.168\./.test(host) || /^10\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    if (isLan) return;
    const desc = document.querySelector('.desktop-aside .aside-desc');
    if (desc) desc.textContent = '不用连同一个 Wi‑Fi，电脑也不用开着。手机扫码或在浏览器输入网址，就能和电脑下一局象棋。';
  }

  /* ---------- 启动 ---------- */

  function init() {
    const storedLevel = readStore(STORAGE.level, 'medium');
    state.level = LEVELS[storedLevel] ? storedLevel : 'medium';
    applySoundUI();
    buildBoardSvg();
    bindEvents();
    renderLevelTabs();
    newGame({ silent: true });
    if (els.copyUrlBtn) els.copyUrlBtn.addEventListener('click', copyLanUrl);
    adaptAsideCopy();
    refreshLanUrl();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
