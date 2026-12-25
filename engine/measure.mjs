import { SIZE_TABLE, RECOMMEND_COEF } from './data.mjs';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * 推荐值推算（规格书 2.5）。只推人体尺寸，不推放量与款式参数。
 * 入口：性别 / 身高 / 体重 / 分码。
 */
export function recommend(body) {
  const { sex, height, weight, size } = body;
  const table = SIZE_TABLE[sex];
  if (!table) throw new Error(`未知性别：${sex}（可选 female / male）`);
  const anchor = table[size];
  if (!anchor) throw new Error(`未知分码：${size}（可选 S / M / L）`);

  const { aB, aW, BMI0 } = RECOMMEND_COEF;
  const bmi = weight / (height / 100) ** 2;
  const sH = height / anchor.H0;
  const fB = 1 + aB * (bmi - BMI0);
  const fW = 1 + aW * (bmi - BMI0);

  return {
    B: anchor.B0 * fB,
    W: anchor.W0 * fW,
    N: anchor.N0 * sH,
    S: anchor.S0 * sH,
    meta: {
      anchor,
      bmi,
      sH,
      fB,
      fW,
      // 置信度：偏离基准 BMI 越远越不可信（规格书 2.5）
      confidence: clamp(1 - Math.abs(bmi - BMI0) / 10, 0.3, 0.9),
    },
  };
}
