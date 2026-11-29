// Rubik's Cube solver: my own two-phase search (Kociemba-style), written from scratch.
// Pure stdlib, Node 22. Reads /input/<id>/cube.txt (54-letter Kociemba facelet string),
// writes /output/<id>/solution.txt. Deterministic: the search is budgeted by node count,
// never by wall clock; tables are built at runtime by BFS, so nothing is shipped.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- move data (the competition's move spec: kit subject cube.mjs BASIC) ----------
// Faces U R F D L B = 0..5. Corners URF UFL ULB UBR DFR DLF DBL DRB = 0..7.
// Edges UR UF UL UB DR DF DL DB FR FL BL BR = 0..11. Move m = face*3 + power
// (0 quarter, 1 half, 2 counter-quarter); applying it repeats the basic turn power+1 times.
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3], [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4], [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2], [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2];
const MOVE_NAME = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) MOVE_NAME.push(FACES[f] + ['', '2', "'"][p]);

// Facelet layout (Kociemba order): face*9 + row*3 + col, faces U R F D L B.
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// ---------- small combinatorics ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function binom(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
function permRank(p) { // factorial rank of a permutation of 0..n-1
  let r = 0;
  for (let i = 0; i < p.length; i++) {
    let c = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++;
    r += c * FACT[p.length - 1 - i];
  }
  return r;
}
function permUnrank(r, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (r / f) | 0;
    r %= f;
    p[i] = avail.splice(q, 1)[0];
  }
  return p;
}

// ---------- coordinates ----------
// twist: corner orientations co[0..6] as a base-3 number (co[7] follows from sum = 0 mod 3).
function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function twistToCo(t) {
  const co = new Array(8).fill(0);
  let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; t = (t / 3) | 0; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
// flip: edge orientations eo[0..10] as a base-2 number (eo[11] follows from even parity).
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }
function flipToEo(f) {
  const eo = new Array(12).fill(0);
  let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; f = (f / 2) | 0; s += eo[i]; }
  eo[11] = s % 2;
  return eo;
}
// slice: WHICH positions hold the 4 middle-slice edges (FR FL BL BR = 8..11), as a
// combination index; 0 means they occupy positions 8..11 (in any order — that is G1).
// (The permutation of the slice edges is a phase-2 coordinate, not part of this one.)
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  const rank = binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4);
  return 494 - rank;
}
function sliceToEp(s) {
  let rank = 494 - s;
  const pos = new Array(4);
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (binom(p + 1, k + 1) <= rank) p++;
    pos[k] = p;
    rank -= binom(p, k + 1);
  }
  const ep = new Array(12).fill(-1);
  for (let k = 0; k < 4; k++) ep[pos[k]] = k + 8;
  let u = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = u++;
  return ep;
}

// ---------- parse a facelet string into cubie form ----------
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CORNER_FACELET[i][ori]], c1 = s[CORNER_FACELET[i][(ori + 1) % 3]], c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    if (j < 0) return null;
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0) return null;
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------- move tables, built at runtime from the cubie move data ----------
// Apply move m to one cubie array family: perm is CP or EP, delta is CO/EO or null.
function applyMoveArr(arr, perm, delta, m, mod) {
  const f = (m / 3) | 0;
  let cur = arr;
  for (let k = 0; k <= m % 3; k++) {
    const src = perm[f];
    const d = delta ? delta[f] : null;
    const nc = new Array(cur.length);
    for (let t = 0; t < cur.length; t++) nc[t] = d ? (cur[src[t]] + d[t]) % mod : cur[src[t]];
    cur = nc;
  }
  return cur;
}

