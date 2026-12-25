import { recommend } from './measure.mjs';
import { EASE_BASE, EASE_PRESETS, LEGACY_STYLE_IDS } from './data.mjs';

/** 量体项标签 */
export const MEASURE_LABELS = { B: '净胸围', W: '净腰围', N: '净领围', S: '总肩宽' };

const now = () => new Date().toISOString();
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

/**
 * 第 1 步：建档。生成参考量体表，实际量体表初始全部为 recommended。
 */
export function createProfile({ id, body }) {
  const ref = recommend(body);
  const measurements = {};
  for (const key of Object.keys(MEASURE_LABELS)) {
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
    meta: {
      ...body,
      name: body.name ?? '',
      phone: body.phone ?? '',
      bmi: r2(ref.meta.bmi),
    },
    measureVersion: 1,
    measurements, // 实际量体表（唯一真源）
    reference: Object.fromEntries(Object.entries(measurements).map(([k, v]) => [k, v.value])), // 参考量体表快照
    revisions: [],
    ease: { values: { ...EASE_BASE }, meta: {}, preset: null },
    cutSheet: null,
    snapshots: [],
  };
}

/**
 * R1：重算参考表，绝不改动已确认项（measured / adjusted / locked）。
 */
export function refreshReference(profile) {
  const ref = recommend(profile.meta);
  const reference = {};
  for (const key of Object.keys(MEASURE_LABELS)) {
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
 * 第 3 步：按款式预设给参考放量。已锁定的项不被覆盖。
 */
export function applyPreset(profile, presetName) {
  const preset = EASE_PRESETS[presetName];
  if (!preset) throw new Error(`未知放量预设：${presetName}（可选 ${Object.keys(EASE_PRESETS).join(' / ')}）`);
  profile.ease = profile.ease ?? { values: { ...EASE_BASE }, meta: {}, preset: null };
  for (const [key, value] of Object.entries(preset)) {
    if (profile.ease.meta?.[key]?.locked) continue;
    profile.ease.values[key] = value;
    profile.ease.meta[key] = {
      ...(profile.ease.meta[key] ?? {}),
      source: 'preset',
      reason: `预设「${presetName}」`,
      updatedAt: now(),
    };
  }
  profile.ease.preset = presetName;
  return profile;
}

/**
 * 第 4 步：裁缝逐项改放量，必须记理由。
 */
export function setEase(profile, key, value, reason = '') {
  if (!(key in EASE_BASE)) throw new Error(`未知放量项：${key}（可选 ${Object.keys(EASE_BASE).join(' / ')}）`);
  profile.ease = profile.ease ?? { values: { ...EASE_BASE }, meta: {}, preset: null };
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
 * R3：从成品尺寸反解放量。绝不直接写成衣尺寸，而是回写放量表。
 */
export function resolveEase(profile, part, finished, style) {
  const m = profile.measurements;
  const map = {
    胸围: { key: 'eB', net: m.B.value },
    领围: { key: 'eN', net: m.N.value },
    肩宽: { key: 'eS', net: m.S.value },
    袖口围: { key: 'eC', net: style.CF },
  };
  const hit = map[part];
  if (!hit) throw new Error(`不支持反解的部件：${part}（可选 ${Object.keys(map).join(' / ')}）`);
  const easeValue = r2(Number(finished) - hit.net);
  return setEase(profile, hit.key, easeValue, `由成品${part} ${finished} 反解（净 ${hit.net}）`);
}

/**
 * 读取历史档案时把旧款号（A / B）迁到语义化标识，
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
 * 第 5 步：生成裁剪数据表。三列并排，派生量只读。
 */
export function buildCutSheet({ profile, draft, ease, style, preset }) {
  if (draft.style === 'mamianSkirt') return buildSkirtCutSheet({ profile, draft, ease, style, preset });
  const m = profile.measurements;
  const d = draft.derived;
  return {
    style: 'mandarinJacket',
    preset,
    builtAt: now(),
    measurementVersion: profile.measureVersion,
    easeValues: { ...ease },
    styleParams: { ...style },
    rows: [
      { part: '胸围', net: m.B.value, ease: ease.eB, finished: r1(m.B.value + ease.eB) },
      { part: '下摆围', net: null, ease: `4×${ease.eH}`, finished: r1(d.hemWidth) },
      { part: '领围', net: m.N.value, ease: ease.eN, finished: r1(m.N.value + ease.eN) },
      { part: '肩宽', net: m.S.value, ease: ease.eS, finished: r1(m.S.value + ease.eS) },
      { part: '袖口围', net: style.CF, ease: ease.eC, finished: r1(style.CF + ease.eC) },
      { part: '衣长(肩线下量)', net: null, ease: '档位系数', finished: r1(style.L) },
    ],
    derived: [
      { part: '腋点深', value: r1(d.yArm) },
      { part: '横开领', value: r1(d.aS) },
      { part: '前领深', value: r1(d.dFN) },
      { part: '后领深', value: r1(d.dBN) },
      { part: '领口弧长', value: r1(d.arcTotal) },
      { part: '袖下缝长', value: r1(d.LsB) },
      { part: '单侧撇摆', value: r1(d.hemB - d.wB) },
      { part: '后片半宽/前片半宽', value: `${r1(d.wBack)} / ${r1(d.wFront)}` },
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

/** 马面裙裁剪数据表：腰围才有净/放量/成品三列，其余是款式定值 */
function buildSkirtCutSheet({ profile, draft, ease, style, preset }) {
  const m = profile.measurements;
  const d = draft.derived;
  return {
    style: 'mamianSkirt',
    preset,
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
