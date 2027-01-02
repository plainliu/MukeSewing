import { recommend } from './measure.mjs';
import {
  BODY_LIMITS,
  DEFAULT_STYLE,
  EASE_BASE,
  EASE_LABELS,
  LENGTH_TIERS,
  LENGTH_TIER_DEFAULT,
  LEGACY_STYLE_IDS,
  MEASURE_ITEMS,
  SIZE_TABLE,
  STYLES,
  easeDefault,
  easeDefaults,
} from './data.mjs';

/** 量体项标签（由登记表派生，界面与命令行共用） */
export const MEASURE_LABELS = Object.fromEntries(
  Object.entries(MEASURE_ITEMS).map(([k, v]) => [k, v.label])
);

const now = () => new Date().toISOString();
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

/**
 * 基础信息校验：建档与改基础信息共用同一口径，不合法直接抛错。
 */
export function validateBody(body = {}) {
  const sex = body.sex ?? 'female';
  const table = SIZE_TABLE[sex];
  if (!table) throw new Error(`未知性别：${sex}（可选 ${Object.keys(SIZE_TABLE).join(' / ')}）`);
  for (const [field, label] of [
    ['height', '身高'],
    ['weight', '体重'],
  ]) {
    const value = Number(body[field]);
    const [lo, hi] = BODY_LIMITS[field];
    if (!Number.isFinite(value) || value < lo || value > hi) {
      throw new Error(`${label}需在 ${lo}–${hi} 之间`);
    }
  }
  const sizes = Object.keys(table);
  if (!sizes.includes(body.size)) {
    throw new Error(`未知分码：${body.size}（可选 ${sizes.join(' / ')}）`);
  }
  return true;
}

/**
 * 第 1 步：建档。款式与衣长档位在这里选定；生成参考量体表，实际量体表初始全部为 recommended。
 * 放量按「款式 + 性别」的建议初始化（当前只有胸围有建议，其余取基线）。
 */
export function createProfile({ id, body, styleKey = DEFAULT_STYLE, tier }) {
  validateBody(body ?? {});
  if (!STYLES[styleKey]) {
    throw new Error(`未知款式：${styleKey}（可选 ${Object.keys(STYLES).join(' / ')}）`);
  }
  if (tier !== undefined && LENGTH_TIERS[tier] === undefined) {
    throw new Error(`未知衣长档位：${tier}（可选 ${Object.keys(LENGTH_TIERS).join(' / ')}）`);
  }
  const tierKey = tier ?? LENGTH_TIER_DEFAULT[body.sex] ?? '中长';
  const ref = recommend(body, tierKey);
  const measurements = {};
  for (const key of Object.keys(MEASURE_ITEMS)) {
    measurements[key] = {
      value: r1(ref[key]),
      source: 'recommended',
      confidence: r2(ref.meta.confidence),
      locked: false,
      updatedAt: now(),
    };
  }
  return {
    personId: id,
    customerId: null,
    styleKey,
    tier: tierKey,
    meta: {
      ...body,
      name: body.name ?? '',
      phone: body.phone ?? '',
      garmentName: body.garmentName || STYLES[styleKey]?.label || '',
      fabricNote: typeof body.fabricNote === 'string' ? body.fabricNote : '',
      designNote: typeof body.designNote === 'string' ? body.designNote : '',
      fabricImages: Array.isArray(body.fabricImages) ? body.fabricImages : [],
      designImages: Array.isArray(body.designImages) ? body.designImages : [],
      bodyType: typeof body.bodyType === 'string' ? body.bodyType : '',
      postureIssues: Array.isArray(body.postureIssues) ? [...body.postureIssues] : [],
      bodyNote: typeof body.bodyNote === 'string' ? body.bodyNote : '',
      bodyImages: Array.isArray(body.bodyImages) ? [...body.bodyImages] : [],
      bmi: r2(ref.meta.bmi),
    },
    measureVersion: 1,
    measurements, // 实际量体表（唯一真源）
    reference: Object.fromEntries(Object.entries(measurements).map(([k, v]) => [k, v.value])), // 参考量体表快照
    revisions: [],
    ease: { values: easeDefaults(styleKey, body.sex), meta: {} },
    cutSheet: null,
    snapshots: [],
  };
}

/**
 * R1：重算参考表，绝不改动已确认项（measured / adjusted / locked）。
 */
