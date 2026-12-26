/* ==========================================================================
   2048 · 木牌合数 规则引擎（4 × 4）
   - 纯逻辑，不碰 DOM：负责移动、合并（同一块每次移动只合并一次）、计分、
     生成新木牌、胜负判断与撤回历史
   - 支持注入随机函数（测试用），也可传入初始盘面 cells（16 个数字，0 为空）
   - 同时兼容浏览器（window.Game2048Engine）与 Node（module.exports）
   ========================================================================== */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Game2048Engine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SIZE = 4;
  const TARGET = 2048;
  const DIRECTIONS = ['up', 'right', 'down', 'left'];
  const SPAWN_FOUR_CHANCE = 0.1;

  /* 每个方向从「前端」到「后端」的取格顺序：
     left  → 每行从左到右；right → 每行从右到左
     up    → 每列从上到下；down  → 每列从下到上 */
  function lineCells(dir, index) {
    const cells = [];
    for (let step = 0; step < SIZE; step += 1) {
      let r;
      let c;
      if (dir === 'left') {
        r = index;
        c = step;
      } else if (dir === 'right') {
        r = index;
        c = SIZE - 1 - step;
      } else if (dir === 'up') {
        r = step;
        c = index;
      } else {
        r = SIZE - 1 - step;
        c = index;
      }
      cells.push({ r, c });
    }
    return cells;
  }

  function createGame(options) {
    const opts = options || {};
    const random = typeof opts.random === 'function' ? opts.random : Math.random;

    let grid = [];
    let score = 0;
    let moves = 0;
    let maxTile = 0;
    let over = false;
    let nextId = 1;
    let celebratedMax = TARGET / 2; // 已经庆祝过的目标；首次合出 2048 触发
    let continued = false;
    let history = [];

    /* ---------- 基础工具 ---------- */

    function makeGrid() {
      return Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
    }

    function randomIndex(count) {
      const value = Number(random());
      const safe = Number.isFinite(value) ? value : 0;
      return Math.max(0, Math.min(count - 1, Math.floor(safe * count)));
    }

    function newTile(value, r, c) {
      return { id: nextId++, value, r, c };
    }

    function scanTiles() {
      const list = [];
      for (let r = 0; r < SIZE; r += 1) {
        for (let c = 0; c < SIZE; c += 1) {
          const tile = grid[r][c];
          if (tile) list.push({ id: tile.id, value: tile.value, r, c });
        }
      }
      return list;
    }

    function scanValues() {
      const cells = [];
      for (let r = 0; r < SIZE; r += 1) {
        for (let c = 0; c < SIZE; c += 1) {
          const tile = grid[r][c];
          cells.push(tile ? tile.value : 0);
        }
      }
      return cells;
    }

    function refreshMax() {
      let max = 0;
      for (let r = 0; r < SIZE; r += 1) {
        for (let c = 0; c < SIZE; c += 1) {
          const tile = grid[r][c];
          if (tile && tile.value > max) max = tile.value;
        }
      }
      maxTile = max;
    }

    function anyMoveLeft() {
      for (let r = 0; r < SIZE; r += 1) {
        for (let c = 0; c < SIZE; c += 1) {
          const tile = grid[r][c];
          if (!tile) return true;
          if (c + 1 < SIZE && grid[r][c + 1] && grid[r][c + 1].value === tile.value) return true;
          if (r + 1 < SIZE && grid[r + 1][c] && grid[r + 1][c].value === tile.value) return true;
        }
      }
      return false;
    }

    function snapshot() {
      return {
        cells: scanValues(),
        score,
        moves,
        maxTile,
        over,
        celebratedMax,
        continued
      };
    }

    function spawnTile() {
      const empties = [];
      for (let r = 0; r < SIZE; r += 1) {
        for (let c = 0; c < SIZE; c += 1) {
          if (!grid[r][c]) empties.push({ r, c });
        }
      }
      if (!empties.length) return null;

      // 先抽位置，再抽点数（2 占九成，4 占一成）
      const at = empties[randomIndex(empties.length)];
      const value = random() < SPAWN_FOUR_CHANCE ? 4 : 2;
      const tile = newTile(value, at.r, at.c);
      grid[at.r][at.c] = tile;
      if (value > maxTile) maxTile = value;
      return { id: tile.id, value, r: tile.r, c: tile.c };
    }

    function loadFromCells(cells) {
      grid = makeGrid();
      score = 0;
      moves = 0;
      over = false;
      continued = false;
      celebratedMax = TARGET / 2;
      history = [];
      if (Array.isArray(cells) && cells.length === SIZE * SIZE) {
        for (let i = 0; i < cells.length; i += 1) {
          const value = Number(cells[i]) || 0;
          if (value > 0) {
            const r = Math.floor(i / SIZE);
            const c = i % SIZE;
            grid[r][c] = newTile(value, r, c);
          }
        }
        refreshMax();
        // 自带 2048 的初始盘面视为已经跨过 2048，继续挑战更高目标
        if (maxTile >= TARGET) {
          continued = true;
          celebratedMax = maxTile;
        }
        over = !anyMoveLeft();
        return true;
      }
      return false;
    }

    /* ---------- 新开一局 ---------- */

    function newGame() {
      grid = makeGrid();
      score = 0;
      moves = 0;
      maxTile = 0;
      over = false;
      continued = false;
      celebratedMax = TARGET / 2;
      history = [];
      spawnTile();
      spawnTile();
      return getState();
    }

    /* ---------- 移动 ---------- */

    function move(dir) {
      const base = {
        moved: false,
        dir: String(dir || ''),
        gained: 0,
        merges: [],
        spawned: null,
        score,
        moves,
        maxTile,
        over,
        milestone: null
      };
      if (DIRECTIONS.indexOf(dir) === -1 || over) return base;

      /* 1. 先为 4 条线各自排好「压缩 + 合并」方案，确认有变化后才真正落盘 */
      const plans = [];
      let changed = false;

      for (let index = 0; index < SIZE; index += 1) {
        const cells = lineCells(dir, index);
        const items = [];
        for (let step = 0; step < SIZE; step += 1) {
          const tile = grid[cells[step].r][cells[step].c];
          if (tile) items.push(tile);
        }

        const entries = [];
        let k = 0;
        while (k < items.length) {
          const front = items[k];
          const behind = items[k + 1];
          if (behind && behind.value === front.value) {
            entries.push({ target: front, mover: behind, value: front.value * 2, merged: true });
            k += 2;
          } else {
            entries.push({ target: front, mover: null, value: front.value, merged: false });
            k += 1;
          }
        }

        for (let pos = 0; pos < entries.length; pos += 1) {
          const entry = entries[pos];
          const dest = cells[pos];
          entry.r = dest.r;
          entry.c = dest.c;
          if (entry.merged) changed = true;
          if (entry.target.r !== dest.r || entry.target.c !== dest.c) changed = true;
          if (entry.mover && (entry.mover.r !== dest.r || entry.mover.c !== dest.c)) changed = true;
        }

        plans.push({ cells, entries });
      }

      if (!changed) return base;

      /* 2. 有变化：先留好撤回快照，再清盘、按方案重排 */
      history.push(snapshot());

      for (let r = 0; r < SIZE; r += 1) {
        for (let c = 0; c < SIZE; c += 1) grid[r][c] = null;
      }

      let gained = 0;
      let highestMerge = 0;
      const merges = [];

      for (let p = 0; p < plans.length; p += 1) {
        const entries = plans[p].entries;
        for (let pos = 0; pos < entries.length; pos += 1) {
          const entry = entries[pos];
          const target = entry.target;
          target.r = entry.r;
          target.c = entry.c;
          target.value = entry.value;
          grid[entry.r][entry.c] = target;

          if (entry.mover) {
            const mover = entry.mover;
            // 被吞并的木牌停在目标格上（界面用来播放滑入动画），随后从盘面移除
            mover.r = entry.r;
            mover.c = entry.c;
            gained += entry.value;
            if (entry.value > highestMerge) highestMerge = entry.value;
            merges.push({
              moverId: mover.id,
              targetId: target.id,
              value: entry.value,
              r: entry.r,
              c: entry.c
            });
          }
        }
      }

      score += gained;
      moves += 1;
      if (highestMerge > maxTile) maxTile = highestMerge;
      refreshMax();

      /* 3. 生成一块新木牌，再判断是否还有路可走 */
      const spawned = spawnTile();
      over = !anyMoveLeft();

      let milestone = null;
      if (highestMerge >= TARGET && highestMerge > celebratedMax) milestone = highestMerge;

      return {
        moved: true,
        dir,
        gained,
        merges,
        spawned,
        score,
        moves,
        maxTile,
        over,
        milestone
      };
    }

    /* ---------- 达成目标后的确认 ---------- */

    function acknowledge() {
      if (maxTile < TARGET) return false;
      continued = true;
      if (maxTile > celebratedMax) celebratedMax = maxTile;
      return true;
    }

    /* ---------- 撤回一步 ---------- */

    function undo() {
      if (!history.length) return null;
      const snap = history.pop();
      grid = makeGrid();
      for (let i = 0; i < snap.cells.length; i += 1) {
        const value = snap.cells[i];
        if (value > 0) {
          const r = Math.floor(i / SIZE);
          const c = i % SIZE;
          grid[r][c] = newTile(value, r, c);
        }
      }
      score = snap.score;
      moves = snap.moves;
      maxTile = snap.maxTile;
      over = snap.over;
      celebratedMax = snap.celebratedMax;
      continued = snap.continued;
      return getState();
    }

    /* ---------- 只读状态 ---------- */

    function getState() {
      return {
        size: SIZE,
        target: TARGET,
        tiles: scanTiles(),
        cells: scanValues(),
        score,
        moves,
        maxTile,
        over,
        canUndo: history.length > 0,
        continued,
        won: maxTile >= TARGET
      };
    }

    /* ---------- 初始化 ---------- */

    grid = makeGrid();
    if (Array.isArray(opts.cells)) {
      loadFromCells(opts.cells);
    } else {
      spawnTile();
      spawnTile();
    }

    return {
      newGame,
      move,
      undo,
      acknowledge,
      getState
    };
  }

  return {
    SIZE,
    TARGET,
    DIRECTIONS,
    SPAWN_FOUR_CHANCE,
    createGame
  };
});
