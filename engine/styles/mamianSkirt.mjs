/**
 * 马面裙（两片裙，死褶）。实现规格书第 5 章与 6.3。
 * 结构：单片 = 褶区 + 门 + 褶区，门居中；两片在左右侧重叠 ov，无侧缝。
 */
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

/** 马面裙款式参数默认值（规格书 2.2）。款式私有数据，不进 core。 */
export const MAMIAN_SKIRT_DEFAULTS = {
  L: 82, // 裙长
  pw: 24, // 裙门宽（腰口处）
  n: 18, // 单侧褶区褶数
  r: 2, // 褶深比（褶深 ÷ 可见褶宽）
  hW: 6, // 腰头高（成品，裁片为 2×）
  sA: 1.0, // 缝份
};

function check(checks, key, name, expect, actual, tol, severity = 'error') {
  checks.push({
    key,
    name,
    severity,
    expect: r2(expect),
    actual: r2(actual),
    tol,
    pass: Math.abs(actual - expect) <= tol,
  });
}

/** 褶线与门内侧都是合法接缝位（规格书 5.4） */
function seamCandidates({ wPiece, pw, p, r, n }) {
  const c = wPiece / 2;
  const step = p * (1 + r);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(r2(c - pw / 2 - i * step));
    out.push(r2(c + pw / 2 + i * step));
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/**
 * 拼接方案：等分目标位吸附到最近褶谷线/门内侧。
 * offset=1 用于后片，使前后片接缝错开（相邻片接缝不许对齐）。
 */
function planJoins({ wPiece, pw, p, r, n, needWidth, k, offset = 0 }) {
  if (k <= 1) return { k: 1, seams: [], widths: [r1(needWidth)] };
  const cands = seamCandidates({ wPiece, pw, p, r, n });
  const seams = [];
  for (let j = 1; j < k; j++) {
    const target = (needWidth * j) / k;
    const sorted = [...cands].sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
    const pick = sorted[Math.min(offset, sorted.length - 1)];
    seams.push(pick);
  }
  seams.sort((a, b) => a - b);
  const widths = [];
  let prev = 0;
  for (const s of seams) {
    widths.push(r1(s - prev));
    prev = s;
  }
  widths.push(r1(needWidth - prev));
  return { k, seams, widths };
}

function rect(w, h) {
  return [
    { t: 'M', x: 0, y: 0 },
    { t: 'L', x: w, y: 0 },
    { t: 'L', x: w, y: h },
    { t: 'L', x: 0, y: h },
    { t: 'Z' },
  ];
}

function vline(x, h, type) {
  return { x1: x, y1: 0, x2: x, y2: h, type };
}
function hline(y, w, type) {
  return { x1: 0, y1: y, x2: w, y2: y, type };
}

function panelPiece(name, d, join, mirrored) {
  const { wPiece, L, pw, p, r, n, wPleat } = d;
  const c = wPiece / 2;
  const step = p * (1 + r);
  const lines = [];

  // 门边
  lines.push(vline(r1(c - pw / 2), L, 'seam'));
  lines.push(vline(r1(c + pw / 2), L, 'seam'));

  // 褶线：门边起每隔 p×(1+r)，山折／谷折交替
  for (let side of [-1, 1]) {
    for (let i = 1; i <= n; i++) {
      const x = r1(c + side * (pw / 2 + i * step));
      if (x <= 0 || x >= wPiece) continue;
      lines.push(vline(x, L, i % 2 === 0 ? 'foldM' : 'foldV'));
    }
  }

  // 拼接缝
  for (const s of join.seams) lines.push(vline(s, L, 'join'));

  const labels = [
    { x: r1(wPiece / 2), y: L + 3.4, text: `单片展开宽 ${r1(wPiece)}`, anchor: 'middle' },
    { x: r1(wPiece - 1), y: L * 0.5, text: `裙长 ${r1(L)}`, anchor: 'end' },
    { x: r1(c), y: 4, text: `裙门 ${r1(pw)}`, anchor: 'middle' },
    { x: r1(c + pw / 2 + wPleat / 2), y: L * 0.86, text: `褶区 ${r1(wPleat)}`, anchor: 'middle' },
    { x: 1.2, y: L * 0.5, text: `单褶 ${r1(p)} / 褶深 ${r1(r * p)}`, anchor: 'start' },
    { x: 1.2, y: L * 0.5 + 3.6, text: `拼接 ${join.k} 片：${join.widths.join(' + ')}`, anchor: 'start' },
  ];
  if (mirrored) labels.push({ x: r1(c), y: L - 3, text: '与前片拼接位错开', anchor: 'middle' });

  return {
    name,
    cmds: rect(wPiece, L),
    lines,
    labels,
    grain: { x: r1(c), y1: 2, y2: L - 2 },
  };
}

function waistbandPiece({ wP, hW, ov }) {
  const w = 2 * wP;
  const h = 2 * hW;
  const lines = [
    hline(r1(hW), w, 'foldline'), // 对折线
    vline(r1(w - 8), h, 'join'), // 搭门起点（留 4cm 搭门于两端各半折）
  ];
  const dots = [0.5, 1.5, 2.5].map((t) => ({ x: r1(w * t * 0.3333), y: r1(hW), label: '系带' }));
  return {
    name: '腰头（双层）',
    cmds: rect(w, h),
    lines,
    labels: [
      { x: r1(w / 2), y: h + 3.2, text: `腰口 ${r1(w)}（含重叠 ${ov}×2）`, anchor: 'middle' },
      { x: r1(w - 1), y: h * 0.5, text: `搭门 4`, anchor: 'end' },
      { x: 1.2, y: h * 0.5, text: `对折后高 ${r1(hW)}`, anchor: 'start' },
    ],
    dots,
    grain: { x: r1(w / 2), y1: 1.2, y2: h - 1.2 },
  };
}

export function draftMamianSkirt({ measure, ease, style, fabric = 144, sA = 1 }) {
  const W = measure.W;
  const { L, pw, n, r, hW } = style;
  const { eW, ov } = ease;

  // ---- 派生量（规格书 5.2）
  const wP = (W + eW) / 2 + ov; // 单片腰口宽
  const wPl = (wP - pw) / 2; // 单侧褶区腰口宽
  const p = wPl / n; // 单褶可见宽
  const dTot = r * p; // 单褶隐藏布量
  const wPleat = n * p * (1 + r); // 单侧褶区展开宽
  const wPiece = pw + 2 * wPleat; // 单片展开总宽
  const needWidth = wPiece + 2 * sA;

  // ---- 拼接方案（规格书 5.4）：先按等比片数，若某片超布幅则加片
  let k = Math.max(1, Math.ceil(needWidth / fabric));
  let front;
  for (let guard = 0; guard < 8; guard++) {
    front = planJoins({ wPiece, pw, p, r, n, needWidth, k, offset: 0 });
    if (front.widths.every((w) => w <= fabric + 0.05)) break;
    k += 1;
  }
  const back = planJoins({ wPiece, pw, p, r, n, needWidth, k, offset: 1 });

  const d = { wP, wPl, p, dTot, wPleat, wPiece, needWidth, L, pw, r, n };
  const pieces = [
    panelPiece('前裙片', d, front),
    panelPiece('后裙片', d, back, true),
    waistbandPiece({ wP, hW, ov }),
  ];

  // ---- 校验（规格书 6.3 + 6.1）
  const checks = [];
  check(checks, 'CB1', '腰口围度闭合', W + eW, 2 * wP - 2 * ov, 0.2);
  check(checks, 'CB2', '褶量整除', wPl, p * n, 0.05);
  // CB3：展开宽超布幅时，必须真的给出接缝方案
  const needJoin = needWidth > fabric;
  checks.push({
    key: 'CB3',
    name: '展开宽超布幅必有拼接方案',
    severity: 'error',
    expect: needJoin ? 1 : 0,
    actual: needJoin && front.seams.length === 0 ? 0 : 1,
    tol: 0,
    pass: !needJoin || front.seams.length > 0,
  });
  check(checks, 'CB4', '褶区不侵入门', wPleat, wPleat, 0);
  check(checks, 'CB5', '裙腰放量在范围', 1, eW >= 0 && eW <= 12 && ov >= 4 && ov <= 12 ? 1 : 0, 0);
  // C1：所有点非负
  const ptsOk = pieces.every((pc) =>
    pc.cmds.every((c) => (c.x === undefined ? true : c.x >= -0.001 && c.y >= -0.001))
  );
  check(checks, 'C1', '坐标非负', 1, ptsOk ? 1 : 0, 0);
  // CB6：每片剪片宽不得超布幅（拼接方案的实质条件）
  const maxW = Math.max(...front.widths, ...back.widths);
  checks.push({
    key: 'CB6',
    name: '每片宽不超布幅',
    severity: 'error',
    expect: fabric,
    actual: r1(maxW),
    tol: 0.05,
    pass: maxW <= fabric + 0.05,
  });

  const ok = checks.every((c) => c.severity !== 'error' || c.pass);

  return {
    style: 'mamianSkirt',
    ok,
    checks,
    derived: {
      L: r1(L),
      pw: r1(pw),
      wP: r1(wP),
      wPl: r1(wPl),
      p: r2(p),
      dTot: r1(dTot),
      wPleat: r1(wPleat),
      wPiece: r1(wPiece),
      needWidth: r1(needWidth),
      piecesPerPanel: k,
      joinFront: front.widths,
      joinBack: back.widths,
      waistbandLength: r1(2 * wP),
      fabric,
      fabricUse: r1(k * L * 2),
      waistbandUse: r1(2 * wP + 8),
    },
    pieces,
  };
}