export function refreshReference(profile) {
  const ref = recommend(profile.meta, profile.tier);
  const reference = {};
  for (const key of Object.keys(MEASURE_ITEMS)) {
    reference[key] = r1(ref[key]);
    const m = profile.measurements[key];
    if (m.source === 'recommended' && !m.locked) {
      m.value = reference[key];
      m.confidence = r2(ref.meta.confidence);
      m.updatedAt = now();
    }
  }
  profile.reference = reference;
  return profile;
}

/**
 * 改衣长档位：只重算推荐项，手改过的衣长不动。
 */
export function setLengthTier(profile, tier) {
  if (LENGTH_TIERS[tier] === undefined) {
    throw new Error(`未知衣长档位：${tier}（可选 ${Object.keys(LENGTH_TIERS).join(' / ')}）`);
  }
  profile.tier = tier;
  return refreshReference(profile);
}

/**
 * 第 2 步：改量体项 → 记为 measured，追加修订记录。
 * 裁剪数据表不删除，靠版本号比对判定过期（R4/R5）。
 */
export function setMeasure(profile, key, value, reason = '') {
  if (!MEASURE_LABELS[key]) throw new Error(`未知量体项：${key}（可选 ${Object.keys(MEASURE_LABELS).join(' / ')}）`);
  const prev = profile.measurements[key];
  const next = r1(Number(value));
  profile.measurements[key] = {
    ...prev,
    value: next,
    source: 'measured',
    locked: false,
    updatedAt: now(),
  };
  profile.revisions.push({ at: now(), field: key, from: prev.value, to: next, reason });
  profile.measureVersion += 1;
  return profile;
}

/**
 * 单项量体重置回参考（推荐）值，并记一条修订。
 */
export function resetMeasure(profile, key, reason = '重置为推荐值') {
  if (!MEASURE_LABELS[key]) throw new Error(`未知量体项：${key}（可选 ${Object.keys(MEASURE_LABELS).join(' / ')}）`);
  const prev = profile.measurements[key];
  const value = r1(profile.reference[key]);
  if (prev.source === 'recommended' && prev.value === value) return profile;
  profile.measurements[key] = {
    ...prev,
    value,
    source: 'recommended',
    locked: false,
    updatedAt: now(),
  };
  profile.revisions.push({ at: now(), field: key, from: prev.value, to: value, reason });
  profile.measureVersion += 1;
  return profile;
}

/** 推荐放量：按当前款式+性别的建议值，没有建议时回落基线 */
export function recommendedEase(profile, key) {
  return easeDefault(profile.styleKey ?? DEFAULT_STYLE, profile.meta.sex, key);
}

/**
 * 第 3 步：裁缝逐项改放量，必须记理由。
 */
export function setEase(profile, key, value, reason = '') {
  if (!(key in EASE_BASE)) throw new Error(`未知放量项：${key}（可选 ${Object.keys(EASE_BASE).join(' / ')}）`);
  profile.ease = profile.ease ?? { values: { ...EASE_BASE }, meta: {} };
  const prev = profile.ease.values[key];
  profile.ease.values[key] = Number(value);
  profile.ease.meta[key] = {
    ...(profile.ease.meta[key] ?? {}),
    source: 'adjusted',
    reason,
    updatedAt: now(),
  };
  profile.revisions.push({ at: now(), field: `ease.${key}`, from: prev, to: Number(value), reason });
  return profile;
}

/**
 * 单项放量重置回推荐值，并记一条修订（放量改动同样进快照）。
 */
export function resetEase(profile, key, reason = '重置为推荐值') {
  if (!(key in EASE_BASE)) throw new Error(`未知放量项：${key}（可选 ${Object.keys(EASE_BASE).join(' / ')}）`);
  profile.ease = profile.ease ?? { values: { ...EASE_BASE }, meta: {} };
  const prev = profile.ease.values[key];
  const value = recommendedEase(profile, key);
  if (prev === value) return profile;
  profile.ease.values[key] = value;
  profile.ease.meta[key] = {
    ...(profile.ease.meta[key] ?? {}),
    source: 'base',
    reason,
    updatedAt: now(),
  };
  profile.revisions.push({ at: now(), field: `ease.${key}`, from: prev, to: value, reason });
  return profile;
}

/**
 * R3：从成品尺寸反解放量。绝不直接写成衣尺寸，而是回写放量表。
 */
