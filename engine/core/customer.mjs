/**
 * 客户量体档案：保存一个客户最全的身体数据（不含衣长等随款式而定的项），与成衣订单分开。
 * 一件成衣订单既可以手动填写，也可以从客户档案取数；成交前可回写更新客户档案。
 * 这里只放纯数据规则，不碰 DOM 与存储。
 */
import { recommend } from './measure.mjs';
import {
  CUSTOMER_MEASURE_ITEMS,
  LENGTH_TIER_DEFAULT,
  MEASURE_ITEMS,
} from './data.mjs';
import { validateBody, refreshReference, recommendedEase, MEASURE_LABELS, migrateLegacyMeasures } from './profile.mjs';

const now = () => new Date().toISOString();
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

/** 客户档案的基础人体信息（参与校验与推荐值重算） */
const BODY_FIELDS = ['name', 'phone', 'sex', 'height', 'weight', 'size'];
/** 体型 / 体态描述与身体图片：随档案带入订单，供制衣调版参考 */
const BODY_EXTRA_FIELDS = ['bodyType', 'postureIssues', 'bodyNote', 'bodyImages'];

function cloneExtra(value) {
  return Array.isArray(value) ? [...value] : value;
}

function bodyOf(source = {}) {
  return {
    name: source.name ?? '',
    phone: source.phone ?? '',
    sex: source.sex ?? 'female',
    height: Number(source.height),
    weight: Number(source.weight),
    size: source.size,
    bodyType: typeof source.bodyType === 'string' ? source.bodyType : '',
    postureIssues: Array.isArray(source.postureIssues) ? [...source.postureIssues] : [],
    bodyNote: typeof source.bodyNote === 'string' ? source.bodyNote : '',
    bodyImages: Array.isArray(source.bodyImages) ? [...source.bodyImages] : [],
  };
}

/**
 * 第 1 步：新建客户量体档案。身体量体项都建档，初始为推荐值（衣长等随款式项不进档案）。
 */
export function createCustomer({ id, body }) {
  const b = bodyOf(body);
  validateBody(b);
  const ref = recommend(b, LENGTH_TIER_DEFAULT[b.sex] ?? '中长');
  const measurements = {};
  for (const key of CUSTOMER_MEASURE_ITEMS) {
    measurements[key] = {
      value: r1(ref[key]),
      source: 'recommended',
      confidence: r2(ref.meta.confidence),
      locked: false,
      updatedAt: now(),
    };
  }
  return {
    customerId: id,
    meta: { ...b, bmi: r2(ref.meta.bmi) },
    measureVersion: 1,
    measurements,
    reference: Object.fromEntries(Object.entries(measurements).map(([k, v]) => [k, v.value])),
    revisions: [],
    createdAt: now(),
  };
}

/** 改基础信息：重新校验，只重算推荐项，已实测的值不动 */
export function setCustomerMeta(customer, field, raw) {
  if (field === 'name' || field === 'phone') {
    customer.meta[field] = String(raw ?? '');
    return customer;
  }
  if (field === 'bodyType' || field === 'bodyNote') {
    customer.meta[field] = String(raw ?? '');
    return customer;
  }
  if (field === 'postureIssues' || field === 'bodyImages') {
    customer.meta[field] = Array.isArray(raw) ? [...raw] : [];
    return customer;
  }
  if (!['sex', 'height', 'weight', 'size'].includes(field)) {
    throw new Error(`未知客户字段：${field}`);
  }
  const value = field === 'height' || field === 'weight' ? Number(raw) : raw;
  const next = { ...customer.meta, [field]: value };
  validateBody(next);
  customer.meta = { ...next, bmi: r2(next.weight / (next.height / 100) ** 2) };
  refreshCustomerReference(customer);
  return customer;
}

/** 重算客户档案推荐项（只动 source === 'recommended'） */
export function refreshCustomerReference(customer) {
  const ref = recommend(customer.meta, LENGTH_TIER_DEFAULT[customer.meta.sex] ?? '中长');
  customer.reference = customer.reference ?? {};
  for (const key of CUSTOMER_MEASURE_ITEMS) {
    customer.reference[key] = r1(ref[key]);
    const m = customer.measurements[key];
    if (!m || (m.source === 'recommended' && !m.locked)) {
      customer.measurements[key] = {
        ...(m ?? {}),
        value: customer.reference[key],
        source: 'recommended',
        confidence: r2(ref.meta.confidence),
        locked: false,
        updatedAt: now(),
      };
    }
  }
  return customer;
}