function buildMoveTables() {
  const twM = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistToCo(t);
    for (let m = 0; m < 18; m++) twM[t * 18 + m] = twistOf(applyMoveArr(co, CP, CO, m, 3));
  }
  const flM = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = flipToEo(f);
    for (let m = 0; m < 18; m++) flM[f * 18 + m] = flipOf(applyMoveArr(eo, EP, EO, m, 2));
  }
  const slM = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const ep = sliceToEp(s);
    for (let m = 0; m < 18; m++) slM[s * 18 + m] = sliceOf(applyMoveArr(ep, EP, null, m, 0));
  }
  const cpM = new Uint16Array(40320 * 18);
  for (let c = 0; c < 40320; c++) {
    const cp = permUnrank(c, 8);
    for (let m = 0; m < 18; m++) cpM[c * 18 + m] = permRank(applyMoveArr(cp, CP, null, m, 0));
  }
  // Phase-2 moves only: U U2 U' D D2 D' R2 L2 F2 B2.
  const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
  const cpM2 = new Uint16Array(40320 * 10);
  const epM2 = new Uint16Array(40320 * 10);
  const spM2 = new Uint8Array(24 * 10);
  for (let c = 0; c < 40320; c++) {
    const cp = permUnrank(c, 8);
    for (let k = 0; k < 10; k++) cpM2[c * 10 + k] = permRank(applyMoveArr(cp, CP, null, P2[k], 0));
  }
  for (let e = 0; e < 40320; e++) {
    const ep = permUnrank(e, 8).concat([8, 9, 10, 11]);
    for (let k = 0; k < 10; k++) {
      const ne = applyMoveArr(ep, EP, null, P2[k], 0);
      epM2[e * 10 + k] = permRank(ne.slice(0, 8));
    }
  }
  for (let s = 0; s < 24; s++) {
    const seq = permUnrank(s, 4);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(seq.map((v) => v + 8));
    for (let k = 0; k < 10; k++) {
      const ne = applyMoveArr(ep, EP, null, P2[k], 0);
      spM2[s * 10 + k] = permRank(ne.slice(8).map((v) => v - 8));
    }
  }
  return { twM, flM, slM, cpM, cpM2, epM2, spM2, P2 };
}

// ---------- pruning tables (BFS from solved) ----------
function bfsDist(n, moveTable, nMoves) {
  const dist = new Int8Array(n).fill(-1);
  dist[0] = 0;
  const q = new Int32Array(n);
  let qh = 0, qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = dist[s] + 1;
    const base = s * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[base + m];
      if (dist[ns] < 0) { dist[ns] = d; q[qt++] = ns; }
    }
  }
  return dist;
}

// ---------- search ----------
const NODE_BUDGET = 8000000; // per cube, counted in DFS nodes; deterministic, no clock
const P2_BUDGET = 100000; // max DFS nodes spent on ONE phase-2 attempt (a bad G1 state
// can have true phase-2 distance far above its heuristic, so an uncapped attempt
// would eat the whole cube budget without ever reaching the next G1 state)
const P1CAP = 13; // phase-1 depth cap: no cube needs more than 12 moves to reach G1
const P2FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

