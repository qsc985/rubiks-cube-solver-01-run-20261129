// A Rubik's Cube solver: Kociemba's two-phase algorithm, written from scratch in one file.
//
// The search is budgeted by NODE COUNTS, never by the wall clock, so two runs on the same
// set write byte-identical answers. One run answers all ten cubes of a set inside a single
// 60-second wall budget: the pruning tables are built once at start-up, then each cube gets
// a share of the remaining node budget.
//
//   node main.ts            (MAKEFUN_INPUT_DIR, MAKEFUN_OUTPUT_DIR; defaults /input /output)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U R F D L B are 0..5. Corners 0..7 are URF UFL ULB UBR DFR DLF DBL DRB.
// Edges 0..11 are UR UF UL UB DR DF DL DB FR FL BL BR. A quarter turn is a cubie
// transform: the cubie now at slot `to` is the one that was at slot mv.cp[to]
// (corners) or mv.ep[to] (edges), its orientation grown by mv.co[to] (mod 3) or
// mv.eo[to] (mod 2).
type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
type Turn = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

const BASIC: Turn[] = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// compose(a, b): the transform of doing a, then b.
function compose(a: Turn, b: Turn): Turn {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const s = b.cp[to];
    cp[to] = a.cp[s];
    co[to] = (a.co[s] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const s = b.ep[to];
    ep[to] = a.ep[s];
    eo[to] = (a.eo[s] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// The 18 moves: move m is face (m / 3 | 0), power m % 3 (0 quarter, 1 half, 2 anti-quarter).
const MOVES: Turn[] = [];
for (let f = 0; f < 6; f++) {
  let m = BASIC[f];
  MOVES.push(m);
  m = compose(m, BASIC[f]);
  MOVES.push(m);
  m = compose(m, BASIC[f]);
  MOVES.push(m);
}

const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U R F D L B
const MOVE_NAMES: string[] = [];
for (let m = 0; m < 18; m++) MOVE_NAMES.push(FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]);

// ---------------------------------------------------------------- facelets
// The 54-letter facelet string, Kociemba order, faces U R F D L B, nine facelets each.
// The facelet indices of each cubie slot; a corner triple starts with its U/D facelet.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function parseFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Array(8).fill(false);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CORNER_FACELET[i][ori]];
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      const cc = CORNER_COLOR[k];
      if (cc[0] === c0 && cc[1] === c1 && cc[2] === c2) { j = k; break; }
    }
    if (j < 0 || seenC[j]) return null;
    seenC[j] = true;
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Array(12).fill(false);
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = -1;
    let o = 0;
    for (let k = 0; k < 12; k++) {
      const ec = EDGE_COLOR[k];
      if (ec[0] === a && ec[1] === b) { j = k; o = 0; break; }
      if (ec[0] === b && ec[1] === a) { j = k; o = 1; break; }
    }
    if (j < 0 || seenE[j]) return null;
    seenE[j] = true;
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function toFacelets(c: Cubie): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

function applyMove(c: Cubie, m: number): Cubie {
  const mv = MOVES[m];
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = c.cp[mv.cp[to]];
    co[to] = (c.co[mv.cp[to]] + mv.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = c.ep[mv.ep[to]];
    eo[to] = (c.eo[mv.ep[to]] + mv.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  for (let k = 0; k <= n; k++) CNK[n][k] = k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
}

// Lehmer code of a permutation of 0..n-1.
function permToIndex(p: number[]): number {
  const n = p.length;
  let idx = 0;
  let used = 0;
  for (let i = 0; i < n; i++) {
    const v = p[i];
    let below = 0;
    for (let b = 0; b < v; b++) if (used & (1 << b)) below++;
    idx += (v - below) * FACT[n - 1 - i];
    used |= 1 << v;
  }
  return idx;
}

function indexToPerm(idx: number, n: number, out: number[]): void {
  let mask = (1 << n) - 1;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (idx / f) | 0;
    idx -= d * f;
    let v = 0;
    let c = -1;
    for (;;) {
      if (mask & (1 << v)) {
        c++;
        if (c === d) break;
      }
      v++;
    }
    out[i] = v;
    mask &= ~(1 << v);
  }
}

// ---------------------------------------------------------------- coordinates
// Phase 1: twist (corner orientation, 3^7), flip (edge orientation, 2^11),
// slice (which 4 of the 12 edge slots hold the middle-slice edges FR FL BL BR, 495).
// The slice rank is mirrored so the solved state (slice edges in slots 8..11) is 0.
function twistOf(c: Cubie): number {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + c.co[i];
  return t;
}

function twistToCo(t: number, co: number[]): void {
  let s = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = t % 3;
    t = (t / 3) | 0;
    s += co[i];
  }
  co[7] = (3 - (s % 3)) % 3;
}

function flipOf(c: Cubie): number {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + c.eo[i];
  return f;
}

function flipToEo(f: number, eo: number[]): void {
  let s = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = f & 1;
    f >>= 1;
    s += eo[i];
  }
  eo[11] = s % 2;
}

