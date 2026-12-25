import { quadLength, round } from '../core/bezier.mjs';
import { FABRIC_WIDTH, EASE_RANGE } from '../core/data.mjs';

/**
 * 立领对襟上衣（连袖）款式参数默认值（规格书 2.2）。款式私有数据，不进 core。
 * 衣长、通袖长、领高已移入量体表（BL / SL / CH），这里只剩真正属于款式的参数。
 */
export const MANDARIN_JACKET_DEFAULTS = {
  CF: 30, // 袖口围
  k: 3, // 袖窿深定数
  q: 0.8, // 立领起翘
  hS: 0, // 落肩量
  sA: 1.0, // 缝份
  d: 0, // 后片加放（放量分配）；见报告中的 d 敏感性说明
  eH: 2.5, // 单侧撇摆（下摆每侧外撇量，下摆围度 +4eH）
};

const EH_RANGE = [0, 10]; // 单侧撇摆允许范围

const SOLVE_MIN = 0.4;
const SOLVE_MAX = 3.2;

/**
 * 领口反解（规格书 4.3）：领型整体等比缩放，使 后领窝 + 2×前领窝 = 领围目标值。
 * 独立成函数，是因为衣长换算需要提前知道后领深（后中长 = L - 后领深）。
 */
export function solveCollar(N_t) {
  const backArc = (s) =>
    quadLength(
      { x: 0, y: (s * N_t) / 20 },
      { x: (0.45 * s * N_t) / 5, y: (0.75 * s * N_t) / 20 },
      { x: (s * N_t) / 5, y: 0 }
    );
  const frontArc = (s) =>
    quadLength(
      { x: 0, y: (s * N_t) / 5 },
      { x: 0.45 * ((s * N_t) / 5 - 0.2), y: (0.75 * s * N_t) / 5 },
      { x: (s * N_t) / 5 - 0.2, y: 0 }
    );
  const totalArc = (s) => backArc(s) + 2 * frontArc(s);

  let lo = SOLVE_MIN;
  let hi = SOLVE_MAX;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (totalArc(mid) < N_t) lo = mid;
    else hi = mid;
  }
  const s = (lo + hi) / 2;
  const aS = (s * N_t) / 5;

  return {
    s,
    aS,
    dBN: (s * N_t) / 20,
    dFN: (s * N_t) / 5,
    aSf: aS - 0.2,
    arcBack: backArc(s),
    arcFront: frontArc(s),
    arcTotal: totalArc(s),
  };
}

/**
 * 立领对襟上衣（连袖）。实现规格书第 4 章与第 6 章。
 * 输入 measure（尺寸表，衣长/通袖长/领高在此）、ease（放量表）、style（款式参数）。
 */
