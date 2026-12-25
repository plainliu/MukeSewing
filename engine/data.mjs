/**
 * 版型引擎的静态数据：码表、放量预设、款式参数默认值。
 * 全部是数据而非代码，后续可由裁缝用真实纸样校核后替换。
 */

/** 码表锚点。H0 身高、B0 净胸围、W0 净腰围、N0 净领围、S0 总肩宽（cm） */
export const SIZE_TABLE = {
  female: {
    S: { H0: 158, B0: 84, W0: 68, N0: 33, S0: 38 },
    M: { H0: 162, B0: 88, W0: 72, N0: 34, S0: 39 },
    L: { H0: 166, B0: 92, W0: 76, N0: 35, S0: 40 },
  },
  male: {
    S: { H0: 168, B0: 88, W0: 74, N0: 36, S0: 43 },
    M: { H0: 172, B0: 92, W0: 78, N0: 37, S0: 44 },
    L: { H0: 176, B0: 96, W0: 82, N0: 38, S0: 45 },
  },
};

/** 推荐值模型系数（规格书 2.5，待校核） */
export const RECOMMEND_COEF = { aB: 0.018, aW: 0.020, BMI0: 21 };

/** 放量预设：只覆盖围度类，其余沿用 EASE_BASE（规格书 2.6 第一层） */
export const EASE_PRESETS = {
  贴体: { eB: 6, eC: 2 },
  合体: { eB: 12, eC: 3 },
  常规: { eB: 16, eC: 4 },
  宽松: { eB: 24, eC: 6 },
  斗篷: { eB: 36, eC: 8 },
};

/** 逐部位放量基线（规格书 2.6 第二层） */
export const EASE_BASE = { eB: 16, eN: 1, eS: 0, eC: 4, eW: 3, ov: 6, eH: 2.5 };

/** 放量允许范围，超出即 error。eH 为单侧撇摆量 */
export const EASE_RANGE = {
  eB: [-2, 40],
  eN: [0, 4],
  eS: [-1.5, 3],
  eC: [0, 8],
  eW: [0, 12],
  ov: [4, 12],
  eH: [0, 10],
};

/** 衣长系数分档：肩线下量 L = 身高 × 系数（规格书 2.2） */
export const LENGTH_TIERS = {
  短衫: 0.38,
  中长: 0.42,
  长衫: 0.48,
};

/** 分档默认值：女款默认短衫，男款默认中长 */
export const LENGTH_TIER_DEFAULT = {
  female: '短衫',
  male: '中长',
};

/** A 款（立领对襟上衣）款式参数默认值（规格书 2.2） */
export const COAT_A_DEFAULTS = {
  L: 68, // 衣长（肩线下量）；默认取 身高×LENGTH_RATIO，可用 --length / --back-length 覆盖
  TL: 150, // 通袖长（总）
  CF: 30, // 袖口围
  k: 3, // 袖窿深定数
  hC: 4.5, // 立领高
  q: 0.8, // 立领起翘
  hS: 0, // 落肩量
  sA: 1.0, // 缝份
  d: 0, // 后片加放（放量分配）；见报告中的 d 敏感性说明
};

/** 布幅（cm），用于布幅可行性校验 */
export const FABRIC_WIDTH = 144;

/** B 款（马面裙）款式参数默认值（规格书 2.2） */
export const SKIRT_B_DEFAULTS = {
  L: 82, // 裙长
  pw: 24, // 裙门宽（腰口处）
  n: 18, // 单侧褶区褶数
  r: 2, // 褶深比（褶深 ÷ 可见褶宽）
  hW: 6, // 腰头高（成品，裁片为 2×）
  sA: 1.0, // 缝份
};