/** 客户实测一项，记修订并推进量体版本 */
export function setCustomerMeasure(customer, key, value, reason = '客户实测') {
  if (!MEASURE_LABELS[key]) throw new Error(`未知量体项：${key}（可选 ${Object.keys(MEASURE_LABELS).join(' / ')}）`);
  const prev = customer.measurements[key];
  const next = r1(Number(value));
  if (!Number.isFinite(next)) throw new Error(`量体项 ${key} 不是有效数字`);
  customer.measurements[key] = {
    ...(prev ?? {}),
    value: next,
    source: 'measured',
    locked: false,
    updatedAt: now(),
  };
  customer.revisions.push({ at: now(), field: key, from: prev?.value, to: next, reason });
  customer.measureVersion = (customer.measureVersion ?? 1) + 1;
  return customer;
}

/** 单项重置回推荐值 */
export function resetCustomerMeasure(customer, key, reason = '重置为推荐值') {
  if (!MEASURE_LABELS[key]) throw new Error(`未知量体项：${key}（可选 ${Object.keys(MEASURE_LABELS).join(' / ')}）`);
  const prev = customer.measurements[key];
  const value = r1(customer.reference?.[key] ?? prev.value);
  if (prev?.source === 'recommended' && prev?.value === value) return customer;
  customer.measurements[key] = {
    ...(prev ?? {}),
    value,
    source: 'recommended',
    locked: false,
    updatedAt: now(),
  };
  customer.revisions.push({ at: now(), field: key, from: prev?.value, to: value, reason });
  customer.measureVersion = (customer.measureVersion ?? 1) + 1;
  return customer;
}

/**
 * 从客户档案取数到成衣订单：
 * - 基础信息（姓名/联系方式/性别/身高/体重/分码）以客户档案为准；
 * - 客户档案里已实测的项写入订单，来源记为 customer；
 * - 未实测的项不覆盖订单自己的推荐值（衣长等随订单档位重算）；
 * - 取数后订单裁剪数据表作废，必须重新生成。
 */
export function applyCustomerToProfile(
  profile,
  customer,
  { reason = '取自客户档案', syncMeta = true } = {}
) {
  const prevCustomerId = profile.customerId ?? null;
  const prevSex = profile.meta?.sex;
  profile.meta = profile.meta ?? {};
  if (syncMeta) {
    for (const f of BODY_FIELDS) {
      if (customer.meta?.[f] !== undefined) profile.meta[f] = customer.meta[f];
    }
    for (const f of BODY_EXTRA_FIELDS) {
      if (customer.meta?.[f] !== undefined) profile.meta[f] = cloneExtra(customer.meta[f]);
    }
    profile.meta.bmi = r2(profile.meta.weight / (profile.meta.height / 100) ** 2);
  }
  profile.customerId = customer.customerId;
  refreshReference(profile);
  if (prevSex !== profile.meta.sex) {
    for (const key of Object.keys(profile.ease?.values ?? {})) {
      if (profile.ease.meta?.[key]?.source !== 'adjusted') {
        profile.ease.values[key] = recommendedEase(profile, key);
      }
    }
  }
  profile.measurements = profile.measurements ?? {};
  for (const key of CUSTOMER_MEASURE_ITEMS) {
    const cm = customer.measurements?.[key];
    const confirmed = cm && cm.source !== 'recommended';
    const prev = profile.measurements[key];
    if (confirmed) {
      if (prev?.value === cm.value && prev?.source === 'customer') continue;
      profile.measurements[key] = {
        ...(prev ?? {}),
        value: cm.value,
        source: 'customer',
        locked: false,
        updatedAt: now(),
      };
    } else if (prev?.source === 'customer') {
      // 客户档案里这一项已重置回推荐值，订单跟随回推荐值
      profile.measurements[key] = {
        ...prev,
        value: r1(profile.reference[key]),
        source: 'recommended',
        locked: false,
        updatedAt: now(),
      };
    }
  }
  // 衣长等随款式项已不进客户档案：旧订单上来源为 customer 的，转成订单自己的实测值
  for (const key of Object.keys(MEASURE_ITEMS)) {
    const it = profile.measurements[key];
    if (it && MEASURE_ITEMS[key].perGarment && it.source === 'customer') it.source = 'measured';
  }
  profile.measureVersion = (profile.measureVersion ?? 1) + 1;
  profile.cutSheet = null;
  profile.revisions = profile.revisions ?? [];
  profile.revisions.push({ at: now(), field: 'customer', from: prevCustomerId, to: customer.customerId, reason });
  return profile;
}