let T; // tables
let twD, flD, slD, cpD, epD, spD;
let nodes, abortSearch, bestLen, bestPath, bound, path;
let p2Limit, p2Abort; // per-phase-2 attempt node cap
let epStack; // ep array per phase-1 depth
const bufA = new Array(12).fill(0);
const bufB = new Array(12).fill(0);
// Preallocated candidate buffers (one row per search depth) so the hot DFS loops
// allocate nothing: dfs1 rows hold (key, m, ntw, nfl, nsl, ncp), dfs2 rows hold
// (key, k, ncp, nep, nsp). Insertion-sorted in place by key (few candidates).
const CAND1 = new Int32Array(32 * 18 * 6);
const CAND2 = new Int32Array(32 * 10 * 5);
const _tmp6 = new Int32Array(6);
const _tmp5 = new Int32Array(5);
function sortCand1(row, n) {
  for (let i = 1; i < n; i++) {
    const b = row + i * 6;
    for (let t = 0; t < 6; t++) _tmp6[t] = CAND1[b + t];
    let j = i - 1;
    while (j >= 0 && CAND1[row + j * 6] > _tmp6[0]) {
      const s = row + j * 6, d = s + 6;
      for (let t = 0; t < 6; t++) CAND1[d + t] = CAND1[s + t];
      j--;
    }
    const d = row + (j + 1) * 6;
    for (let t = 0; t < 6; t++) CAND1[d + t] = _tmp6[t];
  }
}
function sortCand2(row, n) {
  for (let i = 1; i < n; i++) {
    const b = row + i * 5;
    for (let t = 0; t < 5; t++) _tmp5[t] = CAND2[b + t];
    let j = i - 1;
    while (j >= 0 && CAND2[row + j * 5] > _tmp5[0]) {
      const s = row + j * 5, d = s + 5;
      for (let t = 0; t < 5; t++) CAND2[d + t] = CAND2[s + t];
      j--;
    }
    const d = row + (j + 1) * 5;
    for (let t = 0; t < 5; t++) CAND2[d + t] = _tmp5[t];
  }
}

function solveCube(cube) {
  const tw0 = twistOf(cube.co), fl0 = flipOf(cube.eo), sl0 = sliceOf(cube.ep);
  const cp0 = permRank(cube.cp);
  nodes = 0; abortSearch = false; bestLen = 99; bestPath = null; bound = 26; path = [];
  epStack = [];
  for (let d = 0; d < 24; d++) epStack.push(new Array(12).fill(0));
  epStack[0] = cube.ep.slice();
  const h0 = Math.max(twD[tw0], flD[fl0], slD[sl0]);
  // Iterative deepening on the phase-1 depth cap: a tight cap forces short paths to G1.
  // Start at 11: shallower G1 states are still found (the DFS covers all depths to the cap),
  // and the failed lower caps would only burn the budget.
  for (let d1cap = 11; d1cap <= P1CAP; d1cap++) {
    if (abortSearch) break;
    if (bestLen <= h0) break; // optimal: cannot beat the root lower bound
    if (bestPath && d1cap >= bestLen) break; // a shorter total needs a shorter phase 1
    dfs1(tw0, fl0, sl0, cp0, 0, -1, -1, d1cap);
  }
  return bestPath || [];
}

function dfs2(cp, ep, sp, lastFace, lastFace2) {
  if (abortSearch) return;
  nodes++;
  if (nodes > NODE_BUDGET) { abortSearch = true; return; }
  if (nodes > p2Limit) { p2Abort = true; return; }
  if (cp === 0 && ep === 0 && sp === 0) {
    if (path.length < bestLen) { bestLen = path.length; bestPath = path.slice(); bound = path.length - 1; }
    return;
  }
  const rem = bound - path.length;
  const h = Math.max(cpD[cp], epD[ep], spD[sp]);
  if (h > rem) return;
  // Order candidates by resulting phase-2 heuristic: dive toward solved first.
  const dep = path.length;
  const row = dep * 50;
  let nc = 0;
  for (let k = 0; k < 10; k++) {
    const f = P2FACE[k];
    if (f === lastFace) continue;
    if (lastFace === OPP[f] && f === lastFace2) continue;
    const ncp = T.cpM2[cp * 10 + k], nep = T.epM2[ep * 10 + k], nsp = T.spM2[sp * 10 + k];
    const nh = Math.max(cpD[ncp], epD[nep], spD[nsp]);
    if (nh > rem - 1) continue;
    const b = row + nc * 5;
    CAND2[b] = nh; CAND2[b + 1] = k; CAND2[b + 2] = ncp; CAND2[b + 3] = nep; CAND2[b + 4] = nsp;
    nc++;
  }
  sortCand2(row, nc);
  for (let i = 0; i < nc; i++) {
    const b = row + i * 5;
    const k = CAND2[b + 1];
    path.push(T.P2[k]);
    dfs2(CAND2[b + 2], CAND2[b + 3], CAND2[b + 4], P2FACE[k], lastFace);
    path.pop();
    if (abortSearch) return;
  }
}