export function resolveEase(profile, part, finished) {
  const m = profile.measurements;
  const map = {
    胸围: { key: 'eB', net: m.B.value },
    领围: { key: 'eN', net: m.N.value },
    半肩宽: { key: 'eS', net: m.S.value },
    袖窿围: { key: 'eAH', net: m.AH.value },
    袖肥: { key: 'eUA', net: m.UA.value },
  };
  const hit = map[part];
  if (!hit) throw new Error(`不支持反解的部件：${part}（可选 ${Object.keys(map).join(' / ')}）`);
  const easeValue = r2(Number(finished) - hit.net);
  return setEase(profile, hit.key, easeValue, `由成品${part} ${finished} 反解（净 ${hit.net}）`);
}

/**
 * 读取旧档案时把旧款号（A / B）迁到语义化标识，
 * 保证升级后老数据仍能直接进流程。
 */
export function migrateStyleIds(profile) {
  if (LEGACY_STYLE_IDS[profile.styleKey]) profile.styleKey = LEGACY_STYLE_IDS[profile.styleKey];
  if (profile.styleParams) {
    for (const [oldId, newId] of Object.entries(LEGACY_STYLE_IDS)) {
      if (profile.styleParams[oldId] && !profile.styleParams[newId]) {
        profile.styleParams[newId] = profile.styleParams[oldId];
        delete profile.styleParams[oldId];
      }
    }
  }
  if (profile.cutSheet && LEGACY_STYLE_IDS[profile.cutSheet.style]) {
    profile.cutSheet.style = LEGACY_STYLE_IDS[profile.cutSheet.style];
  }
  return profile;
}

/**
 * 旧档案迁移（订单与客户档案共用，都按 measurements / reference 存数据）：
 * 1. 通袖长（两袖口之间，>100）→ 半肩袖长（后中到袖口，折半）
 * 2. S 原为总肩宽、另有 HS 半肩宽 → S 即半肩宽、HS 取消
 */
export function migrateLegacyMeasures(record) {
  const ms = record?.measurements;
  if (!ms) return record;
  // 半肩袖长不会超过 100cm，超过一律按旧口径的通袖长折半
  if (ms.SL && Number(ms.SL.value) > 100) {
    ms.SL = { ...ms.SL, value: r1(Number(ms.SL.value) / 2), updatedAt: now() };
    if (record.reference) record.reference.SL = ms.SL.value;
  }
  if (!ms.HS) return record;
  const oldS = ms.S ?? {};
  const oldHS = ms.HS;
  const hsConfirmed = oldHS.source && oldHS.source !== 'recommended';
  const value = r1(hsConfirmed ? Number(oldHS.value) : Number(oldS.value) / 2);
  ms.S = {
    ...oldS,
    value,
    source: hsConfirmed ? oldHS.source : oldS.source ?? 'recommended',
    updatedAt: now(),
  };
  delete ms.HS;
  if (record.reference) {
    record.reference.S = value;
    delete record.reference.HS;
  }
  return record;
}

/**
 * 旧档案补齐：把后加的量体项、放量项、档位按当前模型填齐。
 * 只补缺，不覆盖已有值和实测标记。
 */
export function ensureProfileItems(profile) {
  migrateLegacyMeasures(profile);
  profile.styleKey = profile.styleKey ?? DEFAULT_STYLE;
  profile.meta = profile.meta ?? {};
  if (!profile.meta.garmentName) profile.meta.garmentName = STYLES[profile.styleKey]?.label ?? '';
  const sex = profile.meta?.sex ?? 'female';
  if (!profile.tier) profile.tier = LENGTH_TIER_DEFAULT[sex] ?? '中长';

  profile.ease = profile.ease ?? { values: {}, meta: {} };
  if (!profile.ease.values) profile.ease.values = {};
  if (!profile.ease.meta) profile.ease.meta = {};
  const defaults = easeDefaults(profile.styleKey, sex);
  for (const key of Object.keys(EASE_BASE)) {
    if (profile.ease.values[key] === undefined) profile.ease.values[key] = defaults[key];
  }

  const ref = recommend(profile.meta, profile.tier);
  profile.measurements = profile.measurements ?? {};
  profile.reference = profile.reference ?? {};
  for (const key of Object.keys(MEASURE_ITEMS)) {
    if (!profile.measurements[key]) {
      profile.measurements[key] = {
        value: r1(ref[key]),
        source: 'recommended',
        confidence: r2(ref.meta.confidence),
        locked: false,
        updatedAt: now(),
      };
    }
    if (profile.reference[key] === undefined) profile.reference[key] = r1(ref[key]);
  }
  return profile;
}

