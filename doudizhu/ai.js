/*!
 * 斗地主 · 人机 AI
 * 浏览器：window.DDZAI    Node：require('./ai.js')
 * 两位电脑牌友：小算盘（sharp，敢拆敢打）/ 老账房（steady，稳守大牌）
 *
 * 会记牌、会算对手牌型：
 *   1. 记牌：从 54 张里减掉自己的手牌、已出的牌、亮过的底牌，剩下的才是「没见过的牌」；
 *   2. 算概率：按各家还剩几个空位（地主扣掉明底牌），用超几何分布算对手压得住我的概率、
 *      外面还可能有炸弹/王炸的概率；
 *   3. 牌型判断：结合对手以前「不压」的记录，推断他手里大概率没有更大的同型牌；
 *   4. 残局：对手剩 1 张时只喂安全的牌；自己剩两手且有一手压不住时先出那手再走完。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./engine.js'));
  } else {
    root.DDZAI = factory(root.DDZEngine);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine) {
  'use strict';

  // 可调参数（自测基准用；线上用默认值）
  var TUNE = {
    leadCtrl: 2.6,
    leadChain: 9,
    block1: 60,
    nonSingleBlock1: 10,
    block2: 42,
    mateSingle: 30,
    endCtrl: 8,
    ctrlSingle: 4.4,
    ctrlPair: 2.7,
    ctrlOther: 2.2,
    danger1: 9,
    danger2: 6,
    danger4: 3,
    dangerMid: 1.2,
    safeSingle1: 20,
    bombSharp: 11,
    bombSteady: 18,
    rocketCost: 18,
    thrSharp: 11,
    thrSteady: 8,
    thrNormal: 9,
    thrOpp2: 30,
    thrOpp4: 20,
    bid3: 6.4,
    bid2: 4.4,
    bid1: 2.8,
    sharpBid: 0.3,
    steadyBid: -0.15,
    credGE: 0.82,
    credLT: 0.7,
    blockDanger: 0.25,
    blockSafe: 0.12
  };

  var decomposeCache = new Map();

  /* ---------- 牌面与概率工具 ---------- */

  var FULL_COUNTS = (function () {
    var c = new Array(18).fill(0);
    for (var v = 3; v <= 15; v += 1) c[v] = 4;
    c[16] = 1;
    c[17] = 1;
    return c;
  })();

  // 组合数表（54 张牌内的 C(n, k) 都在 double 精确整数范围内）
  var COMB = (function () {
    var t = [];
    for (var n = 0; n <= 54; n += 1) {
      t[n] = new Array(55).fill(0);
      t[n][0] = 1;
      for (var k = 1; k <= n; k += 1) {
        t[n][k] = (n === 0 ? 0 : t[n - 1][k - 1]) + (k <= n - 1 ? t[n - 1][k] : 0);
      }
    }
    return t;
  })();

  var hyperCache = new Map();

  // 超几何分布尾概率：N 张没见过的牌里有 K 张目标牌，随机取 n 张，至少取到 k 张目标牌的概率
  function hyperTail(N, K, n, k) {
    if (k <= 0) return 1;
    if (K <= 0 || n <= 0 || k > K || k > n || n > N) return 0;
    var key = N + ',' + K + ',' + n + ',' + k;
    var cached = hyperCache.get(key);
    if (cached !== undefined) return cached;
    var lo = Math.max(k, n - (N - K));
    var hi = Math.min(K, n);
    var den = COMB[N][n];
    var sum = 0;
    if (den) {
      for (var x = lo; x <= hi; x += 1) sum += COMB[K][x] * COMB[N - K][n - x];
      sum /= den;
    }
    var res = sum > 1 ? 1 : sum;
    if (hyperCache.size > 60000) hyperCache.clear();
    hyperCache.set(key, res);
    return res;
  }

  // 把三带一/三带二/飞机带翅膀按「机身」归类，方便比较「不压」记录
  function comboClassKey(combo) {
    switch (combo.type) {
      case 'triple':
      case 'triple1':
      case 'triple2':
        return 'triple';
      case 'straight':
        return 'straight' + combo.size;
      case 'pairStraight':
        return 'pairStraight' + combo.len;
      case 'plane':
      case 'plane1':
      case 'plane2':
        return 'plane' + combo.len;
      case 'four2':
      case 'four2pair':
        return 'four2';
      default:
        return combo.type;
    }
  }

  function comboKey(combo) {
    return combo.type + ':' + combo.main + ':' + combo.size + ':' + combo.len;
  }

  function countsOf(cards) {
    var c = new Array(18).fill(0);
    for (var i = 0; i < cards.length; i += 1) c[cards[i].v] += 1;
    return c;
  }

  function countsKey(c) {
    return c.slice(3).join('');
  }

  /* 把一手牌粗分为「几手能出完」，用来评估走一步后牌型是否变散 */
  function decompose(counts) {
    var key = countsKey(counts);
    var cached = decomposeCache.get(key);
    if (cached) return cached;
    var c = counts.slice();
    var turns = 0;
    var hasRocket = false;

    if (c[16] > 0 && c[17] > 0) {
      turns += 1;
      hasRocket = true;
      c[16] -= 1;
      c[17] -= 1;
    }
    for (var b = 3; b <= 15; b += 1) {
      if (c[b] === 4) {
        c[b] = 0;
        turns += 1;
      }
    }

    function takeRun(minCount, minLen) {
      var best = null;
      for (var s = 3; s <= 14; s += 1) {
        if (c[s] < minCount) continue;
        var run = [];
        for (var e = s; e <= 14 && c[e] >= minCount; e += 1) run.push(e);
        if (run.length >= minLen && (!best || run.length > best.length)) best = run;
      }
      if (!best) return false;
      for (var i = 0; i < best.length; i += 1) c[best[i]] -= minCount;
      turns += 1;
      return true;
    }

    while (takeRun(1, 5)) {}
    while (takeRun(2, 3)) {}
    while (takeRun(3, 2)) {}

    var singles = 0;
    var pairs = 0;
    var triples = 0;
    for (var v = 3; v <= 17; v += 1) {
      if (c[v] >= 3) triples += 1;
      else if (c[v] === 2) pairs += 1;
      else if (c[v] === 1) singles += 1;
    }
    // 三张优先带一张单牌或一对
    var attachedSingles = Math.min(triples, singles);
    var attachedPairs = Math.min(triples - attachedSingles, pairs);
    turns += triples;
    turns += Math.max(0, pairs - attachedPairs);
    turns += Math.max(0, singles - attachedSingles);
    var res = { turns: turns, hasRocket: hasRocket };
    if (decomposeCache.size > 30000) decomposeCache.clear();
    decomposeCache.set(key, res);
    return res;
  }

  function turnsOfCards(cards) {
    return decompose(countsOf(cards)).turns;
  }

  /* ---------- 记牌：没见过的牌 + 对手牌型推断 ---------- */

  /**
   * 统计「外面还有哪些牌没露面」以及每个对手的位置数、不压记录。
   * 公开信息：自己手牌、已打出的牌、已亮出的底牌（在对手手里时扣掉）。
   */
  function buildInfo(state, seat) {
    var hand = state.hands[seat] || [];
    var U = FULL_COUNTS.slice();
    var i;
    for (i = 0; i < hand.length; i += 1) U[hand[i].v] -= 1;
    var played = state.playedCards || [];
    var playedIds = {};
    for (i = 0; i < played.length; i += 1) {
      U[played[i].v] -= 1;
      playedIds[played[i].id] = true;
    }
    var bottom = state.bottom || [];
    var mySide = state.landlord === seat ? 'landlord' : 'farmer';
    // 底牌已经亮给所有人，归地主所有；但地主可能已经把其中某张打出去了，已出的不能再算
    var bottomHeld = [];
    if (state.landlord !== seat && state.landlord !== null) {
      for (i = 0; i < bottom.length; i += 1) {
        if (!playedIds[bottom[i].id]) bottomHeld.push(bottom[i]);
      }
      for (i = 0; i < bottomHeld.length; i += 1) U[bottomHeld[i].v] -= 1;
    }
    for (i = 3; i <= 17; i += 1) if (U[i] < 0) U[i] = 0;
    var N = 0;
    for (i = 3; i <= 17; i += 1) N += U[i];

    // 对手「不压」记录：按牌型记下他放过的最大点数
    var passBySeat = {};
    var log = state.passLog || [];
    for (i = 0; i < log.length; i += 1) {
      var e = log[i];
      if (e.seat === seat || !e.combo) continue;
      var ck = comboClassKey(e.combo);
      var rec = passBySeat[e.seat] || (passBySeat[e.seat] = {});
      if (rec[ck] === undefined || e.combo.main > rec[ck]) rec[ck] = e.combo.main;
    }

    var opponents = [];
    for (var s = 0; s < 3; s += 1) {
      if (s === seat) continue;
      var sideS = state.landlord === s ? 'landlord' : 'farmer';
      if (sideS === mySide) continue; // 队友不会压我
      var slots = state.handCounts[s];
      var known = null;
      if (mySide === 'farmer' && s === state.landlord && bottomHeld.length) {
        slots -= bottomHeld.length; // 地主手里的明底牌不算未知空位
        known = bottomHeld; // 这几张是明牌，能直接压人就一定能压
      }
      if (slots < 0) slots = 0;
      opponents.push({ seat: s, slots: slots, knownCards: known, passByType: passBySeat[s] || {} });
    }

    return {
      seat: seat,
      U: U,
      N: N,
      mySide: mySide,
      opponents: opponents,
      myCounts: countsOf(hand),
      ctrlCache: {}
    };
  }

  // 不考虑「不压」记录时，某个对手（有 h 个空位）用同型牌压过我的概率
  function rawTypeBeat(combo, U, N, h, capMain) {
    var type = combo.type;
    var m = combo.main;
    if (type === 'rocket' || type === 'bomb') return 0;
    if (h < combo.size || h <= 0) return 0; // 张数都不够
    var cap = capMain > 0 ? capMain : 99;
    var w;
    if (type === 'single') {
      var H = 0;
      for (w = m + 1; w <= 17 && w <= cap; w += 1) H += U[w];
      if (H <= 0) return 0;
      var den = COMB[N][h];
      if (!den) return 0;
      if (N - H < h) return 1;
      return 1 - COMB[N - H][h] / den;
    }
    if (type === 'pair' || type === 'triple' || type === 'triple1' || type === 'triple2') {
      var need = type === 'pair' ? 2 : 3;
      if (m >= 15) return 0; // 2 和王封顶，没有更大的同点数
      var no = 1;
      for (w = m + 1; w <= 15 && w <= cap; w += 1) {
        if (U[w] >= need) no *= 1 - hyperTail(N, U[w], h, need);
      }
      return 1 - no;
    }
    if (type === 'straight' || type === 'pairStraight' || type === 'plane' || type === 'plane1' || type === 'plane2') {
      var needPer = type === 'straight' ? 1 : type === 'pairStraight' ? 2 : 3;
      var len = type === 'straight' ? combo.size : combo.len;
      var no2 = 1;
      for (var s = m + 1; s + len - 1 <= 14 && s <= cap; s += 1) {
        var p = 1;
        for (var r = s; r < s + len; r += 1) {
          if (U[r] < needPer) { p = 0; break; }
          p *= hyperTail(N, U[r], h, needPer);
        }
        if (p > 0) no2 *= 1 - p;
      }
      return 1 - no2;
    }
    if (type === 'four2' || type === 'four2pair') {
      if (m >= 15) return 0;
      var no3 = 1;
      for (w = m + 1; w <= 15 && w <= cap; w += 1) {
        if (U[w] >= 4) no3 *= 1 - hyperTail(N, 4, h, 4);
      }
      return 1 - no3;
    }
    return 0;
  }

  // 某个对手用炸弹/王炸压住我的概率；对我出的炸弹则只算更大的炸弹和王炸
  function bombThreat(combo, U, N, h, capMain) {
    if (combo.type === 'rocket') return 0;
    var isBomb = combo.type === 'bomb';
    var no = 1;
    if (h >= 4) {
      var from = isBomb ? combo.main + 1 : 3;
      var to = isBomb && capMain > 0 ? Math.min(15, capMain) : 15;
      for (var w = from; w <= to; w += 1) {
        if (U[w] >= 4) no *= 1 - hyperTail(N, 4, h, 4);
      }
    }
    if (h >= 2 && U[16] > 0 && U[17] > 0) {
      no *= 1 - hyperTail(N, 2, h, 2);
    }
    return 1 - no;
  }

  /**
   * 某个对手压得住这手牌的概率（0~1）。
   * 记牌给出剩余未知牌；passByType 作为「牌型判断」的证据：
   *   - 他之前连同型、点数 ≥ 这手的牌都不压 → 多半没有更大的同型牌；
   *   - 他之前不压比这手小的同型牌 → 大牌范围收窄到那个点数以内再算。
   */
  function beatProbOne(combo, info, opp) {
    // 明底牌（地主手里 farmer 看得到的那 3 张）：能直接压就一定能压
    if (opp.knownCards && opp.knownCards.length && Engine.generateMoves(opp.knownCards, combo, { wingVariants: 2 }).length) {
      return 1;
    }
    var h = opp.slots;
    if (h <= 0) return 0;
    var U = info.U;
    var N = info.N;
    var key = comboClassKey(combo);
    var cap = opp.passByType[key];
    var pType;
    var pBomb;
    if (cap === undefined) {
      pType = rawTypeBeat(combo, U, N, h, 0);
      pBomb = bombThreat(combo, U, N, h, 0);
    } else if (combo.type === 'bomb') {
      // 他放过某个炸弹：更大炸弹只算到那个点数，但小一点的炸弹仍可能压我
      pType = 0;
      pBomb = bombThreat(combo, U, N, h, cap);
    } else if (cap >= combo.main) {
      pType = rawTypeBeat(combo, U, N, h, cap) * TUNE.credGE;
      pBomb = bombThreat(combo, U, N, h, 0);
    } else {
      // 他连比这手小的同型牌都没压：只是弱信号（可能没大牌，也可能在憋着），略微下调
      pType = rawTypeBeat(combo, U, N, h, 0) * TUNE.credLT;
      pBomb = bombThreat(combo, U, N, h, 0);
    }
    return 1 - (1 - pType) * (1 - pBomb);
  }

  // 没有任何对手压得住这手牌的概率（含炸弹/王炸风险），也就是「这手牌是不是稳的」
  function controlProb(combo, info) {
    var k = comboKey(combo);
    var cached = info.ctrlCache[k];
    if (cached !== undefined) return cached;
    var no = 1;
    for (var i = 0; i < info.opponents.length; i += 1) {
      no *= 1 - beatProbOne(combo, info, info.opponents[i]);
    }
    info.ctrlCache[k] = no;
    return no;
  }

  function shortestOpponent(state, info) {
    var min = 99;
    var who = null;
    for (var i = 0; i < info.opponents.length; i += 1) {
      var c = state.handCounts[info.opponents[i].seat];
      if (c < min) { min = c; who = info.opponents[i]; }
    }
    return { count: min, opp: who };
  }

  /* ---------- 叫分 ---------- */

  function evaluateBid(counts, style) {
    var s = 0;
    if (counts[17] > 0) s += 2.6;
    if (counts[16] > 0) s += 2.0;
    if (counts[16] > 0 && counts[17] > 0) s += 1.8;
    s += counts[15] * 1.35;
    s += counts[14] * 0.55;
    s += counts[13] * 0.2;
    for (var v = 3; v <= 15; v += 1) {
      if (counts[v] === 4) s += 3.0;
    }
    // 大对子/三张也是稳定控制
    if (counts[15] >= 2) s += 0.5;
    if (counts[14] >= 2) s += 0.25;
    if (counts[15] >= 3) s += 0.5;
    var turns = decompose(counts).turns;
    s += Math.max(0, 8 - turns) * 0.55;
    if (style === 'sharp') s += TUNE.sharpBid;
    else if (style === 'steady') s += TUNE.steadyBid;
    return s;
  }

  function chooseBid(hand, state, style) {
    var counts = countsOf(hand);
    var strength = evaluateBid(counts, style);
    var desired = strength >= TUNE.bid3 ? 3 : strength >= TUNE.bid2 ? 2 : strength >= TUNE.bid1 ? 1 : 0;
    var floor = state.highestBid ? state.highestBid.score : 0;
    if (desired > floor) return Math.min(desired, 3);
    return 0;
  }

  /* ---------- 出牌 ---------- */

  function cardIdsOf(cards) {
    return cards.map(function (c) { return c.id; });
  }

  function removeCards(hand, cards) {
    var set = {};
    for (var i = 0; i < cards.length; i += 1) set[cards[i].id] = true;
    return hand.filter(function (c) { return !set[c.id]; });
  }

  // 领出时对这手牌本身的价值评估：牌越大越舍不得先扔，压得住（控制牌）的还要再加一层
  function leadValuePenalty(combo, ctrl) {
    var m = combo.main;
    if (combo.type === 'bomb' || combo.type === 'rocket') return m * 0.2;
    var p;
    if (combo.type === 'single') p = m * 0.16;
    else if (combo.type === 'pair') p = m * 0.14;
    else if (combo.type === 'triple' || combo.type === 'triple1' || combo.type === 'triple2') p = m * 0.18;
    else p = m * 0.2;
    // 现在没人压得住的牌就是先手权，留着比随手扔掉值钱
    return p + ctrl * TUNE.leadCtrl;
  }

  function chooseLead(state, seat, hand, opts) {
    var style = opts.style;
    var info = buildInfo(state, seat);
    var counts = info.myCounts;
    var whole = Engine.classify(hand);
    if (whole) return { action: 'play', cardIds: cardIdsOf(hand) };

    var moves = Engine.generateMoves(hand, null, { wingVariants: 2 });
    if (!moves.length) return { action: 'pass' };

    var mySide = info.mySide;
    var nextSeat = (seat + 1) % 3;
    var mateSeat = -1;
    for (var s = 0; s < 3; s += 1) {
      if (s === seat) continue;
      var sideS = state.landlord === s ? 'landlord' : 'farmer';
      if (sideS === mySide) mateSeat = s;
    }
    var mateCount = mateSeat >= 0 ? state.handCounts[mateSeat] : 99;
    var shortInfo = shortestOpponent(state, info);
    var minOpp = shortInfo.count;
    var baseTurns = decompose(counts).turns;

    var best = null;
    for (var i = 0; i < moves.length; i += 1) {
      var mv = moves[i];
      var combo = mv.combo;
      var rest = removeCards(hand, mv.cards);
      var afterTurns = rest.length === 0 ? 0 : decompose(countsOf(rest)).turns;
      var ctrl = controlProb(combo, info);
      var score = afterTurns * 12 + leadValuePenalty(combo, ctrl) - mv.cards.length * 0.35;
      if (combo.type === 'bomb') score += 42;
      if (combo.type === 'rocket') score += 50;
      if (combo.type === 'four2' || combo.type === 'four2pair') score += 10;
      if (afterTurns === 1) score -= 3.5;
      if (afterTurns === 0) score -= 100; // 一手走完，理论上上面已经拦下

      // 先出压不住的那手再留最后一手：只要这手没人接得住，下一轮直接走完
      if (afterTurns <= 1 && ctrl > 0) score -= ctrl * TUNE.leadChain;

      // 对手只剩一张：别送单张；单张里优先出他压不住的
      if (minOpp === 1 && shortInfo.opp) {
        if (combo.type === 'single') score += TUNE.block1 * beatProbOne(combo, info, shortInfo.opp);
        else score -= TUNE.nonSingleBlock1;
      } else if (minOpp === 2 && shortInfo.opp && (combo.type === 'single' || combo.type === 'pair')) {
        // 对手剩两张：他接住这手就剩 1 张，下一轮就能走完——尽量出他接不住的
        score += TUNE.block2 * beatProbOne(combo, info, shortInfo.opp);
      }
      // 队友只剩一张且轮到他接牌：送一张最小的单牌
      if (mySide === 'farmer' && mateCount === 1 && nextSeat === mateSeat && combo.type === 'single' && combo.main <= 13) {
        score -= TUNE.mateSingle - combo.main;
      }
      // 自己马上走完时，偶尔容忍拆牌
      if (style === 'sharp' && baseTurns - afterTurns >= 1 && mv.cards.length >= 3) score -= 0.8;

      if (!best || score < best.score || (score === best.score && (combo.main < best.combo.main || (combo.main === best.combo.main && mv.cards.length > best.cards.length)))) {
        best = { score: score, combo: combo, cards: mv.cards };
      }
    }
    return { action: 'play', cardIds: cardIdsOf(best.cards), combo: best.combo };
  }

  function chooseFollow(state, seat, hand, last, opts) {
    var style = opts.style;
    var info = buildInfo(state, seat);
    var counts = info.myCounts;
    var lastCombo = last.combo;
    var mySide = info.mySide;
    var lastSide = state.landlord === last.seat ? 'landlord' : 'farmer';
    var lastIsTeammate = mySide === 'farmer' && lastSide === 'farmer';

    // 能一把走完就走完
    var whole = Engine.classify(hand);
    if (whole && Engine.canBeat(whole, lastCombo)) {
      return { action: 'play', cardIds: cardIdsOf(hand), combo: whole };
    }
    if (lastCombo.type === 'rocket') return { action: 'pass' };

    var shortInfo = shortestOpponent(state, info);
    var minOpp = shortInfo.count;
    var nextSeat = (seat + 1) % 3;

    if (lastIsTeammate) {
      // 队友出的牌一般不抢；但下家是对手且只剩 1 张时，队友的小单张会被他直接接走赢牌：
      // 用记牌算他接得住的概率，能顶一张他压不住的单张就顶（顶牌）
      if (minOpp === 1 && shortInfo.opp && nextSeat === shortInfo.opp.seat && lastCombo.type === 'single') {
        var danger = beatProbOne(lastCombo, info, shortInfo.opp);
        if (danger > TUNE.blockDanger) {
          var blockMoves = Engine.generateMoves(hand, lastCombo, { wingVariants: 1 });
          var blockBest = null;
          for (var bi = 0; bi < blockMoves.length; bi += 1) {
            var bm = blockMoves[bi];
            if (bm.combo.type !== 'single') continue;
            var safeP = beatProbOne(bm.combo, info, shortInfo.opp);
            if (safeP > TUNE.blockSafe) continue;
            if (!blockBest || safeP < blockBest.safeP - 1e-9 || (Math.abs(safeP - blockBest.safeP) < 1e-9 && bm.combo.main < blockBest.combo.main)) {
              blockBest = { safeP: safeP, combo: bm.combo, cards: bm.cards };
            }
          }
          if (blockBest) return { action: 'play', cardIds: cardIdsOf(blockBest.cards), combo: blockBest.combo };
        }
      }
      return { action: 'pass' };
    }

    var moves = Engine.generateMoves(hand, lastCombo, { wingVariants: 2 });
    if (!moves.length) return { action: 'pass' };
    var baseTurns = decompose(counts).turns;
    var danger = minOpp <= 1 ? TUNE.danger1 : minOpp <= 2 ? TUNE.danger2 : minOpp <= 4 ? TUNE.danger4 : TUNE.dangerMid;

    var best = null;
    for (var i = 0; i < moves.length; i += 1) {
      var mv = moves[i];
      var combo = mv.combo;
      var rest = removeCards(hand, mv.cards);
      if (rest.length === 0) {
        return { action: 'play', cardIds: cardIdsOf(mv.cards), combo: combo };
      }
      var afterTurns = decompose(countsOf(rest)).turns;
      var delta = afterTurns - (baseTurns - 1);
      if (delta < 0) delta = 0;
      var isBomb = combo.type === 'bomb' || combo.type === 'rocket';
      // 记牌：这手牌外面还有没有能压住的（炸弹出去了会不会被更大炸弹/王炸反压，也算在里面）
      var ctrl = controlProb(combo, info);
      var cost = delta * 10;
      if (combo.type === 'bomb') cost += style === 'sharp' ? TUNE.bombSharp : TUNE.bombSteady;
      else if (combo.type === 'rocket') cost += TUNE.rocketCost;
      else if (combo.type === 'four2' || combo.type === 'four2pair') cost += 10 + combo.main * 0.1;
      else {
        // 大牌贵不贵看记牌：压得住的牌才值钱；已经被外面大牌压住的便宜
        var ctrlWeight = combo.type === 'single' ? TUNE.ctrlSingle : combo.type === 'pair' ? TUNE.ctrlPair : TUNE.ctrlOther;
        cost += combo.main * 0.1 + ctrl * ctrlWeight;
      }
      if (afterTurns <= 1) cost -= 3;
      // 对手越危险，越值得用压得住的牌把先手抢回来
      if (!isBomb) {
        cost -= ctrl * danger;
        // 自己剩最后一手时，用压得住的牌压住就基本赢了
        if (afterTurns <= 1) cost -= ctrl * TUNE.endCtrl;
      } else {
        // 炸弹/王炸：压得住别人时，同样能把先手抢回来
        cost -= ctrl * (afterTurns <= 1 ? TUNE.endCtrl : danger * 0.5);
      }
      // 对手只剩一张又是单张：尽量出他压不住的（不然他直接走完）
      if (minOpp <= 1 && shortInfo.opp && combo.type === 'single') {
        cost += TUNE.safeSingle1 * beatProbOne(combo, info, shortInfo.opp);
      }

      if (!best || cost < best.cost || (cost === best.cost && (combo.main < best.combo.main || (combo.main === best.combo.main && mv.cards.length < best.cards.length)))) {
        best = { cost: cost, combo: combo, cards: mv.cards };
      }
    }
    if (!best) return { action: 'pass' };

    var threshold;
    if (minOpp <= 1) threshold = 999;
    else if (minOpp <= 2) threshold = TUNE.thrOpp2;
    else if (minOpp <= 4) threshold = TUNE.thrOpp4;
    else threshold = style === 'sharp' ? TUNE.thrSharp : style === 'steady' ? TUNE.thrSteady : TUNE.thrNormal;
    if (lastCombo.type === 'bomb' || lastCombo.type === 'rocket') {
      // 对方炸了：只有自己快走完或对手快走完时才跟炸
      threshold = Math.min(threshold, minOpp <= 2 ? 40 : -1);
    }
    if (best.cost <= threshold) {
      return { action: 'play', cardIds: cardIdsOf(best.cards), combo: best.combo };
    }
    return { action: 'pass' };
  }

  /**
   * 决定当前行动。
   * @param {object} state 引擎的 getState()
   * @param {number} seat 0 你 / 1 小算盘（右）/ 2 老账房（左）
   * @param {object} options { style: 'sharp' | 'steady' | 'normal' }
   */
  function choose(state, seat, options) {
    var opts = options || {};
    var style = opts.style || (seat === 1 ? 'sharp' : seat === 2 ? 'steady' : 'normal');
    opts = { style: style };
    var hand = state.hands[seat];
    if (state.phase === 'bidding') {
      return { action: 'bid', score: chooseBid(hand, state, style) };
    }
    if (state.phase !== 'playing') return { action: 'none' };
    if (state.current !== seat) return { action: 'none' };
    var last = state.lastPlay;
    if (last && last.seat === seat) last = null;
    if (!last) {
      var lead = chooseLead(state, seat, hand, opts);
      return { action: 'play', cardIds: lead.cardIds };
    }
    var follow = chooseFollow(state, seat, hand, last, opts);
    if (follow.action === 'pass') return { action: 'pass' };
    return { action: 'play', cardIds: follow.cardIds };
  }

  return {
    choose: choose,
    chooseBid: chooseBid,
    evaluateBid: evaluateBid,
    decompose: decompose,
    turnsOfCards: turnsOfCards,
    buildInfo: buildInfo,
    controlProb: controlProb,
    _tune: TUNE,
    styleForSeat: function (seat) {
      return seat === 1 ? 'sharp' : seat === 2 ? 'steady' : 'normal';
    }
  };
});
