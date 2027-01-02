import { quadLength, round } from '../core/bezier.mjs';
import { FABRIC_WIDTH, EASE_RANGE } from '../core/data.mjs';

/**
 * 平裁对襟衫款式参数默认值（规格书 2.2）。款式私有数据，不进 core。
 * 衣长、半肩袖长、领高已移入量体表（BL / SL / CH），这里只剩真正属于款式的参数。
 */
export const MANDARIN_JACKET_DEFAULTS = {
  CF: 30, // 袖口围
  q: 0.8, // 立领起翘
  hS: 0, // 落肩量
  sA: 1.0, // 缝份
  eH: 2.5, // 单侧撇摆（下摆每侧外撇量，下摆围度 +4eH）
  wIn: 3, // 单侧收腰（女装侧缝在腰高处内收量，男装恒为 0）
  dBN: 2, // 后领深（可调；女性 1.1~1.5、男性 1.8~2.3、老年 2~2.5）
};

const NECK_FLAT = 1; // 圆领：前领口在前中留 1cm 平段（垂直前中），左右拼合才圆顺
const SLEEVE_BOT_OUT = 3; // 袖底点横向＝wB + 3（规格书 4.4）

const EH_RANGE = [0, 10]; // 单侧撇摆允许范围

const SOLVE_MIN = 0.4;
const SOLVE_MAX = 3.2;

/**
 * 领口定形（规格书 4.3）：直接按公式给前领深、领宽，后领深取款式参数，不再反解。
 * 前领深 = 成品领围 / 4 − 1；领宽 = 成品领围 / 6 − 0.5；后领深默认 2（可调）。
 * 领口弧长按 2 × (后领弧 + 前领弧) 计，立领底边即取该值。
 */
export function collarPoints(N_t, dBN) {
  const aS = N_t / 6 - 0.5; // 领宽（横开领）
  const dFN = N_t / 4 - 1; // 前领深
  const aSf = aS - 0.2; // 前横开领略收 0.2
  // 圆领：两处领口在前中/后中的切线都水平，前领口另加 NECK_FLAT 平段
  const backArc = quadLength(
    { x: 0, y: dBN },
    { x: 0.45 * aS, y: dBN },
    { x: aS, y: 0 }
  );
  const frontArc =
    NECK_FLAT +
    quadLength(
      { x: NECK_FLAT, y: dFN },
      { x: NECK_FLAT + 0.6 * (aSf - NECK_FLAT), y: dFN },
      { x: aSf, y: 0 }
    );
  return { aS, dBN, dFN, aSf, arcBack: backArc, arcFront: frontArc, arcTotal: 2 * (backArc + frontArc) };
}

/**
 * 领口反解（规格书 4.3，马甲沿用）：领型整体等比缩放，使 后领窝 + 2×前领窝 = 领围目标值。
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
 * 腋下弧（规格书 4.4）：连接「袖底点」与「wB 点」两处，两端分别与袖底缝、侧缝相切。
 * 求两条直线延长线的交点 I，三次贝塞尔的两个控制点落在 I 方向、长度为到 I 的一半，
 * 于是弧在两端的切线正好是袖底缝与侧缝这两条直线。
 * 两线平行（无交点）时返回 null，由校验报错。
 */
function underarmArc({ cuff, bot, side, hem }) {
  const d1 = { x: bot.x - cuff.x, y: bot.y - cuff.y }; // 袖底缝方向：袖口下沿 → 袖底点
  const d2 = { x: hem.x - side.x, y: hem.y - side.y }; // 侧缝方向：wB 点 → 下摆
  const den = d1.x * d2.y - d1.y * d2.x;
  if (!Number.isFinite(den) || Math.abs(den) < 1e-9) return null;
  const w = { x: side.x - bot.x, y: side.y - bot.y };
  const t = (w.x * d2.y - w.y * d2.x) / den;
  const I = { x: bot.x + t * d1.x, y: bot.y + t * d1.y };
  const k = 0.5;
  return {
    I,
    c1: { x: bot.x + (I.x - bot.x) * k, y: bot.y + (I.y - bot.y) * k },
    c2: { x: side.x + (I.x - side.x) * k, y: side.y + (I.y - side.y) * k },
  };
}

