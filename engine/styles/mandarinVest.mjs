import { quadLength, round } from '../core/bezier.mjs';
import { FABRIC_WIDTH, EASE_RANGE } from '../core/data.mjs';
import { solveCollar } from './mandarinJacket.mjs';

/**
 * 中式马甲款式参数默认值。款式私有数据，不进 core。
 * 衣长/领围/胸围/半肩宽已移入量体表（BL / N / B / HS）。
 */
export const MANDARIN_VEST_DEFAULTS = {
  k: 3, // 袖窿深定数
  hS: 0, // 落肩量
  sA: 1.0, // 缝份
  d: 0, // 后片加放
  eH: 2.5, // 单侧撇摆（下摆每侧外撇量，下摆围度 +4eH）
};

const EH_RANGE = [0, 10]; // 单侧撇摆允许范围

/**
 * 中式马甲（无袖）。前后片半片 + 袖笼弧，对襟前中开襟。
 * 输入 measure（尺寸表，衣长/领围/胸围/半肩宽在此）、ease（放量表）、style（款式参数）。
 */
export function draftMandarinVest({ measure, ease, style }) {
  const { B, N, BL: L, HS } = measure;
  const { eB, eN } = ease;
  const { k, hS, sA, d, eH } = style;

  const N_t = N + eN;
  const wB = (B + eB) / 4;
  const wBack = wB + d;
  const wFront = wB - d;
  // eH 为单侧撇摆量：四个半片各外撇 eH，下摆围度共增 4×eH
  const hemB = wB + eH + d;
  const hemF = wB + eH - d;
  const yArm = wB + k; // (B + eB) / 4 + k
  const wS = HS; // 半肩宽

  // ---- 领口反解（沿用平裁对襟衫的整体等比缩放模型）
  const { s, aS, dBN, dFN, aSf, arcBack, arcFront, arcTotal } = solveCollar(N_t);

  // ---- 袖笼弧：肩端点沿曲线落到腋点
  const armBack = {
    p0: { x: wS, y: hS },
    c: { x: wS, y: yArm },
    p1: { x: wBack, y: yArm },
  };
  const armFront = {
    p0: { x: wS, y: hS },
    c: { x: wS, y: yArm },
    p1: { x: wFront, y: yArm },
  };
  const armArcBack = quadLength(armBack.p0, armBack.c, armBack.p1);
  const armArcFront = quadLength(armFront.p0, armFront.c, armFront.p1);

  const shoulderSeamBack = Math.hypot(wS - aS, hS);
  const shoulderSeamFront = Math.hypot(wS - aSf, hS);
  const sideBack = Math.hypot(hemB - wBack, L - yArm);
  const sideFront = Math.hypot(hemF - wFront, L - yArm);

  // ---- 裁片轮廓（本地坐标，半片）
  const backCmds = [
    { t: 'M', x: 0, y: 0 },
    { t: 'L', x: 0, y: dBN },
    { t: 'Q', cx: 0.45 * aS, cy: 0.75 * dBN, x: aS, y: 0 },
    { t: 'L', x: wS, y: hS },
    { t: 'Q', cx: wS, cy: yArm, x: wBack, y: yArm },
    { t: 'L', x: hemB, y: L },
    { t: 'L', x: 0, y: L },
    { t: 'Z' },
  ];

  const frontCmds = [
    { t: 'M', x: 0, y: 0 },
    { t: 'L', x: 0, y: dFN },
    { t: 'Q', cx: 0.45 * aSf, cy: 0.75 * dFN, x: aSf, y: 0 },
    { t: 'L', x: wS, y: hS },
    { t: 'Q', cx: wS, cy: yArm, x: wFront, y: yArm },
    { t: 'L', x: hemF, y: L },
    { t: 'L', x: 0, y: L },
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
        { x: wBack * 0.5, y: L + 2.8, text: `下摆 ${round(hemB, 1)}`, anchor: 'middle' },
        { x: aS * 0.5, y: dBN + 2.6, text: `领弧 ${round(arcTotal, 1)}`, anchor: 'middle' },
        { x: wS + 1.2, y: (hS + yArm) * 0.5, text: `袖笼 ${round(armArcBack, 1)}`, anchor: 'start' },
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
        { x: wFront * 0.5, y: L + 2.8, text: `下摆 ${round(hemF, 1)}`, anchor: 'middle' },
        { x: wS + 1.2, y: (hS + yArm) * 0.5, text: `袖笼 ${round(armArcFront, 1)}`, anchor: 'start' },
        { x: 1.4, y: L * 0.55, text: '门襟（对襟）', anchor: 'start' },
      ],
    },
  ];

  // ---- 校验
  const checks = [];
  const push = (key, label, expect, actual, tol, severity = 'error') => {
    checks.push({
      key,
      name: label,
      label,
      expect: round(expect, 2),
      actual: round(actual, 2),
      tol,
      severity,
      pass: Number.isFinite(actual) && Math.abs(actual - expect) <= tol,
    });
  };
  const assertOk = (key, label, ok, detail, severity = 'error') => {
    checks.push({ key, name: label, label, expect: detail, actual: ok ? '满足' : '不满足', tol: 0, severity, pass: ok });
  };

  push('CV1', '领口弧长闭合', N_t, arcTotal, 0.3);
  push('CV2', '衣身围度闭合', B + eB, 2 * (wBack + wFront), 0.2);
  push('CV3', '前后侧缝等长', sideBack, sideFront, 0.1);
  push('CV4', '前肩吃势 0.2', (wS - aSf) - (wS - aS), 0.2, 0.1);
  assertOk(
    'CV5',
    '袖笼宽为正',
    wBack > wS && wFront > wS,
    `后 ${round(wBack - wS, 1)} / 前 ${round(wFront - wS, 1)} > 0`
  );
  assertOk('CV6', '腋点高于下摆', yArm < L, `yArm ${round(yArm, 1)} < L ${L}`);
  const maxHalf = Math.max(wBack, hemB);
  assertOk(
    'CV7',
    '布幅可行',
    maxHalf + 2 * sA <= FABRIC_WIDTH / 2,
    `最宽半片 ${round(maxHalf + 2 * sA, 1)} ≤ ${FABRIC_WIDTH / 2}`
  );
  const rangeFails = Object.entries(EASE_RANGE).filter(([key, [min, max]]) => {
    const v = ease[key];
    return v !== undefined && (v < min || v > max);
  });
  assertOk('CV8', '放量在允许范围', rangeFails.length === 0, rangeFails.map(([k]) => k).join(',') || '全部合规');
  push('CV9', '下摆围度闭合', B + eB + 4 * eH, 2 * (hemB + hemF), 0.2);
  assertOk(
    'CV10',
    '单侧撇摆在范围',
    eH >= EH_RANGE[0] && eH <= EH_RANGE[1],
    `eH ${eH} ∈ ${EH_RANGE[0]}~${EH_RANGE[1]}`
  );
  assertOk(
    'CV11',
    '半肩宽小于衣身半宽',
    wS < Math.min(wBack, wFront),
    `半肩宽 ${wS} < 衣身半宽 ${round(Math.min(wBack, wFront), 1)}`
  );
  assertOk(
    'CV12',
    '肩缝长度为正',
    wS > aSf && wS > aS,
    `半肩宽 ${wS} > 横开领 ${round(aS, 1)}`
  );

  const hasError = checks.some((c) => c.severity === 'error' && !c.pass);

  return {
    style: 'mandarinVest',
    ok: !hasError,
    derived: {
      N_t,
      wB,
      wBack,
      wFront,
      hemB,
      hemF,
      yArm,
      wS,
      aS,
      dBN,
      dFN,
      aSf,
      arcTotal,
      arcBack,
      arcFront,
      collarScale: s,
      armArcBack,
      armArcFront,
      lengthShoulder: L,
      lengthBack: L - dBN,
      lengthFront: L - dFN,
      shoulderSeamBack,
      shoulderSeamFront,
      sideSeamBack: sideBack,
      sideSeamFront: sideFront,
      chestWidth: 2 * (wBack + wFront),
      hemWidth: 2 * (hemB + hemF),
    },
    pieces,
    checks,
  };
}
