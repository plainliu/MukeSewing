/**
 * 档案导出 / 导入（纯函数，不碰 DOM，便于单测）。
 * 文件格式带 kind 字段，导入时可识别单档案、全量备份、以及裸档案。
 */
import { DEFAULT_STYLE, FABRIC_WIDTH, LENGTH_TIER_DEFAULT } from '../engine/core/data.mjs';
import { ensureProfileItems, migrateStyleIds } from '../engine/core/profile.mjs';
import { ensureCustomerItems } from '../engine/core/customer.mjs';
import { MANDARIN_JACKET_DEFAULTS } from '../engine/styles/mandarinJacket.mjs';
import { MANDARIN_VEST_DEFAULTS } from '../engine/styles/mandarinVest.mjs';
import { MAMIAN_SKIRT_DEFAULTS } from '../engine/styles/mamianSkirt.mjs';

export const FILE_FORMAT = { app: 'MukeSewing', spec: 'v0.1' };

/** 导出前处理：去掉 SVG 正文（体积大且可由裁剪数据表重出），保留快照元信息 */
export function prepareForExport(profile) {
  return {
    ...profile,
    snapshots: (profile.snapshots ?? []).map(({ svg, ...rest }) => rest),
  };
}

/** 包成单档案文件（可选带上关联的客户量体档案） */
export function wrapProfile(profile, customer = null) {
  return {
    ...FILE_FORMAT,
    kind: 'profile',
    exportedAt: new Date().toISOString(),
    profile: prepareForExport(profile),
    ...(customer ? { customer } : {}),
  };
}

/** 包成单个客户量体档案文件 */
export function wrapCustomer(customer) {
  return {
    ...FILE_FORMAT,
    kind: 'customer',
    exportedAt: new Date().toISOString(),
    customer,
  };
}

/** 包成全量备份文件（成衣订单 + 客户量体档案） */
export function wrapBackup(db) {
  const customers = db.customers?.ids ?? [];
  return {
    ...FILE_FORMAT,
    kind: 'backup',
    exportedAt: new Date().toISOString(),
    ids: [...db.ids],
    profiles: db.ids.map((id) => prepareForExport(db.data[id])),
    customers: customers.map((id) => db.customers.data[id]),
  };
}

/** 从任意合法形态里取出成衣档案数组 */
export function profilesFrom(data) {
  if (Array.isArray(data?.profiles)) return data.profiles;
  if (data?.profile) return [data.profile];
  if (Array.isArray(data)) return data.filter((it) => it?.personId);
  if (data?.personId && data?.measurements) return [data];
  return [];
}

/** 从任意合法形态里取出客户量体档案数组 */
export function customersFrom(data) {
  if (Array.isArray(data?.customers)) return data.customers;
  if (data?.customer) return [data.customer];
  if (Array.isArray(data)) return data.filter((it) => it?.customerId);
  if (data?.customerId && data?.measurements) return [data];
  return [];
}

/** 补齐旧文件缺失的字段，使导入后能直接进流程 */
export function ensureShape(profile) {
  const p = migrateStyleIds(structuredClone(profile));
  if (!Array.isArray(p.snapshots)) p.snapshots = [];
  if (!Array.isArray(p.revisions)) p.revisions = [];
  if (!Number.isFinite(p.measureVersion)) p.measureVersion = 1;
  if (!p.styleKey) p.styleKey = DEFAULT_STYLE;
  if (!p.customerId) p.customerId = null;
  // 面料/设计思路备注与图片：旧档案或旧导出文件缺失时补空
  p.meta = p.meta ?? {};
  for (const k of ['fabricNote', 'designNote', 'bodyType', 'bodyNote']) {
    if (typeof p.meta[k] !== 'string') p.meta[k] = '';
  }
  for (const k of ['fabricImages', 'designImages', 'postureIssues', 'bodyImages']) {
    if (!Array.isArray(p.meta[k])) p.meta[k] = [];
  }
  const sex = p.meta?.sex ?? 'female';
  if (!p.tier) p.tier = LENGTH_TIER_DEFAULT[sex] ?? '中长';
  if (!p.styleParams) p.styleParams = {};
  p.styleParams[DEFAULT_STYLE] = { ...MANDARIN_JACKET_DEFAULTS, ...(p.styleParams[DEFAULT_STYLE] ?? {}) };
  p.styleParams.mandarinVest = { ...MANDARIN_VEST_DEFAULTS, ...(p.styleParams.mandarinVest ?? {}) };
  p.styleParams.mamianSkirt = { ...MAMIAN_SKIRT_DEFAULTS, fabric: FABRIC_WIDTH, ...(p.styleParams.mamianSkirt ?? {}) };
  ensureProfileItems(p); // 补齐新增量体项、放量项
  // 旧版裁剪数据表缺新款式参数（如单侧撇摆），按「需重新生成」处理
  if (p.cutSheet && p.cutSheet.style === DEFAULT_STYLE && p.cutSheet.styleParams?.eH === undefined) {
    p.cutSheet = null;
  }
  return p;
}

/** 同 id 已存在时给一个新 id，绝不覆盖已有档案 */
export function freshId(db, base) {
  let i = 2;
  let id = `${base}-${i}`;
  while (db.data[id]) {
    i += 1;
    id = `${base}-${i}`;
  }
  return id;
}

/** 客户档案 id 冲突时改名，绝不覆盖已有客户 */
export function freshCustomerId(db, base = 'c0001') {
  db.customers = db.customers ?? { ids: [], data: {} };
  if (!db.customers.data[base]) return base;
  let i = 2;
  let id = `${base}-${i}`;
  while (db.customers.data[id]) {
    i += 1;
    id = `${base}-${i}`;
  }
  return id;
}

/** 补齐旧客户档案字段，使导入后能直接用 */
export function ensureCustomerShape(raw) {
  const c = ensureCustomerItems(structuredClone(raw));
  if (!Array.isArray(c.revisions)) c.revisions = [];
  return c;
}

/**
 * 合并客户量体档案进当前库，id 冲突一律改名。
 * 返回 { added, renamed, skipped, ids }
 */
export function mergeCustomers(db, incoming) {
  db.customers = db.customers ?? { ids: [], data: {} };
  const report = { added: 0, renamed: 0, skipped: 0, ids: [], map: {} };
  for (const raw of incoming) {
    if (!raw || !raw.measurements) {
      report.skipped += 1;
      continue;
    }
    const c = ensureCustomerShape(raw);
    const oldId = c.customerId || 'c0000';
    let id = oldId;
    if (db.customers.data[id]) {
      id = freshCustomerId(db, id);
      c.customerId = id;
      report.renamed += 1;
    } else {
      report.added += 1;
    }
    db.customers.data[id] = c;
    if (!db.customers.ids.includes(id)) db.customers.ids.push(id);
    report.ids.push(id);
    report.map[oldId] = id;
  }
  return report;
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
