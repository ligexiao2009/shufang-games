/*!
 * 斗地主 · 人机 AI
 * 浏览器：window.DDZAI    Node：require('./ai.js')
 * 两位电脑牌友：小算盘（sharp，敢拆敢打）/ 老账房（steady，稳守大牌）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./engine.js'));
  } else {
    root.DDZAI = factory(root.DDZEngine);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine) {
  'use strict';

  var decomposeCache = new Map();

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
    var turns = decompose(counts).turns;
    s += Math.max(0, 8 - turns) * 0.55;
    if (style === 'sharp') s += 0.3;
    else if (style === 'steady') s -= 0.15;
    return s;
  }

  function chooseBid(hand, state, style) {
    var counts = countsOf(hand);
    var strength = evaluateBid(counts, style);
    var desired = strength >= 8.0 ? 3 : strength >= 5.9 ? 2 : strength >= 3.9 ? 1 : 0;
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

  function leadValuePenalty(combo) {
    var m = combo.main;
    if (combo.type === 'single') {
      if (m >= 17) return 7;
      if (m >= 16) return 5.5;
      if (m >= 15) return 4.2;
      if (m >= 14) return 2.2;
      return m * 0.18;
    }
    if (combo.type === 'pair') {
      if (m >= 15) return 3.5;
      if (m >= 14) return 1.8;
      return m * 0.16;
    }
    if (combo.type === 'triple1' || combo.type === 'triple2' || combo.type === 'triple') {
      return m * 0.2 + (m >= 15 ? 2 : 0);
    }
    return m * 0.22;
  }

  function chooseLead(state, seat, hand, opts) {
    var style = opts.style;
    var counts = countsOf(hand);
    var whole = Engine.classify(hand);
    if (whole) return { action: 'play', cardIds: cardIdsOf(hand) };

    var moves = Engine.generateMoves(hand, null, { wingVariants: 2 });
    if (!moves.length) return { action: 'pass' };

    var mySide = state.landlord === seat ? 'landlord' : 'farmer';
    var nextSeat = (seat + 1) % 3;
    var nextIsOpp = (state.landlord === nextSeat) !== (mySide === 'landlord');
    var minOpp = 99;
    var teammate = -1;
    var teammateCount = 99;
    for (var s = 0; s < 3; s += 1) {
      if (s === seat) continue;
      var sideS = state.landlord === s ? 'landlord' : 'farmer';
      if (sideS !== mySide) {
        minOpp = Math.min(minOpp, state.handCounts[s]);
      } else {
        teammate = s;
        teammateCount = state.handCounts[s];
      }
    }
    var baseTurns = decompose(counts).turns;

    var best = null;
    for (var i = 0; i < moves.length; i += 1) {
      var mv = moves[i];
      var combo = mv.combo;
      var rest = removeCards(hand, mv.cards);
      var afterTurns = rest.length === 0 ? 0 : decompose(countsOf(rest)).turns;
      var score = afterTurns * 12 + leadValuePenalty(combo) - mv.cards.length * 0.35;
      if (combo.type === 'bomb') score += 42;
      if (combo.type === 'rocket') score += 50;
      if (combo.type === 'four2' || combo.type === 'four2pair') score += 10;
      if (afterTurns === 1) score -= 3.5;
      if (afterTurns === 0) score -= 100; // 一手走完，理论上上面已经拦下

      // 对手只剩一张：别送单张；只能出单张时，先出大的顶住
      if (minOpp === 1) {
        if (combo.type === 'single') score += 66 - combo.main * 4;
        else score -= 22;
      }
      // 队友只剩一张且轮到他接牌：送一张最小的单牌
      if (mySide === 'farmer' && teammateCount === 1 && nextSeat === teammate && combo.type === 'single' && combo.main <= 13) {
        score -= 30 - combo.main;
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
    var counts = countsOf(hand);
    var lastCombo = last.combo;
    var mySide = state.landlord === seat ? 'landlord' : 'farmer';
    var lastSide = state.landlord === last.seat ? 'landlord' : 'farmer';
    var lastIsTeammate = mySide === 'farmer' && lastSide === 'farmer';

    // 能一把走完就走完
    var whole = Engine.classify(hand);
    if (whole && Engine.canBeat(whole, lastCombo)) {
      return { action: 'play', cardIds: cardIdsOf(hand), combo: whole };
    }
    // 队友出的牌不抢（除非自己能走完）
    if (lastIsTeammate) return { action: 'pass' };

    var moves = Engine.generateMoves(hand, lastCombo, { wingVariants: 2 });
    if (!moves.length) return { action: 'pass' };

    var minOpp = 99;
    for (var s = 0; s < 3; s += 1) {
      if (s === seat) continue;
      var sideS = state.landlord === s ? 'landlord' : 'farmer';
      if (sideS !== mySide) minOpp = Math.min(minOpp, state.handCounts[s]);
    }
    var baseTurns = decompose(counts).turns;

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
      var cost = delta * 10 + combo.main * 0.16;
      if (combo.type === 'single') {
        if (combo.main >= 17) cost += 8;
        else if (combo.main >= 16) cost += 6.2;
        else if (combo.main >= 15) cost += 4.6;
        else if (combo.main >= 14) cost += 2.2;
      } else if (combo.type === 'pair') {
        if (combo.main >= 15) cost += 2.8;
        else if (combo.main >= 14) cost += 1.4;
      } else if (combo.type === 'triple1' || combo.type === 'triple2' || combo.type === 'triple') {
        if (combo.main >= 15) cost += 2.2;
      }
      if (combo.type === 'bomb') cost += style === 'sharp' ? 12 : 20;
      if (combo.type === 'rocket') cost += 20;
      if (combo.type === 'four2' || combo.type === 'four2pair') cost += 10;
      if (afterTurns <= 1) cost -= 3;

      if (!best || cost < best.cost || (cost === best.cost && (combo.main < best.combo.main || (combo.main === best.combo.main && mv.cards.length < best.cards.length)))) {
        best = { cost: cost, combo: combo, cards: mv.cards };
      }
    }
    if (!best) return { action: 'pass' };

    var threshold;
    if (minOpp <= 1) threshold = 999;
    else if (minOpp <= 2) threshold = 30;
    else if (minOpp <= 4) threshold = 20;
    else threshold = style === 'sharp' ? 12 : style === 'steady' ? 8 : 10;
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
    styleForSeat: function (seat) {
      return seat === 1 ? 'sharp' : seat === 2 ? 'steady' : 'normal';
    }
  };
});
