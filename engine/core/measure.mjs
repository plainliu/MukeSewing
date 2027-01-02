import { SIZE_TABLE, RECOMMEND_COEF, LENGTH_TIERS, LENGTH_TIER_DEFAULT } from './data.mjs';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * 推荐值推算（规格书 2.5）。只推人体尺寸，不推放量与款式参数。
 * 入口：性别 / 身高 / 体重 / 分码；衣长按档位系数推。
 *
 * 围度沿用码表（半肩宽取码表 S0 的一半）；衣长/胸高/腰高/半肩袖长等为按身高的经验比例，
 * 属脚手架数值，标记为推荐值，待实物校核（见规格书 2.5、2.1 的分层约定）。
 */
export function recommend(body, tier) {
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
  const tierKey = tier ?? LENGTH_TIER_DEFAULT[sex] ?? '中长';
  const ratio = LENGTH_TIERS[tierKey];
  if (ratio === undefined) throw new Error(`未知衣长档位：${tierKey}（可选 ${Object.keys(LENGTH_TIERS).join(' / ')}）`);

  const B = anchor.B0 * fB;
  return {
    B,
    W: anchor.W0 * fW,
    N: anchor.N0 * sH,
    S: (anchor.S0 * sH) / 2, // 半肩宽（码表给的是总肩宽，折半）
    // 以下为按身高/胸围的经验初值（脚手架，不是版型依据）
    BL: height * ratio, // 衣长（肩线下量）
    BH: height * 0.155, // 胸高
    WH: height * 0.26, // 腰高
    AbH: height * 0.3, // 腹高
    HH: height * 0.34, // 臀高
    CH: 4.5, // 领高
    A: B * 0.98, // 腹围
    H: B * 1.02, // 臀围
    SL: height * 0.475, // 半肩袖长（后中到袖口，两侧合计即通袖长）
    AH: B * 0.45 + 2, // 袖窿围
    UA: B * 0.3 + 2, // 袖肥
    meta: {
      anchor,
      bmi,
      sH,
      fB,
      fW,
      tier: tierKey,
      // 置信度：偏离基准 BMI 越远越不可信（规格书 2.5）
      confidence: clamp(1 - Math.abs(bmi - BMI0) / 10, 0.3, 0.9),
    },
  };
}