function sliceOf(c: Cubie): number {
  const p: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) p.push(i);
  const q0 = 11 - p[3];
  const q1 = 11 - p[2];
  const q2 = 11 - p[1];
  const q3 = 11 - p[0];
  return CNK[q0][1] + CNK[q1][2] + CNK[q2][3] + CNK[q3][4];
}

function sliceToPos(s: number, pos: boolean[]): void {
  let rem = s;
  let q3 = 3;
  while (q3 < 11 && CNK[q3 + 1][4] <= rem) q3++;
  rem -= CNK[q3][4];
  let q2 = 2;
  while (q2 < 10 && CNK[q2 + 1][3] <= rem) q2++;
  rem -= CNK[q2][3];
  let q1 = 1;
  while (q1 < 9 && CNK[q1 + 1][2] <= rem) q1++;
  rem -= CNK[q1][2];
  const q0 = rem;
  for (let i = 0; i < 12; i++) pos[i] = false;
  pos[11 - q3] = true;
  pos[11 - q2] = true;
  pos[11 - q1] = true;
  pos[11 - q0] = true;
}

// Phase 2: corner permutation (8!), edge permutation of the eight U/D edges (8!),
// slice permutation of the four middle-slice edges (4!). Only valid in the phase-1
// subgroup, where the slice edges sit in slots 8..11 and the rest in slots 0..7.
function edgePermOf(c: Cubie): number {
  const p = new Array(8);
  for (let i = 0; i < 8; i++) p[i] = c.ep[i];
  return permToIndex(p);
}

function slicePermOf(c: Cubie): number {
  return permToIndex([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]);
}

// ---------------------------------------------------------------- move tables
// All tables are computed at start-up from the cubie model, deterministically.
const TW_N = 2187;
const FL_N = 2048;
const SL_N = 495;
const CP_N = 40320;
const EP_N = 40320;
const SP_N = 24;

// Phase-1 move tables: TW[t * 18 + m], FL[f * 18 + m], SL[s * 18 + m].
const TW = new Uint16Array(TW_N * 18);
const FL = new Uint16Array(FL_N * 18);
const SL = new Uint16Array(SL_N * 18);

// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2, as indices into the 18 moves.
const P2M = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const CPM = new Uint16Array(CP_N * 10);
const EPM = new Uint16Array(EP_N * 10);
const SPM = new Uint16Array(SP_N * 10);

function buildMoveTables(): void {
  const co = new Array(8);
  const eo = new Array(12);
  const pos = new Array(12);
  for (let t = 0; t < TW_N; t++) {
    twistToCo(t, co);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      let nt = 0;
      for (let i = 6; i >= 0; i--) nt = nt * 3 + ((co[mv.cp[i]] + mv.co[i]) % 3);
      TW[t * 18 + m] = nt;
    }
  }
  for (let f = 0; f < FL_N; f++) {
    flipToEo(f, eo);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      let nf = 0;
      for (let i = 10; i >= 0; i--) nf = nf * 2 + ((eo[mv.ep[i]] + mv.eo[i]) % 2);
      FL[f * 18 + m] = nf;
    }
  }
  for (let s = 0; s < SL_N; s++) {
    sliceToPos(s, pos);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const p: number[] = [];
      for (let to = 0; to < 12; to++) if (pos[mv.ep[to]]) p.push(to);
      const q0 = 11 - p[3];
      const q1 = 11 - p[2];
      const q2 = 11 - p[1];
      const q3 = 11 - p[0];
      SL[s * 18 + m] = CNK[q0][1] + CNK[q1][2] + CNK[q2][3] + CNK[q3][4];
    }
  }
  const cp = new Array(8);
  const ncp = new Array(8);
  for (let c = 0; c < CP_N; c++) {
    indexToPerm(c, 8, cp);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2M[k]];
      for (let to = 0; to < 8; to++) ncp[to] = cp[mv.cp[to]];
      CPM[c * 10 + k] = permToIndex(ncp);
    }
  }
  const ep8 = new Array(8);
  const nep8 = new Array(8);
  for (let e = 0; e < EP_N; e++) {
    indexToPerm(e, 8, ep8);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2M[k]];
      for (let to = 0; to < 8; to++) nep8[to] = ep8[mv.ep[to]];
      EPM[e * 10 + k] = permToIndex(nep8);
    }
  }
  const sp4 = new Array(4);
  const nsp4 = new Array(4);
  for (let s = 0; s < SP_N; s++) {
    indexToPerm(s, 4, sp4);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2M[k]];
      for (let i = 0; i < 4; i++) nsp4[i] = sp4[mv.ep[8 + i] - 8];
      SPM[s * 10 + k] = permToIndex(nsp4);
    }
  }
}

