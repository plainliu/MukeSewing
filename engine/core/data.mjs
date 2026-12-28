/**
 * 版型引擎的静态数据：码表、量体项、放量建议、款式参数默认值。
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

/** 基础信息允许范围（建档与改基础信息共用同一口径） */
export const BODY_LIMITS = { height: [120, 220], weight: [30, 160] };

/**
 * 量体项登记表。kind：girth 围度 / length 长度 / width 宽度。
 * 各款式在 STYLES[*].measureItems 里选用自己的子集。
 */
export const MEASURE_ITEMS = {
  BL: { label: '衣长', kind: 'length' }, // 肩线下量
  BH: { label: '胸高', kind: 'length' },
  WH: { label: '腰高', kind: 'length' },
  N: { label: '领围', kind: 'girth' },
  CH: { label: '领高', kind: 'length' },
  B: { label: '胸围', kind: 'girth' },
  A: { label: '腹围', kind: 'girth' },
  S: { label: '肩宽', kind: 'width' },
  HS: { label: '半肩宽', kind: 'width' },
  SL: { label: '袖长（通袖长）', kind: 'length' },
  AH: { label: '袖笼围', kind: 'girth' },
  UA: { label: '袖肥', kind: 'girth' },
  W: { label: '腰围', kind: 'girth' },
};

/** 逐部位放量基线。只有给了建议的项才会被建议值覆盖（见 easeDefault） */
export const EASE_BASE = { eB: 16, eN: 1, eA: 0, eAH: 0, eUA: 0, eS: 0, eC: 4, eW: 3, ov: 6 };

/** 放量项名称（界面、命令行、纸样图数据表共用） */
export const EASE_LABELS = {
  eB: '胸围放量',
  eN: '领围放量',
  eA: '腹围放量',
  eAH: '袖笼围放量',
  eUA: '袖肥放量',
  eS: '肩宽放量',
  eC: '袖口放量',
  eW: '裙腰放量',
  ov: '侧向重叠',
};

/** 放量允许范围，超出即 error */
export const EASE_RANGE = {
  eB: [-2, 40],
  eN: [0, 4],
  eA: [-2, 20],
  eAH: [0, 10],
  eUA: [0, 10],
  eS: [-1.5, 3],
  eC: [0, 8],
  eW: [0, 12],
  ov: [4, 12],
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

/** 布幅（cm），用于布幅可行性校验 */
export const FABRIC_WIDTH = 144;

/**
 * 款式登记表。core 只登记「有哪些款式、各自需要哪些量体项与放量项」，
 * 具体公式与默认参数在 engine/styles/<标识>.mjs。
 *
 * measureItems：本款式的量体单（顺序即界面顺序）
 * required：参与出图公式、缺失即阻断的量体项
 * easeItems：本款式的放量表；easeSuggest 只给胸围建议（区间+默认），其余沿用 EASE_BASE
 */
export const STYLES = {
  mandarinJacket: {
    label: '平裁对襟衫',
    measureItems: ['BL', 'BH', 'WH', 'N', 'CH', 'B', 'A', 'S', 'SL', 'AH', 'UA'],
    required: ['B', 'N', 'S', 'BL', 'CH', 'SL'], // 胸围 / 领围 / 肩宽 / 衣长 / 领高 / 通袖长
    easeItems: ['eB', 'eN', 'eA', 'eAH', 'eUA', 'eS', 'eC'],
    easeSuggest: {
      eB: {
        female: { min: 10, max: 20, def: 12 },
        male: { min: 12, max: 25, def: 16 },
      },
    },
  },
  mandarinVest: {
    label: '中式马甲',
    measureItems: ['BL', 'N', 'B', 'HS'],
    required: ['BL', 'N', 'B', 'HS'], // 衣长 / 领围 / 胸围 / 半肩宽
    easeItems: ['eB', 'eN'],
    easeSuggest: {
      eB: {
        female: { min: 6, max: 16, def: 10 },
        male: { min: 8, max: 20, def: 12 },
      },
    },
  },
  mamianSkirt: {
    label: '马面裙',
    measureItems: ['W'], // 净腰围
    required: ['W'],
    easeItems: ['eW', 'ov'],
    easeSuggest: {},
  },
};

export const DEFAULT_STYLE = 'mandarinJacket';

/** 某款式+性别的放量建议；没有建议的项返回 null */
export function easeSuggestion(styleKey, sex, key) {
  return STYLES[styleKey]?.easeSuggest?.[key]?.[sex] ?? null;
}

/** 某款式+性别的放量默认值：有建议取建议默认，否则回落基线 */
export function easeDefault(styleKey, sex, key) {
  const s = easeSuggestion(styleKey, sex, key);
  return s ? s.def : EASE_BASE[key];
}

/** 整套默认放量表（建档 / 旧档案补齐用） */
export function easeDefaults(styleKey, sex) {
  return Object.fromEntries(Object.keys(EASE_BASE).map((k) => [k, easeDefault(styleKey, sex, k)]));
}

/** 旧档案里的 A / B 款号 → 语义化标识，用于读取历史数据 */
export const LEGACY_STYLE_IDS = { A: 'mandarinJacket', B: 'mamianSkirt' };
