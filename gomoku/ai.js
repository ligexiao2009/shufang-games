/* ==========================================================================
   五子棋 AI 引擎（15×15 自由规则，先连成五颗者胜）
   - 局面评估：所有「五格窗口」加权求和，落子 / 撤子时只增量更新经过该点的 4 条线
   - 简单：启发式打分 + 随机扰动，会抓五、通常堵四，但不深算
   - 中等：2 层 alpha-beta，看一步对手的反击
   - 困难：4 层迭代加深 alpha-beta + 时间上限
   同时兼容浏览器（window.GomokuAI）与 Node（module.exports）
   ========================================================================== */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GomokuAI = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SIZE = 15;
  const CELLS = SIZE * SIZE;
  const EMPTY = 0;
  const BLACK = 1;
  const WHITE = 2;

  const WIN_SCORE = 1e8;
  const WINDOW_SCORE = [0, 2, 28, 480, 9000, 5000000];
  const DEFENSE_WEIGHT = 1.14;

  /* 四个方向：横、竖、右下斜、左下斜 */
  const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];

  /* ---------- 预计算所有长度 ≥ 5 的线，以及每个点所属的线 ---------- */

  const LINES = [];
  const CELL_LINES = [];
  for (let i = 0; i < CELLS; i += 1) CELL_LINES.push([]);

  function addLine(cells) {
    if (cells.length < 5) return;
    const lineIndex = LINES.length;
    LINES.push(cells);
    for (let i = 0; i < cells.length; i += 1) CELL_LINES[cells[i]].push(lineIndex);
  }

  for (let r = 0; r < SIZE; r += 1) {
    const row = [];
    for (let c = 0; c < SIZE; c += 1) row.push(r * SIZE + c);
    addLine(row);
  }

  for (let c = 0; c < SIZE; c += 1) {
    const col = [];
    for (let r = 0; r < SIZE; r += 1) col.push(r * SIZE + c);
    addLine(col);
  }

  // 左上到右下
  for (let start = -(SIZE - 5); start <= SIZE - 5; start += 1) {
    const diag = [];
    for (let r = 0; r < SIZE; r += 1) {
      const c = r - start;
      if (c >= 0 && c < SIZE) diag.push(r * SIZE + c);
    }
    addLine(diag);
  }

  // 右上到左下
  for (let sum = 4; sum <= (SIZE - 1) * 2 - 4; sum += 1) {
    const diag = [];
    for (let r = 0; r < SIZE; r += 1) {
      const c = sum - r;
      if (c >= 0 && c < SIZE) diag.push(r * SIZE + c);
    }
    addLine(diag);
  }

  /* ---------- 预计算每个点周围 2 格内的邻居（切比雪夫距离 ≤ 2） ---------- */

  const NEIGHBORS = [];
  for (let idx = 0; idx < CELLS; idx += 1) {
    const r = (idx / SIZE) | 0;
    const c = idx % SIZE;
    const list = [];
    for (let dr = -2; dr <= 2; dr += 1) {
      for (let dc = -2; dc <= 2; dc += 1) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE) list.push(nr * SIZE + nc);
      }
    }
    NEIGHBORS.push(list);
  }

  const now = (typeof performance !== 'undefined' && performance.now)
    ? () => performance.now()
    : () => Date.now();

  function toBoard(input) {
    const board = new Uint8Array(CELLS);
    if (input && typeof input.length === 'number') {
      const len = Math.min(CELLS, input.length);
      for (let i = 0; i < len; i += 1) {
        const v = input[i];
        board[i] = v === BLACK || v === WHITE ? v : 0;
      }
    }
    return board;
  }

  /* ---------- 胜负判定（供 UI 与引擎共用） ---------- */

  function findWinLine(input, idx) {
    if (idx < 0 || idx >= CELLS) return null;
    const board = input instanceof Uint8Array ? input : toBoard(input);
    const role = board[idx];
    if (role !== BLACK && role !== WHITE) return null;
    const r = (idx / SIZE) | 0;
    const c = idx % SIZE;

    for (let d = 0; d < DIRS.length; d += 1) {
      const dr = DIRS[d][0];
      const dc = DIRS[d][1];
      const cells = [idx];

      let nr = r - dr;
      let nc = c - dc;
      while (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && board[nr * SIZE + nc] === role) {
        cells.unshift(nr * SIZE + nc);
        nr -= dr;
        nc -= dc;
      }

      nr = r + dr;
      nc = c + dc;
      while (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && board[nr * SIZE + nc] === role) {
        cells.push(nr * SIZE + nc);
        nr += dr;
        nc += dc;
      }

      if (cells.length >= 5) return cells;
    }
    return null;
  }

  function isBoardFull(input) {
    const board = input instanceof Uint8Array ? input : toBoard(input);
    for (let i = 0; i < CELLS; i += 1) {
      if (board[i] === EMPTY) return false;
    }
    return true;
  }

  /* ==========================================================================
     单次分析状态：board + 增量评分缓存
     ========================================================================== */

  function createState(input) {
    const board = toBoard(input);
    const lineScores = new Float64Array(LINES.length * 2);
    const totals = [0, 0];
    const nearCount = new Int16Array(CELLS);

    function calcLine(lineIndex, role) {
      const cells = LINES[lineIndex];
      const len = cells.length;
      let sum = 0;
      for (let i = 0; i + 4 < len; i += 1) {
        let own = 0;
        let blocked = false;
        for (let j = 0; j < 5; j += 1) {
          const v = board[cells[i + j]];
          if (v === role) own += 1;
          else if (v !== EMPTY) { blocked = true; break; }
        }
        if (!blocked) sum += WINDOW_SCORE[own];
      }
      return sum;
    }

    function refreshLines(idx) {
      const lines = CELL_LINES[idx];
      for (let k = 0; k < lines.length; k += 1) {
        const lineIndex = lines[k];
        const base = lineIndex * 2;
        const sb = calcLine(lineIndex, BLACK);
        const sw = calcLine(lineIndex, WHITE);
        totals[0] += sb - lineScores[base];
        totals[1] += sw - lineScores[base + 1];
        lineScores[base] = sb;
        lineScores[base + 1] = sw;
      }
    }

    function bumpNear(idx, delta) {
      const neighbors = NEIGHBORS[idx];
      for (let i = 0; i < neighbors.length; i += 1) nearCount[neighbors[i]] += delta;
    }

    function apply(idx, role) {
      board[idx] = role;
      refreshLines(idx);
      bumpNear(idx, 1);
    }

    function undo(idx) {
      board[idx] = EMPTY;
      refreshLines(idx);
      bumpNear(idx, -1);
    }

    // 初始化缓存
    for (let lineIndex = 0; lineIndex < LINES.length; lineIndex += 1) {
      const sb = calcLine(lineIndex, BLACK);
      const sw = calcLine(lineIndex, WHITE);
      lineScores[lineIndex * 2] = sb;
      lineScores[lineIndex * 2 + 1] = sw;
      totals[0] += sb;
      totals[1] += sw;
    }

    let stones = 0;
    for (let idx = 0; idx < CELLS; idx += 1) {
      if (board[idx] !== EMPTY) {
        stones += 1;
        bumpNear(idx, 1);
      }
    }

    /* 假设在 idx 落 role 子，是否能连成五颗（不修改棋盘） */
    function makesFive(idx, role) {
      const r = (idx / SIZE) | 0;
      const c = idx % SIZE;
      for (let d = 0; d < DIRS.length; d += 1) {
        const dr = DIRS[d][0];
        const dc = DIRS[d][1];
        let count = 1;

        let nr = r - dr;
        let nc = c - dc;
        while (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && board[nr * SIZE + nc] === role) {
          count += 1;
          if (count >= 5) return true;
          nr -= dr;
          nc -= dc;
        }

        nr = r + dr;
        nc = c + dc;
        while (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && board[nr * SIZE + nc] === role) {
          count += 1;
          if (count >= 5) return true;
          nr += dr;
          nc += dc;
        }
      }
      return false;
    }

    function findWinMove(role) {
      for (let idx = 0; idx < CELLS; idx += 1) {
        if (board[idx] !== EMPTY || nearCount[idx] === 0) continue;
        if (makesFive(idx, role)) return idx;
      }
      return -1;
    }

    function evalFor(role) {
      const ci = role - 1;
      const oi = 1 - ci;
      return totals[ci] - DEFENSE_WEIGHT * totals[oi];
    }

    /* 单个候选点的价值：自己的收益 + 堵住对手的收益 */
    function moveValue(idx, role) {
      const ci = role - 1;
      const oi = 1 - ci;
      const ownBefore = totals[ci];
      const oppBefore = totals[oi];
      apply(idx, role);
      const own = totals[ci] - ownBefore;
      const block = oppBefore - totals[oi];
      undo(idx);
      return { own, block };
    }

    /* 返回 { win: 直接成五的点或 -1, list: 排序后的候选点 } */
    function collectMoves(role, limit) {
      const opp = 3 - role;
      const raw = [];
      const blocks = [];
      let win = -1;

      for (let idx = 0; idx < CELLS; idx += 1) {
        if (board[idx] !== EMPTY || nearCount[idx] === 0) continue;
        if (makesFive(idx, role)) { win = idx; break; }
        if (makesFive(idx, opp)) blocks.push(idx);
        raw.push(idx);
      }

      if (win >= 0) return { win, list: [] };
      if (raw.length === 0) return { win: -1, list: [] };

      const pool = blocks.length > 0 ? blocks : raw;
      const scored = [];
      for (let i = 0; i < pool.length; i += 1) {
        const idx = pool[i];
        const value = moveValue(idx, role);
        scored.push({ idx, score: value.own + value.block * 0.82 });
      }
      scored.sort((a, b) => b.score - a.score);
      const count = Math.max(1, Math.min(limit, scored.length));
      const list = [];
      for (let i = 0; i < count; i += 1) list.push(scored[i].idx);
      return { win: -1, list };
    }

    return {
      board,
      totals,
      stones,
      apply,
      undo,
      makesFive,
      findWinMove,
      evalFor,
      moveValue,
      collectMoves
    };
  }

  /* ==========================================================================
     三档 AI
     ========================================================================== */

  const CENTER = 7 * SIZE + 7;

  function randomEasyMove(state, role) {
    const { board, makesFive, moveValue, totals } = state;
    const opp = 3 - role;
    const ci = role - 1;
    const oi = 1 - ci;
    const empties = [];
    const blocks = [];
    let win = -1;

    for (let idx = 0; idx < CELLS; idx += 1) {
      if (board[idx] !== EMPTY) continue;
      let near = false;
      // 只考虑已有棋子附近的空点
      const r = (idx / SIZE) | 0;
      const c = idx % SIZE;
      for (let dr = -2; dr <= 2 && !near; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && board[nr * SIZE + nc] !== EMPTY) {
            near = true;
            break;
          }
        }
      }
      if (!near) continue;

      if (makesFive(idx, role)) { win = idx; break; }
      if (makesFive(idx, opp)) blocks.push(idx);
      empties.push(idx);
    }

    if (win >= 0) return win;
    if (empties.length === 0) {
      for (let idx = 0; idx < CELLS; idx += 1) if (board[idx] === EMPTY) return idx;
      return -1;
    }

    // 只有唯一的必堵点时，简单 AI 有较大概率去堵，但偶尔会漏看
    if (blocks.length > 0 && Math.random() < 0.84) {
      let best = blocks[0];
      let bestScore = -Infinity;
      for (let i = 0; i < blocks.length; i += 1) {
        const idx = blocks[i];
        const ownBefore = totals[ci];
        const oppBefore = totals[oi];
        state.apply(idx, role);
        const own = totals[ci] - ownBefore;
        const block = oppBefore - totals[oi];
        state.undo(idx);
        const score = own + block * (0.75 + Math.random() * 0.25);
        if (score > bestScore) { bestScore = score; best = idx; }
      }
      return best;
    }

    let best = empties[0];
    let bestScore = -Infinity;
    for (let i = 0; i < empties.length; i += 1) {
      const idx = empties[i];
      const value = moveValue(idx, role);
      // 简单档：重攻轻守 + 随机扰动，容易漏掉对手的活三 / 双威胁
      const noise = 0.62 + Math.random() * 0.76;
      const score = (value.own + value.block * 0.38) * noise;
      if (score > bestScore) { bestScore = score; best = idx; }
    }
    return best;
  }

  function searchMove(state, role, config) {
    const { collectMoves, evalFor, apply, undo } = state;
    const opp = 3 - role;
    const deadline = now() + config.timeMs;
    let nodes = 0;
    let aborted = false;

    function negamax(turn, depth, alpha, beta, ply) {
      nodes += 1;
      if ((nodes & 63) === 0 && now() >= deadline) {
        aborted = true;
        return 0;
      }
      if (depth <= 0) {
        const w = state.findWinMove(turn);
        if (w >= 0) return WIN_SCORE - ply;
        return evalFor(turn);
      }

      const budget = depth >= 3 ? config.branch[2] : (depth === 2 ? config.branch[1] : config.branch[0]);
      const info = collectMoves(turn, budget);
      if (info.win >= 0) return WIN_SCORE - ply;
      const moves = info.list;
      if (moves.length === 0) return evalFor(turn);

      const next = 3 - turn;
      let best = -Infinity;
      for (let i = 0; i < moves.length; i += 1) {
        const idx = moves[i];
        apply(idx, turn);
        let value;
        if (depth === 1) value = -evalFor(next);
        else value = -negamax(next, depth - 1, -beta, -alpha, ply + 1);
        undo(idx);
        if (aborted) return 0;

        if (value > best) best = value;
        if (value > alpha) alpha = value;
        if (alpha >= beta) break;
      }
      return best;
    }

    const started = now();
    const rootInfo = collectMoves(role, config.rootBranch);
    if (rootInfo.win >= 0) {
      return { move: rootInfo.win, score: WIN_SCORE, depth: 1, nodes, ms: Math.round(now() - started) };
    }

    let rootMoves = rootInfo.list;
    if (rootMoves.length === 0) {
      for (let idx = 0; idx < CELLS; idx += 1) {
        if (state.board[idx] === EMPTY) return { move: idx, score: 0, depth: 0, nodes, ms: 0 };
      }
      return { move: -1, score: 0, depth: 0, nodes, ms: 0 };
    }

    let bestMove = rootMoves[0];
    let bestScore = 0;
    let reachedDepth = 0;

    for (let depth = 2; depth <= config.depth; depth += 2) {
      let alpha = -Infinity;
      let localBest = -1;
      let localScore = -Infinity;

      for (let i = 0; i < rootMoves.length; i += 1) {
        const idx = rootMoves[i];
        apply(idx, role);
        let value;
        if (depth === 1) value = -evalFor(opp);
        else value = -negamax(opp, depth - 1, -Infinity, -alpha, 1);
        undo(idx);
        if (aborted) break;

        if (value > localScore) {
          localScore = value;
          localBest = idx;
        }
        if (value > alpha) alpha = value;
      }

      if (aborted) break;
      if (localBest < 0) break;

      bestMove = localBest;
      bestScore = localScore;
      reachedDepth = depth;

      // 下一轮迭代先搜当前最优着法
      const reordered = [bestMove];
      for (let i = 0; i < rootMoves.length; i += 1) {
        if (rootMoves[i] !== bestMove) reordered.push(rootMoves[i]);
      }
      rootMoves = reordered;

      if (bestScore >= WIN_SCORE - 10000) break;
      if (now() >= deadline) break;
    }

    return {
      move: bestMove,
      score: bestScore,
      depth: reachedDepth,
      nodes,
      ms: Math.round(now() - started)
    };
  }

  const LEVELS = {
    easy: { type: 'easy' },
    medium: { type: 'search', depth: 2, rootBranch: 10, branch: [8, 7, 6], timeMs: 260 },
    hard: { type: 'search', depth: 6, rootBranch: 12, branch: [5, 6, 7], timeMs: 900 }
  };

  /* 对外主入口：board 为长度 225 的数组（0 空 / 1 黑 / 2 白），role 为 AI 执子颜色 */
  function analyzeMove(board, role, difficulty) {
    if (role !== BLACK && role !== WHITE) return { move: -1, score: 0, depth: 0, nodes: 0, ms: 0 };
    const level = LEVELS[difficulty] ? difficulty : 'medium';
    const state = createState(board);
    const started = now();

    if (state.stones === 0) return { move: CENTER, score: 0, depth: 0, nodes: 0, ms: 0 };

    if (level === 'easy') {
      const move = randomEasyMove(state, role);
      return { move, score: 0, depth: 1, nodes: 0, ms: Math.round(now() - started) };
    }
    return searchMove(state, role, LEVELS[level]);
  }

  function chooseMove(board, role, difficulty) {
    return analyzeMove(board, role, difficulty).move;
  }

  return {
    SIZE,
    CELLS,
    EMPTY,
    BLACK,
    WHITE,
    CENTER,
    DIFFICULTIES: ['easy', 'medium', 'hard'],
    chooseMove,
    analyzeMove,
    findWinLine,
    isBoardFull
  };
});