export function draftMandarinJacket({ measure, ease, style }) {
  const { B, N, S, BL: L, SL: TL, CH: hC } = measure;
  const { eB, eN, eS, eC } = ease;
  const { CF, k, q, hS, sA, d, eH } = style;

  const N_t = N + eN;
  const S_t = S + eS;
  const CF_t = CF + eC;
  const wB = (B + eB) / 4;
  const wBack = wB + d;
  const wFront = wB - d;
  // eH 为单侧撇摆量：四个半片各外撇 eH，下摆围度共增 4×eH
  const hemB = (B + eB) / 4 + eH + d;
  const hemF = (B + eB) / 4 + eH - d;
  const yArm = wB + k; // (B + eB) / 4 + k
  const wS = S_t / 2;
  const cHalf = CF_t / 2;

  // ---- 领口反解（规格书 4.3）
  const { s, aS, dBN, dFN, aSf, arcBack, arcFront, arcTotal } = solveCollar(N_t);

  // ---- 前片袖口下沿求解（规格书 4.5）：前后片袖下缝必须等长
  const LsB = Math.hypot(TL / 2 - wBack, yArm - cHalf);
  const inner = LsB * LsB - (TL / 2 - wFront) ** 2;
  const yCF = inner >= 0 ? yArm - Math.sqrt(inner) : NaN;
  const LsF = Number.isFinite(yCF) ? Math.hypot(TL / 2 - wFront, yArm - yCF) : NaN;

  // 侧缝由腋点斜向外到撇摆下摆，长度需前后一致
  const sideBack = Math.hypot(hemB - wBack, L - yArm);
  const sideFront = Math.hypot(hemF - wFront, L - yArm);

  // ---- 裁片轮廓（本地坐标，半片；规格书 4.4 / 4.5）
  const backCmds = [
    { t: 'M', x: 0, y: 0 },
    { t: 'L', x: 0, y: dBN },
    { t: 'Q', cx: 0.45 * aS, cy: 0.75 * dBN, x: aS, y: 0 },
    { t: 'L', x: wS, y: hS },
    { t: 'L', x: TL / 2, y: hS },
    { t: 'L', x: TL / 2, y: cHalf },
    { t: 'L', x: wBack, y: yArm },
    { t: 'L', x: hemB, y: L },
    { t: 'L', x: 0, y: L },
    { t: 'Z' },
  ];

  const frontCmds = [
    { t: 'M', x: 0, y: 0 },
    { t: 'L', x: 0, y: dFN },
    { t: 'Q', cx: 0.45 * aSf, cy: 0.75 * dFN, x: aSf, y: 0 },
    { t: 'L', x: wS, y: hS },
    { t: 'L', x: TL / 2, y: hS },
    { t: 'L', x: TL / 2, y: yCF },
    { t: 'L', x: wFront, y: yArm },
    { t: 'L', x: hemF, y: L },
    { t: 'L', x: 0, y: L },
    { t: 'Z' },
  ];

  // ---- 立领（规格书 4.6）：下口长 = 领口弧长，上口起翘 q
  const collarLen = arcTotal;
  const collarCmds = [
    { t: 'M', x: 0, y: 0 },
    { t: 'L', x: collarLen, y: 0 },
    { t: 'L', x: collarLen, y: hC + q },
    { t: 'L', x: 0, y: hC },
    { t: 'Z' },
  ];

  const pieces = [
    {
      id: 'back',
      name: '后片（半片）',
      note: '后中为对折边，裁 1',
      cut: 1,
      mirror: true,
      cmds: backCmds,
      grain: { x: wBack * 0.5, y1: 6, y2: Math.min(40, L - 6) },
      dots: [
        { x: wBack, y: yArm, label: '腋点' },
        { x: 0, y: dBN, label: '后领深' },
      ],
      labels: [
        { x: TL / 2 - 1.2, y: cHalf + 2.4, text: `袖口 ${round(cHalf, 1)}`, anchor: 'end' },
        { x: wBack * 0.5, y: L + 2.8, text: `下摆 ${round(hemB, 1)}`, anchor: 'middle' },
        { x: aS * 0.5, y: dBN + 2.6, text: `领弧 ${round(arcTotal, 1)}`, anchor: 'middle' },
        { x: 1.2, y: L * 0.5, text: `后中长 ${round(L - dBN, 1)}`, anchor: 'start' },
      ],
    },
    {
      id: 'front',
      name: '前片（右半片）',
      note: '前中为对襟门襟线，裁 2',
      cut: 2,
      mirror: true,
      cmds: frontCmds,
      grain: { x: wFront * 0.5, y1: 6, y2: Math.min(40, L - 6) },
      dots: [
        { x: wFront, y: yArm, label: '腋点' },
        { x: 0, y: dFN, label: '前领深' },
      ],
      labels: [
        {
          x: TL / 2 - 1.2,
          y: (Number.isFinite(yCF) ? yCF : cHalf) + 2.4,
          text: `袖口 ${round(yCF, 1)}`,
          anchor: 'end',
        },
        { x: wFront * 0.5, y: L + 2.8, text: `下摆 ${round(hemF, 1)}`, anchor: 'middle' },
        { x: 1.4, y: L * 0.55, text: '门襟（对襟）', anchor: 'start' },
      ],
    },
    {
      id: 'collar',
      name: '立领（对折裁 2）',
      note: `领高 ${hC}，起翘 ${q}`,
      cut: 2,
      mirror: false,
      cmds: collarCmds,
      grain: { x: collarLen * 0.5, y1: hC * 0.25, y2: hC + q - 0.4 },
      dots: [],
      labels: [
        { x: collarLen / 2, y: -1.6, text: `领长 ${round(collarLen, 1)}`, anchor: 'middle' },
        { x: collarLen / 2, y: hC + q + 2.4, text: '下口为领口弧长', anchor: 'middle' },
      ],
    },
  ];

  // ---- 校验（规格书第 6 章）
  const checks = [];
  const push = (key, label, expect, actual, tol, severity = 'error') => {
    checks.push({
      key,
      label,
      expect: round(expect, 2),
      actual: round(actual, 2),
      tol,
      severity,
      pass: Number.isFinite(actual) && Math.abs(actual - expect) <= tol,
    });
  };
  const assert = (key, label, ok, detail, severity = 'error') => {
    checks.push({ key, label, expect: detail, actual: ok ? '满足' : '不满足', tol: 0, severity, pass: ok });
  };

  push('CA1', '领口弧长闭合', N_t, arcTotal, 0.3);
  push('CA2', '衣身围度闭合', B + eB, 2 * (wBack + wFront), 0.2);
  push('CA3', '前后侧缝等长', sideBack, sideFront, 0.1);
  push('CA4', '前后袖下缝等长', LsB, LsF, 0.1);
  push('CA5', '前肩吃势 0.2', (wS - aSf) - (wS - aS), 0.2, 0.1);
  assert('CA6', '袖口几何成立', yArm > cHalf + 2, `yArm ${round(yArm, 1)} > ${round(cHalf + 2, 1)}`);
  assert('CA7', '通袖长不小于肩宽', TL / 2 >= wS, `TL/2 ${round(TL / 2, 1)} ≥ wS ${round(wS, 1)}`);
  const maxHalf = Math.max(wBack, hemB);
  assert(
    'CA8',
    '布幅可行',
    maxHalf + 2 * sA <= FABRIC_WIDTH / 2,
    `最宽半片 ${round(maxHalf + 2 * sA, 1)} ≤ ${FABRIC_WIDTH / 2}`
  );
  assert('CA9', '腋点高于下摆', yArm < L, `yArm ${round(yArm, 1)} < L ${L}`);

  const rangeFails = Object.entries(EASE_RANGE).filter(([key, [min, max]]) => {
    const v = ease[key];
    return v !== undefined && (v < min || v > max);
  });
  assert('CA10', '放量在允许范围', rangeFails.length === 0, rangeFails.map(([k]) => k).join(',') || '全部合规');
  assert('CA12', '肩宽放量不超上限', Math.abs(eS) <= 3, `eS ${eS}`);
  push('CA13', '前后袖口差 ≤ 1.5', cHalf, Number.isFinite(yCF) ? yCF : 0, 1.5);
  push('CA14', '下摆围度闭合', B + eB + 4 * eH, 2 * (hemB + hemF), 0.2);
  assert(
    'CA15',
    '单侧撇摆在范围',
    eH >= EH_RANGE[0] && eH <= EH_RANGE[1],
    `eH ${eH} ∈ ${EH_RANGE[0]}~${EH_RANGE[1]}`
  );

  const hasError = checks.some((c) => c.severity === 'error' && !c.pass);

  return {
    ok: !hasError,
    derived: {
      N_t,
      S_t,
      CF_t,
      wB,
      wBack,
      wFront,
      hemB,
      hemF,
      yArm,
      wS,
      cHalf,
      aS,
      dBN,
      dFN,
      aSf,
      arcTotal,
      arcBack,
      arcFront,
      collarScale: s,
      lengthShoulder: L,
      lengthBack: L - dBN,
      lengthFront: L - dFN,
      LsB,
      LsF,
      yCF,
      shoulderSeamBack: wS - aS,
      shoulderSeamFront: wS - aSf,
      sideSeamBack: sideBack,
      sideSeamFront: sideFront,
      chestWidth: 2 * (wBack + wFront),
      hemWidth: 2 * (hemB + hemF),
    },
    pieces,
    checks,
  };
}
