/**
 * 版型引擎的静态数据：码表、量体项、放量建议、款式参数默认值。
 * 全部是数据而非代码，后续可由裁缝用真实纸样校核后替换。
 */

/** 码表锚点。H0 身高、B0 净胸围、W0 净腰围、N0 净领围、S0 总肩宽（cm，推荐时折半成半肩宽） */
export const SIZE_TABLE = {
  female: {
    S: { H0: 158, B0: 84, W0: 68, N0: 36, S0: 38 },
    M: { H0: 162, B0: 88, W0: 72, N0: 37, S0: 39 },
    L: { H0: 166, B0: 92, W0: 76, N0: 38, S0: 40 },
  },
  male: {
    S: { H0: 168, B0: 88, W0: 74, N0: 37, S0: 43 },
    M: { H0: 172, B0: 92, W0: 78, N0: 38, S0: 44 },
    L: { H0: 176, B0: 96, W0: 82, N0: 39, S0: 45 },
  },
};

/** 推荐值模型系数（规格书 2.5，待校核） */
export const RECOMMEND_COEF = { aB: 0.018, aW: 0.020, BMI0: 21 };

/** 基础信息允许范围（建档与改基础信息共用同一口径） */
export const BODY_LIMITS = { height: [120, 220], weight: [30, 160] };

/**
 * 量体项登记表。kind：girth 围度 / length 长度 / width 宽度。
 * group：量体单分区（长度 → 围度 → 领部 → 肩部），键序即默认量体顺序。
 * tip：量体要点（界面悬停/点击图标才显示，不占表格版面；没有 tip 的项不显示图标）。
 * 各款式在 STYLES[*].measureItems 里选用自己的子集。
 */
export const MEASURE_ITEMS = {
  // 长度：一律自肩线向下量
  BL: {
    label: '衣长',
    kind: 'length',
    group: '长度',
    perGarment: true, // 随款式与档位变，只存在于成衣订单，不进客户档案
    tip: '从侧颈点开始，经过 BP 点量取衣长；男装到臀部，女装可短小可宽大',
  }, // 肩线下量
  BH: { label: '胸高', kind: 'length', group: '长度', tip: '20 岁出头、胸部无下垂一般 26–27cm' },
  WH: { label: '腰高', kind: 'length', group: '长度' },
  AbH: { label: '腹高', kind: 'length', group: '长度' },
  HH: { label: '臀高', kind: 'length', group: '长度' },
  // 围度：与上面的高度一一对应
  B: { label: '胸围', kind: 'girth', group: '围度', tip: '注意胸衣的影响（是否穿胸衣、内衣厚度）' },
  W: {
    label: '腰围',
    kind: 'girth',
    group: '围度',
    tip: '量最细的位置：一般在肚脐上方。女性约在胸下肋骨末端、中脘穴一带。腰线取得偏高，上下身比例更好看',
  },
  A: {
    label: '腹围',
    kind: 'girth',
    group: '围度',
    tip: '量最丰满的位置：偏胖、偏年长的体型尤其要留意，男女取点不同；男性啤酒肚位置偏上，约在胃部一带。对襟衫的腹围作参考用',
  },
  H: {
    label: '臀围',
    kind: 'girth',
    group: '围度',
    tip: '绕髋关节位置量一周；平裁对襟衫是短款且带放量，用不上臀围，只作参考',
  },
  // 领
  N: { label: '领围', kind: 'girth', group: '领部' },
  CH: { label: '后领高', kind: 'length', group: '领部' },
  // 肩与袖
  S: {
    label: '半肩宽',
    kind: 'width',
    group: '肩部',
    tip: '从大椎穴量到肩头凸起位置，这一段即半肩宽；不要量成背宽',
  },
  SL: {
    label: '半肩袖长',
    kind: 'length',
    group: '肩部',
    tip: '中式制衣里很要紧的一项：手臂自然下垂，和半肩宽一起量。客户档案记到手腕；对襟衫男性量到虎口，女性量到手腕',
  }, // 后中（领底中心）到袖口
  AH: {
    label: '袖窿围',
    kind: 'girth',
    group: '肩部',
    tip: '手臂自然下垂量，从肩头绕过腋下量一圈；不要塞手指',
  },
  UA: {
    label: '袖肥',
    kind: 'girth',
    group: '肩部',
    tip: '手臂张开成「邀请」的手势，量经靠腋下那一段的臂围',
  },
};