/**
 * 第 5 步：生成裁剪数据表。三列并排，派生量只读。
 */
export function buildCutSheet({ profile, draft, ease, style }) {
  if (draft.style === 'mamianSkirt') return buildSkirtCutSheet({ profile, draft, ease, style });
  if (draft.style === 'mandarinVest') return buildVestCutSheet({ profile, draft, ease, style });
  const m = profile.measurements;
  const d = draft.derived;
  return {
    style: 'mandarinJacket',
    builtAt: now(),
    measurementVersion: profile.measureVersion,
    easeValues: { ...ease },
    styleParams: { ...style },
    rows: [
      { part: '胸围', net: m.B.value, ease: ease.eB, finished: r1(m.B.value + ease.eB) },
      { part: '腰围', net: m.W.value, ease: '—', finished: r1(m.W.value) },
      { part: '腹围', net: m.A.value, ease: '—', finished: r1(m.A.value) },
      { part: '臀围', net: m.H.value, ease: '—', finished: r1(m.H.value) },
      { part: '下摆围', net: null, ease: `4×${style.eH}`, finished: r1(d.hemWidth) },
      { part: '底摆起翘', net: null, ease: '单侧下摆宽 × 1/10', finished: r1(d.hemRise) },
      { part: '单侧收腰', net: null, ease: `款式参数 wIn=${style.wIn ?? 3}`, finished: r1(d.waistIn) },
      { part: '领围', net: m.N.value, ease: ease.eN, finished: r1(m.N.value + ease.eN) },
      { part: '领宽', net: null, ease: '领围 / 6 − 0.5', finished: r1(d.aS) },
      { part: '前领深', net: null, ease: '领围 / 4 − 1', finished: r1(d.dFN) },
      { part: '后领深', net: null, ease: `款式参数 dBN=${style.dBN ?? 2}`, finished: r1(d.dBN) },
      { part: '领口弧长', net: null, ease: '2×(后领弧+前领弧)', finished: r1(d.arcTotal) },
      { part: '半肩宽', net: m.S.value, ease: ease.eS, finished: r1(m.S.value + ease.eS) },
      { part: '袖窿围', net: m.AH.value, ease: ease.eAH, finished: r1(m.AH.value + ease.eAH) },
      { part: '袖肥', net: m.UA.value, ease: ease.eUA, finished: r1(m.UA.value + ease.eUA) },
      { part: '袖口围', net: style.CF, ease: '—', finished: r1(style.CF) },
      { part: '衣长(肩线下量)', net: m.BL.value, ease: '—', finished: r1(m.BL.value) },
      { part: '半肩袖长', net: m.SL.value, ease: '—', finished: r1(m.SL.value) },
      { part: '后领高', net: m.CH.value, ease: '—', finished: r1(m.CH.value) },
    ],
    derived: [
      { part: '腋点深', value: r1(d.yArm) },
      { part: '横开领', value: r1(d.aS) },
      { part: '前领深', value: r1(d.dFN) },
      { part: '后领深', value: r1(d.dBN) },
      { part: '领口弧长', value: r1(d.arcTotal) },
      { part: '袖下缝长', value: r1(d.LsB) },
      { part: '单侧撇摆', value: r1(style.eH) },
      { part: '衣身半宽', value: r1(d.wB) },
    ],
    checks: draft.checks,
    signoff: { signed: false, at: null, by: null },
  };
}

/** 第 5 步之后可签核 */
export function signSheet(profile, by = '裁缝') {
  if (!profile.cutSheet) throw new Error('裁剪数据表尚未生成，先执行 build');
  profile.cutSheet.signoff = { signed: true, at: now(), by };
  return profile;
}

