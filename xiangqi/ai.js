/* ==========================================================================
   象棋 AI（电脑执黑）
   - 评估：子力价值 + 位置分（兵过河 / 马炮占中 / 车占要道 / 帅守底线）
   - 搜索：negamax + alpha-beta + 迭代加深 + 静态搜索（吃子延伸）+ 杀手着法
   - 三档：
       简单 easy   —— 只看 1 层（含吃子延伸）并加随机扰动，会吃明子但常漏算
       中等 medium —— 3 层搜索 + 吃子延伸，能算到对手的反击
       困难 hard   —— 迭代加深至 6 层（时间上限 0.85 秒），算得深、抓漏更狠
   同时兼容浏览器（window.XiangqiAI）与 Node（module.exports）
   ========================================================================== */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./engine.js'));
  } else {
    root.XiangqiAI = factory(root.XiangqiEngine);
  }
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  const RED = E.RED;
  const BLACK = E.BLACK;
  const MATE = E.MATE;
  const K = E.K;
  const A = E.A;
  const B = E.B;
  const N = E.N;
  const R = E.R;
  const C = E.C;
  const P = E.P;

  const INF = 1000000;
  const now = (typeof performance !== 'undefined' && performance.now)
    ? function () { return performance.now(); }
    : function () { return Date.now(); };

  /* ---------- 子力价值与位置分（以红方视角，黑方用上下镜像） ---------- */

  const VALUE = [0, 0, 200, 200, 400, 900, 450, 100];

  const PST = (function () {
    const t = {};
    const pawnRows = [
      [30, 40, 50, 60, 70, 60, 50, 40, 30],
      [26, 36, 46, 54, 62, 54, 46, 36, 26],
      [22, 32, 40, 48, 56, 48, 40, 32, 22],
      [18, 26, 34, 40, 46, 40, 34, 26, 18],
      [14, 20, 26, 32, 36, 32, 26, 20, 14],
      [0, 0, 4, 8, 10, 8, 4, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0]
    ];
    t[P] = [];
    t[N] = [];
    t[R] = [];
    t[C] = [];
    t[A] = [];
    t[B] = [];
    t[K] = [];
    for (let r = 0; r < 10; r += 1) {
      for (let c = 0; c < 9; c += 1) {
        const i = r * 9 + c;
        t[P][i] = pawnRows[r][c];
        t[N][i] = Math.max(-10, Math.round(16 - 4.6 * Math.abs(c - 4) - 1.4 * Math.abs(r - 4.5)));
        t[R][i] = (r <= 4 ? 8 : r === 5 ? 4 : 0) + (c === 4 ? 6 : (c === 3 || c === 5) ? 3 : 0);
        t[C][i] = (c >= 3 && c <= 5 ? 8 : 0) + (r === 4 ? 6 : 0);
        t[A][i] = (r === 8 && c === 4) ? 6 : 0;
        t[B][i] = (r === 7 && c === 4) ? 6 : 0;
        t[K][i] = (r === 9 && c === 4 ? 4 : 0) + (r <= 7 ? -6 : 0);
      }
    }
    return t;
  })();

  // 红方视角的静态分
  function evaluate(board) {
    let score = 0;
    for (let i = 0; i < 90; i += 1) {
      const p = board[i];
      if (!p) continue;
      const type = p & 7;
      if (p < 8) {
        score += VALUE[type] + PST[type][i];
      } else {
        const row = (i / 9) | 0;
        const col = i % 9;
        score -= VALUE[type] + PST[type][(9 - row) * 9 + col];
      }
    }
    return score;
  }

  function evaluateFor(board, side) {
    return side === RED ? evaluate(board) : -evaluate(board);
  }

  /* ---------- 搜索 ---------- */

  function moveScore(board, mv) {
    const cap = board[mv & 127];
    if (!cap) return 0;
    return 100000 + VALUE[cap & 7] * 16 - VALUE[board[mv >> 7] & 7];
  }

  function orderMoves(board, moves, hash, killers, ply) {
    const k = killers && killers[ply];
    moves.sort(function (a, b) {
      let sa = 0;
      let sb = 0;
      if (a === hash) sa = 1e9;
      else sa = moveScore(board, a);
      if (b === hash) sb = 1e9;
      else sb = moveScore(board, b);
      if (k && sa === 0 && (a === k[0] || a === k[1])) sa = 90000;
      if (k && sb === 0 && (b === k[0] || b === k[1])) sb = 90000;
      return sb - sa;
    });
  }

  function deadlinePassed(ctx) {
    if (ctx.stop) return true;
    if ((ctx.nodes & 255) === 0 && now() >= ctx.deadline) {
      ctx.stop = true;
      return true;
    }
    return false;
  }

  // 静态搜索：只延伸吃子；被将军时不站稳，必须应将
  function quiesce(board, side, alpha, beta, ply, ctx, qdepth) {
    ctx.nodes += 1;
    if (deadlinePassed(ctx)) return 0;

    const inChk = E.inCheck(board, side);
    let best;
    if (!inChk) {
      best = evaluateFor(board, side);
      if (best >= beta) return best;
      if (best > alpha) alpha = best;
    } else {
      best = -MATE + ply;
    }
    if (qdepth >= 5) return inChk ? evaluateFor(board, side) : best;

    let cand = [];
    if (inChk) {
      cand = E.legalMoves(board, side);
      if (!cand.length) return -MATE + ply;
    } else {
      const pseudo = [];
      E.genPseudo(board, side, pseudo);
      for (let i = 0; i < pseudo.length; i += 1) {
        const mv = pseudo[i];
        if (!board[mv & 127]) continue;
        if (E.isLegal(board, mv, side)) cand.push(mv);
      }
    }
    if (!cand.length) return best;
    cand.sort(function (a, b) { return moveScore(board, b) - moveScore(board, a); });

    for (let i = 0; i < cand.length; i += 1) {
      const mv = cand[i];
      const from = mv >> 7;
      const to = mv & 127;
      const moved = board[from];
      const cap = board[to];
      board[to] = moved;
      board[from] = 0;
      const score = -quiesce(board, E.opponent(side), -beta, -alpha, ply + 1, ctx, qdepth + 1);
      board[from] = moved;
      board[to] = cap;
      if (ctx.stop) return 0;
      if (score > best) {
        best = score;
        if (score > alpha) {
          alpha = score;
          if (alpha >= beta) break;
        }
      }
    }
    return best;
  }

  function alphaBeta(board, side, depth, alpha, beta, ply, ctx) {
    ctx.nodes += 1;
    if (deadlinePassed(ctx)) return 0;
    if (depth <= 0) return quiesce(board, side, alpha, beta, ply, ctx, 0);

    const moves = E.legalMoves(board, side);
    if (!moves.length) return -MATE + ply;

    const hash = ctx.hash && ctx.hash[ply];
    orderMoves(board, moves, hash || -1, ctx.killers, ply);

    let best = -MATE - 1;
    for (let i = 0; i < moves.length; i += 1) {
      const mv = moves[i];
      const from = mv >> 7;
      const to = mv & 127;
      const moved = board[from];
      const cap = board[to];
      const quiet = cap === 0;
      board[to] = moved;
      board[from] = 0;
      const score = -alphaBeta(board, E.opponent(side), depth - 1, -beta, -alpha, ply + 1, ctx);
      board[from] = moved;
      board[to] = cap;
      if (ctx.stop) return 0;

      if (score > best) {
        best = score;
        if (score > alpha) {
          alpha = score;
          if (ctx.hash) ctx.hash[ply] = mv;
          if (alpha >= beta) {
            if (quiet && ctx.killers && ply < ctx.killers.length) {
              const k = ctx.killers[ply];
              if (k[0] !== mv) {
                k[1] = k[0];
                k[0] = mv;
              }
            }
            break;
          }
        }
      }
    }
    return best;
  }

  /* ---------- 各难度配置 ---------- */

  const LEVELS = {
    easy: { depth: 1, time: 220, noise: 80 },
    medium: { depth: 4, time: 420, noise: 14 },
    hard: { depth: 6, time: 850, noise: 0 }
  };

  function pickWithNoise(scores, noise, rng) {
    if (!scores.length) return -1;
    if (!noise) {
      let best = scores[0];
      for (let i = 1; i < scores.length; i += 1) if (scores[i].score > best.score) best = scores[i];
      return best.mv;
    }
    let top = -INF;
    const noisy = scores.map(function (item) {
      const val = item.score + (rng() * 2 - 1) * noise;
      if (val > top) top = val;
      return { mv: item.mv, val: val };
    });
    let best = noisy[0];
    for (let i = 1; i < noisy.length; i += 1) if (noisy[i].val > best.val) best = noisy[i];
    return best.mv;
  }

  /**
   * 为 side 方选择一步棋
   * @returns {{move:number, score:number, depth:number, nodes:number, time:number}}
   */
  function analyzeMove(board, side, level, options) {
    const cfg = LEVELS[level] || LEVELS.medium;
    const opts = options || {};
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    const t0 = now();

    const allRootMoves = E.legalMoves(board, side);
    if (!allRootMoves.length) {
      return { move: -1, score: -MATE, depth: 0, nodes: 0, time: 0 };
    }
    // 调用方可只让搜索考虑其中一部分候选着法（如提示功能会先排除白送子的着法）
    let rootMoves = allRootMoves;
    if (Array.isArray(opts.rootMoves) && opts.rootMoves.length) {
      const allowed = [];
      for (let i = 0; i < opts.rootMoves.length; i += 1) {
        const mv = opts.rootMoves[i];
        if (allRootMoves.indexOf(mv) >= 0 && allowed.indexOf(mv) < 0) allowed.push(mv);
      }
      if (allowed.length) rootMoves = allowed;
    }

    const ctx = {
      nodes: 0,
      deadline: t0 + (opts.time || cfg.time),
      stop: false,
      hash: [],
      killers: []
    };
    for (let i = 0; i < 24; i += 1) ctx.killers.push([-1, -1]);

    let bestMove = rootMoves[0];
    let bestScore = 0;
    let bestScores = [{ mv: bestMove, score: 0 }];
    let reachedDepth = 0;

    for (let d = 1; d <= cfg.depth; d += 1) {
      ctx.stop = false;
      if (d > 1) {
        ctx.hash = [];
        ctx.deadline = Math.max(ctx.deadline, now() + 50);
      }
      const moves = rootMoves.slice();
      orderMoves(board, moves, bestMove, null, 0);

      let alpha = -INF;
      let iterBest = -1;
      let iterScore = -INF;
      const iterScores = [];
      let aborted = false;

      for (let i = 0; i < moves.length; i += 1) {
        const mv = moves[i];
        const from = mv >> 7;
        const to = mv & 127;
        const moved = board[from];
        const cap = board[to];
        board[to] = moved;
        board[from] = 0;
        // 需要随机挑棋的难度要给每个根着法精确分（剪枝窗口下的低分只是上界，会把臭棋当成好棋）
        const betaRoot = cfg.noise ? INF : -alpha;
        const score = -alphaBeta(board, E.opponent(side), d - 1, -INF, betaRoot, 1, ctx);
        board[from] = moved;
        board[to] = cap;
        if (ctx.stop) { aborted = true; break; }

        iterScores.push({ mv: mv, score: score });
        if (score > iterScore) {
          iterScore = score;
          iterBest = mv;
        }
        if (score > alpha) alpha = score;
      }

      if (!aborted && iterBest >= 0) {
        bestMove = iterBest;
        bestScore = iterScore;
        bestScores = iterScores;
        reachedDepth = d;
        if (Math.abs(iterScore) > MATE - 1000) break;
      }
      if (now() >= ctx.deadline - 5) break;
    }

    // 简单难度直接给每步加随机扰动（允许偶尔看漏）；中等只在接近的着法里随机挑一步
    if (cfg.noise) {
      if (level === 'easy') {
        bestMove = pickWithNoise(bestScores, 80, rng);
      } else {
        let top = -INF;
        for (let i = 0; i < bestScores.length; i += 1) if (bestScores[i].score > top) top = bestScores[i].score;
        const near = bestScores.filter(function (s) { return s.score >= top - cfg.noise; });
        bestMove = near[(rng() * near.length) | 0].mv;
        for (let i = 0; i < bestScores.length; i += 1) if (bestScores[i].mv === bestMove) bestScore = bestScores[i].score;
      }
    }

    // 合法性兜底
    let valid = false;
    for (let i = 0; i < rootMoves.length; i += 1) if (rootMoves[i] === bestMove) { valid = true; break; }
    if (!valid) bestMove = rootMoves[0];

    return {
      move: bestMove,
      score: bestScore,
      depth: reachedDepth,
      nodes: ctx.nodes,
      time: now() - t0
    };
  }

  return {
    LEVELS: LEVELS,
    VALUE: VALUE,
    evaluate: evaluate,
    evaluateFor: evaluateFor,
    analyzeMove: analyzeMove,
    _search: alphaBeta,
    _quiesce: quiesce
  };
});
