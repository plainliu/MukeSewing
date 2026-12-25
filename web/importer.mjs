/**
 * 档案导出 / 导入（纯函数，不碰 DOM，便于单测）。
 * 文件格式带 kind 字段，导入时可识别单档案、全量备份、以及裸档案。
 */
import { DEFAULT_STYLE, EASE_BASE, FABRIC_WIDTH, LENGTH_TIERS, LENGTH_TIER_DEFAULT } from '../engine/core/data.mjs';
import { migrateStyleIds } from '../engine/core/profile.mjs';
import { MANDARIN_JACKET_DEFAULTS } from '../engine/styles/mandarinJacket.mjs';
import { MAMIAN_SKIRT_DEFAULTS } from '../engine/styles/mamianSkirt.mjs';

export const FILE_FORMAT = { app: 'MukeSewing', spec: 'v0.1' };

/** 导出前处理：去掉 SVG 正文（体积大且可由裁剪数据表重出），保留快照元信息 */
export function prepareForExport(profile) {
  return {
    ...profile,
    snapshots: (profile.snapshots ?? []).map(({ svg, ...rest }) => rest),
  };
}

/** 包成单档案文件 */
export function wrapProfile(profile) {
  return {
    ...FILE_FORMAT,
    kind: 'profile',
    exportedAt: new Date().toISOString(),
    profile: prepareForExport(profile),
  };
}

/** 包成全量备份文件 */
export function wrapBackup(db) {
  return {
    ...FILE_FORMAT,
    kind: 'backup',
    exportedAt: new Date().toISOString(),
    ids: [...db.ids],
    profiles: db.ids.map((id) => prepareForExport(db.data[id])),
  };
}

/** 从任意合法形态里取出档案数组 */
export function profilesFrom(data) {
  if (Array.isArray(data?.profiles)) return data.profiles;
  if (data?.profile) return [data.profile];
  if (Array.isArray(data)) return data;
  if (data?.personId && data?.measurements) return [data];
  return [];
}

/** 补齐旧文件缺失的字段，使导入后能直接进流程 */
export function ensureShape(profile) {
  const p = migrateStyleIds(structuredClone(profile));
  if (!p.ease?.values) p.ease = { values: { ...EASE_BASE }, meta: {}, preset: null };
  if (!Array.isArray(p.snapshots)) p.snapshots = [];
  if (!Array.isArray(p.revisions)) p.revisions = [];
  if (!Number.isFinite(p.measureVersion)) p.measureVersion = 1;
  if (!p.styleKey) p.styleKey = DEFAULT_STYLE;
  const sex = p.meta?.sex ?? 'female';
  if (!p.tier) p.tier = LENGTH_TIER_DEFAULT[sex] ?? '中长';
  const height = p.meta?.height ?? 158;
  if (!p.styleParams) p.styleParams = {};
  if (!p.styleParams[DEFAULT_STYLE]) {
    p.styleParams[DEFAULT_STYLE] = {
      ...MANDARIN_JACKET_DEFAULTS,
      L: Math.round(height * LENGTH_TIERS[p.tier] * 10) / 10,
    };
  }
  if (!p.styleParams.mamianSkirt) {
    p.styleParams.mamianSkirt = { ...MAMIAN_SKIRT_DEFAULTS, fabric: FABRIC_WIDTH };
  }
  return p;
}

/** 同 id 已存在时给一个新 id，绝不覆盖已有客户档案 */
export function freshId(db, base) {
  let i = 2;
  let id = `${base}-${i}`;
  while (db.data[id]) {
    i += 1;
    id = `${base}-${i}`;
  }
  return id;
}

/**
 * 合并进当前档案库。冲突一律改名而不是覆盖。
 * 返回 { added, renamed, skipped, ids }
 */
export function mergeProfiles(db, incoming) {
  const report = { added: 0, renamed: 0, skipped: 0, ids: [] };
  for (const raw of incoming) {
    if (!raw || !raw.measurements) {
      report.skipped += 1;
      continue;
    }
    const p = ensureShape(raw);
    let id = p.personId || 'p0000';
    if (db.data[id]) {
      id = freshId(db, id);
      p.personId = id;
      report.renamed += 1;
    } else {
      report.added += 1;
    }
    db.data[id] = p;
    if (!db.ids.includes(id)) db.ids.push(id);
    report.ids.push(id);
  }
  return report;
}

/**
 * 复制为新订单：保留量体表、放量表、款式参数与修订记录，
 * 清空裁剪数据表与纸样快照（新订单必须重新生成、重新签核）。
 * 返回新档案 id。
 */
export function copyAsNewOrder(db, profile) {
  const p = ensureShape(profile);
  const parentId = p.personId || 'p0000';
  const id = freshId(db, parentId);
  p.personId = id;
  p.originId = parentId;
  p.createdAt = new Date().toISOString();
  p.cutSheet = null;
  p.snapshots = [];
  db.data[id] = p;
  if (!db.ids.includes(id)) db.ids.push(id);
  return id;
}
