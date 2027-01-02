/**
 * 2D 人台预览：根据量体数据实时生成正/侧面人台剪影（SVG）。
 * 纯函数，不依赖 DOM；网页端改动身高 / 胸围 / 腰围 / 腹围 / 肩宽 / 领围等数值时
 * 直接重新调用即可看到人台形态变化。
 *
 * 说明：这是打版用的示意人台，按常见人体比例近似，不是医学级人体模型。
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const positive = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const f = (v) => Math.round(v * 10) / 10;

/**
 * 闭合 Catmull-Rom 曲线转三次贝塞尔路径。
 * tension 越小轮廓越挺直；点可带第三项权重（0~1），用于压住肩部等转角，避免切线过冲出现翘肩。
 */
function smoothClosed(points, tension = 1) {
  const count = points.length;
  const k = tension / 6;
  const wt = (p) => (p[2] === undefined ? 1 : p[2]);
  let d = `M ${f(points[0][0])} ${f(points[0][1])}`;
  for (let i = 0; i < count; i++) {
    const p0 = points[(i - 1 + count) % count];
    const p1 = points[i];
    const p2 = points[(i + 1) % count];
    const p3 = points[(i + 2) % count];
    const c1x = p1[0] + (p2[0] - p0[0]) * k * wt(p1);
    const c1y = p1[1] + (p2[1] - p0[1]) * k * wt(p1);
    const c2x = p2[0] - (p3[0] - p1[0]) * k * wt(p2);
    const c2y = p2[1] - (p3[1] - p1[1]) * k * wt(p2);
    d += ` C ${f(c1x)} ${f(c1y)}, ${f(c2x)} ${f(c2y)}, ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + ' Z';
}

/**
 * 生成人台 SVG。
 * @param {object} meta 身体基础信息（height / sex 等）
 * @param {object} measurements 量体表，key -> 数值（B / W / A / S / N / BH / WH ...）
 */
export function mannequinSvg({ meta = {}, measurements = {} } = {}) {
  const m = (key, fallback) => positive(measurements[key], fallback);
  const male = meta.sex === 'male';
  const height = clamp(positive(meta.height, 160), 120, 220);
  const B = m('B', 84);
  const W = m('W', 68);
  const A = m('A', B * 0.96);
  const S = m('S', 19); // 半肩宽
  const N = m('N', 36);
  const BH = clamp(m('BH', height * 0.155), height * 0.08, height * 0.25);
  const WH = clamp(m('WH', height * 0.26), BH + height * 0.05, height * 0.36);

  /** 每厘米对应像素；按真实身高比例缩放，个子越高人台越高 */
  const PX = 3.6;
  const baseY = 342;
  // 女性腰线到臀线略长，臀围体量更饱满；男性躯干相对挺直
  const waistToHip = Math.max(12, height * (male ? 0.102 : 0.112));
  const yHip = baseY;
  const yHipFull = yHip - 2;
  const yWaist = yHip - waistToHip * PX;
  const yBust = yWaist - Math.max(8, WH - BH) * PX;
  const yShoulder = yBust - BH * PX;
  const yNeckTop = yShoulder - height * 0.055 * PX;
  const yBottom = yHip + 8;

  /**
   * 男女形态差异系数：
   * - 男性：肩更宽更平、胸廓平直不隆起、腰线少收、臀窄，整体呈倒梯形；
   * - 女性：肩窄、胸围与腰围落差明显、臀部略宽，整体呈曲线轮廓。
   */
  const P = male
    ? {
        neckW: 0.155, shoulder: 1.04, bustW: 0.195, waistW: 0.194, hipW: 0.185,
        neckD: 0.15, shoulderD: 0.105, bustD: 0.105, waistD: 0.105, hipD: 0.103,
        slopeDeg: 16, tension: 0.68,
        sideShBack: 0.95, sideShFront: 0.8,
        sideUpperBack: 0.97, sideBustBack: 0.97, sideMidBack: 0.94,
        sideWaistBack: 0.92,
        sideMidHipBack: 0.96, sideHipBack: 0.95, sideBotBack: 0.9,
        sideBotFront: 0.82, sideHipFront: 0.88,
        sideMidHipFront: 0.9, sideWaistFront: 0.9,
        sideUnderBustFront: 0.9, sideBustFront: 0.88, sideUpperFront: 0.86,
        bottomRatio: 0.94,
      }
    : {
        neckW: 0.145, shoulder: 1, bustW: 0.205, waistW: 0.192, hipW: 0.205,
        neckD: 0.14, shoulderD: 0.09, bustD: 0.115, waistD: 0.102, hipD: 0.108,
        slopeDeg: 20, tension: 1,
        sideShBack: 0.9, sideShFront: 0.65,
        sideUpperBack: 0.9, sideBustBack: 0.84, sideMidBack: 0.92,
        sideWaistBack: 0.9,
        sideMidHipBack: 1.0, sideHipBack: 1.04, sideBotBack: 0.95,
        sideBotFront: 0.86, sideHipFront: 0.94,
        sideMidHipFront: 0.95, sideWaistFront: 0.9,
        sideUnderBustFront: 1.02, sideBustFront: 1.08, sideUpperFront: 0.9,
        bottomRatio: 0.91,
      };

  // 正面半宽（cm → px）。宽度随围度、肩宽、领围变化
  const neckW = clamp(N * P.neckW * PX, 12, 34);
  const shoulderW = clamp(S * P.shoulder * PX, 34, 92);
  const bustW = clamp(B * P.bustW * PX, 30, 92);
  const waistW = clamp(W * P.waistW * PX, 22, 84);
  // 量体表只有腹围没有臀围：按性别用腹围/腰围估算臀部体量（女性臀部略宽于胸围，男性臀窄于胸围）
  const hipBasis = male ? Math.max(A, W * 1.08) : Math.max(A * 1.1, W * 1.28);
  const hipW = clamp(hipBasis * P.hipW * PX, 28, 94);

  // 侧面半深（前后厚度）
  const neckD = clamp(N * P.neckD * PX, 12, 32);
  const shoulderD = clamp(B * P.shoulderD * PX, 22, 52);
  const bustD = clamp(B * P.bustD * PX, 24, 60);
  const waistD = clamp(W * P.waistD * PX, 18, 50);
  const hipD = clamp(hipBasis * P.hipD * PX, 22, 62);

  const cx = 106;
  const cx2 = 284;

  // 肩斜：从颈根到肩峰自然向下倾斜（男性约 16°、女性约 20°），并限制在胸线之上
  const shoulderDx = Math.max(10, shoulderW - neckW * 1.05);
  const shoulderSlope = shoulderDx * Math.tan((P.slopeDeg * Math.PI) / 180);
  const yShoulderTip = clamp(yShoulder + shoulderSlope, yShoulder + 6, yBust - 10);

  // 胸、腰、臀之间的过渡高度：增加中间点让曲线更圆润，接近真实人体
  const yUpperChest = yShoulderTip + (yBust - yShoulderTip) * 0.58;
  const yUnderBust = yBust + (yWaist - yBust) * 0.42;
  const yMidBack = yBust + (yWaist - yBust) * 0.55;
  const yMidHip = yWaist + (yHipFull - yWaist) * 0.55;

  const chestT = male ? 0.72 : 1;
  const chestUpperT = male ? 0.6 : 0.8;
  const midT = male ? 0.65 : 0.9;
  const waistT = male ? 0.8 : 0.95;

  const lerp = (a, b, t) => a + (b - a) * t;

  const frontPts = [
    [cx - neckW, yNeckTop + 2, 0.5],
    [cx - neckW * 1.05, yShoulder, 0.22],
    [cx - shoulderW, yShoulderTip, 0.22],
    [cx - lerp(shoulderW, bustW, 0.62), yUpperChest, chestUpperT],
    [cx - bustW, yBust, chestT],
    [cx - lerp(bustW, waistW, 0.34), yUnderBust, midT],
    [cx - waistW, yWaist, waistT],
    [cx - lerp(waistW, hipW, 0.58), yMidHip, midT],
    [cx - hipW, yHipFull, 1],
    [cx - hipW * P.bottomRatio, yBottom, 0.6],
    [cx, yBottom + (male ? 3 : 4), 0.5],
    [cx + hipW * P.bottomRatio, yBottom, 0.6],
    [cx + hipW, yHipFull, 1],
    [cx + lerp(waistW, hipW, 0.58), yMidHip, midT],
    [cx + waistW, yWaist, waistT],
    [cx + lerp(bustW, waistW, 0.34), yUnderBust, midT],
    [cx + bustW, yBust, chestT],
    [cx + lerp(shoulderW, bustW, 0.62), yUpperChest, chestUpperT],
    [cx + shoulderW, yShoulderTip, 0.22],
    [cx + neckW * 1.05, yShoulder, 0.22],
    [cx + neckW, yNeckTop + 2, 0.5],
    [cx, yNeckTop - 5, 0.5],
  ];

  const sidePts = [
    [cx2 - neckD, yNeckTop + 2, 0.5],
    [cx2 - shoulderD * P.sideShBack, yShoulderTip, 0.25],
    [cx2 - bustD * P.sideUpperBack, yUpperChest, 0.8],
    [cx2 - bustD * P.sideBustBack, yBust, 0.95],
    [cx2 - lerp(bustD, waistD, 0.55) * P.sideMidBack, yMidBack, 0.85],
    [cx2 - waistD * P.sideWaistBack, yWaist, 0.95],
    [cx2 - lerp(waistD, hipD, 0.55) * P.sideMidHipBack, yMidHip, 0.85],
    [cx2 - hipD * P.sideHipBack, yHipFull, 1],
    [cx2 - hipD * P.sideBotBack, yBottom, 0.6],
    [cx2 + hipD * P.sideBotFront, yBottom, 0.6],
    [cx2 + hipD * P.sideHipFront, yHipFull, 1],
    [cx2 + lerp(waistD, hipD, 0.55) * P.sideMidHipFront, yMidHip, 0.85],
    [cx2 + waistD * P.sideWaistFront, yWaist, 0.95],
    [cx2 + lerp(bustD, waistD, 0.4) * P.sideUnderBustFront, yUnderBust, 0.85],
    [cx2 + bustD * P.sideBustFront, yBust, 0.95],
    [cx2 + bustD * P.sideUpperFront, yUpperChest, 0.85],
    [cx2 + shoulderD * P.sideShFront, yShoulderTip, 0.25],
    [cx2 + neckD, yNeckTop + 2, 0.5],
    [cx2, yNeckTop - 5, 0.5],
  ];

  const guideLine = (x1, x2, y) =>
    `<line x1="${f(x1)}" y1="${f(y)}" x2="${f(x2)}" y2="${f(y)}" stroke="#b8a28a" stroke-width="0.8" stroke-dasharray="3 4" opacity="0.75" />`;

  const guides = [
    guideLine(cx - bustW - 10, cx + bustW + 10, yBust),
    guideLine(cx - waistW - 10, cx + waistW + 10, yWaist),
    guideLine(cx - hipW - 10, cx + hipW + 10, yHipFull),
    guideLine(cx2 - bustD - 14, cx2 + bustD + 14, yBust),
    guideLine(cx2 - waistD - 14, cx2 + waistD + 14, yWaist),
    guideLine(cx2 - hipD - 14, cx2 + hipD + 14, yHipFull),
  ].join('');

  const stand = (x) => `
    <line x1="${x}" y1="${f(yBottom + 2)}" x2="${x}" y2="384" stroke="#b9a48e" stroke-width="2.4" />
    <ellipse cx="${x}" cy="386" rx="26" ry="5" fill="#d8c9b8" stroke="#c2b09c" stroke-width="0.8" />`;

  return `<svg viewBox="0 0 380 420" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="人台预览">
  <defs>
    <linearGradient id="mqFront" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#f1e7da" />
      <stop offset="0.55" stop-color="#e4d4c1" />
      <stop offset="1" stop-color="#cfbba5" />
    </linearGradient>
    <linearGradient id="mqSide" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#d9c7b3" />
      <stop offset="0.55" stop-color="#e8dac9" />
      <stop offset="1" stop-color="#d2bea8" />
    </linearGradient>
  </defs>
  <line x1="20" y1="396" x2="360" y2="396" stroke="#e2dbd0" stroke-width="1" />
  ${stand(cx)}
  ${stand(cx2)}
  <path d="${smoothClosed(frontPts, P.tension)}" fill="url(#mqFront)" stroke="#b59d86" stroke-width="1.2" />
  <path d="${smoothClosed(sidePts, P.tension)}" fill="url(#mqSide)" stroke="#b59d86" stroke-width="1.2" />
  <line x1="${cx}" y1="${f(yShoulder + 2)}" x2="${cx}" y2="${f(yBottom + 2)}" stroke="#b59d86" stroke-width="0.7" stroke-dasharray="4 4" opacity="0.65" />
  <line x1="${cx2}" y1="${f(yShoulder + 2)}" x2="${cx2}" y2="${f(yBottom + 2)}" stroke="#b59d86" stroke-width="0.7" stroke-dasharray="4 4" opacity="0.65" />
  ${guides}
  <ellipse cx="${cx}" cy="${f(yNeckTop + 1)}" rx="${f(neckW * 0.92)}" ry="${male ? 3.2 : 4}" fill="#efe4d6" stroke="#b59d86" stroke-width="1" />
  <ellipse cx="${cx2}" cy="${f(yNeckTop + 1)}" rx="${f(neckD * 0.9)}" ry="${male ? 3.2 : 4}" fill="#efe4d6" stroke="#b59d86" stroke-width="1" />
  <text x="${cx}" y="412" text-anchor="middle" font-size="10" fill="#9a9188">正面 · ${male ? '男' : '女'} · 身高 ${f(height)}cm</text>
  <text x="${cx2}" y="412" text-anchor="middle" font-size="10" fill="#9a9188">侧面</text>
</svg>`;
}
