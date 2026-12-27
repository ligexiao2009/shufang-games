/* ==========================================================================
   象棋规则引擎（9 列 × 10 行，红方在下、黑方在上，红先）
   - 棋子编码：红 K1 A2 B3 N4 R5 C6 P7，黑方 = 红方 + 8（9..15）
   - 着法编码：mv = (from << 7) | to，from/to 均为 0..89（idx = row * 9 + col）
   - 规则：蹩马腿、塞象眼、炮翻山、过河兵横走、九宫限制、将帅不能照面
   - 终局：无子可走（将死或困毙）判负；规则层面的和棋由对局逻辑处理
   同时兼容浏览器（window.XiangqiEngine）与 Node（module.exports）
   ========================================================================== */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.XiangqiEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const COLS = 9;
  const ROWS = 10;
  const CELLS = 90;
  const RED = 1;
  const BLACK = 2;
  const EMPTY = 0;

  const K = 1; // 帅 / 将
  const A = 2; // 仕 / 士
  const B = 3; // 相 / 象
  const N = 4; // 马
  const R = 5; // 车
  const C = 6; // 炮
  const P = 7; // 兵 / 卒

  const MATE = 100000;

  const KING_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const ADV_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  // [dr, dc, 马腿 dr, 马腿 dc]
  const HORSE_STEPS = [
    [-2, -1, -1, 0], [-2, 1, -1, 0],
    [2, -1, 1, 0], [2, 1, 1, 0],
    [-1, -2, 0, -1], [1, -2, 0, -1],
    [-1, 2, 0, 1], [1, 2, 0, 1]
  ];
  // 从目标格反查马的位置：[dr, dc] 为马相对目标格的偏移，后两位为马腿相对目标格的偏移
  const HORSE_ATTACKS = [
    [-2, -1, -1, -1], [-2, 1, -1, 1],
    [2, -1, 1, -1], [2, 1, 1, 1],
    [-1, -2, -1, -1], [1, -2, 1, -1],
    [-1, 2, -1, 1], [1, 2, 1, 1]
  ];
  const ELE_DIRS = [[-2, -2], [-2, 2], [2, -2], [2, 2]];
  const LINE_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  function sideOf(piece) {
    if (!piece) return 0;
    return piece < 8 ? RED : BLACK;
  }

  function typeOf(piece) {
    return piece ? piece & 7 : 0;
  }

  function opponent(side) {
    return side === RED ? BLACK : RED;
  }

  function inBoard(r, c) {
    return r >= 0 && r < ROWS && c >= 0 && c < COLS;
  }

  function inPalace(r, c, side) {
    if (c < 3 || c > 5) return false;
    return side === RED ? r >= 7 && r <= 9 : r >= 0 && r <= 2;
  }

  function ownHalf(r, side) {
    return side === RED ? r >= 5 : r <= 4;
  }

  function encode(from, to) {
    return (from << 7) | to;
  }

  function fromOf(mv) {
    return mv >> 7;
  }

  function toOf(mv) {
    return mv & 127;
  }

  /* ---------- 初始局面 ---------- */

  function initialBoard() {
    const b = new Array(CELLS).fill(EMPTY);
    const back = [R, N, B, A, K, A, B, N, R];
    for (let c = 0; c < COLS; c += 1) {
      b[c] = back[c] + 8;                 // 黑方底线（第 0 行）
      b[9 * 9 + c] = back[c];             // 红方底线（第 9 行）
    }
    b[2 * 9 + 1] = C + 8;
    b[2 * 9 + 7] = C + 8;
    b[7 * 9 + 1] = C;
    b[7 * 9 + 7] = C;
    for (let c = 0; c < COLS; c += 2) {
      b[3 * 9 + c] = P + 8;
      b[6 * 9 + c] = P;
    }
    return b;
  }

  /* ---------- 走法生成（伪合法，不含“送将”） ---------- */

  function genPiece(board, from, side, out) {
    const p = board[from];
    if (!p || sideOf(p) !== side) return;
    const r = (from / 9) | 0;
    const c = from % 9;
    const t = p & 7;
    let i;
    let nr;
    let nc;

    if (t === K) {
      for (i = 0; i < 4; i += 1) {
        nr = r + KING_DIRS[i][0];
        nc = c + KING_DIRS[i][1];
        if (!inPalace(nr, nc, side)) continue;
        const q = board[nr * 9 + nc];
        if (!q || sideOf(q) !== side) out.push(encode(from, nr * 9 + nc));
      }
      // 将帅照面：同列无子相隔时，可以直接“飞将”吃掉对方帅（将）
      let rr = r + (side === RED ? -1 : 1);
      while (rr >= 0 && rr < ROWS) {
        const q = board[rr * 9 + c];
        if (q) {
          if (typeOf(q) === K && sideOf(q) !== side) out.push(encode(from, rr * 9 + c));
          break;
        }
        rr += side === RED ? -1 : 1;
      }
      return;
    }

    if (t === A) {
      for (i = 0; i < 4; i += 1) {
        nr = r + ADV_DIRS[i][0];
        nc = c + ADV_DIRS[i][1];
        if (!inPalace(nr, nc, side)) continue;
        const q = board[nr * 9 + nc];
        if (!q || sideOf(q) !== side) out.push(encode(from, nr * 9 + nc));
      }
      return;
    }

    if (t === B) {
      for (i = 0; i < 4; i += 1) {
        nr = r + ELE_DIRS[i][0];
        nc = c + ELE_DIRS[i][1];
        if (!inBoard(nr, nc) || !ownHalf(nr, side)) continue;
        const eye = board[((r + nr) >> 1) * 9 + ((c + nc) >> 1)];
        if (eye) continue;
        const q = board[nr * 9 + nc];
        if (!q || sideOf(q) !== side) out.push(encode(from, nr * 9 + nc));
      }
      return;
    }

    if (t === N) {
      for (i = 0; i < 8; i += 1) {
        const step = HORSE_STEPS[i];
        nr = r + step[0];
        nc = c + step[1];
        if (!inBoard(nr, nc)) continue;
        if (board[(r + step[2]) * 9 + (c + step[3])]) continue; // 蹩马腿
        const q = board[nr * 9 + nc];
        if (!q || sideOf(q) !== side) out.push(encode(from, nr * 9 + nc));
      }
      return;
    }

    if (t === R) {
      for (i = 0; i < 4; i += 1) {
        const dr = LINE_DIRS[i][0];
        const dc = LINE_DIRS[i][1];
        nr = r + dr;
        nc = c + dc;
        while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
          const q = board[nr * 9 + nc];
          if (!q) {
            out.push(encode(from, nr * 9 + nc));
          } else {
            if (sideOf(q) !== side) out.push(encode(from, nr * 9 + nc));
            break;
          }
          nr += dr;
          nc += dc;
        }
      }
      return;
    }

    if (t === C) {
      for (i = 0; i < 4; i += 1) {
        const dr = LINE_DIRS[i][0];
        const dc = LINE_DIRS[i][1];
        let screen = false;
        nr = r + dr;
        nc = c + dc;
        while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
          const q = board[nr * 9 + nc];
          if (!screen) {
            if (!q) {
              out.push(encode(from, nr * 9 + nc));
            } else {
              screen = true;
            }
          } else if (q) {
            if (sideOf(q) !== side) out.push(encode(from, nr * 9 + nc));
            break;
          }
          nr += dr;
          nc += dc;
        }
      }
      return;
    }

    // 兵 / 卒：只能向前；过河后可左右横走
    const forward = side === RED ? -1 : 1;
    nr = r + forward;
    if (nr >= 0 && nr < ROWS) {
      const q = board[nr * 9 + c];
      if (!q || sideOf(q) !== side) out.push(encode(from, nr * 9 + c));
    }
    const crossed = side === RED ? r <= 4 : r >= 5;
    if (crossed) {
      if (c > 0) {
        const q = board[r * 9 + c - 1];
        if (!q || sideOf(q) !== side) out.push(encode(from, r * 9 + c - 1));
      }
      if (c < COLS - 1) {
        const q = board[r * 9 + c + 1];
        if (!q || sideOf(q) !== side) out.push(encode(from, r * 9 + c + 1));
      }
    }
  }

  function genPseudo(board, side, out) {
    for (let from = 0; from < CELLS; from += 1) {
      const p = board[from];
      if (p && sideOf(p) === side) genPiece(board, from, side, out);
    }
  }

  /* ---------- 被攻击判定（只用于帅/将的安全判断） ---------- */

  function isAttacked(board, idx, by) {
    const r = (idx / 9) | 0;
    const c = idx % 9;
    let i;

    // 直线方向：车、炮（隔一子）、将帅（贴身或同列照面）
    for (i = 0; i < 4; i += 1) {
      const dr = LINE_DIRS[i][0];
      const dc = LINE_DIRS[i][1];
      let nr = r + dr;
      let nc = c + dc;
      let seen = 0;
      while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
        const q = board[nr * 9 + nc];
        if (q) {
          if (!seen) {
            if (sideOf(q) === by) {
              const t = q & 7;
              if (t === R) return true;
              if (t === K) {
                const adjacent = Math.abs(nr - r) + Math.abs(nc - c) === 1;
                if (adjacent || dc === 0) return true; // 同列照面（飞将）
              }
            }
            seen = 1;
          } else {
            if (sideOf(q) === by && (q & 7) === C) return true;
            break;
          }
        }
        nr += dr;
        nc += dc;
      }
    }

    // 马：反查 8 个马位与对应马腿
    for (i = 0; i < 8; i += 1) {
      const step = HORSE_ATTACKS[i];
      const hr = r + step[0];
      const hc = c + step[1];
      if (!inBoard(hr, hc)) continue;
      const q = board[hr * 9 + hc];
      if (!q || sideOf(q) !== by || (q & 7) !== N) continue;
      if (!board[(r + step[2]) * 9 + (c + step[3])]) return true;
    }

    // 兵 / 卒
    if (by === RED) {
      // 红兵向上走：在目标下方一格
      if (r + 1 < ROWS) {
        const q = board[(r + 1) * 9 + c];
        if (q === P) return true;
      }
      if (r <= 4) {
        if (c > 0 && board[r * 9 + c - 1] === P) return true;
        if (c < COLS - 1 && board[r * 9 + c + 1] === P) return true;
      }
    } else {
      if (r - 1 >= 0) {
        const q = board[(r - 1) * 9 + c];
        if (q === P + 8) return true;
      }
      if (r >= 5) {
        if (c > 0 && board[r * 9 + c - 1] === P + 8) return true;
        if (c < COLS - 1 && board[r * 9 + c + 1] === P + 8) return true;
      }
    }

    return false;
  }

  function findKing(board, side) {
    const king = side === RED ? K : K + 8;
    for (let i = 0; i < CELLS; i += 1) {
      if (board[i] === king) return i;
    }
    return -1;
  }

  function inCheck(board, side) {
    const k = findKing(board, side);
    if (k < 0) return true;
    return isAttacked(board, k, opponent(side));
  }

  /* ---------- 合法走法 ---------- */

  function isLegal(board, mv, side) {
    const from = fromOf(mv);
    const to = toOf(mv);
    const moved = board[from];
    if (!moved || sideOf(moved) !== side) return false;
    const cap = board[to];
    if (cap && sideOf(cap) === side) return false;
    board[to] = moved;
    board[from] = EMPTY;
    const ok = !inCheck(board, side);
    board[from] = moved;
    board[to] = cap;
    return ok;
  }

  function legalMoves(board, side) {
    const pseudo = [];
    genPseudo(board, side, pseudo);
    const out = [];
    for (let i = 0; i < pseudo.length; i += 1) {
      const mv = pseudo[i];
      const from = mv >> 7;
      const to = mv & 127;
      const moved = board[from];
      const cap = board[to];
      board[to] = moved;
      board[from] = EMPTY;
      if (!inCheck(board, side)) out.push(mv);
      board[from] = moved;
      board[to] = cap;
    }
    return out;
  }

  function hasLegalMove(board, side) {
    const pseudo = [];
    genPseudo(board, side, pseudo);
    for (let i = 0; i < pseudo.length; i += 1) {
      const mv = pseudo[i];
      const from = mv >> 7;
      const to = mv & 127;
      const moved = board[from];
      const cap = board[to];
      board[to] = moved;
      board[from] = EMPTY;
      const ok = !inCheck(board, side);
      board[from] = moved;
      board[to] = cap;
      if (ok) return true;
    }
    return false;
  }

  // 某颗棋子的所有合法落点（供界面高亮与提示使用）
  function movesFor(board, from) {
    const side = sideOf(board[from]);
    if (!side) return [];
    const pseudo = [];
    genPiece(board, from, side, pseudo);
    const out = [];
    for (let i = 0; i < pseudo.length; i += 1) {
      const mv = pseudo[i];
      const to = mv & 127;
      const moved = board[from];
      const cap = board[to];
      board[to] = moved;
      board[from] = EMPTY;
      if (!inCheck(board, side)) out.push(to);
      board[from] = moved;
      board[to] = cap;
    }
    return out;
  }

  function applyMove(board, mv) {
    const from = fromOf(mv);
    const to = toOf(mv);
    const cap = board[to];
    board[to] = board[from];
    board[from] = EMPTY;
    return cap;
  }

  function undoMove(board, mv, cap) {
    const from = fromOf(mv);
    const to = toOf(mv);
    board[from] = board[to];
    board[to] = cap || EMPTY;
  }

  return {
    COLS: COLS,
    ROWS: ROWS,
    CELLS: CELLS,
    RED: RED,
    BLACK: BLACK,
    EMPTY: EMPTY,
    K: K,
    A: A,
    B: B,
    N: N,
    R: R,
    C: C,
    P: P,
    MATE: MATE,
    sideOf: sideOf,
    typeOf: typeOf,
    opponent: opponent,
    inBoard: inBoard,
    inPalace: inPalace,
    encode: encode,
    fromOf: fromOf,
    toOf: toOf,
    initialBoard: initialBoard,
    genPiece: genPiece,
    genPseudo: genPseudo,
    isAttacked: isAttacked,
    findKing: findKing,
    inCheck: inCheck,
    isLegal: isLegal,
    legalMoves: legalMoves,
    hasLegalMove: hasLegalMove,
    movesFor: movesFor,
    applyMove: applyMove,
    undoMove: undoMove
  };
});