/**
 * 把订单上已确认（实测 / 取自客户档案）的量体数据与基础信息回写到客户档案。
 * 只回写非推荐项；返回更新的量体项数量。
 */
export function pushProfileToCustomer(profile, customer) {
  customer.meta = customer.meta ?? {};
  for (const f of BODY_FIELDS) {
    if (profile.meta?.[f] !== undefined) customer.meta[f] = profile.meta[f];
  }
  if (Number.isFinite(Number(customer.meta.height)) && Number.isFinite(Number(customer.meta.weight))) {
    customer.meta.bmi = r2(customer.meta.weight / (customer.meta.height / 100) ** 2);
  }
  refreshCustomerReference(customer);
  customer.measurements = customer.measurements ?? {};
  customer.revisions = customer.revisions ?? [];
  let changed = 0;
  for (const key of CUSTOMER_MEASURE_ITEMS) {
    const it = profile.measurements?.[key];
    if (!it || it.source === 'recommended') continue;
    const prev = customer.measurements[key];
    if (prev && prev.source !== 'recommended' && prev.value === it.value) continue;
    const value = r1(Number(it.value));
    customer.measurements[key] = {
      ...(prev ?? {}),
      value,
      source: 'measured',
      locked: false,
      updatedAt: now(),
    };
    customer.revisions.push({
      at: now(),
      field: key,
      from: prev?.value,
      to: value,
      reason: `回写自订单 ${profile.personId}`,
    });
    changed += 1;
  }
  if (changed) customer.measureVersion = (customer.measureVersion ?? 1) + 1;
  return changed;
}

/** 从已有订单生成一份客户档案（保留订单上已确认的量体项） */
export function customerFromProfile(profile, id) {
  const customer = createCustomer({ id, body: profile.meta });
  for (const f of BODY_EXTRA_FIELDS) {
    if (profile.meta?.[f] !== undefined) customer.meta[f] = cloneExtra(profile.meta[f]);
  }
  for (const key of CUSTOMER_MEASURE_ITEMS) {
    const it = profile.measurements?.[key];
    if (it && it.source !== 'recommended') {
      customer.measurements[key] = {
        ...customer.measurements[key],
        value: r1(it.value),
        source: 'measured',
        updatedAt: now(),
      };
    }
  }
  return customer;
}

/** 补齐旧客户档案缺失的字段与量体项（只补缺，不覆盖已有实测） */
export function ensureCustomerItems(customer) {
  migrateLegacyMeasures(customer);
  customer.customerId = customer.customerId ?? 'c0000';
  customer.meta = bodyOf(customer.meta ?? {});
  customer.measurements = customer.measurements ?? {};
  customer.reference = customer.reference ?? {};
  customer.revisions = customer.revisions ?? [];
  customer.measureVersion = customer.measureVersion ?? 1;
  const ref = recommend(customer.meta, LENGTH_TIER_DEFAULT[customer.meta.sex] ?? '中长');
  customer.meta.bmi = r2(ref.meta.bmi);
  // 旧档案里存过的衣长等随款式项：客户档案不再保留，读档时清掉
  for (const key of Object.keys(customer.measurements)) {
    if (MEASURE_ITEMS[key]?.perGarment) delete customer.measurements[key];
  }
  for (const key of Object.keys(customer.reference)) {
    if (MEASURE_ITEMS[key]?.perGarment) delete customer.reference[key];
  }
  for (const key of CUSTOMER_MEASURE_ITEMS) {
    if (!customer.measurements[key]) {
      customer.measurements[key] = {
        value: r1(ref[key]),
        source: 'recommended',
        confidence: r2(ref.meta.confidence),
        locked: false,
        updatedAt: now(),
      };
    }
    if (customer.reference[key] === undefined) customer.reference[key] = r1(ref[key]);
  }
  return customer;
}