/**
 * 客户档案的量体项：去掉 perGarment（随款式、随档位变）的项。
 * 衣长属于一件衣服而不是一个人，所以只留在成衣订单里。
 * 客户档案建档、取数、回写与界面客户表都按这张清单走。
 */
export const CUSTOMER_MEASURE_ITEMS = Object.keys(MEASURE_ITEMS).filter(
  (k) => !MEASURE_ITEMS[k].perGarment
);

/** 逐部位放量基线。只有给了建议的项才会被建议值覆盖（见 easeDefault） */
export const EASE_BASE = { eB: 16, eN: 1, eA: 0, eAH: 0, eUA: 0, eS: 0, eW: 3, ov: 6 };

/** 放量项名称（界面、命令行、纸样图数据表共用） */
export const EASE_LABELS = {
  eB: '胸围放量',
  eN: '领围放量',
  eA: '腹围放量',
  eAH: '袖窿围放量',
  eUA: '袖肥放量',
  eS: '半肩宽放量',
  eW: '裙腰放量',
  ov: '侧向重叠',
};

/** 放量项要点（界面悬停提示用） */
export const EASE_TIPS = {
  eB: [
    '男装 12~25：正常 15~18，可取18，偏瘦 12~15；啤酒肚、拱背等体型加大',
    '女装 10~20：日常合体 15，修身 12~13；偏瘦 10，稍胖 18，再胖 20',
    '面料也有影响：羊绒放量小，软布放量大',
  ].join('\n'),
  eN: [
    '民国复原：可试 -1（挖领圈）',
    '现代人：女装 +2，男装 +3；挖领圈在此基础上再减 1',
    '老人（双下巴、颈部松弛、偏胖）讲究舒适，可放到 4~5',
  ].join('\n'),
};

/** 放量允许范围，超出即 error */
export const EASE_RANGE = {
  eB: [-2, 40],
  eN: [0, 5],
  eA: [-2, 20],
  eAH: [0, 10],
  eUA: [0, 10],
  eS: [-1.5, 3],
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
 * easeItems：本款式的放量表；easeSuggest 给建议（区间+默认），没给的沿用 EASE_BASE
 */
export const STYLES = {
  mandarinJacket: {
    label: '平裁对襟衫',
    // 量体单顺序：长度 → 对应围度 → 领 → 肩袖
    measureItems: ['BL', 'BH', 'WH', 'AbH', 'HH', 'B', 'W', 'A', 'H', 'N', 'CH', 'S', 'SL', 'AH', 'UA'],
    required: ['B', 'N', 'S', 'BL', 'CH', 'SL', 'BH', 'AH'], // 胸围 / 领围 / 半肩宽 / 衣长 / 后领高 / 半肩袖长 / 胸高 / 袖窿围
    easeItems: ['eB', 'eN'], // 只留胸围、领围两项放量
    easeSuggest: {
      eB: {
        female: { min: 10, max: 20, def: 12 },
        male: { min: 12, max: 25, def: 16 },
      },
      eN: {
        female: { min: 0, max: 5, def: 2 },
        male: { min: 0, max: 5, def: 2 },
      },
    },
  },
  mandarinVest: {
    label: '中式马甲',
    measureItems: ['BL', 'N', 'B', 'S'],
    required: ['BL', 'N', 'B', 'S'], // 衣长 / 领围 / 胸围 / 半肩宽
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