/**
 * 平裁对襟衫。实现规格书第 4 章与第 6 章。
 * 输入 measure（尺寸表，衣长/半肩袖长/领高在此）、ease（放量表）、style（款式参数）。
 */
export function draftMandarinJacket({ measure, ease, style, sex }) {
  const { B, N, S, BL: L, SL, CH: hC, BH, AH, WH } = measure;
  const TL = 2 * SL; // 通袖长（两袖口之间）= 2 × 半肩袖长
  const { eB, eN, eS } = ease;
  const { CF, q, hS, sA, eH } = style;

  const N_t = N + eN;
  const S_t = S + eS; // 半肩宽目标（eS 为单侧放量）
  const CF_t = CF; // 袖口围即成品值，再放量由款式参数 CF 直接给
  const wB = (B + eB) / 4;
  // eH 为单侧撇摆量：四个半片各外撇 eH，下摆围度共增 4×eH
  const hemB = wB + eH;
  const hemF = wB + eH;
  // 底摆起翘：侧缝下端比前/后中抬高，起翘量 = 单侧下摆宽 / 10（规格书 4.2）
  const hemRise = hemB / 10;
  const yHemB = L - hemRise;
  // 腋下由两点定形（不再用单点腋点）：wB 点＝胸高、袖底点＝袖窿围/2（不放量）
  const yChest = BH; // wB 点纵向（自肩线往下量）
  const yBot = AH / 2; // 袖底点纵向
  const xBot = wB + SLEEVE_BOT_OUT; // 袖底点横向
  // 侧缝：男装为直线；女装在腰围高度向内收 wIn（裁剪数据表可调），成自然弧线
  const waistIn = sex === 'female' ? (style.wIn ?? 3) : 0;
  const xLineAtWaist = wB + ((hemB - wB) * (WH - yChest)) / (yHemB - yChest); // 直线侧缝在腰高处的 x
  const xWaist = xLineAtWaist - waistIn;
  const wS = S_t;
  const cHalf = CF_t / 2;

  // ---- 领口定形（规格书 4.3）
  const { aS, dBN, dFN, aSf, arcBack, arcFront, arcTotal } = collarPoints(N_t, style.dBN ?? 2);

  // ---- 腋下弧（规格书 4.4）：wB 点 ↔ 袖底点，两端与侧缝、袖底缝相切
  const underarm = underarmArc({
    cuff: { x: TL / 2, y: cHalf },
    bot: { x: xBot, y: yBot },
    side: { x: wB, y: yChest },
    hem: { x: hemB, y: L },
  });
  const sideLen = waistIn
    ? quadLength(
        { x: wB, y: yChest },
        { x: xWaist, y: yChest + 0.35 * (WH - yChest) },
        { x: xWaist, y: WH }
      ) +
      quadLength(
        { x: xWaist, y: WH },
        { x: xWaist, y: WH + 0.35 * (yHemB - WH) },
        { x: hemB, y: yHemB }
      )
    : Math.hypot(hemB - wB, yHemB - yChest); // 侧缝长（wB 点 → 下摆）
  const sleeveSeamLen = Math.hypot(TL / 2 - xBot, yBot - cHalf); // 袖底缝长（袖口 → 袖底点）

  // 下摆边：近中缝平直（前 1/3 贴 y=L），随后缓缓起翘，末端与侧缝垂直
  const hemCurve = (() => {
    const end = { x: hemB, y: yHemB };
    const c1 = { x: (1 / 3) * hemB, y: L }; // 起点切向水平，故前 1/3 平直
    const sx = hemB - wB;
    const sy = yHemB - yChest; // 侧缝方向
    const len = Math.hypot(sx, sy) || 1;
    const nx = sy / len;
    const ny = -sx / len; // 与侧缝垂直的切向
    const k = 0.3 * Math.hypot(hemB, hemRise);
    return { c1, c2: { x: end.x - k * nx, y: end.y - k * ny }, end };
  })();

  // ---- 裁片轮廓（本地坐标，半片；规格书 4.4 / 4.5）
  const backCmds = [
    { t: 'M', x: 0, y: 0 },
    { t: 'L', x: 0, y: dBN },
    { t: 'Q', cx: 0.45 * aS, cy: dBN, x: aS, y: 0 },
    { t: 'L', x: wS, y: hS },
    { t: 'L', x: TL / 2, y: hS },
    { t: 'L', x: TL / 2, y: cHalf },
    { t: 'L', x: xBot, y: yBot },
    ...(underarm
      ? [{ t: 'C', c1x: underarm.c1.x, c1y: underarm.c1.y, c2x: underarm.c2.x, c2y: underarm.c2.y, x: wB, y: yChest }]
      : [{ t: 'L', x: wB, y: yChest }]),
    ...(waistIn
      ? [
          { t: 'Q', cx: xWaist, cy: yChest + 0.35 * (WH - yChest), x: xWaist, y: WH },
          { t: 'Q', cx: xWaist, cy: WH + 0.35 * (yHemB - WH), x: hemB, y: yHemB },
        ]
      : [{ t: 'L', x: hemB, y: yHemB }]),
    // 下摆弧：从侧缝点回到中缝，控制点按正向再反向写
    {
      t: 'C',
      c1x: hemCurve.c2.x,
      c1y: hemCurve.c2.y,
      c2x: hemCurve.c1.x,
      c2y: hemCurve.c1.y,
      x: 0,
      y: L,
    },
    { t: 'Z' },
  ];

  // 前领：与后片同一片上的第二条领口线（图上虚线），前片按它剪；圆领
  const frontNeckCmds = [
    { t: 'M', x: 0, y: 0 },
    { t: 'L', x: 0, y: dFN },
    { t: 'L', x: NECK_FLAT, y: dFN },
    { t: 'Q', cx: NECK_FLAT + 0.6 * (aSf - NECK_FLAT), cy: dFN, x: aSf, y: 0 },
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
      id: 'body',
      name: '衣身（前后片同版）',
      note: '后领口实线、前领口虚线；左侧为后中对折边，也是前中门襟线；裁 3（后 1 对折 + 前 2）',
      cut: 3,
      mirror: true,
      cmds: backCmds,
      extra: [frontNeckCmds],
      grain: { x: wB * 0.5, y1: 6, y2: Math.min(40, L - 6) },
      // 参考虚线：胸高、腰高两条横线，原下摆横线，女装收腰前的侧缝直线，
      // 以及半肩宽垂线（上平线 x=半肩宽 → 袖窿深）
      lines: [
        { x1: 0, y1: yChest, x2: wB, y2: yChest, type: 'foldline' },
        { x1: 0, y1: WH, x2: waistIn ? xWaist : xLineAtWaist, y2: WH, type: 'foldline' },
        { x1: 0, y1: L, x2: hemB, y2: L, type: 'foldline' },
        ...(waistIn ? [{ x1: wB, y1: yChest, x2: hemB, y2: yHemB, type: 'foldline' }] : []),
        { x1: wS, y1: 0, x2: wS, y2: yBot, type: 'foldline', endDot: true },
      ],
      dots: [
        { x: wB, y: yChest, label: 'wB 点（胸高）' },
        { x: xBot, y: yBot, label: '袖底点' },
        { x: 0, y: dBN, label: '后领深' },
        { x: 0, y: dFN, label: '前领深' },
      ],
      labels: [
        { x: TL / 2 - 1.2, y: cHalf + 2.4, text: `袖口 ${round(cHalf, 1)}`, anchor: 'end' },
        { x: wB * 0.5, y: L + 2.8, text: `下摆 ${round(hemB, 1)}`, anchor: 'middle' },
        { x: aS * 0.5, y: dBN + 2.6, text: `领口弧长 ${round(arcTotal, 1)}`, anchor: 'middle' },
        { x: 1.2, y: L * 0.5, text: `后中长 ${round(L - dBN, 1)}`, anchor: 'start' },
        { x: 1.4, y: L * 0.78, text: '门襟（对襟）', anchor: 'start' },
        { x: 1.2, y: yChest - 1.0, text: `胸高 ${round(yChest, 1)}`, anchor: 'start' },
        { x: 1.2, y: WH - 1.0, text: `腰高 ${round(WH, 1)}`, anchor: 'start' },
        { x: hemB - 0.6, y: yHemB - 1.2, text: `起翘 ${round(hemRise, 1)}`, anchor: 'end' },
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

  push('CA2', '衣身围度闭合', B + eB, 4 * wB, 0.2);
  push('CA5', '前肩吃势 0.2', (wS - aSf) - (wS - aS), 0.2, 0.1);
  assert(
    'CA6',
    '腋下弧可作（两直线不平行）',
    Boolean(underarm),
    underarm ? `交点 (${round(underarm.I.x, 1)}, ${round(underarm.I.y, 1)})` : '袖底缝与侧缝平行，无相切弧'
  );
  assert(
    'CA17',
    '袖底点高于袖口下沿',
    yBot > cHalf,
    `袖底点 ${round(yBot, 1)} > 袖口下沿 ${round(cHalf, 1)}`
  );
  assert('CA7', '半肩袖长不小于半肩宽', TL / 2 >= wS, `TL/2 ${round(TL / 2, 1)} ≥ wS ${round(wS, 1)}`);
  const maxHalf = Math.max(wB, hemB);
  assert(
    'CA8',
    '布幅可行',
    maxHalf + 2 * sA <= FABRIC_WIDTH / 2,
    `最宽半片 ${round(maxHalf + 2 * sA, 1)} ≤ ${FABRIC_WIDTH / 2}`
  );
  assert('CA9', 'wB 点（胸高）高于下摆', yChest < L, `胸高 ${round(yChest, 1)} < 衣长 ${L}`);

  const rangeFails = Object.entries(EASE_RANGE).filter(([key, [min, max]]) => {
    const v = ease[key];
    return v !== undefined && (v < min || v > max);
  });
  assert('CA10', '放量在允许范围', rangeFails.length === 0, rangeFails.map(([k]) => k).join(',') || '全部合规');
  assert('CA12', '半肩宽放量不超上限', Math.abs(eS) <= 3, `eS ${eS}`);
  push('CA14', '下摆围度闭合', B + eB + 4 * eH, 2 * (hemB + hemF), 0.2);
  assert(
    'CA15',
    '单侧撇摆在范围',
    eH >= EH_RANGE[0] && eH <= EH_RANGE[1],
    `eH ${eH} ∈ ${EH_RANGE[0]}~${EH_RANGE[1]}`
  );
  assert(
    'CA18',
    '收腰点在侧缝以内',
    xWaist > 0 && (!waistIn || xWaist < xLineAtWaist),
    `收腰点 x ${round(xWaist, 1)}，直线侧缝 ${round(xLineAtWaist, 1)}`
  );

  const hasError = checks.some((c) => c.severity === 'error' && !c.pass);

  return {
    ok: !hasError,
    derived: {
      N_t,
      S_t,
      CF_t,
      wB,
      hemB,
      hemF,
      yChest,
      yBot,
      xBot,
      wS,
      cHalf,
      aS,
      dBN,
      dFN,
      aSf,
      arcTotal,
      arcBack,
      arcFront,
      lengthShoulder: L,
      lengthBack: L - dBN,
      lengthFront: L - dFN,
      sideLen,
      hemRise,
      yHemB,
      waistIn,
      xWaist,
      sleeveSeamLen,
      underarmApex: underarm ? underarm.I : null,
      shoulderSeamBack: wS - aS,
      shoulderSeamFront: wS - aSf,
      chestWidth: 4 * wB,
      hemWidth: 2 * (hemB + hemF),
    },
    pieces,
    checks,
  };
}
