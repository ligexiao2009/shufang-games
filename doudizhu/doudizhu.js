/* ==========================================================================
   斗地主 · 页面交互
   规则引擎 window.DDZEngine / 电脑牌友 window.DDZAI
   ========================================================================== */
(function () {
  'use strict';

  var ENGINE = window.DDZEngine;
  var AI = window.DDZAI;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };

  var HUMAN = 0;
  var SEAT_COUNT = 3;
  var NAMES = ['你', '小算盘', '老账房'];
  var SUIT_NAMES = { spade: '黑桃', heart: '红桃', club: '梅花', diamond: '方块' };
  var STORAGE_STATS = 'yc.ddz.stats.v1';
  var STORAGE_SOUND = 'yc.ddz.sound.v1';
  var OVERLAY_HIDE_MS = 280;
  var AI_BID_DELAY = 1150;
  var AI_PLAY_DELAY = 2200;  // 电脑出牌前的思考时间：慢一点，让动作看得清
  var RESULT_DELAY = 1200;
  var FINAL_VOICE_DELAY = 650;  // 收尾时等出牌语音播完再响胜负音效
  var SLOT_CLEAR_MS = 340;   // 一轮结束时桌面淡出的时长，与 CSS dz-card-out 对齐
  var TURN_LIMIT = 60;       // 每手 60 秒倒计时，超时自动出牌 / 不出 / 不叫
  var TURN_TICK_MS = 250;    // 走表的间隔（只负责刷新显示，实际按截止时间算）

  var els = {
    soundBtn: $('#soundBtn'),
    helpBtn: $('#helpBtn'),
    baseValue: $('#baseValue'),
    multValue: $('#multValue'),
    recordValue: $('#recordValue'),
    seat1: $('#seat1'),
    seat2: $('#seat2'),
    seat1Role: $('#seat1Role'),
    seat2Role: $('#seat2Role'),
    seat1State: $('#seat1State'),
    seat2State: $('#seat2State'),
    seat1Timer: $('#seat1Timer'),
    seat2Timer: $('#seat2Timer'),
    myTimer: $('#myTimer'),
    bottomBank: $('#bottomBank'),
    bottomCards: $('#bottomCards'),
    playZone: $('#playZone'),
    trickRow: $('#trickRow'),
    playCaption: $('#playCaption'),
    playEmpty: $('#playEmpty'),
    slot0: $('#slot0'),
    slot1: $('#slot1'),
    slot2: $('#slot2'),
    status: $('#status'),
    myRole: $('#myRole'),
    myCount: $('#myCount'),
    restartBtn: $('#restartBtn'),
    hand: $('#hand'),
    playActions: $('#playActions'),
    passBtn: $('#passBtn'),
    hintBtn: $('#hintBtn'),
    playBtn: $('#playBtn'),
    bidActions: $('#bidActions'),
    bidPassBtn: $('#bidPassBtn'),
    overActions: $('#overActions'),
    againBtn: $('#againBtn'),
    toast: $('#toast'),
    resultOverlay: $('#resultOverlay'),
    resultCard: $('#resultCard'),
    resultKicker: $('#resultKicker'),
    resultTitle: $('#resultTitle'),
    resultSub: $('#resultSub'),
    resultBase: $('#resultBase'),
    resultMult: $('#resultMult'),
    resultDelta: $('#resultDelta'),
    resultRecord: $('#resultRecord'),
    resultHands: $('#resultHands'),
    resultPrimary: $('#resultPrimary'),
    resultGhost: $('#resultGhost'),
    helpOverlay: $('#helpOverlay'),
    helpSheet: $('#helpSheet'),
    helpClose: $('#helpClose'),
    helpDone: $('#helpDone')
  };

  /* ======================================================================
     本地存储
     ====================================================================== */

  function readStore(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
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
      /* 忽略隐私模式等存储失败 */
    }
  }

  function loadStats() {
    var raw = readStore(STORAGE_STATS, null);
    if (!raw || typeof raw !== 'object') return { games: 0, wins: 0, losses: 0, net: 0 };
    return {
      games: Number(raw.games) || 0,
      wins: Number(raw.wins) || 0,
      losses: Number(raw.losses) || 0,
      net: Number(raw.net) || 0
    };
  }

  var stats = loadStats();
  var soundOn = readStore(STORAGE_SOUND, true) !== false;

  /* ======================================================================
     音效（WebAudio，噪声使用内置 LCG，不消耗 Math.random）
     ====================================================================== */

  var Sound = (function () {
    var ctx = null;
    var gestureSeen = false; // 第一次真实点按/触摸/按键之后才允许创建 AudioContext
    var noiseState = 0x1f2e3d4c;
    var lastPos = -1;        // 巡检时看到的 currentTime，用来识别“自称 running 但时钟不动”
    var lastCheckAt = 0;     // 上次巡检的时刻（performance.now）
    var stalledCount = 0;    // 连续发现时钟不动的次数
    var lastPulseAt = 0;     // 上一次补静音帧的时刻，避免一次点按触发的事件流重复补帧

    // iOS 的 WebAudio 默认走 ambient 声道，会被侧边静音开关 / 控制中心的静音直接掐断，
    // 表现就是页面上点什么都没声音、也不报错。iOS 17+ 把音频会话声明成 playback，
    // 静音开关或静音模式下也能正常出声；老系统没有这个对象，try 一下忽略即可。
    function enablePlaybackSession() {
      try {
        var session = window.navigator && window.navigator.audioSession;
        if (session && session.type !== 'playback') session.type = 'playback';
      } catch (error) { /* 老版本不支持 */ }
    }

    function nowMs() {
      return (window.performance && performance.now) ? performance.now() : Date.now();
    }

    function createContext() {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try {
        ctx = new AC();
      } catch (error) {
        return null;
      }
      enablePlaybackSession();
      lastPos = -1;
      stalledCount = 0;
      return ctx;
    }

    function resumeContext() {
      if (!ctx) return;
      // iOS 切后台、锁屏、来电之后状态可能是 suspended 或 interrupted，都要再拉回来
      if (ctx.state !== 'running' && ctx.state !== 'closed') {
        try {
          var pending = ctx.resume();
          if (pending && pending.catch) pending.catch(function () { /* 被系统拒绝时等下一次手势 */ });
        } catch (error) { /* 忽略 */ }
      }
    }

    // 有些 iOS 版本上 AudioContext 报告 running、currentTime 却停住（实际输出已经被掐了，
    // 见 WebKit bug 263627）。suspend 再 resume 能把输出通道重新拉起来；
    // 连续几次都救不回来就把上下文丢掉，等下一次手势点按重建。
    function kickContext() {
      if (!ctx || ctx.state !== 'running') return;
      try {
        var p = ctx.suspend();
        if (p && p.then) {
          p.then(function () {
            try {
              var r = ctx && ctx.resume();
              if (r && r.catch) r.catch(function () { /* 忽略 */ });
            } catch (error) { /* 忽略 */ }
          }, function () { /* 忽略 */ });
        }
      } catch (error) { /* 忽略 */ }
    }

    // 一帧静音：听不见，但能把 iOS 的音频输出顶起来
    function pulse(audio) {
      if (!audio) return;
      try {
        var buffer = audio.createBuffer(1, 1, 22050);
        var source = audio.createBufferSource();
        source.buffer = buffer;
        source.connect(audio.destination);
        source.start(0);
      } catch (error) { /* 忽略 */ }
    }

    // 每秒巡检一次 currentTime：自称 running 但时钟不走，就自动踢一脚。
    // 页面切到后台时不做任何事，避免跟系统的挂起状态打架。
    function watch() {
      if (!ctx || !soundOn || document.hidden) {
        lastPos = -1;
        return;
      }
      if (ctx.state !== 'running') {
        lastPos = -1;
        return;
      }
      var wall = nowMs();
      if (lastPos >= 0 && wall - lastCheckAt >= 600) {
        if (ctx.currentTime - lastPos < 0.05) {
          stalledCount += 1;
          if (stalledCount >= 3) {
            try { ctx.close(); } catch (error) { /* 忽略 */ }
            ctx = null;
            lastPos = -1;
            stalledCount = 0;
            return;
          }
          kickContext();
        } else {
          stalledCount = 0;
        }
      }
      lastPos = ctx.currentTime;
      lastCheckAt = wall;
    }

    function ensure() {
      if (!soundOn) return null;
      // Safari 要求 AudioContext 在用户手势里创建/恢复。页面刚打开还没人碰过之前先不建，
      // 否则 iOS 上这个上下文可能一直停在 suspended，后面怎么点都没声音。
      if (!gestureSeen) return null;
      if (!ctx && !createContext()) return null;
      resumeContext();
      return ctx;
    }

    function nextNoise() {
      noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
      return noiseState / 4294967296;
    }

    function tone(freq, duration, options) {
      var audio = ensure();
      if (!audio) return;
      var opt = options || {};
      var now = audio.currentTime + (opt.delay || 0);
      var osc = audio.createOscillator();
      var gain = audio.createGain();
      osc.type = opt.type || 'sine';
      osc.frequency.setValueAtTime(freq, now);
      if (opt.to) osc.frequency.exponentialRampToValueAtTime(Math.max(30, opt.to), now + duration);
      var peak = opt.gain || 0.08;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      if (opt.lowpass) {
        var filter = audio.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = opt.lowpass;
        gain.connect(filter);
        filter.connect(audio.destination);
      } else {
        gain.connect(audio.destination);
      }
      osc.start(now);
      osc.stop(now + duration + 0.03);
    }

    function knock(duration, options) {
      var audio = ensure();
      if (!audio) return;
      var opt = options || {};
      var now = audio.currentTime + (opt.delay || 0);
      var frames = Math.max(1, Math.floor(audio.sampleRate * duration));
      var buffer = audio.createBuffer(1, frames, audio.sampleRate);
      var data = buffer.getChannelData(0);
      for (var i = 0; i < frames; i += 1) {
        var decay = Math.pow(1 - i / frames, 2.4);
        data[i] = (nextNoise() * 2 - 1) * decay;
      }
      var src = audio.createBufferSource();
      src.buffer = buffer;
      var filter = audio.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = opt.freq || 1500;
      filter.Q.value = opt.q || 0.9;
      var gain = audio.createGain();
      gain.gain.value = opt.gain || 0.1;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(audio.destination);
      src.start(now);
    }

    // 任何一次点按/触摸/按键都会走到这里：建上下文、拉回运行态，并补一帧静音缓冲。
    // 每次手势都补一帧（120ms 内去重）：iOS 上有时 state 一直是 running、
    // 实际输出却已经掉了，只靠 resume 拉不回来，补这一帧才能把声音接上。
    function unlock() {
      gestureSeen = true;
      enablePlaybackSession();
      if (!soundOn) return;
      if (!ctx && !createContext()) return;
      var audio = ctx;
      if (audio.state !== 'running') resumeContext();
      var wall = nowMs();
      if (wall - lastPulseAt >= 120) {
        lastPulseAt = wall;
        pulse(audio);
      }
      preloadVoices();
    }
    function click() { tone(620, 0.06, { type: 'triangle', gain: 0.045 }); }
    function select() { tone(520, 0.05, { type: 'sine', gain: 0.04 }); }
    function deal() {
      for (var i = 0; i < 3; i += 1) knock(0.045, { delay: i * 0.055, freq: 2100, gain: 0.05 });
    }
    function bid() { tone(440, 0.09, { type: 'triangle', gain: 0.055 }); tone(660, 0.11, { delay: 0.08, type: 'triangle', gain: 0.05 }); }
    function landlord() { tone(392, 0.14, { type: 'triangle', gain: 0.06 }); tone(523, 0.16, { delay: 0.11, gain: 0.06 }); tone(784, 0.22, { delay: 0.22, gain: 0.055 }); }
    function play(count) {
      knock(0.07, { freq: 1400, gain: 0.12 });
      knock(0.05, { freq: 1900, delay: 0.05, gain: 0.07 });
      if (count >= 8) tone(180, 0.12, { type: 'sine', gain: 0.05, lowpass: 500 });
    }
    function pass() { knock(0.055, { freq: 900, gain: 0.07 }); tone(150, 0.08, { type: 'sine', gain: 0.035 }); }
    function bomb() {
      knock(0.26, { freq: 320, q: 0.7, gain: 0.26 });
      tone(96, 0.34, { type: 'sine', to: 42, gain: 0.16, lowpass: 400 });
      tone(180, 0.2, { delay: 0.02, type: 'triangle', to: 70, gain: 0.07 });
    }
    function win() {
      tone(523, 0.14, { type: 'triangle', gain: 0.06 });
      tone(659, 0.14, { delay: 0.13, type: 'triangle', gain: 0.06 });
      tone(784, 0.16, { delay: 0.26, type: 'triangle', gain: 0.06 });
      tone(1046, 0.34, { delay: 0.4, type: 'triangle', gain: 0.06 });
    }
    function lose() {
      tone(392, 0.2, { type: 'sine', gain: 0.055 });
      tone(311, 0.24, { delay: 0.18, type: 'sine', gain: 0.055 });
      tone(233, 0.42, { delay: 0.38, type: 'sine', to: 196, gain: 0.05 });
    }

    /* ---------- 出牌语音（voice/*.mp3，预录音频，跟音效开关走） ---------- */

    // 三个座位各一套音色，目录 voice/<音色>/<文件名>.mp3：
    //   0 你 = 晓伊（活泼女声）、1 小算盘 = 云希（阳光男声）、2 老账房 = 云健（有力男声）。
    // 文件名对应：s/p/t/b + 点数（3..17，10=十 11=勾 12=圈 13=凯 14=尖 15=二 16=小王 17=大王），
    // 其余牌型用固定英文名，过牌三句 pass1=不要 / pass2=要不起 / pass3=过。
    var SEAT_VOICES = ['xiaoyi', 'yunxi', 'yunjian'];
    function voiceOf(seat) {
      return SEAT_VOICES[seat] || SEAT_VOICES[0];
    }
    var VOICE_NAMES = (function () {
      var list = [];
      var v;
      for (v = 3; v <= 17; v += 1) list.push('s' + v);
      for (v = 3; v <= 15; v += 1) {
        list.push('p' + v);
        list.push('t' + v);
        list.push('b' + v);
      }
      return list.concat([
        'triple1', 'triple2', 'straight', 'pairStraight', 'plane',
        'plane1', 'plane2', 'four2', 'four2pair', 'rocket',
        'pass1', 'pass2', 'pass3'
      ]);
    })();
    var VOICE_KNOWN = {};
    VOICE_NAMES.forEach(function (name) { VOICE_KNOWN[name] = true; });
    // 全部 3 套 × 67 条 = 201 条，键名形如 xiaoyi/p8
    var VOICE_KEYS = [];
    SEAT_VOICES.forEach(function (vid) {
      VOICE_NAMES.forEach(function (name) { VOICE_KEYS.push(vid + '/' + name); });
    });

    var voiceBufs = {};      // 已解码的 AudioBuffer
    var voiceRaw = {};       // 上下文还没建好时暂存的原始数据
    var voiceLoading = {};   // 正在下载的
    var voiceFailed = {};    // 下载或解码失败的，不再重试
    var voiceStarted = false; // 是否已经触发过整批预加载
    var voiceNode = null;    // 当前正在播的那一条
    var lastVoice = '';
    var VOICE_GAIN = 0.9;
    // 过牌轮换播报：「不要」占一半，「过」「要不起」各四分之一，听着不单调
    var PASS_SEQ = ['pass1', 'pass3', 'pass1', 'pass2'];
    var passTurn = 0;

    function voiceKey(combo) {
      if (!combo) return '';
      var name = '';
      switch (combo.type) {
        case 'single': name = 's' + combo.main; break;
        case 'pair': name = 'p' + combo.main; break;
        case 'triple': name = 't' + combo.main; break;
        case 'bomb': name = 'b' + combo.main; break;
        case 'triple1': name = 'triple1'; break;
        case 'triple2': name = 'triple2'; break;
        case 'straight': name = 'straight'; break;
        case 'pairStraight': name = 'pairStraight'; break;
        case 'plane': name = 'plane'; break;
        case 'plane1': name = 'plane1'; break;
        case 'plane2': name = 'plane2'; break;
        case 'four2': name = 'four2'; break;
        case 'four2pair': name = 'four2pair'; break;
        case 'rocket': name = 'rocket'; break;
        default: name = '';
      }
      return VOICE_KNOWN[name] ? name : '';
    }

    function decodeVoice(key, data) {
      if (!ctx) {
        voiceRaw[key] = data;
        return;
      }
      try {
        var pending = ctx.decodeAudioData(data, function (buffer) {
          voiceBufs[key] = buffer;
        }, function () {
          voiceFailed[key] = true;
        });
        if (pending && pending.catch) {
          pending.catch(function () { voiceFailed[key] = true; });
        }
      } catch (error) {
        voiceFailed[key] = true;
      }
    }

    function fetchVoice(key) {
      if (voiceBufs[key] || voiceLoading[key] || voiceFailed[key]) return;
      if (!ctx && voiceRaw[key]) {
        decodeVoice(key, voiceRaw[key]);
        return;
      }
      voiceLoading[key] = true;
      var url = 'voice/' + key + '.mp3';
      function done(data) {
        delete voiceLoading[key];
        decodeVoice(key, data);
      }
      function fail() {
        delete voiceLoading[key];
        voiceFailed[key] = true;
      }
      try {
        if (window.fetch) {
          window.fetch(url).then(function (res) {
            if (!res.ok) throw new Error('voice ' + res.status);
            return res.arrayBuffer();
          }).then(done, fail);
        } else {
          var xhr = new XMLHttpRequest();
          xhr.open('GET', url, true);
          xhr.responseType = 'arraybuffer';
          xhr.onload = function () {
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

    // 第一次解锁出声后把三套共 201 条语音全部拉下来（合计约 950KB），之后出牌即点即响
    function preloadVoices() {
      if (voiceStarted) return;
      voiceStarted = true;
      for (var i = 0; i < VOICE_KEYS.length; i += 1) fetchVoice(VOICE_KEYS[i]);
    }

    function stopVoice() {
      if (!voiceNode) return;
      var node = voiceNode;
      voiceNode = null;
      node.onended = null;
      try { node.stop(0); } catch (error) { /* 还没开始播或已结束 */ }
      try { node.disconnect(); } catch (error) { /* 忽略 */ }
    }

    function playVoice(voiceId, name) {
      if (!name) return;
      var key = voiceId + '/' + name;
      lastVoice = key;
      var audio = ensure();
      if (!audio) return;
      stopVoice();
      var buffer = voiceBufs[key];
      if (!buffer) {
        // 还没下完：这一声先略过，顺手把整批预加载补上
        preloadVoices();
        fetchVoice(key);
        return;
      }
      var source = audio.createBufferSource();
      source.buffer = buffer;
      var gain = audio.createGain();
      gain.gain.value = VOICE_GAIN;
      source.connect(gain);
      gain.connect(audio.destination);
      source.onended = function () {
        if (voiceNode === source) voiceNode = null;
      };
      voiceNode = source;
      try {
        source.start(0);
      } catch (error) {
        voiceNode = null;
      }
    }

    function voice(combo, seat) {
      playVoice(voiceOf(seat), voiceKey(combo));
    }

    function voicePass(seat) {
      var name = PASS_SEQ[passTurn % PASS_SEQ.length];
      passTurn += 1;
      playVoice(voiceOf(seat), name);
    }

    function voiceStats() {
      var loaded = 0;
      for (var key in voiceBufs) {
        if (Object.prototype.hasOwnProperty.call(voiceBufs, key)) loaded += 1;
      }
      return {
        loaded: loaded,
        total: VOICE_KEYS.length,
        last: lastVoice,
        playing: Boolean(voiceNode),
        failed: Object.keys(voiceFailed).length
      };
    }

    // 页面一打开就声明成 playback（iOS 17+），第一步先把音频会话类别摆正，
    // 真正出声仍然要等用户第一次点按
    enablePlaybackSession();
    window.setInterval(watch, 1000);

    return {
      unlock: unlock,
      resume: resumeContext,
      state: function () { return { state: ctx ? ctx.state : 'none', currentTime: ctx ? ctx.currentTime : -1 }; },
      click: click,
      select: select,
      deal: deal,
      bid: bid,
      landlord: landlord,
      play: play,
      pass: pass,
      bomb: bomb,
      win: win,
      lose: lose,
      voice: voice,
      voicePass: voicePass,
      stopVoice: stopVoice,
      voiceStats: voiceStats
    };
  })();

  /* ======================================================================
     全局运行状态
     ====================================================================== */

  var game = ENGINE.createGame({ random: Math.random });
  var state = game.getState();
  var selected = {};
  var hintList = [];
  var hintIndex = 0;
  var aiTimer = 0;
  var resultTimer = 0;
  var toastTimer = 0;
  var generation = 0;
  var resultShown = false;
  var statsRecorded = false;
  var hideTimers = new Map();
  var trickPlays = [null, null, null];
  var slotCardKeys = [null, null, null];
  var slotPassed = [false, false, false];
  var slotClearTimers = [0, 0, 0];
  var captionKey = null;
  var bottomKey = null;
  var turnTimer = 0;      // setInterval 句柄
  var turnDeadline = 0;   // 当前这手的截止时间戳；0 = 没在计时
  var turnLastTick = 0;
  var turnKey = '';       // 阶段 + 第几副牌 + 轮到谁，用来判断是否换人了
  var turnFired = false;  // 这一手是否已经触发过超时，避免 0 秒时重复自动出牌

  /* ======================================================================
     通用浮层
     ====================================================================== */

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
    var pending = hideTimers.get(el);
    if (pending) {
      window.clearTimeout(pending);
      hideTimers.delete(el);
    }
    el.hidden = false;
    void el.offsetWidth;
    el.classList.add('is-open');
    syncBodyScroll();
    if (focusEl) {
      window.setTimeout(function () {
        try { focusEl.focus({ preventScroll: true }); } catch (error) { /* 忽略 */ }
      }, 40);
    }
  }

  function closeOverlay(el) {
    if (!el || el.hidden) return;
    el.classList.remove('is-open');
    var timer = window.setTimeout(function () {
      hideTimers.delete(el);
      if (!el.classList.contains('is-open')) el.hidden = true;
      syncBodyScroll();
    }, OVERLAY_HIDE_MS);
    hideTimers.set(el, timer);
    syncBodyScroll();
  }

  function showToast(message, duration) {
    if (!els.toast) return;
    window.clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    toastTimer = window.setTimeout(function () {
      els.toast.classList.remove('is-visible');
    }, duration || 1900);
  }

  /* ======================================================================
     牌面渲染
     ====================================================================== */

  function cardInnerHTML(card) {
    if (card.joker) {
      var jokerText = card.v === 17 ? '大<br>王' : '小<br>王';
      return '<span class="dz-card-corner"><span class="dz-card-rank is-joker-rank">' + jokerText + '</span></span>' +
        '<span class="dz-card-center is-joker-center">王</span>';
    }
    return '<span class="dz-card-corner"><span class="dz-card-rank">' + card.rank + '</span><span class="dz-card-suit">' + card.sym + '</span></span>' +
      '<span class="dz-card-center">' + card.sym + '</span>';
  }

  function cardClass(card, extra) {
    var cls = 'dz-card';
    if (card.red) cls += ' is-red';
    if (card.joker) cls += ' is-joker';
    if (extra) cls += ' ' + extra;
    return cls;
  }

  function cardAriaLabel(card) {
    if (card.joker) return card.v === 17 ? '大王' : '小王';
    return (SUIT_NAMES[card.suit] || '') + ' ' + card.rank;
  }

  function handCardHTML(card, isSelected) {
    return '<button type="button" class="' + cardClass(card, 'dz-hand-card' + (isSelected ? ' is-selected' : '')) +
      '" data-id="' + card.id + '" aria-pressed="' + (isSelected ? 'true' : 'false') +
      '" aria-label="' + cardAriaLabel(card) + '">' + cardInnerHTML(card) + '</button>';
  }

  function miniCardHTML(card, extraAttr) {
    return '<span class="' + cardClass(card, 'is-mini') + '"' + (extraAttr || '') + ' aria-hidden="true">' + cardInnerHTML(card) + '</span>';
  }

  function backCardHTML(extra) {
    return '<span class="dz-card is-mini is-back' + (extra ? ' ' + extra : '') + '" aria-hidden="true"><span class="dz-back-mark"></span></span>';
  }

  function nameOf(seat) {
    return NAMES[seat] || '';
  }

  /* ======================================================================
     布局：手牌与出牌行的重叠步长
     ====================================================================== */

  function layoutHand() {
    if (!els.hand) return;
    var cards = els.hand.children;
    var n = cards.length;
    if (!n) return;
    var cw = cards[0].offsetWidth || 46;
    var avail = els.hand.clientWidth - 8;
    var step = n > 1 ? (avail - cw) / (n - 1) : cw;
    step = Math.max(10, Math.min(cw - 3, step));
    for (var i = 1; i < n; i += 1) {
      cards[i].style.marginLeft = (step - cw) + 'px';
    }
  }

  // 牌桌上每一家都有自己的出牌位：收窄步长，给「不出」标记留出位置
  function layoutSlot(slot) {
    if (!slot) return;
    var cards = slot.querySelectorAll('.dz-card.is-mini');
    var n = cards.length;
    if (!n) return;
    var cw = cards[0].offsetWidth || 40;
    var pill = slot.querySelector('.dz-slot-pass');
    var reserve = pill ? pill.offsetWidth + 8 : 0;
    var avail = slot.clientWidth - reserve - 2;
    var step = n > 1 ? (avail - cw) / (n - 1) : cw;
    step = Math.max(5, Math.min(cw - 3, step));
    for (var i = 1; i < n; i += 1) {
      cards[i].style.marginLeft = (step - cw) + 'px';
    }
  }

  function layoutTrick() {
    layoutSlot(els.slot0);
    layoutSlot(els.slot1);
    layoutSlot(els.slot2);
  }

  function layoutTable() {
    layoutHand();
    layoutTrick();
  }

  /* ======================================================================
     选牌与牌型校验
     ====================================================================== */

  function selectedCards() {
    var hand = state.hands[HUMAN] || [];
    var out = [];
    for (var i = 0; i < hand.length; i += 1) {
      if (selected[hand[i].id]) out.push(hand[i]);
    }
    return out;
  }

  function selectionInfo() {
    var ids = Object.keys(selected);
    if (!ids.length) return { combo: null, valid: false, empty: true };
    var cards = selectedCards();
    if (cards.length !== ids.length) return { combo: null, valid: false, error: 'stale' };
    var combo = ENGINE.classify(cards);
    if (!combo) return { combo: null, valid: false, error: 'type' };
    var lp = state.lastPlay;
    if (lp && lp.seat !== HUMAN && !ENGINE.canBeat(combo, lp.combo)) {
      return { combo: combo, valid: false, error: 'small' };
    }
    return { combo: combo, valid: true };
  }

  function canHumanPlay() {
    return state.phase === 'playing' && state.current === HUMAN && !isOpen(els.resultOverlay);
  }

  function canHumanBid() {
    return state.phase === 'bidding' && state.current === HUMAN && !isOpen(els.resultOverlay);
  }

  /* ======================================================================
     渲染
     ====================================================================== */

  function renderScoreBar() {
    if (els.baseValue) els.baseValue.textContent = state.bidScore > 0 ? String(state.bidScore) : '—';
    if (els.multValue) {
      var mult = state.result ? state.result.multiplier : Math.pow(2, state.bombs);
      els.multValue.textContent = '×' + mult;
    }
    if (els.recordValue) els.recordValue.textContent = stats.wins + ' 胜 ' + stats.losses + ' 负';
  }

  function renderSeats() {
    for (var seat = 1; seat < SEAT_COUNT; seat += 1) {
      var root = seat === 1 ? els.seat1 : els.seat2;
      var roleEl = seat === 1 ? els.seat1Role : els.seat2Role;
      var stateEl = seat === 1 ? els.seat1State : els.seat2State;
      if (!root) continue;
      var decided = state.landlord !== null;
      var isLandlord = decided && state.landlord === seat;
      var isTurn = (state.phase === 'bidding' || state.phase === 'playing') && state.current === seat;
      root.classList.toggle('is-turn', isTurn);
      root.classList.toggle('is-landlord', isLandlord);
      root.classList.toggle('is-out', state.phase === 'over' || state.handCounts[seat] === 0);

      if (roleEl) {
        if (decided) {
          roleEl.hidden = false;
          roleEl.textContent = isLandlord ? '地主' : '农民';
          roleEl.classList.toggle('is-landlord', isLandlord);
        } else {
          roleEl.hidden = true;
        }
      }
      if (stateEl) {
        var text = '';
        if (state.phase === 'bidding') {
          var lastBid = null;
          for (var i = state.bids.length - 1; i >= 0; i -= 1) {
            if (state.bids[i].seat === seat) { lastBid = state.bids[i]; break; }
          }
          if (isTurn) text = '叫分中…';
          else if (lastBid) text = lastBid.score > 0 ? '叫 ' + lastBid.score + ' 分' : '不叫';
          else text = state.handCounts[seat] + ' 张';
        } else if (state.phase === 'playing') {
          if (state.passed[seat]) text = '不出';
          else if (isTurn) text = '思考中…';
          else text = '剩 ' + state.handCounts[seat] + ' 张';
        } else {
          text = '剩 ' + state.handCounts[seat] + ' 张';
        }
        if (stateEl.textContent !== text) stateEl.textContent = text;
        stateEl.classList.toggle('is-pass', text === '不出');
        stateEl.classList.toggle('is-thinking', isTurn);
      }
    }
  }

  function renderBottom() {
    if (!els.bottomCards) return;
    var revealed = Boolean(state.bottom && state.bottom.length === 3);
    // 只有底牌真的变了（发牌 / 地主亮底牌）才重建 DOM：
    // 否则每次出牌刷新都会重放翻牌动画，看起来像底牌在抖
    var key = revealed
      ? 'R:' + state.bottom[0].id + '.' + state.bottom[1].id + '.' + state.bottom[2].id
      : 'B:' + (state.bottomCount || 3);
    if (key === bottomKey) return;
    bottomKey = key;

    var html = '';
    if (revealed) {
      for (var i = 0; i < state.bottom.length; i += 1) html += miniCardHTML(state.bottom[i]);
      els.bottomCards.classList.add('is-revealed');
    } else {
      for (var j = 0; j < (state.bottomCount || 3); j += 1) html += backCardHTML('dz-bank-card');
      els.bottomCards.classList.remove('is-revealed');
    }
    els.bottomCards.innerHTML = html;
  }

  function clearTrick() {
    trickPlays = [null, null, null];
  }

  // 一轮结束：先让牌在桌面上淡出，再真正清空
  function scheduleSlotClear(seat, slot) {
    window.clearTimeout(slotClearTimers[seat]);
    slotClearTimers[seat] = window.setTimeout(function () {
      slotClearTimers[seat] = 0;
      if (!slot.classList.contains('is-clearing')) return;
      slot.innerHTML = '';
      slot.classList.remove('is-clearing');
    }, SLOT_CLEAR_MS);
  }

  function resetTrickDom() {
    for (var seat = 0; seat < SEAT_COUNT; seat += 1) {
      window.clearTimeout(slotClearTimers[seat]);
      slotClearTimers[seat] = 0;
      var slot = els['slot' + seat];
      if (!slot) continue;
      slot.classList.remove('is-clearing', 'is-fresh');
      slot.innerHTML = '';
    }
  }

  function renderPlay() {
    if (!els.trickRow) return;
    var bidding = state.phase === 'bidding';
    if (els.trickRow.hidden !== bidding) els.trickRow.hidden = bidding;
    if (els.playEmpty && els.playEmpty.hidden !== !bidding) els.playEmpty.hidden = !bidding;

    // 一句话说明当前桌面：谁刚出了什么 / 谁不出 / 新一轮谁先手
    var caption = '';
    if (!bidding) {
      if (state.phase === 'playing') {
        var la = state.lastAction;
        if (!state.lastPlay) {
          caption = '新的一轮 · <b>' + nameOf(state.current) + '</b> 先出';
        } else if (la && la.type === 'pass' && la.seat !== state.lastPlay.seat) {
          caption = '<b>' + nameOf(la.seat) + '</b> 不出 · <b>' + nameOf(state.lastPlay.seat) + '</b> 的 ' +
            ENGINE.comboName(state.lastPlay.combo) + ' 最大';
        } else {
          caption = '<b>' + nameOf(state.lastPlay.seat) + '</b> 出了 ' + ENGINE.comboName(state.lastPlay.combo);
        }
      } else if (state.lastPlay) {
        caption = '<b>' + nameOf(state.lastPlay.seat) + '</b> 打出最后一手 · ' + ENGINE.comboName(state.lastPlay.combo);
      }
    }
    if (caption !== captionKey) {
      captionKey = caption;
      els.playCaption.innerHTML = caption;
      els.playCaption.hidden = !caption;
      els.playCaption.classList.remove('is-swap');
      if (caption) {
        void els.playCaption.offsetWidth; // 重启淡入动画前强制一次回流
        els.playCaption.classList.add('is-swap');
      }
    }

    // 三家的出牌位各自保留，直到这一轮结束（两家都不出）才清桌
    for (var seat = 0; seat < SEAT_COUNT; seat += 1) {
      var slot = els['slot' + seat];
      if (!slot) continue;
      var played = trickPlays[seat];
      var cardsKey = '';
      if (played) {
        for (var c = 0; c < played.cards.length; c += 1) {
          cardsKey += (c ? '.' : '') + played.cards[c].id;
        }
      }
      var passedNow = !bidding && state.phase === 'playing' && Boolean(state.passed[seat]);
      if (cardsKey === slotCardKeys[seat] && passedNow === slotPassed[seat]) continue;
      var cardsChanged = cardsKey !== slotCardKeys[seat];
      slotCardKeys[seat] = cardsKey;
      slotPassed[seat] = passedNow;

      if (!played && !passedNow) {
        // 清桌：牌先淡出，等动画走完再清空，避免生硬地一下消失
        if (slot.querySelector('.dz-card, .dz-slot-pass')) {
          slot.classList.remove('is-fresh');
          slot.classList.add('is-clearing');
          scheduleSlotClear(seat, slot);
        }
        continue;
      }

      window.clearTimeout(slotClearTimers[seat]);
      slotClearTimers[seat] = 0;
      slot.classList.remove('is-clearing', 'is-fresh');

      var html = '';
      if (played) {
        for (var i = 0; i < played.cards.length; i += 1) html += miniCardHTML(played.cards[i]);
      }
      if (passedNow) html += '<span class="dz-slot-pass">不出</span>';
      slot.innerHTML = html;
      if (played) {
        var entering = slot.querySelectorAll('.dz-card.is-mini');
        for (var e = 0; e < entering.length; e += 1) {
          entering[e].style.setProperty('--enter-index', String(e));
        }
        if (cardsChanged) {
          void slot.offsetWidth; // 重新播放入场动画前强制一次回流
          slot.classList.add('is-fresh');
        }
      }
      layoutSlot(slot);
    }
  }

  function renderStatus() {
    if (!els.status) return;
    var text = '';
    if (state.phase === 'bidding') {
      if (state.current === HUMAN) {
        var floor = state.highestBid ? state.highestBid.score : 0;
        text = floor > 0 ? '轮到你叫分 · 当前最高 ' + floor + ' 分' : '轮到你叫分 · 叫 1–3 分，或者不叫';
      } else {
        text = nameOf(state.current) + ' 正在想叫几分…';
      }
    } else if (state.phase === 'playing') {
      if (state.current === HUMAN) {
        var info = selectionInfo();
        var lp = state.lastPlay;
        if (info.empty) {
          if (lp) text = '轮到你出牌 · 要压过 ' + nameOf(lp.seat) + ' 的 ' + ENGINE.comboName(lp.combo);
          else text = '轮到你出牌 · 这一轮你先出';
        } else if (!info.combo) {
          text = '这手牌不成牌型，点「提示」看看';
        } else if (!info.valid && info.error === 'small') {
          text = ENGINE.comboName(info.combo) + ' 大不过上家的 ' + ENGINE.comboName(lp.combo);
        } else {
          text = '已选 ' + ENGINE.comboName(info.combo) + ' · 点「出牌」';
        }
      } else {
        text = nameOf(state.current) + ' 正在想…';
      }
    } else if (state.result) {
      text = '本局结束 · ' + (state.result.winnerSide === 'landlord' ? '地主获胜' : '农民获胜');
    }
    if (els.status.textContent !== text) els.status.textContent = text;
  }

  function renderHand() {
    if (!els.hand) return;
    var hand = ENGINE.sortHand(state.hands[HUMAN] || []);
    var html = '';
    for (var i = 0; i < hand.length; i += 1) html += handCardHTML(hand[i], Boolean(selected[hand[i].id]));
    els.hand.innerHTML = html;
    layoutHand();
  }

  function renderHumanMeta() {
    if (els.myCount) els.myCount.textContent = state.handCounts[HUMAN] + ' 张';
    if (els.myRole) {
      var text = '你 · 待叫分';
      var isLandlord = false;
      if (state.landlord !== null) {
        isLandlord = state.landlord === HUMAN;
        text = isLandlord ? '你 · 地主' : '你 · 农民';
      } else if (state.phase === 'bidding') {
        var mine = null;
        for (var i = 0; i < state.bids.length; i += 1) {
          if (state.bids[i].seat === HUMAN) mine = state.bids[i];
        }
        if (mine) text = mine.score > 0 ? '你 · 叫 ' + mine.score + ' 分' : '你 · 不叫';
      }
      if (els.myRole.textContent !== text) els.myRole.textContent = text;
      els.myRole.classList.toggle('is-landlord', isLandlord);
    }
  }

  function renderActions() {
    var isBidding = state.phase === 'bidding';
    var isPlaying = state.phase === 'playing';
    var isOver = state.phase === 'over';
    if (els.bidActions) els.bidActions.hidden = !isBidding;
    if (els.playActions) els.playActions.hidden = !isPlaying;
    if (els.overActions) els.overActions.hidden = !isOver;

    if (isBidding) {
      var canBid = canHumanBid();
      var floor = state.highestBid ? state.highestBid.score : 0;
      if (els.bidPassBtn) els.bidPassBtn.disabled = !canBid;
      var bidBtns = els.bidActions ? els.bidActions.querySelectorAll('[data-bid]') : [];
      for (var i = 0; i < bidBtns.length; i += 1) {
        var value = Number(bidBtns[i].getAttribute('data-bid'));
        bidBtns[i].disabled = !canBid || value <= floor;
      }
    } else if (isPlaying) {
      var canAct = canHumanPlay();
      var info = selectionInfo();
      if (els.passBtn) {
        var canPass = canAct && Boolean(state.lastPlay) && state.lastPlay.seat !== HUMAN;
        els.passBtn.disabled = !canPass;
      }
      if (els.hintBtn) els.hintBtn.disabled = !canAct;
      if (els.playBtn) els.playBtn.disabled = !(canAct && info.valid);
    } else if (isOver) {
      if (els.againBtn) els.againBtn.disabled = false;
    }
  }

  /* ======================================================================
     回合计时：轮到谁，就在谁名字旁边走 60 秒倒计时
     ====================================================================== */

  function turnTimerEls() {
    return [els.myTimer, els.seat1Timer, els.seat2Timer];
  }

  function hideTurnTimers() {
    var list = turnTimerEls();
    for (var i = 0; i < list.length; i += 1) {
      if (list[i]) list[i].hidden = true;
    }
  }

  // seat 为 -1 表示没有在计时的人；secs / ratio 只作用于当前这家的环
  function paintTurnTimer(seat, secs, ratio) {
    var list = turnTimerEls();
    for (var i = 0; i < list.length; i += 1) {
      var el = list[i];
      if (!el) continue;
      var mine = i === seat;
      el.hidden = !mine;
      if (!mine) continue;
      var num = el.querySelector('.dz-timer-num');
      var text = String(secs);
      if (num && num.textContent !== text) num.textContent = text;
      el.style.setProperty('--deg', Math.round(Math.max(0, Math.min(1, ratio)) * 360) + 'deg');
      el.classList.toggle('is-urgent', secs <= 10);
      el.setAttribute('aria-label', '剩余 ' + secs + ' 秒');
    }
  }

  function currentTurnKey() {
    if (state.phase !== 'bidding' && state.phase !== 'playing') return '';
    return state.phase + ':' + state.dealNumber + ':' + state.current;
  }

  function stopTurnTimer() {
    if (turnTimer) {
      window.clearInterval(turnTimer);
      turnTimer = 0;
    }
    turnDeadline = 0;
    turnLastTick = 0;
    turnKey = '';
    turnFired = false;
    hideTurnTimers();
  }

  function onTurnTimeout() {
    state = game.getState();
    if (state.current !== HUMAN) return;
    if (state.phase === 'bidding') {
      if (!canHumanBid()) return;
      stopTurnTimer();
      showToast('时间到，自动不叫');
      humanBid(0);
      return;
    }
    if (state.phase !== 'playing' || !canHumanPlay()) return;
    var last = state.lastPlay && state.lastPlay.seat !== HUMAN ? state.lastPlay.combo : null;
    var moves = ENGINE.findHintPlays(state.hands[HUMAN], last);
    stopTurnTimer();
    if (moves.length) {
      // 托管：按提示的第一手（能压住上家的最小牌型）自动出牌
      selected = {};
      for (var i = 0; i < moves[0].cards.length; i += 1) selected[moves[0].cards[i].id] = true;
      hintList = [];
      hintIndex = 0;
      showToast('时间到，自动出牌');
      humanPlay();
    } else if (last) {
      showToast('时间到，自动不出');
      humanPass();
    }
  }

  function tickTurnTimer() {
    if (!turnDeadline) return;
    state = game.getState();
    if (state.phase !== 'bidding' && state.phase !== 'playing') {
      stopTurnTimer();
      return;
    }
    var now = Date.now();
    var delta = now - turnLastTick;
    turnLastTick = now;
    if (delta < 0) delta = 0;
    // 在看玩法说明、或者页面切到后台时冻结时间，不扣这手的气
    if (isOpen(els.helpOverlay) || document.hidden) turnDeadline += delta;
    var remain = turnDeadline - now;
    if (remain < 0) remain = 0;
    var secs = Math.ceil(remain / 1000);
    paintTurnTimer(state.current, secs, remain / (TURN_LIMIT * 1000));
    if (remain <= 0 && !turnFired) {
      turnFired = true;
      onTurnTimeout();
    }
  }

  function syncTurnTimer() {
    var key = currentTurnKey();
    if (!key) {
      if (turnKey || turnTimer || turnDeadline) stopTurnTimer();
      else hideTurnTimers();
      return;
    }
    if (key === turnKey && turnDeadline) return; // 同一手内的重复渲染不重置
    turnKey = key;
    turnFired = false;
    turnLastTick = Date.now();
    turnDeadline = turnLastTick + TURN_LIMIT * 1000;
    paintTurnTimer(state.current, TURN_LIMIT, 1);
    if (!turnTimer) turnTimer = window.setInterval(tickTurnTimer, TURN_TICK_MS);
  }

  function render() {
    state = game.getState();
    if (state.phase === 'over' && state.result && !statsRecorded) recordStats();
    renderScoreBar();
    renderSeats();
    renderBottom();
    renderPlay();
    renderStatus();
    renderHumanMeta();
    renderHand();
    renderActions();
    syncTurnTimer();
  }

  /* ======================================================================
     选牌刷新（不重建手牌）
     ====================================================================== */

  function refreshSelectionUI() {
    if (!els.hand) return;
    var cards = els.hand.children;
    for (var i = 0; i < cards.length; i += 1) {
      var id = cards[i].getAttribute('data-id');
      var on = Boolean(selected[id]);
      cards[i].classList.toggle('is-selected', on);
      cards[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    renderStatus();
    renderActions();
  }

  /* ======================================================================
     战绩与结算
     ====================================================================== */

  function humanWon() {
    if (!state.result) return false;
    var amLandlord = state.landlord === HUMAN;
    return (state.result.winnerSide === 'landlord') === amLandlord;
  }

  function recordStats() {
    if (statsRecorded || !state.result) return;
    statsRecorded = true;
    var won = humanWon();
    var delta = (won ? 1 : -1) * state.result.score;
    stats.games += 1;
    if (won) stats.wins += 1;
    else stats.losses += 1;
    stats.net += delta;
    writeStore(STORAGE_STATS, stats);
    renderScoreBar();
    // 最后一张牌的语音先说完，再响胜负小旋律，免得两路声音叠在一起
    var jingleToken = generation;
    window.setTimeout(function () {
      if (jingleToken !== generation) return;
      if (won) Sound.win();
      else Sound.lose();
    }, FINAL_VOICE_DELAY);
  }

  function scheduleResult() {
    if (resultShown || resultTimer) return;
    var token = generation;
    resultTimer = window.setTimeout(function () {
      resultTimer = 0;
      if (token !== generation) return;
      state = game.getState();
      if (state.phase !== 'over' || !state.result) return;
      if (isOpen(els.helpOverlay)) return; // 帮助面板关掉后再弹
      showResult();
    }, RESULT_DELAY);
  }

  // 结算卡里的「三家余牌」：按槽宽自动叠牌，每张露出左侧点数
  function layoutResultHands() {
    if (!els.resultHands || els.resultHands.hidden) return;
    var rows = els.resultHands.querySelectorAll('.rz-cards');
    for (var r = 0; r < rows.length; r += 1) {
      var cards = rows[r].querySelectorAll('.dz-card.is-mini');
      var n = cards.length;
      if (!n) continue;
      var cw = cards[0].offsetWidth || 32;
      var avail = rows[r].clientWidth;
      var step = n > 1 ? (avail - cw) / (n - 1) : cw;
      step = Math.max(8, Math.min(cw - 2, step));
      for (var i = 1; i < n; i += 1) {
        cards[i].style.marginLeft = (step - cw) + 'px';
      }
    }
  }

  function renderResultHands() {
    if (!els.resultHands) return;
    var html = '<p class="rz-title">三家余牌</p>';
    for (var seat = 0; seat < SEAT_COUNT; seat += 1) {
      var cards = ENGINE.sortHand(state.hands[seat] || []);
      var isLL = state.landlord === seat;
      html += '<div class="rz-row">';
      html += '<div class="rz-head">';
      html += '<span class="rz-name">' + nameOf(seat) + '</span>';
      html += '<span class="rz-role' + (isLL ? ' is-landlord' : '') + '">' + (isLL ? '地主' : '农民') + '</span>';
      if (cards.length) {
        html += '<span class="rz-left">剩 ' + cards.length + ' 张</span>';
      } else {
        html += '<span class="rz-left is-done">先出完 · 获胜</span>';
      }
      html += '</div>';
      if (cards.length) {
        html += '<div class="rz-cards">';
        for (var c = 0; c < cards.length; c += 1) {
          html += miniCardHTML(cards[c], ' data-id="' + cards[c].id + '"');
        }
        html += '</div>';
      }
      html += '</div>';
    }
    els.resultHands.innerHTML = html;
    els.resultHands.hidden = false;
    layoutResultHands();
  }

  function showResult() {
    state = game.getState();
    if (state.phase !== 'over' || !state.result) return;
    if (resultShown) return;
    resultShown = true;
    var res = state.result;
    var isLL = state.landlord === HUMAN;
    var won = humanWon();
    var delta = (won ? 1 : -1) * res.score;

    els.resultCard.classList.remove('is-win', 'is-over');
    els.resultCard.classList.add(won ? 'is-win' : 'is-over');

    els.resultKicker.textContent = won ? 'VICTORY' : 'DEFEAT';
    els.resultTitle.textContent = won
      ? (isLL ? '地主赢啦！' : '农民赢啦！')
      : (isLL ? '地主输了' : '农民输了');
    if (won) {
      els.resultSub.textContent = isLL ? '你当地主先出完了牌，漂亮。' : '你和队友配合，先把牌出完了。';
    } else {
      els.resultSub.textContent = isLL ? '农民那边先出完了牌，下把再来。' : '地主先出完了牌，下次配合得再紧一点。';
    }
    els.resultBase.textContent = String(res.baseScore);
    els.resultMult.textContent = '×' + res.multiplier;
    els.resultDelta.textContent = (delta > 0 ? '+' : '') + delta;
    els.resultDelta.classList.toggle('is-up', delta > 0);
    els.resultDelta.classList.toggle('is-down', delta < 0);

    var parts = [];
    parts.push(isLL ? '你当地主' : '你当农民');
    if (res.spring === 'spring') parts.push('春天 ×2');
    if (res.spring === 'antiSpring') parts.push('反春 ×2');
    if (res.bombs > 0) parts.push(res.bombs + ' 次炸弹 ×' + Math.pow(2, res.bombs));
    parts.push('底分 ' + res.baseScore + ' × 倍数 ' + res.multiplier);
    els.resultRecord.textContent = parts.join(' · ');
    els.resultRecord.className = 'result-record ' + (won ? 'is-first' : 'is-plain');
    els.resultRecord.hidden = false;

    openOverlay(els.resultOverlay, els.resultCard);
    renderResultHands(); // 弹层显示后再量牌宽排版
  }

  function dismissResult() {
    if (!isOpen(els.resultOverlay)) return;
    closeOverlay(els.resultOverlay);
    resultShown = false;
    renderActions();
  }

  /* ======================================================================
     流程：AI 轮转、人类操作
     ====================================================================== */

  function clearTimers() {
    window.clearTimeout(aiTimer);
    aiTimer = 0;
    window.clearTimeout(resultTimer);
    resultTimer = 0;
  }

  function actionSound(result) {
    if (!result || !result.ok) return;
    if (result.type === 'bid') {
      if (result.score > 0) Sound.bid();
      else Sound.click();
    } else if (result.type === 'landlord') {
      Sound.landlord();
    } else if (result.type === 'redeal') {
      Sound.deal();
    } else if (result.type === 'play') {
      if (result.bomb) Sound.bomb();
      else Sound.play(result.cards ? result.cards.length : 1);
      Sound.voice(result.combo, result.seat);
    } else if (result.type === 'pass') {
      Sound.pass();
      Sound.voicePass(result.seat);
    }
  }

  function afterEngineChange(result) {
    state = game.getState();
    if (result && result.ok) {
      if (result.type === 'redeal') {
        clearTrick();
        showToast('三家都不叫，重新发牌');
      } else if (result.type === 'landlord') {
        clearTrick();
      } else if (result.type === 'play') {
        trickPlays[result.seat] = { cards: result.cards, combo: result.combo };
      } else if (result.type === 'pass' && result.trickEnd) {
        clearTrick(); // 这一轮结束，桌面清空，由最大的一家重新先出
      }
      actionSound(result);
    }
    selected = {};
    hintList = [];
    hintIndex = 0;
    render();
    if (state.phase === 'over') {
      scheduleResult();
    } else {
      scheduleNext();
    }
  }

  function scheduleNext() {
    window.clearTimeout(aiTimer);
    aiTimer = 0;
    if (state.phase === 'over') {
      scheduleResult();
      return;
    }
    if (state.current === HUMAN) return;
    var token = generation;
    var delay = state.phase === 'bidding' ? AI_BID_DELAY : AI_PLAY_DELAY;
    aiTimer = window.setTimeout(function () {
      aiTimer = 0;
      if (token !== generation) return;
      aiStep();
    }, delay);
  }

  function safeAiResult(seat) {
    state = game.getState();
    var act = AI.choose(state, seat, { style: AI.styleForSeat(seat) });
    var result = null;
    if (state.phase === 'bidding') {
      var score = act && act.action === 'bid' ? act.score : 0;
      result = game.bid(seat, score);
    } else if (state.phase === 'playing') {
      if (act && act.action === 'play' && act.cardIds && act.cardIds.length) {
        result = game.play(seat, act.cardIds);
      } else {
        result = game.pass(seat);
      }
      if (!result || !result.ok) {
        var lp = state.lastPlay;
        if (lp) {
          result = game.pass(seat);
        }
        if (!result || !result.ok) {
          var moves = ENGINE.findHintPlays(state.hands[seat], lp ? lp.combo : null);
          if (moves.length) result = game.play(seat, moves[0].cards.map(function (c) { return c.id; }));
        }
      }
    }
    return result;
  }

  function aiStep() {
    state = game.getState();
    if (state.phase === 'over' || state.current === HUMAN) return;
    var seat = state.current;
    var result = safeAiResult(seat);
    if (!result || !result.ok) return; // 理论上不会发生；避免死循环
    afterEngineChange(result);
  }

  function humanBid(score) {
    if (!canHumanBid()) return;
    Sound.unlock();
    var result = game.bid(HUMAN, score);
    if (!result || !result.ok) return;
    afterEngineChange(result);
  }

  function humanPlay() {
    if (!canHumanPlay()) return;
    Sound.unlock();
    var info = selectionInfo();
    if (info.empty) {
      showToast('先点选要出的牌');
      return;
    }
    if (!info.combo) {
      showToast('这手牌不成牌型，换个组合试试');
      return;
    }
    if (!info.valid) {
      showToast('这手牌大不过上家，或者点「不出」');
      return;
    }
    var ids = Object.keys(selected);
    var result = game.play(HUMAN, ids);
    if (!result || !result.ok) {
      showToast('这手牌出不了，换个组合试试');
      return;
    }
    afterEngineChange(result);
  }

  function humanPass() {
    if (!canHumanPlay()) return;
    if (!state.lastPlay || state.lastPlay.seat === HUMAN) return;
    Sound.unlock();
    var result = game.pass(HUMAN);
    if (!result || !result.ok) return;
    afterEngineChange(result);
  }

  function doHint() {
    if (!canHumanPlay()) return;
    Sound.unlock();
    var last = state.lastPlay && state.lastPlay.seat !== HUMAN ? state.lastPlay.combo : null;
    if (!hintList.length) {
      hintList = ENGINE.findHintPlays(state.hands[HUMAN], last);
      hintIndex = 0;
    } else {
      hintIndex = (hintIndex + 1) % hintList.length;
    }
    if (!hintList.length) {
      if (last) {
        // 要不起：点一下「提示」就等于不出，直接过牌等下一家，不用再去找「不出」
        hintList = [];
        hintIndex = 0;
        showToast('没有能压过的牌，自动不出');
        humanPass();
      } else {
        showToast('没有可以出的牌');
      }
      return;
    }
    var pick = hintList[hintIndex];
    selected = {};
    for (var i = 0; i < pick.cards.length; i += 1) selected[pick.cards[i].id] = true;
    Sound.select();
    refreshSelectionUI();
  }

  function newGame(withToast) {
    generation += 1;
    Sound.stopVoice();
    clearTimers();
    stopTurnTimer();
    hideTimers.forEach(function (timer) { window.clearTimeout(timer); });
    hideTimers.clear();
    els.resultOverlay.classList.remove('is-open');
    els.resultOverlay.hidden = true;
    syncBodyScroll();
    resultShown = false;
    statsRecorded = false;
    clearTrick();
    slotCardKeys = [null, null, null];
    slotPassed = [false, false, false];
    resetTrickDom();
    captionKey = null;
    bottomKey = null;
    if (els.playCaption) {
      els.playCaption.innerHTML = '';
      els.playCaption.hidden = true;
      els.playCaption.classList.remove('is-swap');
    }
    selected = {};
    hintList = [];
    hintIndex = 0;
    game = ENGINE.createGame({ random: Math.random });
    state = game.getState();
    render();
    if (withToast) showToast('重新发牌，再来一局');
    Sound.deal();
    scheduleNext();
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
    if (state.phase === 'over' && state.result && !resultShown) {
      window.setTimeout(function () {
        if (!isOpen(els.helpOverlay) && state.phase === 'over') showResult();
      }, OVERLAY_HIDE_MS + 20);
    }
  }

  /* ======================================================================
     音效 UI
     ====================================================================== */

  function applySoundUI() {
    if (!els.soundBtn) return;
    els.soundBtn.classList.toggle('is-muted', !soundOn);
    els.soundBtn.setAttribute('aria-pressed', String(soundOn));
    els.soundBtn.setAttribute('aria-label', soundOn ? '关闭音效' : '开启音效');
  }

  function toggleSound() {
    soundOn = !soundOn;
    writeStore(STORAGE_SOUND, soundOn);
    applySoundUI();
    if (soundOn) {
      Sound.unlock();
      Sound.click();
    } else {
      Sound.stopVoice();
    }
    showToast(soundOn ? '音效已开启' : '音效已关闭');
  }

  /* ======================================================================
     事件绑定
     ====================================================================== */

  // 点一张牌时，如果同点数的牌凑成一组更顺手（对子 / 三张 / 炸弹），就一并选上；
  // 但要按当前局面来定：比如上家出单张、手里是对 9，就只选一张 9，不能凑成对子
  function autoSelectWithGroup(clickedId) {
    var hand = state.hands[HUMAN] || [];
    var clicked = null;
    for (var i = 0; i < hand.length; i += 1) {
      if (hand[i].id === clickedId) { clicked = hand[i]; break; }
    }
    if (!clicked) { selected[clickedId] = true; return; }
    var group = [];
    for (var j = 0; j < hand.length; j += 1) {
      if (hand[j].v === clicked.v && !selected[hand[j].id]) group.push(hand[j]);
    }
    if (group.length <= 1) { selected[clickedId] = true; return; }
    // 被点的那张排最前，保证它一定在选中的一组里
    group.sort(function (a, b) {
      return (a.id === clickedId ? 0 : 1) - (b.id === clickedId ? 0 : 1);
    });
    var lp = state.lastPlay;
    var need = lp && lp.seat !== HUMAN ? lp.combo : null;
    var chosen = 1;
    for (var k = group.length; k >= 1; k -= 1) {
      var trial = selectedCards().concat(group.slice(0, k));
      var combo = ENGINE.classify(trial);
      if (combo && (!need || ENGINE.canBeat(combo, need))) { chosen = k; break; }
    }
    for (var m = 0; m < chosen; m += 1) selected[group[m].id] = true;
  }

  function onHandClick(event) {
    if (!canHumanPlay()) return;
    var btn = event.target.closest ? event.target.closest('.dz-hand-card') : null;
    if (!btn || !els.hand.contains(btn)) return;
    Sound.unlock();
    var id = btn.getAttribute('data-id');
    if (!id) return;
    if (selected[id]) delete selected[id];
    else autoSelectWithGroup(id);
    hintList = [];
    hintIndex = 0;
    Sound.select();
    refreshSelectionUI();
  }

  function bindEvents() {
    if (els.hand) {
      els.hand.addEventListener('click', onHandClick);
    }
    if (els.playBtn) els.playBtn.addEventListener('click', humanPlay);
    if (els.passBtn) els.passBtn.addEventListener('click', humanPass);
    if (els.hintBtn) els.hintBtn.addEventListener('click', doHint);
    if (els.againBtn) els.againBtn.addEventListener('click', function () { Sound.unlock(); newGame(false); });
    if (els.restartBtn) {
      els.restartBtn.addEventListener('click', function () {
        Sound.unlock();
        newGame(true);
      });
    }
    if (els.bidActions) {
      els.bidActions.addEventListener('click', function (event) {
        var btn = event.target.closest ? event.target.closest('button') : null;
        if (!btn || btn.disabled) return;
        if (btn === els.bidPassBtn) humanBid(0);
        else {
          var value = Number(btn.getAttribute('data-bid'));
          if (value) humanBid(value);
        }
      });
    }
    if (els.soundBtn) els.soundBtn.addEventListener('click', function () { Sound.unlock(); toggleSound(); });
    if (els.helpBtn) els.helpBtn.addEventListener('click', openHelp);
    if (els.helpClose) els.helpClose.addEventListener('click', function () { Sound.click(); closeHelp(); });
    if (els.helpDone) els.helpDone.addEventListener('click', function () { Sound.click(); closeHelp(); });
    if (els.helpOverlay) {
      els.helpOverlay.addEventListener('click', function (event) {
        if (event.target === els.helpOverlay) closeHelp();
      });
    }
    if (els.resultPrimary) els.resultPrimary.addEventListener('click', function () { Sound.unlock(); newGame(false); });
    if (els.resultGhost) els.resultGhost.addEventListener('click', function () { Sound.click(); dismissResult(); });
    if (els.resultOverlay) {
      els.resultOverlay.addEventListener('click', function (event) {
        if (event.target === els.resultOverlay) dismissResult();
      });
    }

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        if (isOpen(els.helpOverlay)) closeHelp();
        else if (isOpen(els.resultOverlay)) dismissResult();
      }
    });

    var resizeTick = 0;
    window.addEventListener('resize', function () {
      window.clearTimeout(resizeTick);
      resizeTick = window.setTimeout(function () {
        layoutTable();
        if (isOpen(els.resultOverlay)) layoutResultHands();
      }, 80);
    });

    // iOS：AudioContext 必须等第一次真实手势才能启动，所以在 document 的捕获阶段先接住
    // 任何一次点按/触摸/按键把声音解锁，不必等按钮自己的 click 处理；
    // 之后从后台切回、锁屏解锁、来电结束也把上下文拉回运行态
    ['pointerdown', 'touchstart', 'touchend', 'click', 'keydown'].forEach(function (name) {
      document.addEventListener(name, function () { Sound.unlock(); }, { capture: true, passive: true });
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) Sound.stopVoice();
      else Sound.resume();
    });
    window.addEventListener('pageshow', function () { Sound.resume(); });
    window.addEventListener('focus', function () { Sound.resume(); });
  }

  function init() {
    applySoundUI();
    bindEvents();
    render();
    Sound.deal();
    scheduleNext();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
