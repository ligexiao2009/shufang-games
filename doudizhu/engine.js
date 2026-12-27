/*!
 * 斗地主 · 规则引擎（纯逻辑，无 DOM）
 * 浏览器：window.DDZEngine    Node：require('./engine.js')
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DDZEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SEATS = 3;
  var HAND_SIZE = 17;
  var BOTTOM_SIZE = 3;

  var RANK_TEXT = {
    3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10',
    11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2', 16: '小王', 17: '大王'
  };

  var SUITS = [
    { key: 'spade', sym: '♠', red: false },
    { key: 'heart', sym: '♥', red: true },
    { key: 'club', sym: '♣', red: false },
    { key: 'diamond', sym: '♦', red: true }
  ];

  var TYPE_NAMES = {
    single: '单张',
    pair: '对子',
    triple: '三张',
    triple1: '三带一',
    triple2: '三带二',
    straight: '顺子',
    pairStraight: '连对',
    plane: '飞机',
    plane1: '飞机带翅膀',
    plane2: '飞机带对',
    four2: '四带二',
    four2pair: '四带两对',
    bomb: '炸弹',
    rocket: '王炸'
  };

  /* ---------- 牌面 ---------- */

  function createDeck() {
    var deck = [];
    for (var v = 3; v <= 15; v += 1) {
      for (var s = 0; s < SUITS.length; s += 1) {
        var suit = SUITS[s];
        deck.push({
          id: suit.key + '-' + v,
          v: v,
          rank: RANK_TEXT[v],
          suit: suit.key,
          sym: suit.sym,
          red: suit.red,
          joker: false
        });
      }
    }
    deck.push({ id: 'joker-small', v: 16, rank: '小王', suit: 'joker', sym: '', red: false, joker: true, big: false });
    deck.push({ id: 'joker-big', v: 17, rank: '大王', suit: 'joker', sym: '', red: true, joker: true, big: true });
    return deck;
  }

  function shuffle(list, random) {
    var arr = list.slice();
    for (var i = arr.length - 1; i > 0; i -= 1) {
      var j = Math.floor(random() * (i + 1));
      if (j < 0) j = 0;
      if (j > i) j = i;
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function sortHand(cards) {
    return cards.slice().sort(function (a, b) {
      if (b.v !== a.v) return b.v - a.v;
      return String(a.id).localeCompare(String(b.id));
    });
  }

  function rankText(v) {
    return RANK_TEXT[v] || '';
  }

  function comboName(combo) {
    if (!combo) return '';
    var base = TYPE_NAMES[combo.type] || '牌型';
    switch (combo.type) {
      case 'single':
      case 'pair':
      case 'triple':
      case 'triple1':
      case 'triple2':
      case 'four2':
      case 'four2pair':
      case 'bomb':
        return base + ' ' + rankText(combo.main);
      case 'straight':
        return base + ' ' + combo.size + ' 张';
      case 'pairStraight':
        return base + ' ' + combo.len + ' 对';
      case 'plane':
      case 'plane1':
      case 'plane2':
        return base + ' ' + combo.len + ' 组';
      default:
        return base;
    }
  }

  /* ---------- 牌型识别 ---------- */

  function isConsecutive(sortedRanks) {
    for (var i = 1; i < sortedRanks.length; i += 1) {
      if (sortedRanks[i] !== sortedRanks[i - 1] + 1) return false;
    }
    return true;
  }

  function classify(input) {
    if (!Array.isArray(input) && !(input && typeof input.length === 'number')) return null;
    var cards = Array.prototype.slice.call(input);
    if (cards.length === 0) return null;
    var cnt = new Array(18).fill(0);
    for (var i = 0; i < cards.length; i += 1) {
      var raw = cards[i];
      var v = typeof raw === 'number' ? raw : (raw && raw.v);
      if (!Number.isInteger(v) || v < 3 || v > 17) return null;
      cnt[v] += 1;
    }
    var n = cards.length;
    var ranks = [];
    for (var r = 3; r <= 17; r += 1) {
      if (cnt[r] > 0) ranks.push(r);
    }
    function combo(type, main, len) {
      return { type: type, main: main, size: n, len: len || 0 };
    }

    if (n === 2 && cnt[16] === 1 && cnt[17] === 1) return combo('rocket', 17, 0);
    if (n === 1) return combo('single', ranks[0], 0);
    if (n === 2) return ranks.length === 1 ? combo('pair', ranks[0], 0) : null;
    if (n === 3) return ranks.length === 1 ? combo('triple', ranks[0], 0) : null;
    if (n === 4) {
      if (ranks.length === 1) return combo('bomb', ranks[0], 0);
      if (ranks.length === 2) {
        var t4 = ranks[0];
        if (cnt[t4] === 3) return combo('triple1', t4, 0);
        if (cnt[ranks[1]] === 3) return combo('triple1', ranks[1], 0);
      }
      return null;
    }
    if (n === 5) {
      if (ranks.length === 2) {
        var t5 = ranks[0];
        var p5 = ranks[1];
        if (cnt[t5] === 3 && cnt[p5] === 2) return combo('triple2', t5, 0);
        if (cnt[p5] === 3 && cnt[t5] === 2) return combo('triple2', p5, 0);
      }
      if (ranks.length === 5 && ranks[4] <= 14 && isConsecutive(ranks)) return combo('straight', ranks[0], 5);
      return null;
    }

    // 顺子：至少 5 张，连续单牌，不含 2 和王
    if (ranks.length === n && n >= 5 && ranks[n - 1] <= 14 && isConsecutive(ranks)) {
      return combo('straight', ranks[0], n);
    }
    // 连对：至少 3 对，连续对子，不含 2 和王
    if (ranks.length * 2 === n && ranks.length >= 3 && ranks[ranks.length - 1] <= 14 && isConsecutive(ranks)) {
      var allPairs = true;
      for (var k = 0; k < ranks.length; k += 1) {
        if (cnt[ranks[k]] !== 2) { allPairs = false; break; }
      }
      if (allPairs) return combo('pairStraight', ranks[0], ranks.length);
    }
    // 纯飞机：至少 2 组连续三张，不含 2 和王
    if (ranks.length * 3 === n && ranks.length >= 2 && ranks[ranks.length - 1] <= 14 && isConsecutive(ranks)) {
      var allTriples = true;
      for (var q = 0; q < ranks.length; q += 1) {
        if (cnt[ranks[q]] !== 3) { allTriples = false; break; }
      }
      if (allTriples) return combo('plane', ranks[0], ranks.length);
    }

    var tripleRanks = [];
    for (var tr = 3; tr <= 14; tr += 1) {
      if (cnt[tr] === 3) tripleRanks.push(tr);
    }

    // 飞机带单：n 组连续三张 + n 张单牌（翅膀不能是机身里的牌）
    if (n % 4 === 0 && n >= 8) {
      var c1 = n / 4;
      for (var s1 = 0; s1 + c1 <= tripleRanks.length; s1 += 1) {
        var body1 = tripleRanks.slice(s1, s1 + c1);
        if (body1[c1 - 1] - body1[0] !== c1 - 1) continue;
        var rest1 = n - 3 * c1;
        if (rest1 === c1) return combo('plane1', body1[0], c1);
      }
    }
    // 飞机带对：n 组连续三张 + n 个对子（对子互不相同，且不含机身里的牌）
    if (n % 5 === 0 && n >= 10) {
      var c2 = n / 5;
      for (var s2 = 0; s2 + c2 <= tripleRanks.length; s2 += 1) {
        var body2 = tripleRanks.slice(s2, s2 + c2);
        if (body2[c2 - 1] - body2[0] !== c2 - 1) continue;
        var ok = true;
        var pairCount = 0;
        for (var v2 = 3; v2 <= 17; v2 += 1) {
          if (body2.indexOf(v2) !== -1) continue;
          if (cnt[v2] === 0) continue;
          if (cnt[v2] === 2) pairCount += 1;
          else { ok = false; break; }
        }
        if (ok && pairCount === c2) return combo('plane2', body2[0], c2);
      }
    }
    // 四带二（两张单牌，可成对） / 四带两对（两个不同对子）
    if (n === 6) {
      for (var f6 = 3; f6 <= 15; f6 += 1) {
        if (cnt[f6] === 4) return combo('four2', f6, 0);
      }
    }
    if (n === 8) {
      for (var f8 = 3; f8 <= 15; f8 += 1) {
        if (cnt[f8] !== 4) continue;
        var okPairs = true;
        var p8 = 0;
        for (var v8 = 3; v8 <= 17; v8 += 1) {
          if (v8 === f8) continue;
          if (cnt[v8] === 0) continue;
          if (cnt[v8] === 2) p8 += 1;
          else { okPairs = false; break; }
        }
        if (okPairs && p8 === 2) return combo('four2pair', f8, 0);
      }
    }
    return null;
  }

  /* ---------- 大小比较 ---------- */

  function canBeat(a, b) {
    if (!a) return false;
    if (!b) return true;
    if (a.type === 'rocket') return b.type !== 'rocket';
    if (b.type === 'rocket') return false;
    if (a.type === 'bomb' && b.type !== 'bomb') return true;
    if (b.type === 'bomb' && a.type !== 'bomb') return false;
    return a.type === b.type && a.size === b.size && a.main > b.main;
  }

  /* ---------- 出牌生成（AI / 提示） ---------- */

  function pickWingCards(cnt, excluded, needed, mode, variant) {
    // mode: 'single' | 'pair'
    var pool = [];
    for (var v = 3; v <= 17; v += 1) {
      if (excluded[v] || cnt[v] <= 0) continue;
      if (mode === 'pair') {
        if (cnt[v] < 2) continue;
        var pairCost = v * 0.8;
        if (v >= 16) pairCost += 8;
        if (cnt[v] === 4) pairCost += 26;
        if (cnt[v] === 3) pairCost += 7;
        if (variant === 1) pairCost = v;
        pool.push({ v: v, unit: 2, cost: pairCost });
      } else {
        for (var k = 0; k < cnt[v]; k += 1) {
          var cost = v * 0.8;
          if (variant === 1) cost = v * 0.5;
          if (v >= 15) cost += 5;
          if (v >= 16) cost += 6;
          if (cnt[v] === 4) cost += 30;
          else if (cnt[v] === 3) cost += 9;
          else if (cnt[v] === 2) cost += 3;
          if (k > 0) cost += 1.5;
          pool.push({ v: v, unit: 1, cost: cost });
        }
      }
    }
    pool.sort(function (a, b) { return a.cost - b.cost || a.v - b.v; });
    var chosen = {};
    var left = needed;
    for (var i = 0; i < pool.length && left > 0; i += 1) {
      var item = pool[i];
      var already = chosen[item.v] || 0;
      if (already >= cnt[item.v]) continue;
      if (mode === 'pair') {
        chosen[item.v] = 2;
        left -= 1;
      } else {
        chosen[item.v] = already + 1;
        left -= 1;
      }
    }
    if (left > 0) return null;
    return chosen;
  }

  function generateMoves(hand, last, options) {
    var opts = options || {};
    var out = [];
    if (!hand || !hand.length) return out;
    if (last && last.type === 'rocket') return out;
    var groups = {};
    for (var i = 0; i < hand.length; i += 1) {
      var card = hand[i];
      if (!groups[card.v]) groups[card.v] = [];
      groups[card.v].push(card);
    }
    var cnt = new Array(18).fill(0);
    for (var r = 3; r <= 17; r += 1) cnt[r] = groups[r] ? groups[r].length : 0;
    function take(v, k) {
      return (groups[v] || []).slice(0, k);
    }
    function allow(type) {
      if (!last) return true;
      return type === last.type || type === 'bomb' || type === 'rocket';
    }
    var seenKeys = {};
    function push(cards) {
      if (!cards || cards.length !== cards.filter(Boolean).length) return;
      var combo = classify(cards);
      if (!combo) return;
      if (last && !canBeat(combo, last)) return;
      var key = cards.map(function (c) { return c.id; }).sort().join(',');
      if (seenKeys[key]) return;
      seenKeys[key] = true;
      out.push({ cards: cards, combo: combo });
    }
    var ranks = [];
    for (var v = 3; v <= 17; v += 1) if (cnt[v] > 0) ranks.push(v);
    var handLen = hand.length;
    var maxWingVariants = typeof opts.wingVariants === 'number' ? opts.wingVariants : 2;

    if (allow('single')) {
      for (var s = 0; s < ranks.length; s += 1) push(take(ranks[s], 1));
    }
    if (allow('pair')) {
      for (var p = 0; p < ranks.length; p += 1) if (cnt[ranks[p]] >= 2) push(take(ranks[p], 2));
    }
    if (allow('triple')) {
      for (var t = 0; t < ranks.length; t += 1) if (cnt[ranks[t]] >= 3) push(take(ranks[t], 3));
    }
    if (allow('triple1')) {
      for (var t1 = 0; t1 < ranks.length; t1 += 1) {
        var tv1 = ranks[t1];
        if (cnt[tv1] < 3) continue;
        for (var k1 = 0; k1 < ranks.length; k1 += 1) {
          var kv1 = ranks[k1];
          if (kv1 === tv1) continue;
          push(take(tv1, 3).concat(take(kv1, 1)));
        }
      }
    }
    if (allow('triple2')) {
      for (var t2 = 0; t2 < ranks.length; t2 += 1) {
        var tv2 = ranks[t2];
        if (cnt[tv2] < 3) continue;
        for (var k2 = 0; k2 < ranks.length; k2 += 1) {
          var kv2 = ranks[k2];
          if (kv2 === tv2 || cnt[kv2] < 2) continue;
          push(take(tv2, 3).concat(take(kv2, 2)));
        }
      }
    }
    if (allow('straight')) {
      for (var st = 3; st <= 14; st += 1) {
        var run = [];
        for (var e = st; e <= 14; e += 1) {
          if (cnt[e] < 1) break;
          run.push(e);
          if (run.length >= 5) {
            if (last && last.type === 'straight' && run.length !== last.size) continue;
            var scards = [];
            for (var ri = 0; ri < run.length; ri += 1) scards = scards.concat(take(run[ri], 1));
            push(scards);
          }
        }
      }
    }
    if (allow('pairStraight')) {
      for (var ps = 3; ps <= 14; ps += 1) {
        var prun = [];
        for (var pe = ps; pe <= 14; pe += 1) {
          if (cnt[pe] < 2) break;
          prun.push(pe);
          if (prun.length >= 3) {
            if (last && last.type === 'pairStraight' && prun.length * 2 !== last.size) continue;
            var pcards = [];
            for (var pi = 0; pi < prun.length; pi += 1) pcards = pcards.concat(take(prun[pi], 2));
            push(pcards);
          }
        }
      }
    }
    if (allow('plane')) {
      for (var pl = 3; pl <= 14; pl += 1) {
        var plrun = [];
        for (var le = pl; le <= 14; le += 1) {
          if (cnt[le] < 3) break;
          plrun.push(le);
          if (plrun.length >= 2) {
            if (last && last.type === 'plane' && plrun.length * 3 !== last.size) continue;
            var lcards = [];
            for (var li = 0; li < plrun.length; li += 1) lcards = lcards.concat(take(plrun[li], 3));
            push(lcards);
          }
        }
      }
    }
    if (allow('plane1')) {
      for (var n1 = 2; n1 * 4 <= handLen; n1 += 1) {
        if (last && last.size !== n1 * 4) continue;
        for (var b1 = 3; b1 + n1 - 1 <= 14; b1 += 1) {
          var ok1 = true;
          var excluded1 = {};
          var bodyCards1 = [];
          for (var b1i = 0; b1i < n1; b1i += 1) {
            var bv1 = b1 + b1i;
            if (cnt[bv1] < 3) { ok1 = false; break; }
            excluded1[bv1] = true;
            bodyCards1 = bodyCards1.concat(take(bv1, 3));
          }
          if (!ok1) continue;
          for (var wv = 0; wv < maxWingVariants; wv += 1) {
            var wings1 = pickWingCards(cnt, excluded1, n1, 'single', wv);
            if (!wings1) continue;
            var wcards1 = [];
            Object.keys(wings1).forEach(function (key) { wcards1 = wcards1.concat(take(Number(key), wings1[key])); });
            push(bodyCards1.concat(wcards1));
          }
        }
      }
    }
    if (allow('plane2')) {
      for (var n2 = 2; n2 * 5 <= handLen; n2 += 1) {
        if (last && last.size !== n2 * 5) continue;
        for (var b2 = 3; b2 + n2 - 1 <= 14; b2 += 1) {
          var ok2 = true;
          var excluded2 = {};
          var bodyCards2 = [];
          for (var b2i = 0; b2i < n2; b2i += 1) {
            var bv2 = b2 + b2i;
            if (cnt[bv2] < 3) { ok2 = false; break; }
            excluded2[bv2] = true;
            bodyCards2 = bodyCards2.concat(take(bv2, 3));
          }
          if (!ok2) continue;
          var wings2 = pickWingCards(cnt, excluded2, n2, 'pair', 0);
          if (!wings2) continue;
          var wcards2 = [];
          Object.keys(wings2).forEach(function (key2) { wcards2 = wcards2.concat(take(Number(key2), wings2[key2])); });
          push(bodyCards2.concat(wcards2));
        }
      }
    }
    if (allow('four2')) {
      for (var f = 0; f < ranks.length; f += 1) {
        var qv = ranks[f];
        if (cnt[qv] !== 4) continue;
        var qcards = take(qv, 4);
        for (var a = 0; a < ranks.length; a += 1) {
          var av = ranks[a];
          if (av === qv) continue;
          for (var b = a; b < ranks.length; b += 1) {
            var bv = ranks[b];
            if (bv === qv) continue;
            if (av === bv) {
              if (cnt[av] < 2) continue;
              push(qcards.concat(take(av, 2)));
            } else {
              push(qcards.concat(take(av, 1), take(bv, 1)));
            }
          }
        }
      }
    }
    if (allow('four2pair')) {
      for (var f2 = 0; f2 < ranks.length; f2 += 1) {
        var qv2 = ranks[f2];
        if (cnt[qv2] !== 4) continue;
        var qcards2 = take(qv2, 4);
        var pairRanks = [];
        for (var pr2 = 0; pr2 < ranks.length; pr2 += 1) {
          if (ranks[pr2] !== qv2 && cnt[ranks[pr2]] >= 2) pairRanks.push(ranks[pr2]);
        }
        for (var pa = 0; pa < pairRanks.length; pa += 1) {
          for (var pb = pa + 1; pb < pairRanks.length; pb += 1) {
            push(qcards2.concat(take(pairRanks[pa], 2), take(pairRanks[pb], 2)));
          }
        }
      }
    }
    if (allow('bomb')) {
      for (var bm = 0; bm < ranks.length; bm += 1) if (cnt[ranks[bm]] === 4) push(take(ranks[bm], 4));
    }
    if (cnt[16] >= 1 && cnt[17] >= 1) push([take(16, 1)[0], take(17, 1)[0]]);
    return out;
  }

  function findHintPlays(hand, last) {
    var moves = generateMoves(hand, last || null, { wingVariants: 1 });
    var handCount = {};
    for (var h = 0; h < hand.length; h += 1) {
      var hv = hand[h].v;
      handCount[hv] = (handCount[hv] || 0) + 1;
    }
    // 带牌里当作「翅膀」的牌：优先挑手里本来就单张的，
    // 拆对子 / 三张 / 炸弹去当翅膀（比如三个 6 带单 3，而 3 是对子）排在后面
    function wingBreakCost(move) {
      var c = move.combo;
      var body = {};
      var wings = 0;
      if (c.type === 'triple1') { body[c.main] = 3; wings = 1; }
      else if (c.type === 'triple2') { body[c.main] = 3; wings = 2; }
      else if (c.type === 'plane1' || c.type === 'plane2') {
        for (var p = 0; p < c.len; p += 1) body[c.main + p] = 3;
        wings = c.type === 'plane1' ? c.len : c.len * 2;
      } else if (c.type === 'four2') { body[c.main] = 4; wings = 2; }
      else if (c.type === 'four2pair') { body[c.main] = 4; wings = 4; }
      else return 0;
      if (!wings) return 0;
      var used = {};
      for (var i = 0; i < move.cards.length; i += 1) {
        var v = move.cards[i].v;
        used[v] = (used[v] || 0) + 1;
      }
      var cost = 0;
      Object.keys(used).forEach(function (key) {
        var rest = used[key] - (body[key] || 0);
        if (rest <= 0) return;
        var total = handCount[key] || 0;
        if (rest >= total) return;
        if (total === 4) cost += 9;       // 拆炸弹
        else if (total === 3) cost += 8;  // 拆三张
        else if (total === 2) cost += 6;  // 拆对子
      });
      return cost;
    }
    function weight(move) {
      var c = move.combo;
      var w = 0;
      if (c.type === 'rocket') w += 4000;
      else if (c.type === 'bomb') w += 2000;
      w += c.main * 10;
      w += move.cards.length * 0.5;
      if (c.type === 'four2' || c.type === 'four2pair') w += 500;
      w += wingBreakCost(move);
      return w;
    }
    return moves.slice().sort(function (a, b) {
      return weight(a) - weight(b) || a.cards.length - b.cards.length || a.combo.main - b.combo.main;
    });
  }

  /* ---------- 对局流程 ---------- */

  function createGame(options) {
    var opts = options || {};
    var random = typeof opts.random === 'function' ? opts.random : Math.random;

    var state;

    function initDeal(firstBidder, dealNumber) {
      var hands;
      var bottom;
      if (Array.isArray(opts.hands) && opts.hands.length === 3 && dealNumber === 1) {
        hands = opts.hands.map(function (h) { return h.slice(); });
        bottom = (opts.bottom || []).slice();
      } else {
        var deck = shuffle(createDeck(), random);
        hands = [
          sortHand(deck.slice(0, HAND_SIZE)),
          sortHand(deck.slice(HAND_SIZE, HAND_SIZE * 2)),
          sortHand(deck.slice(HAND_SIZE * 2, HAND_SIZE * 3))
        ];
        bottom = sortHand(deck.slice(HAND_SIZE * 3));
      }
      state = {
        phase: 'bidding',
        dealNumber: dealNumber,
        firstBidder: firstBidder,
        current: firstBidder,
        bids: [],
        highestBid: null,
        bidScore: 0,
        landlord: null,
        bottom: bottom,
        bottomRevealed: false,
        hands: hands,
        lastPlay: null,
        passed: [false, false, false],
        passCount: 0,
        playTurns: [0, 0, 0],
        playedCardsCount: [0, 0, 0],
        playedCards: [],
        passLog: [],
        bombs: 0,
        bombLog: [],
        spring: null,
        result: null,
        lastAction: null
      };
    }

    var initialFirst = Number.isInteger(opts.firstBidder)
      ? ((opts.firstBidder % SEATS) + SEATS) % SEATS
      : Math.floor(random() * SEATS) % SEATS;

    initDeal(initialFirst, 1);

    function nextSeat(seat) {
      return (seat + 1) % SEATS;
    }

    function findCard(seat, id) {
      var hand = state.hands[seat];
      for (var i = 0; i < hand.length; i += 1) {
        if (hand[i].id === id) return hand[i];
      }
      return null;
    }

    function currentBidFloor() {
      return state.highestBid ? state.highestBid.score : 0;
    }

    function bid(seat, score) {
      if (state.phase !== 'bidding') return { ok: false, error: 'phase' };
      if (seat !== state.current) return { ok: false, error: 'turn' };
      if (!Number.isInteger(score) || score < 0 || score > 3) return { ok: false, error: 'score' };
      if (score > 0 && score <= currentBidFloor()) return { ok: false, error: 'low' };
      var entry = { seat: seat, score: score };
      state.bids.push(entry);
      if (score > 0) state.highestBid = { seat: seat, score: score };
      state.lastAction = { type: 'bid', seat: seat, score: score };

      var finished = false;
      var redealt = false;
      if (score === 3) {
        finished = true;
      } else if (state.bids.length >= SEATS) {
        finished = true;
      }
      if (finished) {
        if (state.highestBid) {
          var landlord = state.highestBid.seat;
          state.landlord = landlord;
          state.bidScore = state.highestBid.score;
          state.hands[landlord] = state.hands[landlord].concat(state.bottom);
          state.bottomRevealed = true;
          state.phase = 'playing';
          state.current = landlord;
          state.lastPlay = null;
          state.passed = [false, false, false];
          state.passCount = 0;
          return {
            ok: true,
            type: 'landlord',
            landlord: landlord,
            bidScore: state.bidScore,
            bottom: state.bottom.slice(),
            state: getState()
          };
        }
        // 三家都不叫：重新发牌，从下一位开始叫分
        var prevFirst = state.firstBidder;
        var nextFirst = nextSeat(prevFirst);
        var dealNo = state.dealNumber + 1;
        opts.hands = undefined;
        opts.bottom = undefined;
        initDeal(nextFirst, dealNo);
        redealt = true;
        return { ok: true, type: 'redeal', redealt: true, firstBidder: nextFirst, state: getState() };
      }
      state.current = nextSeat(seat);
      return { ok: true, type: 'bid', seat: seat, score: score, state: getState(), redealt: redealt };
    }

    function settle(winnerSeat) {
      var landlord = state.landlord;
      var landlordWon = winnerSeat === landlord;
      var side = landlordWon ? 'landlord' : 'farmers';
      var spring = null;
      if (landlordWon) {
        var farmers = [0, 1, 2].filter(function (s) { return s !== landlord; });
        if (farmers.every(function (s) { return state.playTurns[s] === 0; })) spring = 'spring';
      } else if (state.playTurns[landlord] === 1) {
        spring = 'antiSpring';
      }
      var springMul = spring ? 2 : 1;
      var bombMul = Math.pow(2, state.bombs);
      var baseScore = state.bidScore || 1;
      var multiplier = springMul * bombMul;
      state.phase = 'over';
      state.current = null;
      state.spring = spring;
      state.result = {
        winnerSeat: winnerSeat,
        winnerSide: side,
        landlordSeat: landlord,
        baseScore: baseScore,
        bombs: state.bombs,
        bombLog: state.bombLog.slice(),
        spring: spring,
        multiplier: multiplier,
        score: baseScore * multiplier
      };
    }

    function play(seat, cardIds) {
      if (state.phase !== 'playing') return { ok: false, error: 'phase' };
      if (seat !== state.current) return { ok: false, error: 'turn' };
      if (!Array.isArray(cardIds) || cardIds.length === 0) return { ok: false, error: 'empty' };
      var seen = {};
      var cards = [];
      for (var i = 0; i < cardIds.length; i += 1) {
        var id = cardIds[i];
        if (seen[id]) return { ok: false, error: 'duplicate' };
        seen[id] = true;
        var card = findCard(seat, id);
        if (!card) return { ok: false, error: 'not-in-hand' };
        cards.push(card);
      }
      var combo = classify(cards);
      if (!combo) return { ok: false, error: 'invalid-type' };
      if (state.lastPlay && state.lastPlay.seat !== seat && !canBeat(combo, state.lastPlay.combo)) {
        return { ok: false, error: 'too-small' };
      }
      cards = sortHand(cards);
      var ids = {};
      cards.forEach(function (c) { ids[c.id] = true; });
      state.hands[seat] = state.hands[seat].filter(function (c) { return !ids[c.id]; });
      state.playTurns[seat] += 1;
      state.playedCardsCount[seat] += cards.length;
      for (var pc = 0; pc < cards.length; pc += 1) state.playedCards.push(cards[pc]);
      var bombPlayed = combo.type === 'bomb' || combo.type === 'rocket';
      if (bombPlayed) {
        state.bombs += 1;
        state.bombLog.push({ seat: seat, type: combo.type, main: combo.main });
      }
      var prevPlay = state.lastPlay;
      state.lastPlay = { seat: seat, cards: cards, combo: combo };
      state.passed = [false, false, false];
      state.passCount = 0;
      state.lastAction = { type: 'play', seat: seat, cards: cards, combo: combo, bomb: bombPlayed };
      var empty = state.hands[seat].length === 0;
      if (empty) {
        settle(seat);
        return {
          ok: true,
          type: 'play',
          seat: seat,
          cards: cards,
          combo: combo,
          bomb: bombPlayed,
          over: true,
          result: state.result,
          state: getState()
        };
      }
      state.current = nextSeat(seat);
      return {
        ok: true,
        type: 'play',
        seat: seat,
        cards: cards,
        combo: combo,
        bomb: bombPlayed,
        over: false,
        beat: prevPlay ? prevPlay.combo : null,
        state: getState()
      };
    }

    function pass(seat) {
      if (state.phase !== 'playing') return { ok: false, error: 'phase' };
      if (seat !== state.current) return { ok: false, error: 'turn' };
      if (!state.lastPlay || state.lastPlay.seat === seat) return { ok: false, error: 'must-lead' };
      state.passed[seat] = true;
      state.passCount += 1;
      state.passLog.push({ seat: seat, combo: state.lastPlay.combo });
      state.lastAction = { type: 'pass', seat: seat };
      if (state.passCount >= 2) {
        var leader = state.lastPlay.seat;
        state.lastPlay = null;
        state.passCount = 0;
        state.passed = [false, false, false];
        state.current = leader;
        return {
          ok: true,
          type: 'pass',
          seat: seat,
          trickEnd: true,
          leader: leader,
          state: getState()
        };
      }
      state.current = nextSeat(seat);
      return { ok: true, type: 'pass', seat: seat, trickEnd: false, state: getState() };
    }

    function getState() {
      return {
        phase: state.phase,
        dealNumber: state.dealNumber,
        firstBidder: state.firstBidder,
        current: state.current,
        bids: state.bids.map(function (b) { return { seat: b.seat, score: b.score }; }),
        highestBid: state.highestBid ? { seat: state.highestBid.seat, score: state.highestBid.score } : null,
        bidScore: state.bidScore,
        landlord: state.landlord,
        bottom: state.bottomRevealed ? state.bottom.slice() : null,
        bottomCount: state.bottom.length,
        hands: state.hands.map(function (h) { return h.slice(); }),
        handCounts: state.hands.map(function (h) { return h.length; }),
        lastPlay: state.lastPlay
          ? { seat: state.lastPlay.seat, cards: state.lastPlay.cards.slice(), combo: state.lastPlay.combo }
          : null,
        passed: state.passed.slice(),
        passCount: state.passCount,
        playTurns: state.playTurns.slice(),
        playedCards: state.playedCards.slice(),
        passLog: state.passLog.slice(),
        bombs: state.bombs,
        spring: state.spring,
        result: state.result ? {
          winnerSeat: state.result.winnerSeat,
          winnerSide: state.result.winnerSide,
          landlordSeat: state.result.landlordSeat,
          baseScore: state.result.baseScore,
          bombs: state.result.bombs,
          bombLog: state.result.bombLog.slice(),
          spring: state.result.spring,
          multiplier: state.result.multiplier,
          score: state.result.score
        } : null,
        lastAction: state.lastAction,
        handSize: HAND_SIZE,
        seatCount: SEATS
      };
    }

    return {
      bid: bid,
      play: play,
      pass: pass,
      getState: getState,
      nextSeat: nextSeat
    };
  }

  return {
    SEATS: SEATS,
    HAND_SIZE: HAND_SIZE,
    BOTTOM_SIZE: BOTTOM_SIZE,
    RANK_TEXT: RANK_TEXT,
    TYPE_NAMES: TYPE_NAMES,
    createDeck: createDeck,
    shuffle: shuffle,
    sortHand: sortHand,
    rankText: rankText,
    comboName: comboName,
    classify: classify,
    canBeat: canBeat,
    generateMoves: generateMoves,
    findHintPlays: findHintPlays,
    createGame: createGame
  };
});
