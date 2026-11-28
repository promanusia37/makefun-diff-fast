// Fast exact drop-in for makefun-diff 1.0.0.
//
// Same answer as the reference on every input, computed faster:
//  - lines are cut on '\n' only (a '\r' stays part of its line) and interned to
//    small integer ids, so the hot search compares ints, not strings;
//  - the common prefix and suffix are trimmed first, exactly as the reference;
//  - Myers's greedy search runs on typed arrays, keeping one snapshot row per
//    edit distance d (the furthest old-text position reached on each diagonal),
//    then the script is rebuilt by walking those rows backwards, replaying the
//    reference's own choice at every step: deletion wins a tie, a move past
//    either text's end is never a candidate, no edge diagonal is pruned, and
//    every run of equal lines is followed to its end;
//  - the patch is rendered with the reference's hunk rule (3 kept lines of
//    context, runs at most 6 kept lines apart share a hunk, deletions before
//    insertions, '%' after a line with no trailing newline).

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;

  // Cut each text into lines, each keeping its '\n' except a last line that has none.
  const a = [];
  const b = [];
  let s = 0;
  let i = oldText.indexOf('\n', 0);
  while (i !== -1) {
    a.push(oldText.slice(s, i + 1));
    s = i + 1;
    i = oldText.indexOf('\n', s);
  }
  if (s < oldText.length) a.push(oldText.slice(s));
  s = 0;
  i = newText.indexOf('\n', 0);
  while (i !== -1) {
    b.push(newText.slice(s, i + 1));
    s = i + 1;
    i = newText.indexOf('\n', s);
  }
  if (s < newText.length) b.push(newText.slice(s));
  const n = a.length;
  const m = b.length;

  // Intern every distinct line to an integer id, shared by both texts.
  const ids = new Map();
  const ai = new Int32Array(n);
  const bi = new Int32Array(m);
  let nextId = 0;
  for (let t = 0; t < n; t++) {
    const line = a[t];
    let id = ids.get(line);
    if (id === undefined) {
      id = nextId++;
      ids.set(line, id);
    }
    ai[t] = id;
  }
  for (let t = 0; t < m; t++) {
    const line = b[t];
    let id = ids.get(line);
    if (id === undefined) {
      id = nextId++;
      ids.set(line, id);
    }
    bi[t] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let pre = 0;
  while (pre < n && pre < m && ai[pre] === bi[pre]) pre++;
  let suf = 0;
  while (suf < n - pre && suf < m - pre && ai[n - 1 - suf] === bi[m - 1 - suf]) suf++;
  const N = n - pre - suf;
  const M = m - pre - suf;
  const A = ai.subarray(pre, pre + N);
  const B = bi.subarray(pre, pre + M);

  // The middle edit script as runs [kind, count], in order.
  const mid = [];
  if (N === 0) {
    if (M > 0) mid.push([INS, M]);
  } else if (M === 0) {
    mid.push([DEL, N]);
  } else {
    // Forward greedy search. snaps[d] holds, for k = -d..d in steps of 2, the
    // old lines consumed after the snake on that diagonal (or -1 when the
    // diagonal was unreachable at d). Row d-1 answers both candidates for d:
    // a deletion comes from entry (k-1)'s slot j-1, an insertion from (k+1)'s
    // slot j, where j = (k + d) / 2.
    const snaps = new Array(N + M + 1);
    let x = 0;
    let y = 0;
    while (x < N && y < M && A[x] === B[y]) {
      x++;
      y++;
    }
    const row0 = new Int32Array(1);
    row0[0] = x;
    snaps[0] = row0;
    let D = 0;
    let kF = 0;
    if (x < N || y < M) {
      let done = false;
      for (let d = 1; d <= N + M && !done; d++) {
        const prev = snaps[d - 1];
        const row = new Int32Array(d + 1);
        for (let j = 0; j <= d; j++) {
          const k = 2 * j - d;
          const xDel = j > 0 ? prev[j - 1] : -1;
          const xIns = j < d ? prev[j] : -1;
          const canDel = xDel >= 0 && xDel < N;
          const canIns = xIns >= 0 && xIns - 1 - k < M;
          if (!canDel && !canIns) {
            row[j] = -1;
            continue;
          }
          let nx;
          if (canDel && (!canIns || xDel >= xIns - 1)) nx = xDel + 1;
          else nx = xIns;
          let ny = nx - k;
          while (nx < N && ny < M && A[nx] === B[ny]) {
            nx++;
            ny++;
          }
          row[j] = nx;
          if (nx >= N && ny >= M) {
            D = d;
            kF = k;
            done = true;
            break;
          }
        }
        snaps[d] = row;
      }
    }

    // Walk the rows backwards, replaying the same choice at every step.
    const rev = [];
    x = N;
    y = M;
    let d = D;
    let k = kF;
    while (d > 0) {
      const prev = snaps[d - 1];
      const j = (k + d) >> 1;
      const xDel = j > 0 ? prev[j - 1] : -1;
      const xIns = j < d ? prev[j] : -1;
      const canDel = xDel >= 0 && xDel < N;
      const canIns = xIns >= 0 && xIns - 1 - k < M;
      let x0;
      let kind;
      let px;
      let py;
      if (canDel && (!canIns || xDel >= xIns - 1)) {
        x0 = xDel + 1;
        kind = DEL;
        px = xDel;
        py = xDel - (k - 1);
        k = k - 1;
      } else {
        x0 = xIns;
        kind = INS;
        px = xIns;
        py = xIns - (k + 1);
        k = k + 1;
      }
      const snake = x - x0;
      if (snake > 0) rev.push([KEEP, snake]);
      rev.push([kind, 1]);
      x = px;
      y = py;
      d--;
    }
    if (x > 0) rev.push([KEEP, x]);
    for (let t = rev.length - 1; t >= 0; t--) {
      const r = rev[t];
      const last = mid[mid.length - 1];
      if (last !== undefined && last[0] === r[0]) last[1] += r[1];
      else mid.push([r[0], r[1]]);
    }
  }

  // The full runs: prefix kept, the middle script, suffix kept.
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  };
  pushRun(KEEP, pre);
  for (let t = 0; t < mid.length; t++) pushRun(mid[t][0], mid[t][1]);
  pushRun(KEEP, suf);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let t = 0; t < runs.length; t++) {
    const r = runs[t];
    if (r[0] === KEEP) {
      o += r[1];
      p += r[1];
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r[0] === DEL) {
      c.dels += r[1];
      o += r[1];
      deleted += r[1];
    } else {
      c.ins += r[1];
      p += r[1];
      inserted += r[1];
    }
  }

  // The hunks: change runs at most 6 kept lines apart share one.
  const hunks = [];
  for (let t = 0; t < changes.length; t++) {
    const c = changes[t];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  // Render. Op and line go in as separate pieces so kept lines are never
  // copied; a line with no trailing newline gets one plus a '%' line.
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let h = 0; h < hunks.length; h++) {
    const group = hunks[h];
    const first = group[0];
    const last = group[group.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let t = 0; t < group.length; t++) {
      const c = group[t];
      for (; at < c.o; at++) pushLine(out, '=', a[at]);
      for (let q = 0; q < c.dels; q++) pushLine(out, '-', a[c.o + q]);
      for (let q = 0; q < c.ins; q++) pushLine(out, '+', b[c.p + q]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine(out, '=', a[at]);
  }
  return out.join('');
}

/** One patch line: its op, the line itself, and '%' on a line of its own when the line had no newline. */
function pushLine(out, op, line) {
  out.push(op, line);
  if (line.charCodeAt(line.length - 1) !== 10) out.push('\n%\n');
}