// ---------------------------------------------------------------- pruning tables
// Breadth-first distances from the solved coordinate. Phase 2 uses the combined
// (corner permutation, slice permutation) and (edge permutation, slice permutation)
// tables: the exact distance in each projection, a much tighter bound than the
// three separate tables.
function bfsPrune1(moveTable: Uint16Array, nStates: number, nMoves: number): Int8Array {
  const prun = new Int8Array(nStates).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(nStates);
  let head = 0;
  let tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s] + 1;
    const base = s * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[base + m];
      if (prun[ns] < 0) {
        prun[ns] = d;
        q[tail++] = ns;
      }
    }
  }
  return prun;
}

function bfsPrune2(permMove: Uint16Array): Int8Array {
  const nStates = CP_N * SP_N;
  const prun = new Int8Array(nStates).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(nStates);
  let head = 0;
  let tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const a = (s / SP_N) | 0;
    const sp = s % SP_N;
    const d = prun[s] + 1;
    for (let k = 0; k < 10; k++) {
      const ns = permMove[a * 10 + k] * SP_N + SPM[sp * 10 + k];
      if (prun[ns] < 0) {
        prun[ns] = d;
        q[tail++] = ns;
      }
    }
  }
  return prun;
}

let SL_P: Int8Array;
let TF_P: Int8Array;
let CS_P: Int8Array;
let ES_P: Int8Array;

function buildPruningTables(): void {
  SL_P = bfsPrune1(SL, SL_N, 18);
  TF_P = bfsPruneTF();
  CS_P = bfsPrune2(CPM);
  ES_P = bfsPrune2(EPM);
}

// Combined (twist, flip) pruning table: the exact distance in the orientation
// projection, 2187 x 2048 states. Far tighter than the two separate tables, which
// is what makes the phase-1 search cheap enough to try many solutions per cube.
function bfsPruneTF(): Int8Array {
  const nStates = TW_N * FL_N;
  const prun = new Int8Array(nStates).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(nStates);
  let head = 0;
  let tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const t = (s / FL_N) | 0;
    const f = s % FL_N;
    const d = prun[s] + 1;
    const tBase = t * 18;
    const fBase = f * 18;
    for (let m = 0; m < 18; m++) {
      const ns = TW[tBase + m] * FL_N + FL[fBase + m];
      if (prun[ns] < 0) {
        prun[ns] = d;
        q[tail++] = ns;
      }
    }
  }
  return prun;
}

// ---------------------------------------------------------------- search
// IDA* in both phases. Move order is fixed and consecutive moves never repeat a
// face; of two commuting opposite faces only the lower face may follow the higher
// one (U before D, R before L, F before B), which keeps every shortest solution
// reachable while cutting the branching factor.
//
// `nodes` counts every search node visited in the current cube; `budget` caps it.
// Nothing here reads the clock, so the result depends only on the input cubes.
const OK = 0;
const ABORT = 1;
const CAP = 2;

let nodes = 0;
let budget = 0;

let p1Count = 0;
let p1Cap = 0;
let p1Stop = false;
const p1Path = new Int16Array(32);

// Phase-1 depth-first search. When a solution is found at exactly maxDepth it is
// handed to onP1Solution at once (which runs phase 2 on it right there), so the
// solutions found are used even if the search is cut off by the node budget
// before it finishes enumerating the depth.
function dfs1(t: number, f: number, s: number, depth: number, maxDepth: number, prevFace: number): number {
  if (nodes++ >= budget) return ABORT;
  if (depth + Math.max(TF_P[t * FL_N + f], SL_P[s]) > maxDepth) return OK;
  if (depth === maxDepth) {
    const sol1 = Array.from(p1Path.subarray(0, depth));
    p1Count++;
    onP1Solution(sol1, depth);
    if (p1Stop || p1Count >= p1Cap) return CAP;
    return OK;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === OPP[prevFace] && face < prevFace) continue;
    p1Path[depth] = m;
    const r = dfs1(TW[t * 18 + m], FL[f * 18 + m], SL[s * 18 + m], depth + 1, maxDepth, face);
    if (r !== OK) return r;
  }
  return OK;
}

