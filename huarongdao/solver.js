/* ==========================================================================
   数字华容道求解器
   - 3×3：A*（w=1，曼哈顿距离 + 线性冲突）求最短解
   - 4×4 / 5×5：加权 A* 快速求一条好解；若节点数超限则逐级放宽权重重试
   - 兜底：逐行逐列构造法（保证任何有解局面都能给出解法）
   输入：n，arr（长度 n*n，0 表示空格，其余为 1..n*n-1 的数字块）
   输出：{ moves: [数字块的值, ...] }，依次表示每一步滑入空格的数字块
   ========================================================================== */

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HrdSolver = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const contexts = new Map();

  /* ---------- 预计算：曼哈顿距离表、目标行列、邻居 ---------- */

  function getContext(n) {
    let ctx = contexts.get(n);
    if (ctx) return ctx;

    const N = n * n;
    const manhattan = new Uint8Array((N + 1) * N);
    const goalRow = new Uint8Array(N + 1);
    const goalCol = new Uint8Array(N + 1);

    for (let value = 1; value <= N; value += 1) {
      goalRow[value] = Math.floor((value - 1) / n);
      goalCol[value] = (value - 1) % n;
    }

    for (let value = 1; value < N; value += 1) {
      const offset = value * N;
      for (let pos = 0; pos < N; pos += 1) {
        manhattan[offset + pos] =
          Math.abs(Math.floor(pos / n) - goalRow[value]) +
          Math.abs((pos % n) - goalCol[value]);
      }
    }

    const neighbors = [];
    for (let pos = 0; pos < N; pos += 1) {
      const row = Math.floor(pos / n);
      const col = pos % n;
      const list = [];
      if (row > 0) list.push(pos - n);
      if (row < n - 1) list.push(pos + n);
      if (col > 0) list.push(pos - 1);
      if (col < n - 1) list.push(pos + 1);
      neighbors.push(list);
    }

    ctx = { n, N, manhattan, goalRow, goalCol, neighbors };
    contexts.set(n, ctx);
    return ctx;
  }

  /* ---------- 合法性判断 ---------- */

  function isSolvable(n, arr) {
    const seq = [];
    let blankIndex = -1;
    for (let i = 0; i < arr.length; i += 1) {
      if (arr[i] === 0) blankIndex = i;
      else seq.push(arr[i]);
    }
    if (blankIndex < 0) return false;

    let inversions = 0;
    for (let i = 0; i < seq.length; i += 1) {
      for (let j = i + 1; j < seq.length; j += 1) {
        if (seq[i] > seq[j]) inversions += 1;
      }
    }

    if (n % 2 === 1) return inversions % 2 === 0;
    const blankRowFromTop = Math.floor(blankIndex / n);
    return (inversions + (n - blankRowFromTop)) % 2 === 1;
  }

  function isGoal(n, arr) {
    const N = n * n;
    for (let i = 0; i < N - 1; i += 1) {
      if (arr[i] !== i + 1) return false;
    }
    return arr[N - 1] === 0;
  }

  /* ---------- 启发函数：曼哈顿距离 + 线性冲突 ---------- */

  function heuristic(ctx, arr) {
    const { N, n, manhattan, goalRow, goalCol } = ctx;
    let h = 0;

    for (let pos = 0; pos < N; pos += 1) {
      const value = arr[pos];
      if (value) h += manhattan[value * N + pos];
    }

    // 行冲突
    for (let row = 0; row < n; row += 1) {
      const base = row * n;
      for (let c1 = 0; c1 < n; c1 += 1) {
        const v1 = arr[base + c1];
        if (!v1 || goalRow[v1] !== row) continue;
        const g1 = goalCol[v1];
        for (let c2 = c1 + 1; c2 < n; c2 += 1) {
          const v2 = arr[base + c2];
          if (!v2 || goalRow[v2] !== row) continue;
          if (goalCol[v2] < g1) h += 2;
        }
      }
    }

    // 列冲突
    for (let col = 0; col < n; col += 1) {
      for (let r1 = 0; r1 < n; r1 += 1) {
        const v1 = arr[r1 * n + col];
        if (!v1 || goalCol[v1] !== col) continue;
        const g1 = goalRow[v1];
        for (let r2 = r1 + 1; r2 < n; r2 += 1) {
          const v2 = arr[r2 * n + col];
          if (!v2 || goalCol[v2] !== col) continue;
          if (goalRow[v2] < g1) h += 2;
        }
      }
    }

    return h;
  }

  /* ---------- 最小堆 ---------- */

  class MinHeap {
    constructor() {
      this.items = [];
    }

    get size() {
      return this.items.length;
    }

    /* f 小的优先；f 相同时 g 大的优先（更接近目标） */
    static less(a, b) {
      return a[0] < b[0] || (a[0] === b[0] && a[1] > b[1]);
    }

    push(item) {
      const items = this.items;
      items.push(item);
      let i = items.length - 1;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (!MinHeap.less(items[i], items[parent])) break;
        [items[i], items[parent]] = [items[parent], items[i]];
        i = parent;
      }
    }

    pop() {
      const items = this.items;
      const top = items[0];
      const last = items.pop();
      if (items.length > 0) {
        items[0] = last;
        const len = items.length;
        let i = 0;
        for (;;) {
          const left = i * 2 + 1;
          const right = left + 1;
          let smallest = i;
          if (left < len && MinHeap.less(items[left], items[smallest])) smallest = left;
          if (right < len && MinHeap.less(items[right], items[smallest])) smallest = right;
          if (smallest === i) break;
          [items[i], items[smallest]] = [items[smallest], items[i]];
          i = smallest;
        }
      }
      return top;
    }
  }

  function encode(arr) {
    return String.fromCharCode.apply(null, arr);
  }

  /* ---------- 加权 A* ---------- */

  function solveWeighted(n, start, weight, maxNodes) {
    const ctx = getContext(n);
    const { N, neighbors } = ctx;
    const arr = Array.from(start);
    const startKey = encode(arr);
    const startBlank = arr.indexOf(0);
    const h0 = heuristic(ctx, arr);

    if (h0 === 0) return { moves: [], nodes: 0 };

    const heap = new MinHeap();
    const bestG = new Map();
    const parent = new Map();

    bestG.set(startKey, 0);
    heap.push([weight * h0, 0, startKey, startBlank]);

    let nodes = 0;

    while (heap.size > 0) {
      const item = heap.pop();
      const f = item[0];
      const g = item[1];
      const key = item[2];
      const blank = item[3];

      if (bestG.get(key) !== g) continue;
      if (nodes >= maxNodes) return { failed: true, nodes };
      nodes += 1;

      // f = g + weight * h，h 为 0 时即到达复原状态
      if (f === g) {
        const moves = [];
        let cur = key;
        while (parent.has(cur)) {
          const step = parent.get(cur);
          moves.push(step[1]);
          cur = step[0];
        }
        moves.reverse();
        return { moves, nodes };
      }

      for (let i = 0; i < N; i += 1) arr[i] = key.charCodeAt(i);

      const cells = neighbors[blank];
      for (let k = 0; k < cells.length; k += 1) {
        const cell = cells[k];
        const tile = arr[cell];
        arr[blank] = tile;
        arr[cell] = 0;

        const nextKey = encode(arr);
        const ng = g + 1;
        const known = bestG.get(nextKey);

        if (known === undefined || ng < known) {
          bestG.set(nextKey, ng);
          parent.set(nextKey, [key, tile]);
          const nh = heuristic(ctx, arr);
          heap.push([ng + weight * nh, ng, nextKey, cell]);
        }

        arr[cell] = tile;
        arr[blank] = 0;
      }
    }

    return { failed: true, nodes };
  }

  /* ---------- 构造法兜底：逐行逐列归位 ---------- */

  function solveConstructive(n, start) {
    const ctx = getContext(n);
    const { N, neighbors } = ctx;
    const arr = Array.from(start);
    const fixed = new Uint8Array(N);
    const moves = [];

    if (arr.indexOf(0) < 0) throw new Error('棋盘缺少空格');

    /*
      在空格与“未固定区域”内做 BFS：
      只跟踪 trackedVals 这几块的位置和空格位置，其余块视为可互换。
      找到让 trackedVals 全部到达 targets（并可要求空格落在 requireBlank）的路径后执行。
    */
    function relocate(trackedVals, targets, requireBlank) {
      const k = trackedVals.length;
      const startPositions = new Array(k);
      for (let i = 0; i < k; i += 1) {
        const pos = arr.indexOf(trackedVals[i]);
        if (pos < 0) throw new Error('找不到待归位数字');
        startPositions[i] = pos;
      }

      const base = N;
      const pow = new Array(k + 2);
      pow[0] = 1;
      for (let i = 1; i <= k + 1; i += 1) pow[i] = pow[i - 1] * base;
      const totalStates = pow[k + 1];

      const parent = new Int32Array(totalStates).fill(-1);
      const movedCell = new Uint8Array(totalStates);
      const queue = new Int32Array(totalStates);

      let blankPos = arr.indexOf(0);
      let startCode = blankPos;
      for (let i = 0; i < k; i += 1) startCode += startPositions[i] * pow[i + 1];

      let head = 0;
      let tail = 0;
      parent[startCode] = startCode;
      queue[tail] = startCode;
      tail += 1;

      const positions = new Int32Array(k);
      let goalCode = -1;

      while (head < tail) {
        const code = queue[head];
        head += 1;

        const blank = code % base;
        for (let i = 0; i < k; i += 1) {
          positions[i] = Math.floor(code / pow[i + 1]) % base;
        }

        let matched = true;
        for (let i = 0; i < k; i += 1) {
          if (positions[i] !== targets[i]) {
            matched = false;
            break;
          }
        }
        if (matched && (requireBlank === undefined || blank === requireBlank)) {
          goalCode = code;
          break;
        }

        const cells = neighbors[blank];
        for (let c = 0; c < cells.length; c += 1) {
          const cell = cells[c];
          if (fixed[cell]) continue;

          let nextCode = code + (cell - blank);
          for (let i = 0; i < k; i += 1) {
            if (positions[i] === cell) nextCode += (blank - cell) * pow[i + 1];
          }

          if (parent[nextCode] !== -1) continue;
          parent[nextCode] = code;
          movedCell[nextCode] = cell;
          queue[tail] = nextCode;
          tail += 1;
        }
      }

      if (goalCode === -1) {
        throw new Error('构造法未能规划出路径');
      }

      // 回溯出空格依次移动到的格子
      const cellsPath = [];
      let cur = goalCode;
      while (cur !== startCode) {
        cellsPath.push(movedCell[cur]);
        cur = parent[cur];
      }
      cellsPath.reverse();

      // 按路径实际滑动棋盘
      let blank = arr.indexOf(0);
      for (let i = 0; i < cellsPath.length; i += 1) {
        const cell = cellsPath[i];
        const tile = arr[cell];
        arr[cell] = 0;
        arr[blank] = tile;
        moves.push(tile);
        blank = cell;
      }
    }

    // 前 n-2 行：先逐列归位，再用成对方式收尾最后两格
    for (let row = 0; row < n - 2; row += 1) {
      for (let col = 0; col < n - 2; col += 1) {
        const target = row * n + col;
        relocate([target + 1], [target]);
        fixed[target] = 1;
      }
      const a = row * n + (n - 2);
      const b = a + 1;
      relocate([a + 1, b + 1], [a, b]);
      fixed[a] = 1;
      fixed[b] = 1;
    }

    // 剩下两行：逐列成对归位
    for (let col = 0; col < n - 2; col += 1) {
      const a = (n - 2) * n + col;
      const b = (n - 1) * n + col;
      relocate([a + 1, b + 1], [a, b]);
      fixed[a] = 1;
      fixed[b] = 1;
    }

    // 最后的 2×2
    const p0 = (n - 2) * n + (n - 2);
    const p1 = p0 + 1;
    const p2 = p0 + n;
    const p3 = p2 + 1; // 即 N - 1
    relocate([p0 + 1, p1 + 1, p2 + 1], [p0, p1, p2], p3);

    if (!isGoal(n, arr)) throw new Error('构造法结果校验失败');
    return moves;
  }

  /* ---------- 对外接口 ---------- */

  const STRATEGIES = {
    3: [{ weight: 1, limit: 30000 }],
    4: [{ weight: 2, limit: 80000 }, { weight: 4, limit: 60000 }],
    5: [{ weight: 3, limit: 40000 }, { weight: 5, limit: 70000 }]
  };

  function solve(n, start) {
    if (!STRATEGIES[n] || !start || start.length !== n * n) {
      return { moves: null, error: 'bad-input' };
    }

    const arr = Array.from(start, Number);
    if (!isSolvable(n, arr)) return { moves: null, solvable: false };
    if (isGoal(n, arr)) return { moves: [], optimal: true, method: 'goal' };

    for (let i = 0; i < STRATEGIES[n].length; i += 1) {
      const plan = STRATEGIES[n][i];
      const result = solveWeighted(n, arr, plan.weight, plan.limit);
      if (result && result.moves) {
        return { moves: result.moves, optimal: plan.weight === 1, method: plan.weight === 1 ? 'astar' : 'weighted-astar', nodes: result.nodes };
      }
    }

    try {
      const moves = solveConstructive(n, arr);
      return { moves, optimal: false, method: 'constructive' };
    } catch (error) {
      return { moves: null, error: error && error.message ? error.message : 'solve-failed' };
    }
  }

  return {
    solve,
    isSolvable,
    /* 供测试与兜底验证使用 */
    _solveWeighted: solveWeighted,
    _solveConstructive: solveConstructive
  };
});