function dfs1(tw, fl, sl, cp, depth, lastFace, lastFace2, d1cap) {
  if (abortSearch) return;
  nodes++;
  if (nodes > NODE_BUDGET) { abortSearch = true; return; }
  if (tw === 0 && fl === 0 && sl === 0) {
    const epArr = epStack[depth];
    const epi = permRank(epArr.slice(0, 8));
    const spi = permRank(epArr.slice(8).map((v) => v - 8));
    const h2 = Math.max(cpD[cp], epD[epi], spD[spi]);
    if (depth + h2 <= bound) {
      p2Limit = nodes + P2_BUDGET;
      p2Abort = false;
      dfs2(cp, epi, spi, lastFace, lastFace2);
      if (abortSearch) return;
      // Do not descend further in phase 1 from a G1 state: deeper G1 states on this
      // branch leave less room for phase 2, and the higher caps cover them anyway.
      // (Only when phase 2 was actually attempted; if h2 was too large for the bound,
      // a deeper G1 state might still be worth reaching, so keep going then.)
      return;
    }
  }
  // Phase-1 pruning is against the depth cap (tight), not the total bound.
  const h = Math.max(twD[tw], flD[fl], slD[sl]);
  if (h > d1cap - depth) return;
  if (depth >= d1cap) return;
  // Order candidates by (phase-1 heuristic + corner-permutation phase-2 distance):
  // steer toward G1 states whose phase-2 distance is small, so phase 2 can finish.
  const row = depth * 108;
  let nc = 0;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace === OPP[f] && f === lastFace2) continue;
    const ntw = T.twM[tw * 18 + m], nfl = T.flM[fl * 18 + m], nsl = T.slM[sl * 18 + m], ncp = T.cpM[cp * 18 + m];
    const nh = Math.max(twD[ntw], flD[nfl], slD[nsl]);
    if (nh > d1cap - depth - 1) continue;
    const b = row + nc * 6;
    CAND1[b] = nh + cpD[ncp]; CAND1[b + 1] = m; CAND1[b + 2] = ntw; CAND1[b + 3] = nfl; CAND1[b + 4] = nsl; CAND1[b + 5] = ncp;
    nc++;
  }
  sortCand1(row, nc);
  for (let i = 0; i < nc; i++) {
    const b = row + i * 6;
    const m = CAND1[b + 1], ntw = CAND1[b + 2], nfl = CAND1[b + 3], nsl = CAND1[b + 4], ncp = CAND1[b + 5];
    // descend: update the edge array for the next depth (two scratch buffers)
    const f = (m / 3) | 0;
    let src = epStack[depth];
    let useA = true;
    for (let k = 0; k <= m % 3; k++) {
      const dst = useA ? bufA : bufB;
      for (let t = 0; t < 12; t++) dst[t] = src[EP[f][t]];
      src = dst;
      useA = !useA;
    }
    const nxt = epStack[depth + 1];
    for (let t = 0; t < 12; t++) nxt[t] = src[t];
    path.push(m);
    dfs1(ntw, nfl, nsl, ncp, depth + 1, f, lastFace, d1cap);
    path.pop();
    if (abortSearch) return;
  }
}

// ---------- main ----------
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  T = buildMoveTables();
  twD = bfsDist(2187, T.twM, 18);
  flD = bfsDist(2048, T.flM, 18);
  slD = bfsDist(495, T.slM, 18);
  cpD = bfsDist(40320, T.cpM2, 10);
  epD = bfsDist(40320, T.epM2, 10);
  spD = bfsDist(24, T.spM2, 10);
  for (const id of readdirSync(I).sort()) {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(id + '/cube.txt names no cube');
    const moves = solveCube(cube);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAME[m]).join(' ') + '\n');
  }
}
main();