/** 中式马甲裁剪数据表 */
function buildVestCutSheet({ profile, draft, ease, style }) {
  const m = profile.measurements;
  const d = draft.derived;
  return {
    style: 'mandarinVest',
    builtAt: now(),
    measurementVersion: profile.measureVersion,
    easeValues: { ...ease },
    styleParams: { ...style },
    rows: [
      { part: '胸围', net: m.B.value, ease: ease.eB, finished: r1(m.B.value + ease.eB) },
      { part: '下摆围', net: null, ease: `4×${style.eH}`, finished: r1(d.hemWidth) },
      { part: '领围', net: m.N.value, ease: ease.eN, finished: r1(m.N.value + ease.eN) },
      { part: '半肩宽', net: m.S.value, ease: '—', finished: r1(m.S.value) },
      { part: '衣长(肩线下量)', net: m.BL.value, ease: '—', finished: r1(m.BL.value) },
    ],
    derived: [
      { part: '腋点深', value: r1(d.yArm) },
      { part: '横开领', value: r1(d.aS) },
      { part: '前领深', value: r1(d.dFN) },
      { part: '后领深', value: r1(d.dBN) },
      { part: '领口弧长', value: r1(d.arcTotal) },
      { part: '后袖窿弧长', value: r1(d.armArcBack) },
      { part: '前袖窿弧长', value: r1(d.armArcFront) },
      { part: '侧缝长', value: r1(d.sideSeamBack) },
      { part: '单侧撇摆', value: r1(style.eH) },
      { part: '后片半宽/前片半宽', value: `${r1(d.wBack)} / ${r1(d.wFront)}` },
    ],
    checks: draft.checks,
    signoff: { signed: false, at: null, by: null },
  };
}

/** 马面裙裁剪数据表：腰围才有净/放量/成品三列，其余是款式定值 */
function buildSkirtCutSheet({ profile, draft, ease, style }) {
  const m = profile.measurements;
  const d = draft.derived;
  return {
    style: 'mamianSkirt',
    builtAt: now(),
    measurementVersion: profile.measureVersion,
    easeValues: { ...ease },
    styleParams: { ...style },
    rows: [
      { part: '腰围', net: m.W.value, ease: ease.eW, finished: Math.round((m.W.value + ease.eW) * 10) / 10 },
      { part: '裙长', net: null, ease: '—', finished: d.L },
      { part: '裙门宽', net: null, ease: '—', finished: d.pw },
      { part: '单片腰口', net: null, ease: `含重叠 ${ease.ov}`, finished: d.wP },
      { part: '单片展开宽', net: null, ease: '—', finished: d.wPiece },
      { part: '腰头长', net: null, ease: '—', finished: d.waistbandLength },
    ],
    derived: [
      { part: '单侧褶区展开宽', value: d.wPleat },
      { part: '单褶可见宽', value: d.p },
      { part: '单褶褶深', value: d.dTot },
      { part: '含缝份展开宽', value: d.needWidth },
      { part: '每片剪片数', value: `${d.piecesPerPanel} 片` },
      { part: '前片拼接分配', value: d.joinFront.join(' + ') },
      { part: '后片拼接分配', value: d.joinBack.join(' + ') },
      { part: '用布估算(裙身)', value: `${d.fabricUse}×${d.fabric}cm` },
    ],
    checks: draft.checks,
    signoff: { signed: false, at: null, by: null },
  };
}

/**
 * 纸样图附带的数据表：量体、放量、成衣，随 SVG 一起存档。
 * 返回给 renderSheet 的 tables 结构。
 */
export function sheetTables(profile, sheet) {
  const styleKey = sheet?.style ?? profile.styleKey ?? DEFAULT_STYLE;
  const spec = STYLES[styleKey] ?? STYLES[DEFAULT_STYLE];
  const easeValues = sheet?.easeValues ?? profile.ease.values;
  const fmt = (v) => (typeof v === 'number' ? String(r1(v)) : String(v ?? '—'));
  return [
    {
      title: '量体数据 (cm)',
      headers: ['部位', '数值', '来源'],
      rows: spec.measureItems.map((k) => {
        const it = profile.measurements[k];
        const source = it?.source === 'recommended' ? '推荐' : it?.source === 'customer' ? '客户档案' : '实测';
        return [MEASURE_LABELS[k], fmt(it?.value), source];
      }),
    },
    {
      title: '放量 (cm)',
      headers: ['部位', '放量'],
      rows: spec.easeItems.map((k) => [EASE_LABELS[k] ?? k, fmt(easeValues[k])]),
    },
    {
      title: '成衣数据 (cm)',
      headers: ['部位', '成品'],
      rows: (sheet?.rows ?? []).map((r) => [r.part, fmt(r.finished)]),
    },
  ];
}