let p2Sol: number[] | null = null;
const p2Path = new Int16Array(32);

function dfs2(cp: number, ep: number, sp: number, depth: number, maxDepth: number, prevFace: number): number {
  if (nodes++ >= budget) return ABORT;
  if (depth + Math.max(CS_P[cp * 24 + sp], ES_P[ep * 24 + sp]) > maxDepth) return OK;
  if (depth === maxDepth) {
    p2Sol = Array.from(p2Path.subarray(0, depth));
    return CAP;
  }
  for (let k = 0; k < 10; k++) {
    const m = P2M[k];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === OPP[prevFace] && face < prevFace) continue;
    p2Path[depth] = m;
    const r = dfs2(CPM[cp * 10 + k], EPM[ep * 10 + k], SPM[sp * 10 + k], depth + 1, maxDepth, face);
    if (r !== OK) return r;
  }
  return OK;
}

function solveP2(cp: number, ep: number, sp: number, maxDepth: number): number[] | null {
  const h0 = Math.max(CS_P[cp * 24 + sp], ES_P[ep * 24 + sp]);
  for (let d = h0; d <= maxDepth; d++) {
    p2Sol = null;
    const r = dfs2(cp, ep, sp, 0, d, -1);
    if (p2Sol !== null) return p2Sol;
    if (r === ABORT) return null;
  }
  return null;
}

// The best total found for the cube being solved, and the cube it started from.
let best: number[] | null = null;
let bestLen = 100;
let baseCubie: Cubie | null = null;

// Called the moment a phase-1 solution is found: apply it, then search phase 2
// to the shortest length that could still improve the best total so far.
function onP1Solution(sol1: number[], d1: number): void {
  if (d1 >= bestLen) {
    p1Stop = true;
    return;
  }
  let g = baseCubie as Cubie;
  for (const m of sol1) g = applyMove(g, m);
  const cp = permToIndex(g.cp);
  const ep = edgePermOf(g);
  const sp = slicePermOf(g);
  const h2 = Math.max(CS_P[cp * 24 + sp], ES_P[ep * 24 + sp]);
  const limit = best === null ? 16 : bestLen - d1 - 1;
  if (h2 > limit) return;
  const sol2 = solveP2(cp, ep, sp, limit);
  if (sol2 !== null) {
    const total = d1 + sol2.length;
    if (total < bestLen) {
      best = sol1.concat(sol2);
      bestLen = total;
    }
  }
  if (nodes >= budget) p1Stop = true;
}

function solveCube(facelets: string, cubeBudget: number): number[] | null {
  nodes = 0;
  budget = cubeBudget;
  const c0 = parseFacelets(facelets);
  if (c0 === null) return null;
  const t0 = twistOf(c0);
  const f0 = flipOf(c0);
  const s0 = sliceOf(c0);
  if (t0 === 0 && f0 === 0 && s0 === 0) {
    if (permToIndex(c0.cp) === 0 && edgePermOf(c0) === 0 && slicePermOf(c0) === 0) return [];
  }
  baseCubie = c0;
  best = null;
  bestLen = 100;
  const h0 = Math.max(TF_P[t0 * FL_N + f0], SL_P[s0]);
  let d1min = -1;
  // Phase 1 at increasing depth until solutions appear, then four moves deeper:
  // a longer phase 1 often pays for itself with a much shorter phase 2.
  for (let d1 = h0; d1 <= h0 + 12 && d1 < bestLen; d1++) {
    p1Count = 0;
    p1Cap = 2000;
    p1Stop = false;
    const r1 = dfs1(t0, f0, s0, 0, d1, -1);
    if (p1Count === 0) {
      if (r1 === ABORT) break;
      continue;
    }
    if (d1min < 0) d1min = d1;
    if (nodes >= budget) break;
    if (d1 >= d1min + 5) break;
  }
  return best;
}

// ---------------------------------------------------------------- driver
const TOTAL_NODES = 600000000;

const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruningTables();

const ids = readdirSync(IN_DIR, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();
let pool = TOTAL_NODES;
for (let i = 0; i < ids.length; i++) {
  const id = ids[i];
  let text = '';
  try {
    text = readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim();
  } catch {
    text = '';
  }
  let sol: number[] | null = null;
  try {
    sol = solveCube(text, Math.floor(pool / (ids.length - i)));
  } catch {
    sol = null;
  }
  pool -= nodes;
  if (pool < 0) pool = 0;
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), (sol ?? []).map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
