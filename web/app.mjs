/**
 * 网页端（M4）：三张表 + 闸门的界面层。
 * 直接复用 engine/ 下的引擎，不重复实现任何公式与规则。
 */
import {
  createProfile,
  refreshReference,
  setLengthTier,
  setMeasure,
  setEase,
  recommendedEase,
  resetMeasure,
  resetEase,
  resolveEase,
  buildCutSheet,
  signSheet,
  sheetTables,
  MEASURE_LABELS,
} from '../engine/core/profile.mjs';
import { gateDraft, gateFinal } from '../engine/core/gates.mjs';
import { draftMandarinJacket, MANDARIN_JACKET_DEFAULTS } from '../engine/styles/mandarinJacket.mjs';
import { draftMandarinVest, MANDARIN_VEST_DEFAULTS } from '../engine/styles/mandarinVest.mjs';
import { draftMamianSkirt, MAMIAN_SKIRT_DEFAULTS } from '../engine/styles/mamianSkirt.mjs';
import { renderSheet } from '../engine/core/svg.mjs';
import { recommend } from '../engine/core/measure.mjs';
import { mannequinSvg } from '../engine/core/mannequin.mjs';
import {
  createCustomer,
  setCustomerMeta,
  setCustomerMeasure,
  resetCustomerMeasure,
  applyCustomerToProfile,
  pushProfileToCustomer,
  customerFromProfile,
} from '../engine/core/customer.mjs';
import {
  profilesFrom,
  mergeProfiles,
  copyAsNewOrder,
  wrapProfile,
  wrapCustomer,
  wrapBackup,
  ensureShape,
  customersFrom,
  mergeCustomers,
  ensureCustomerShape,
} from './importer.mjs';
import {
  BODY_LIMITS,
  CUSTOMER_MEASURE_ITEMS,
  DEFAULT_STYLE,
  EASE_LABELS,
  EASE_RANGE,
  EASE_TIPS,
  FABRIC_WIDTH,
  LENGTH_TIERS,
  LENGTH_TIER_DEFAULT,
  MEASURE_ITEMS,
  STYLES,
  easeSuggestion,
} from '../engine/core/data.mjs';

const STORE = 'mukesewing.v1';
const REASONS = ['面料厚度', '活动量', '客户偏好', '遮蔽体型', '试身修正'];
const SEX_CN = { female: '女', male: '男' };

const MAX_IMAGES = 4; // 每类图片上限，避免 localStorage 超限
const MAX_IMAGE_SIDE = 1000; // 上传图片压缩后的最长边（px）
const IMAGE_QUALITY = 0.72;

const DEFAULT_META = {
  name: '',
  phone: '',
  sex: 'female',
  height: 158,
  weight: 52,
  size: 'S',
  fabricNote: '',
  designNote: '',
  fabricImages: [],
  designImages: [],
  bodyType: '',
  postureIssues: [],
  bodyNote: '',
  bodyImages: [],
};
const defaultMeta = () => ({
  ...DEFAULT_META,
  fabricImages: [],
  designImages: [],
  postureIssues: [],
  bodyImages: [],
});

/** 体型与体态预设标签，制衣时据此调整版型与放量 */
const BODY_TYPES = ['偏瘦', '匀称', '偏胖', '肥胖'];
const BODY_TAGS = ['骨盆前倾', '驼背', '含胸', '圆肩', '高低肩', '溜肩', '颈部前倾', '腹部突出', '臀型偏平'];

/** 放量项对应的净尺寸来源：量体项 key；袖口围取款式参数 CF，重叠无对应净尺寸 */
const EASE_MEASURE_KEY = { eB: 'B', eN: 'N', eA: 'A', eAH: 'AH', eUA: 'UA', eS: 'S', eW: 'W' };

/** 建档区的备注/图片块：kind 对应界面与图片字段前缀 */
const NOTE_BLOCKS = [
  {
    kind: 'fabric',
    title: '面料',
    noteKey: 'fabricNote',
    imgKey: 'fabricImages',
    placeholder: '面料名称、成分、克重、门幅、颜色、供应商等',
    imgLabel: '面料图片',
    imgHint: '可上传面料照片 / 色卡',
  },
  {
    kind: 'design',
    title: '设计思路',
    noteKey: 'designNote',
    imgKey: 'designImages',
    placeholder: '款式细节、工艺要求、客户想法、参考来源等',
    imgLabel: '上传设计图',
    imgHint: '可上传款式图 / 参考图',
  },
];

/** 客户身体图片与描述块（仅客户量体档案使用） */
const BODY_BLOCK = { kind: 'body', title: '身体图片', noteKey: 'bodyNote', imgKey: 'bodyImages' };
const blockFor = (kind) => NOTE_BLOCKS.find((b) => b.kind === kind) ?? (kind === 'body' ? BODY_BLOCK : null);

let db = loadDb();
let curId = db.ids[0] ?? null;
let curCustomerId = null; // 非空时主区域显示客户量体档案
let pendingStyle = DEFAULT_STYLE; // 建档前的款式选择
let pendingTier = null; // 建档前的衣长档位；null 表示跟着性别默认走
let pendingMeta = defaultMeta(); // 建档前的表单草稿，切款式/重绘不丢输入
let pendingCustomerId = null; // 建档前从客户档案取数的客户 id
let easeReason = REASONS[0];
let shownSnap = 0;
let uploadKind = null; // 当前触发文件选择的图片类别（fabric / design）
let noteSaveTimer = null;

const r1 = (v) => (Number.isFinite(Number(v)) ? (Math.round(Number(v) * 10) / 10).toFixed(1) : '—');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nowIso = () => new Date().toISOString().replace('T', ' ').slice(0, 16);

/**
 * 量体单分区：把量体项按登记表 group 连续归并。
 * 只有一行的分区不画小标题，避免马甲 / 马面裙那种短量体单被切碎。
 */
function measureSections(keys) {
  const sections = [];
  for (const k of keys) {
    const group = MEASURE_ITEMS[k]?.group ?? '';
    const last = sections[sections.length - 1];
    if (last && last.group === group) last.keys.push(k);
    else sections.push({ group, keys: [k] });
  }
  return sections;
}

/** 分区小标题行（colspan 跟随量体表列数） */
const groupRow = (group, cols) => `<tr class="grp"><td colspan="${cols}">${esc(group)}</td></tr>`;

/** 量体要点：悬停或点击小图标才展开，表格本身保持一行一项 */
const tipIcon = (k, tip = MEASURE_ITEMS[k]?.tip) =>
  tip ? `<span class="measure-tip" aria-label="量体要点：${esc(tip)}" data-tip="${esc(tip)}">?</span>` : '';

function loadDb() {
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem(STORE) ?? '{"ids":[],"data":{}}');
  } catch {
    return { ids: [], data: {} };
  }
  // 旧档案：款号 A / B 迁移，并补齐新增的量体项、放量项与档位
  stored.ids = (stored.ids ?? []).filter((id) => stored.data?.[id]);
  stored.data = stored.data ?? {};
  for (const id of Object.keys(stored.data)) {
    stored.data[id] = ensureShape(stored.data[id]);
  }
  // 客户量体档案：旧库没有该字段时补空
  stored.customers = stored.customers ?? { ids: [], data: {} };
  stored.customers.data = stored.customers.data ?? {};
  stored.customers.ids = (stored.customers.ids ?? []).filter((id) => stored.customers.data?.[id]);
  for (const id of Object.keys(stored.customers.data)) {
    stored.customers.data[id] = ensureCustomerShape(stored.customers.data[id]);
  }
  return stored;
}
function saveDb() {
  clearTimeout(noteSaveTimer);
  noteSaveTimer = null;
  try {
    localStorage.setItem(STORE, JSON.stringify(db));
    return true;
  } catch (e) {
    console.warn('存储失败（可能是图片或 SVG 快照过多）', e);
    return false;
  }
}

/** 备注输入防抖保存，避免图片较多时每次按键都序列化整个档案库 */
function saveNotesSoon() {
  clearTimeout(noteSaveTimer);
  noteSaveTimer = setTimeout(() => {
    noteSaveTimer = null;
    saveDb();
  }, 250);
}

window.addEventListener('beforeunload', () => {
  if (noteSaveTimer) saveDb();
});
const cur = () => (curId ? db.data[curId] : null);
const curCustomer = () => (curCustomerId ? db.customers.data[curCustomerId] : null);
const styleLabel = (styleKey) => STYLES[styleKey]?.label ?? STYLES[DEFAULT_STYLE].label;
const garmentNameOf = (p) => p?.meta?.garmentName || styleLabel(p?.styleKey ?? pendingStyle);
const customerNameOf = (c) => c?.meta?.name || c?.customerId || '未命名';
const bodyFieldsFrom = (c) => ({
  bodyType: c?.meta?.bodyType ?? '',
  postureIssues: Array.isArray(c?.meta?.postureIssues) ? [...c.meta.postureIssues] : [],
  bodyNote: c?.meta?.bodyNote ?? '',
  bodyImages: Array.isArray(c?.meta?.bodyImages) ? [...c.meta.bodyImages] : [],
});

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** 读取图片并压缩成 JPEG dataURL，控制 localStorage 占用 */
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', IMAGE_QUALITY));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片无法解析'));
    };
    img.src = url;
  });
}

function showLightbox(src) {
  const box = document.getElementById('lightbox');
  box.querySelector('img').src = src;
  box.hidden = false;
}

async function importJson(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    alert('文件不是合法 JSON');
    return;
  }
  const incoming = profilesFrom(data);
  const incomingCustomers = customersFrom(data);
  if (!incoming.length && !incomingCustomers.length) {
    alert('文件里没有可识别的档案（需要 MukeSewing 导出的 JSON）');
    return;
  }
  const reportC = mergeCustomers(db, incomingCustomers);
  // 客户档案重名改号后，订单里的关联 id 要跟着映射；文件里没带的关联一律解除，避免错连
  for (const p of incoming) {
    if (!p) continue;
    if (p.customerId && reportC.map[p.customerId]) p.customerId = reportC.map[p.customerId];
    else if (p.customerId) p.customerId = null;
  }
  const report = mergeProfiles(db, incoming);
  if (report.ids.length) {
    curId = report.ids[report.ids.length - 1];
    curCustomerId = null;
    shownSnap = 0;
  } else if (reportC.ids.length) {
    curCustomerId = reportC.ids[reportC.ids.length - 1];
  }
  saveDb();
  render();
  alert(
    `导入完成：成衣订单 新增 ${report.added}、重名改号 ${report.renamed}、跳过 ${report.skipped}；` +
      `客户档案 新增 ${reportC.added}、重名改号 ${reportC.renamed}、跳过 ${reportC.skipped}`
  );
}

const measureOf = (p) =>
  Object.fromEntries(Object.keys(MEASURE_LABELS).map((k) => [k, p.measurements[k].value]));

function tierOf(p) {
  return p.tier ?? LENGTH_TIER_DEFAULT[p.meta.sex] ?? '中长';
}

/** 取已有 pXXXX 的最大序号 +1，删除档案后新建也不会撞号 */
function nextProfileId() {
  const max = db.ids.reduce((m, id) => {
    const hit = /^p(\d+)$/.exec(id);
    return hit ? Math.max(m, Number(hit[1])) : m;
  }, 0);
  let n = max + 1;
  while (db.data['p' + String(n).padStart(4, '0')]) n += 1;
  return 'p' + String(n).padStart(4, '0');
}

/** 取已有 cXXXX 的最大序号 +1 */
function nextCustomerId() {
  const max = db.customers.ids.reduce((m, id) => {
    const hit = /^c(\d+)$/.exec(id);
    return hit ? Math.max(m, Number(hit[1])) : m;
  }, 0);
  let n = max + 1;
  while (db.customers.data['c' + String(n).padStart(4, '0')]) n += 1;
  return 'c' + String(n).padStart(4, '0');
}

function newCustomer() {
  const id = nextCustomerId();
  const c = createCustomer({ id, body: { sex: 'female', height: 158, weight: 52, size: 'S' } });
  db.customers.ids.push(id);
  db.customers.data[id] = c;
  curCustomerId = id;
  saveDb();
  return c;
}

function newProfile(meta, tier, customer = null) {
  const id = nextProfileId();
  const p = createProfile({ id, body: meta, styleKey: pendingStyle, tier: tier || undefined });
  p.styleParams = {
    mandarinJacket: { ...MANDARIN_JACKET_DEFAULTS },
    mandarinVest: { ...MANDARIN_VEST_DEFAULTS },
    mamianSkirt: { ...MAMIAN_SKIRT_DEFAULTS, fabric: FABRIC_WIDTH },
  };
  if (customer) applyCustomerToProfile(p, customer, { syncMeta: false });
  db.ids.push(id);
  db.data[id] = p;
  curId = id;
  curCustomerId = null;
  pendingMeta = defaultMeta();
  pendingTier = null;
  pendingCustomerId = null;
  saveDb();
  return p;
}

/** 基础信息（性别/身高/体重/分码）改动：写入 meta，并按 R1 只重算推荐项 */
function applyMeta(p, field, raw, silent = false) {
  const isNum = field === 'height' || field === 'weight';
  const value = isNum ? Number(raw) : raw;
  if (isNum && !Number.isFinite(value)) return true;
  const limit = BODY_LIMITS[field];
  if (limit && (value < limit[0] || value > limit[1])) {
    if (!silent) alert(`${field === 'height' ? '身高' : '体重'}需在 ${limit[0]}–${limit[1]} 之间`);
    return false;
  }
  const prevSex = p.meta.sex;
  p.meta[field] = value;
  if (!silent) {
    p.meta.bmi = Math.round((p.meta.weight / (p.meta.height / 100) ** 2) * 100) / 100;
    refreshReference(p); // 已实测/已锁定的项不动
    // 性别变了：没手工调整过的放量回到该性别的建议值
    if (field === 'sex' && prevSex !== value) {
      for (const key of Object.keys(p.ease.values)) {
        if (p.ease.meta?.[key]?.source !== 'adjusted') p.ease.values[key] = recommendedEase(p, key);
      }
    }
  }
  return true;
}

function makeDraft(p, styleKey, ease, style) {
  const measure = measureOf(p);
  if (styleKey === 'mamianSkirt') {
    return draftMamianSkirt({ measure, ease, style, fabric: style.fabric, sA: style.sA });
  }
  if (styleKey === 'mandarinVest') {
    return draftMandarinVest({ measure, ease, style });
  }
  return draftMandarinJacket({ measure, ease, style, sex: p.meta.sex });
}

function buildCurrent() {
  const p = cur();
  const styleKey = p.styleKey;
  const ease = { ...p.ease.values };
  const style = p.styleParams[styleKey];
  const draft = makeDraft(p, styleKey, ease, style);
  p.cutSheet = buildCutSheet({ profile: p, draft, ease, style });
  saveDb();
  render();
}

function draftCurrent() {
  const p = cur();
  const styleKey = p.cutSheet?.style ?? p.styleKey;
  const gate = gateDraft(p, styleKey);
  if (!gate.ok) return render();
  const sheet = p.cutSheet;
  const draft = makeDraft(p, sheet.style, sheet.easeValues, sheet.styleParams);
  const styleName = p.meta.garmentName || STYLES[sheet.style]?.label || STYLES[DEFAULT_STYLE].label;
  const who = [p.meta.name, p.personId].filter(Boolean).join(' · ');
  const svg = renderSheet({
    pieces: draft.pieces,
    title: `${styleName} · 净样${gate.warnings.length ? '（待实测）' : ''}`,
    subtitle: `${who} · ${p.meta.sex === 'male' ? '男' : '女'} ${p.meta.height}cm ${p.meta.weight}kg · 量体表 v${sheet.measurementVersion} · 1单位=1cm · 未含缝份`,
    tables: sheetTables(p, sheet),
  });
  p.snapshots = p.snapshots ?? [];
  p.snapshots.unshift({ at: nowIso(), v: sheet.measurementVersion, ok: draft.ok, signed: sheet.signoff.signed, svg });
  p.snapshots = p.snapshots.slice(0, 6);
  shownSnap = 0;
  saveDb();
  render();
}

/* ---------------- 渲染 ---------------- */

function render() {
  const c = curCustomer();
  const p = c ? null : cur();
  renderCustomerList(c);
  renderList(p);
  if (c) {
    document.getElementById('steps').innerHTML = customerView(c);
  } else {
    const html = [step1(p), step2(p)];
    if (p) html.push(step3(p), step4(p), step5(p));
    document.getElementById('steps').innerHTML = html.join('');
  }
  renderBadge(p, c);
  renderMannequin();
  renderPreview(p);
}

/** 量体表 → key: 数值 */
function measureValuesOf(measurements = {}) {
  return Object.fromEntries(
    Object.keys(MEASURE_LABELS).map((k) => [k, Number(measurements[k]?.value ?? measurements[k])])
  );
}

/** 用当前预览 meta 重算「推荐」量体项，让身高/体重/性别/分码的改动也实时反映到人台 */
function fillRecommendedValues(meta, measurements, values, tier) {
  const ref = recommend(
    {
      sex: meta.sex || 'female',
      height: Number(meta.height),
      weight: Number(meta.weight),
      size: meta.size || 'S',
    },
    tier
  );
  for (const k of Object.keys(MEASURE_LABELS)) {
    const src = measurements?.[k]?.source;
    if (!src || src === 'recommended') values[k] = Number(ref[k]);
  }
}

/** 把正在输入、尚未提交的基础信息叠加进人台预览 */
function overlayMannequinMeta(meta, mode) {
  const readNum = (sel, apply) => {
    const node = document.querySelector(sel);
    if (!node || node.value === '') return;
    const v = Number(node.value);
    if (Number.isFinite(v)) apply(v);
  };
  if (mode === 'customer') {
    readNum('[data-customer-meta="height"]', (v) => (meta.height = v));
    readNum('[data-customer-meta="weight"]', (v) => (meta.weight = v));
    const sexNode = document.querySelector('[data-customer-meta="sex"]');
    if (sexNode) meta.sex = sexNode.value;
    const sizeNode = document.querySelector('[data-customer-meta="size"]');
    if (sizeNode) meta.size = sizeNode.value;
    return;
  }
  const sexNode = document.querySelector('[data-meta="sex"]');
  if (sexNode) meta.sex = sexNode.value;
  const sizeNode = document.querySelector('[data-meta="size"]');
  if (sizeNode) meta.size = sizeNode.value;
  readNum('[data-meta="height"]', (v) => (meta.height = v));
  readNum('[data-meta="weight"]', (v) => (meta.weight = v));
}

/** 把正在输入、尚未提交的量体数值叠加进人台预览 */
function overlayMannequinMeasure(values, mode) {
  const sel = mode === 'customer' ? '[data-customer-measure]' : '[data-measure]';
  for (const node of document.querySelectorAll(sel)) {
    if (node.value === '') continue;
    const v = Number(node.value);
    if (!Number.isFinite(v)) continue;
    const key = mode === 'customer' ? node.dataset.customerMeasure : node.dataset.measure;
    values[key] = v;
  }
}

/** 人台预览：客户档案 / 成衣订单 / 建档草稿都按当前数据实时生成 */
function renderMannequin() {
  const box = document.getElementById('mannequinBox');
  const legend = document.getElementById('mannequinLegend');
  if (!box) return;
  const c = curCustomer();
  const p = c ? null : cur();
  try {
    let meta;
    let values;
    if (c) {
      meta = { ...c.meta };
      values = measureValuesOf(c.measurements);
      overlayMannequinMeta(meta, 'customer');
      fillRecommendedValues(meta, c.measurements, values, LENGTH_TIER_DEFAULT[meta.sex] ?? '中长');
      overlayMannequinMeasure(values, 'customer');
    } else if (p) {
      meta = { ...p.meta };
      values = measureValuesOf(p.measurements);
      overlayMannequinMeta(meta, 'order');
      fillRecommendedValues(meta, p.measurements, values, p.tier);
      overlayMannequinMeasure(values, 'order');
    } else {
      meta = { ...pendingMeta };
      overlayMannequinMeta(meta, 'draft');
      const pc = pendingCustomerId ? db.customers.data[pendingCustomerId] : null;
      const stored = pc ? pc.measurements : null;
      values = pc ? measureValuesOf(stored) : {};
      fillRecommendedValues(meta, stored, values, pendingTier ?? LENGTH_TIER_DEFAULT[meta.sex] ?? '中长');
    }
    box.innerHTML = mannequinSvg({ meta, measurements: values });
    legend.textContent = `${meta.sex === 'male' ? '男' : '女'} · 身高 ${r1(meta.height)}cm · 胸围 ${r1(values.B)} · 腰围 ${r1(values.W)} · 腹围 ${r1(values.A)} · 半肩宽 ${r1(values.S)} · 领围 ${r1(values.N)}`;
  } catch {
    box.innerHTML = '<p class="empty">填入有效身体数据后显示人台</p>';
    legend.textContent = '';
  }
}

const MANNEQUIN_SELECTOR =
  '[data-measure], [data-customer-measure], [data-meta="height"], [data-meta="weight"], [data-meta="size"], [data-meta="sex"], [data-customer-meta="height"], [data-customer-meta="weight"], [data-customer-meta="size"], [data-customer-meta="sex"]';
document.addEventListener(
  'input',
  (e) => {
    if (e.target.matches?.(MANNEQUIN_SELECTOR)) renderMannequin();
  },
  true
);
document.addEventListener(
  'change',
  (e) => {
    if (e.target.matches?.(MANNEQUIN_SELECTOR)) renderMannequin();
  },
  true
);

function renderCustomerList(activeC) {
  const ul = document.getElementById('customerList');
  ul.innerHTML = db.customers.ids
    .map((id) => {
      const c = db.customers.data[id];
      const on = activeC?.customerId === id ? 'on' : '';
      const measured = Object.values(c.measurements).filter((m) => m.source !== 'recommended').length;
      const orders = db.ids.filter((pid) => db.data[pid].customerId === id).length;
      const bits = [
        `${SEX_CN[c.meta.sex] ?? ''} ${c.meta.height}cm ${c.meta.weight}kg ${c.meta.size}`,
        `实测 ${measured} 项`,
        orders ? `${orders} 单` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      return `<li data-id="${id}" class="${on}">
        <span><span class="ptitle">${esc(customerNameOf(c))}</span><br><span class="pmeta">${bits}</span></span>
        <span class="del" data-act="del-customer" data-id="${id}">✕</span>
      </li>`;
    })
    .join('');
}

function renderList(p) {
  const ul = document.getElementById('profileList');
  ul.innerHTML = db.ids
    .map((id) => {
      const it = db.data[id];
      const on = id === curId && !curCustomerId ? 'on' : '';
      const fullName = [it.meta.name, garmentNameOf(it)].filter(Boolean).join('-');
      const title = fullName ? esc(fullName) : `<span class="pid">${id}</span>`;
      const bits = [
        it.meta.name ? id : '',
        it.customerId ? '客户 ' + it.customerId : '',
        it.originId ? '← ' + it.originId : '',
        `${SEX_CN[it.meta.sex] ?? ''} ${it.meta.height}cm ${it.meta.weight}kg ${it.meta.size}`,
      ]
        .filter(Boolean)
        .join(' · ');
      return `<li data-id="${id}" class="${on}">
        <span><span class="ptitle">${title}</span><br><span class="pmeta">${bits}</span></span>
        <span class="del" data-act="del" data-id="${id}">✕</span>
      </li>`;
    })
    .join('');
}

function renderBadge(p, c) {
  const b = document.getElementById('gateBadge');
  if (c) {
    b.className = 'badge idle';
    b.textContent = '客户档案';
    return;
  }
  if (!p) {
    b.className = 'badge idle';
    b.textContent = '未建档';
    return;
  }
  const g = gateDraft(p, p.cutSheet?.style ?? p.styleKey);
  b.className = 'badge ' + (g.ok ? (g.warnings.length ? 'warn' : 'ok') : 'bad');
  b.textContent = g.ok ? (g.warnings.length ? '可制版 · 有待实测项' : '可制版') : '闸门阻断';
}

function renderPreview(p) {
  const box = document.getElementById('svgBox');
  const dl = document.getElementById('download');
  const snaps = document.getElementById('snapList');
  const snap = p?.snapshots?.[shownSnap];
  if (!snap) {
    box.innerHTML = '<p class="empty">尚未制版</p>';
    dl.hidden = true;
    snaps.innerHTML = '';
    return;
  }
  box.innerHTML = snap.svg;
  dl.hidden = false;
  dl.href = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(snap.svg);
  dl.download = `${p.personId}-v${snap.v}.svg`;
  snaps.innerHTML =
    '<div style="font-size:11px;color:var(--ink-3);margin-bottom:4px">快照（旧版本只读保留）</div>' +
    p.snapshots
      .map(
        (s, i) =>
          `<div><span>v${s.v} · ${s.at}${s.signed ? ' · 已签核' : ''}</span>
           <a data-act="show-snap" data-i="${i}">${i === shownSnap ? '当前' : '查看'}</a></div>`
      )
      .join('');
}

function gateHtml(g, label) {
  if (!g) return '';
  const cls = g.ok ? 'ok' : 'bad';
  const head = g.ok ? '通过' : '阻断';
  const items = [
    ...g.blocking.map((x) => `<li><span class="fail">×</span> ${esc(x)}</li>`),
    ...g.warnings.map((x) => `<li>! ${esc(x)}</li>`),
  ].join('');
  return `<div class="gate ${cls}"><strong>${label}：${head}</strong>${items ? `<ul>${items}</ul>` : ''}</div>`;
}

/** 建档区的面料 / 设计思路备注与图片 */
function notesHtml(m) {
  const cards = NOTE_BLOCKS.map((b) => {
    const note = m[b.noteKey] ?? '';
    const images = m[b.imgKey] ?? [];
    const thumbs = images
      .map(
        (img) =>
          `<div class="thumb" data-act="view-image" data-kind="${b.kind}" data-id="${esc(img.id)}" title="${esc(img.name ?? '')}">
             <img src="${img.dataUrl}" alt="${esc(img.name ?? b.title)}">
             <button class="thumb-del" data-act="remove-image" data-kind="${b.kind}" data-id="${esc(img.id)}" title="删除">✕</button>
           </div>`
      )
      .join('');
    const addBtn =
      images.length < MAX_IMAGES
        ? `<button class="thumb-add" data-act="add-image" data-kind="${b.kind}">＋<span>${b.imgLabel}</span></button>`
        : '';
    return `<div class="note-card" data-note-card="${b.kind}">
      <div class="note-head"><span>${b.title}</span><span>${images.length}/${MAX_IMAGES} 张</span></div>
      <textarea data-note="${b.noteKey}" rows="3" placeholder="${b.placeholder}">${esc(note)}</textarea>
      <div class="thumbs">${thumbs}${addBtn}</div>
      <p class="hint" style="margin:0">${b.imgHint}，自动压缩后存本机</p>
    </div>`;
  }).join('');
  return `<div class="note-cards">${cards}</div>`;
}

/** 图片缩略图：资料卡与身体描述模块共用，只读时不显示删除按钮 */
function imageThumbsHtml(images, kind, readOnly = false) {
  return (images ?? [])
    .map(
      (img) =>
        `<div class="thumb" data-act="view-image" data-kind="${kind}" data-id="${esc(img.id)}" title="${esc(img.name ?? '')}">
           <img src="${img.dataUrl}" alt="${esc(img.name ?? '')}">
           ${readOnly ? '' : `<button class="thumb-del" data-act="remove-image" data-kind="${kind}" data-id="${esc(img.id)}" title="删除">✕</button>`}
         </div>`
    )
    .join('');
}

/** 订单量体步骤里的身体特征提示（来自客户档案） */
function bodySummaryHtml(m) {
  const postures = Array.isArray(m.postureIssues) ? m.postureIssues : [];
  const images = Array.isArray(m.bodyImages) ? m.bodyImages : [];
  if (!m.bodyType && !postures.length && !m.bodyNote && !images.length) return '';
  const tags = [
    m.bodyType ? `<span class="tag mes">体型：${esc(m.bodyType)}</span>` : '',
    ...postures.map((t) => `<span class="tag" style="margin-left:4px">${esc(t)}</span>`),
  ]
    .filter(Boolean)
    .join('');
  return `<div class="note-card" style="margin-bottom:12px">
    <div class="note-head"><span>身体特征与制衣调整</span><span>${images.length ? images.length + ' 张图片' : ''}</span></div>
    ${tags ? `<div>${tags}</div>` : ''}
    ${m.bodyNote ? `<p style="margin:0;white-space:pre-wrap">${esc(m.bodyNote)}</p>` : ''}
    ${images.length ? `<div class="thumbs">${imageThumbsHtml(images, 'body', true)}</div>` : ''}
  </div>`;
}

/* ---- 客户量体档案 ---- */
function customerView(c) {
  const m = c.meta;
  const sizes = ['S', 'M', 'L'];
  const postures = Array.isArray(m.postureIssues) ? m.postureIssues : [];
  const bodyImages = Array.isArray(m.bodyImages) ? m.bodyImages : [];
  const customerRow = (k) => {
    const it = c.measurements[k];
    const rec = r1(c.reference[k]);
    const measured = it.source !== 'recommended';
    const tag = measured ? '<span class="tag mes">实测</span>' : '<span class="tag rec">推荐</span>';
    const note = measured ? '客户实测' : '置信 ' + (it.confidence * 100).toFixed(0) + '%';
    return `<tr>
        <td style="white-space:nowrap">${MEASURE_LABELS[k]}<span style="color:var(--ink-3);font-size:11px;margin-left:4px">${k}</span>${tipIcon(k)}</td>
        <td style="width:96px"><input type="number" step="0.5" data-customer-measure="${k}" value="${it.value}"></td>
        <td>${tag}</td>
        <td style="color:var(--ink-3);font-size:11px">${note}
          <div style="margin-top:3px">推荐 ${rec}
            ${measured ? `<button class="btn ghost tiny" data-act="reset-customer-measure" data-key="${k}" title="重置为推荐值 ${rec}" style="margin-left:6px">重置</button>` : ''}
          </div>
        </td>
      </tr>`;
  };
  const rows = measureSections(CUSTOMER_MEASURE_ITEMS)
    .map((s) => (s.keys.length > 1 && s.group ? groupRow(s.group, 4) : '') + s.keys.map(customerRow).join(''))
    .join('');
  const orders = db.ids.filter((id) => db.data[id]?.customerId === c.customerId);
  const orderHtml = orders.length
    ? `<ul class="plist">${orders
        .map((id) => {
          const p = db.data[id];
          const title = [p.meta.name, garmentNameOf(p)].filter(Boolean).join('-') || id;
          return `<li data-open-order="${id}">
            <span><span class="ptitle">${esc(title)}</span><br><span class="pmeta">${id} · ${esc(styleLabel(p.styleKey))}</span></span>
          </li>`;
        })
        .join('')}</ul>`
    : '<p class="hint" style="margin:4px 0 0">还没有关联订单</p>';
  return `<section class="step done">
    <header><span class="n">客</span>客户量体档案 · ${esc(customerNameOf(c))}<span class="sub">最全身体数据，供多件成衣取用</span></header>
    <div class="body">
      <div class="grid">
        <div class="field"><label>姓名</label><input type="text" data-customer-meta="name" value="${esc(m.name ?? '')}" placeholder="客户姓名"></div>
        <div class="field"><label>联系方式</label><input type="text" data-customer-meta="phone" value="${esc(m.phone ?? '')}" placeholder="电话 / 微信"></div>
        <div class="field"><label>性别</label>
          <select data-customer-meta="sex">
            <option value="female" ${m.sex === 'female' ? 'selected' : ''}>女</option>
            <option value="male" ${m.sex === 'male' ? 'selected' : ''}>男</option>
          </select>
        </div>
        <div class="field"><label>身高 cm</label><input type="number" step="0.5" data-customer-meta="height" value="${m.height}"></div>
        <div class="field"><label>体重 kg</label><input type="number" step="0.5" data-customer-meta="weight" value="${m.weight}"></div>
        <div class="field"><label>分码</label>
          <select data-customer-meta="size">${sizes.map((s) => `<option ${m.size === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
        </div>
      </div>
      <p class="hint">BMI ${m.bmi} · 改基础信息只重算「推荐」项，已实测项不动。订单可从这里取数，也可回写更新。</p>
      <div class="note-card" style="margin-top:12px">
        <div class="note-head"><span>身体图片与描述</span><span>${bodyImages.length}/${MAX_IMAGES} 张</span></div>
        <div class="grid">
          <div class="field"><label>体型</label>
            <select data-customer-meta="bodyType">
              <option value="" ${!m.bodyType ? 'selected' : ''}>未填写</option>
              ${BODY_TYPES.map((t) => `<option ${m.bodyType === t ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="field"><label>体态 / 体型特征（可多选）</label>
          <div class="chips">${BODY_TAGS.map((t) => `<span class="chip ${postures.includes(t) ? 'on' : ''}" data-body-tag="${t}">${t}</span>`).join('')}</div>
        </div>
        <textarea data-customer-meta="bodyNote" rows="3" placeholder="身体描述：骨盆前倾、驼背、胖瘦、肩型、腹部/臀部特征等，以及制衣时需要注意的调整">${esc(m.bodyNote ?? '')}</textarea>
        <div class="thumbs">${imageThumbsHtml(bodyImages, 'body')}${
          bodyImages.length < MAX_IMAGES
            ? `<button class="thumb-add" data-act="add-image" data-kind="body">＋<span>身体图片</span></button>`
            : ''
        }</div>
        <p class="hint" style="margin:0">身体图片自动压缩后存本机；制衣时据此调整版型与放量</p>
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn primary" data-act="new-order-for-customer">为这位客户新建订单</button>
        <span class="hint" style="margin:0">新订单自动带入已实测的身体数据</span>
      </div>
      <div style="margin-top:14px">
        <div class="side-head" style="margin-bottom:6px">身体数据（不含衣长等随款式项）<span style="font-weight:400;color:var(--ink-3)">实测项会带入订单</span></div>
        <table><thead><tr><th>部位</th><th>值 cm</th><th>来源</th><th>备注</th></tr></thead><tbody>${rows}</tbody></table>
      </div>
      <div style="margin-top:14px">
        <div class="side-head" style="margin-bottom:6px">关联成衣订单</div>
        ${orderHtml}
      </div>
    </div>
  </section>`;
}

/* ---- 步骤 1 ---- */
function step1(p) {
  const m = p?.meta ?? pendingMeta;
  const styleKey = p?.styleKey ?? pendingStyle;
  const styleChips = Object.entries(STYLES)
    .map(([k, s]) => `<span class="chip ${styleKey === k ? 'on' : ''}" data-style-key="${k}">${s.label}</span>`)
    .join('');
  // 已有档案时联系方式即时生效（不触发表格重算）；建档时随表单一起提交
  const attr = (f) => (p ? `data-contact="${f}"` : `data-meta="${f}"`);
  const linkedId = p ? p.customerId ?? '' : pendingCustomerId ?? '';
  const customerOpts = [
    `<option value="">${p ? '不关联（独立订单）' : '手动填写（不关联客户档案）'}</option>`,
    ...db.customers.ids.map((id) => {
      const c = db.customers.data[id];
      return `<option value="${id}" ${id === linkedId ? 'selected' : ''}>${esc(customerNameOf(c))} · ${id}</option>`;
    }),
  ].join('');
  const customerActions = p
    ? p.customerId
      ? `<button class="btn ghost tiny" data-act="pull-customer">从客户档案重新填入</button>
         <button class="btn ghost tiny" data-act="push-customer">回写客户档案</button>`
      : `<button class="btn ghost tiny" data-act="save-customer">存为客户档案</button>`
    : '';
  const linkedNote =
    p && p.customerId && !db.customers.data[p.customerId]
      ? '<span class="tag err">关联的客户档案本机已不存在</span>'
      : '';
  return `<section class="step done">
    <header><span class="n">1</span>建档 · 客户与款式<span class="sub">先定款式，再填量体</span></header>
    <div class="body">
      <div class="field" style="margin-bottom:10px"><label>客户量体档案</label>
        <div class="row" style="margin:0;flex-wrap:wrap">
          <select data-customer-select style="max-width:240px">${customerOpts}</select>
          ${customerActions}
          ${linkedNote}
        </div>
        <p class="hint" style="margin:4px 0 0">${
          p
            ? p.customerId
              ? '已关联客户档案：已实测项取自客户档案（来源记为「客户档案」），改完可回写更新档案'
              : '可选客户档案带入已实测数据，也可保持独立手动填写'
            : '选择客户档案会带入基础信息与已实测数据；不选则和以前一样手动填写'
        }</p>
      </div>
      <div class="grid">
        <div class="field"><label>姓名</label><input type="text" ${attr('name')} value="${esc(m.name ?? '')}" placeholder="客户姓名"></div>
        <div class="field"><label>联系方式</label><input type="text" ${attr('phone')} value="${esc(m.phone ?? '')}" placeholder="电话 / 微信"></div>
        <div class="field"><label>性别</label>
          <select data-meta="sex">
            <option value="female" ${m.sex === 'female' ? 'selected' : ''}>女</option>
            <option value="male" ${m.sex === 'male' ? 'selected' : ''}>男</option>
          </select>
        </div>
      </div>
      <hr class="divider" />
      <div class="field" style="margin-bottom:10px"><label>款式（基础版型）</label><div class="chips">${styleChips}</div></div>
      <div class="field" style="margin-bottom:10px"><label>成衣名</label><input type="text" ${attr('garmentName')} value="${esc(garmentNameOf(p))}" placeholder="默认款式名"></div>
      ${notesHtml(m)}
    </div>
  </section>`;
}

/* ---- 步骤 2 ---- */
function step2(p) {
  const m = p?.meta ?? pendingMeta;
  const styleKey = p?.styleKey ?? pendingStyle;
  const spec = STYLES[styleKey] ?? STYLES[DEFAULT_STYLE];
  const sizes = ['S', 'M', 'L'];
  const hasLength = spec.measureItems.includes('BL');
  const tierVal = p ? tierOf(p) : pendingTier ?? LENGTH_TIER_DEFAULT[m.sex] ?? '中长';
  const tierHtml = hasLength
    ? `<div class="field"><label>衣长档位</label><select data-tier>${Object.keys(LENGTH_TIERS)
        .map((o) => `<option ${o === tierVal ? 'selected' : ''}>${o}</option>`)
        .join('')}</select></div>`
    : '';
  const bodyHtml = `<div class="grid">
    <div class="field"><label>身高 cm</label><input type="number" step="0.5" data-meta="height" value="${m.height}"></div>
    <div class="field"><label>体重 kg</label><input type="number" step="0.5" data-meta="weight" value="${m.weight}"></div>
    <div class="field"><label>分码</label>
      <select data-meta="size">${sizes.map((s) => `<option ${m.size === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
    </div>
    ${tierHtml}
  </div>`;
  const actionHtml = p
    ? `<div class="row">
        <button class="btn ghost" data-act="refresh">重算参考值</button>
        <span class="hint" style="margin:0">改基础信息即时生效，只重算「推荐」项</span>
      </div>
      <p class="hint">BMI ${p.meta.bmi} · 参考值置信度 ${(p.measurements.B.confidence * 100).toFixed(0)}%${hasLength ? ` · 衣长 ${r1(p.measurements.BL.value)}（${p.measurements.BL.source === 'recommended' ? '档位推荐' : '已实测'}）` : ''}。重算不覆盖已实测项（R1）。</p>`
    : `<div class="row">
        <button class="btn primary" data-act="create">建档并推算</button>
        <span class="hint" style="margin:0">填写身高/体重/分码后建档，按「${esc(spec.label)}」生成参考量体表</span>
      </div>`;
  const measureHtml = !p
    ? ''
    : (() => {
        const required = new Set(spec.required);
        const measureRow = (k) => {
          const it = p.measurements[k];
          const tag =
            it.source === 'recommended'
              ? '<span class="tag rec">推荐</span>'
              : it.source === 'customer'
                ? '<span class="tag mes">客户档案</span>'
                : '<span class="tag mes">实测</span>';
          const rec = r1(p.reference[k]);
          const changed = it.source !== 'recommended' || Number(it.value) !== Number(p.reference[k]);
          const note =
            it.source === 'recommended'
              ? '置信 ' + (it.confidence * 100).toFixed(0) + '%'
              : it.source === 'customer'
                ? '取自客户档案'
                : '手工录入';
          const role = required.has(k) ? '' : '<span class="tag" style="margin-left:4px">仅记录</span>';
          return `<tr>
              <td style="white-space:nowrap">${MEASURE_LABELS[k]}<span style="color:var(--ink-3);font-size:11px;margin-left:4px">${k}</span>${tipIcon(k)}</td>
              <td style="width:96px"><input type="number" step="0.5" data-measure="${k}" value="${it.value}"></td>
              <td>${tag}${role}</td>
              <td style="color:var(--ink-3);font-size:11px">${note}
                <div style="margin-top:3px">推荐 ${rec}
                  ${changed ? `<button class="btn ghost tiny" data-act="reset-measure" data-key="${k}" title="重置为推荐值 ${rec}" style="margin-left:6px">重置</button>` : ''}
                </div>
              </td>
            </tr>`;
        };
        const rows = measureSections(spec.measureItems)
          .map((s) => (s.keys.length > 1 && s.group ? groupRow(s.group, 4) : '') + s.keys.map(measureRow).join(''))
          .join('');
        const lengthHint = hasLength ? ` · 衣长按「${tierOf(p)}」档推荐（档位在建档里改）` : '';
        return `<div style="margin-top:14px">
          <table><thead><tr><th>部位</th><th>值 cm</th><th>来源</th><th>备注</th></tr></thead><tbody>${rows}</tbody></table>
          <p class="hint">仅记录项参与存档与工艺单，不进本版公式${lengthHint}。</p>
        </div>`;
      })();
  return `<section class="step done">
    <header><span class="n">2</span>量体 · ${esc(spec.label)}<span class="sub">${p ? '只列本款式所需项，改过即记实测' : '填写基础信息后建档'}</span></header>
    <div class="body">
      ${p ? bodySummaryHtml(p.meta) : ''}
      ${bodyHtml}
      ${actionHtml}
      ${measureHtml}
    </div>
  </section>`;
}

/* ---- 步骤 3 ---- */
function step3(p) {
  const spec = STYLES[p.styleKey] ?? STYLES[DEFAULT_STYLE];
  const rows = spec.easeItems
    .map((k) => {
      const meta = p.ease.meta?.[k] ?? {};
      const [lo, hi] = EASE_RANGE[k] ?? [];
      const sug = easeSuggestion(p.styleKey, p.meta.sex, k);
      const rec = recommendedEase(p, k);
      const changed = meta.source === 'adjusted' || Number(p.ease.values[k]) !== Number(rec);
      const src = meta.source === 'adjusted'
        ? `<span class="tag mes">调整</span> <span style="color:var(--ink-3);font-size:11px">${esc(meta.reason ?? '')}</span>`
        : `<span class="tag">基线</span>`;
      const rangeText = sug ? `建议 ${sug.min}~${sug.max}` : `${lo}~${hi}`;
      const measureKey = EASE_MEASURE_KEY[k];
      const net = measureKey ? p.measurements[measureKey]?.value : undefined;
      const netText = net === undefined || net === null || !Number.isFinite(Number(net)) ? '—' : r1(net);
      const netTitle = measureKey ? '量体表数值，只读' : '无对应净尺寸';
      return `<tr>
        <td>${EASE_LABELS[k]}<span style="color:var(--ink-3);font-size:11px;margin-left:4px">${k}</span>${tipIcon(k, EASE_TIPS[k])}</td>
        <td class="num" style="width:62px;color:var(--ink-2)" title="${netTitle}">${netText}</td>
        <td style="width:88px"><input type="number" step="0.5" data-ease="${k}" value="${p.ease.values[k]}"></td>
        <td style="width:76px;color:var(--ink-3);font-size:11px">${rangeText}</td>
        <td>${src}
          <div style="color:var(--ink-3);font-size:11px;margin-top:3px">推荐 ${rec}
            ${changed ? `<button class="btn ghost tiny" data-act="reset-ease" data-key="${k}" title="重置为推荐值 ${rec}" style="margin-left:6px">重置</button>` : ''}
          </div>
        </td>
      </tr>`;
    })
    .join('');
  return `<section class="step done">
    <header><span class="n">3</span>放量 · ${esc(spec.label)}<span class="sub">只放围度，逐部位可调</span></header>
    <div class="body">
      <table><thead><tr><th>部位</th><th class="num">量体</th><th>放量</th><th>建议 / 范围</th><th>来源</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="row">
        <span style="font-size:11px;color:var(--ink-3)">修改理由</span>
        <select data-ease-reason style="width:140px">${REASONS.map((r) => `<option ${r === easeReason ? 'selected' : ''}>${r}</option>`).join('')}</select>
        <span class="hint" style="margin:0">只有胸围给了建议区间，其余项按基线起步；改放量必须记理由</span>
      </div>
    </div>
  </section>`;
}

/* ---- 步骤 4 ---- */
function step4(p) {
  const key = p.styleKey;
  const sp = p.styleParams[key];
  const spec = STYLES[key] ?? STYLES[DEFAULT_STYLE];

  const fields =
    key === DEFAULT_STYLE
      ? [
          ['CF', '袖口围'],
          ['eH', '单侧撇摆'],
          ['wIn', '单侧收腰（女装）'],
          [
            'dBN',
            '后领深',
            '女性 1.1~1.5；男性 1.8~2.3；老年人 2~2.5。体态问题严重（驼背、颈前倾）需要加深',
          ],
        ]
      : key === 'mandarinVest'
        ? [
            ['eH', '单侧撇摆'],
            ['k', '袖窿深定数'],
            ['hS', '落肩量'],
            ['d', '后片加放'],
          ]
        : [
            ['L', '裙长'],
            ['pw', '裙门宽'],
            ['n', '单侧褶数'],
            ['r', '褶深比'],
            ['hW', '腰头高'],
            ['fabric', '布幅'],
          ];

  const paramHtml = fields
    .map(
      ([f, label, tip]) =>
        `<div class="field"><label>${label}${tip ? tipIcon(null, tip) : ''}</label><input type="number" step="0.5" data-style="${f}" value="${sp[f]}"></div>`
    )
    .join('');

  return `<section class="step done">
    <header><span class="n">4</span>裁剪数据 · ${esc(spec.label)}<span class="sub">净尺寸 + 放量 → 成品规格</span></header>
    <div class="body">
      <div class="side-head" style="margin-bottom:8px">款式在步骤 1 选定
        <span style="font-weight:400;color:var(--ink-3)">${
          key === DEFAULT_STYLE
            ? '衣长/后领高/半肩袖长在量体表里'
            : key === 'mandarinVest'
              ? '衣长/领围/胸围/半肩宽在量体表里'
              : '腰口净尺寸取量体表的腰围'
        }</span>
      </div>
      <div class="grid">${paramHtml}</div>
      <div class="row"><button class="btn" data-act="build">生成裁剪数据表</button>
        <button class="btn ghost" data-act="copy-order">复制为新订单</button>
        <span class="hint" style="margin:0">改了量体、放量或款式参数后必须重新生成</span></div>
      ${sheetHtml(p)}
    </div>
  </section>`;
}

function sheetHtml(p) {
  const s = p.cutSheet;
  if (!s) return '';
  const stale = s.measurementVersion !== p.measureVersion;
  const staleTag = stale
    ? `<span class="tag err">已过期：量体表 v${p.measureVersion}</span>`
    : `<span class="tag mes">基于 v${s.measurementVersion}</span>`;
  const rows = s.rows
    .map(
      (r) => `<tr class="${stale ? 'stale' : ''}">
      <td>${esc(r.part)}</td>
      <td class="num">${r.net === null ? '—' : r1(r.net)}</td>
      <td class="num">${typeof r.ease === 'number' ? (r.ease > 0 ? '+' : '') + r.ease : esc(r.ease ?? '—')}</td>
      <td class="num"><strong>${r1(r.finished)}</strong></td>
    </tr>`
    )
    .join('');
  const derived = s.derived
    .map((d) => `<tr><td>${esc(d.part)}</td><td class="num">${esc(d.value)}</td></tr>`)
    .join('');
  const checks = s.checks
    .map(
      (c) => `<tr><td>${c.key}</td><td>${esc(c.name)}</td>
      <td class="num">${r1(c.actual)}</td><td class="num">${r1(c.expect)}</td>
      <td>${c.pass ? '<span class="pass">✓</span>' : '<span class="fail">✗</span>'}</td></tr>`
    )
    .join('');
  const part = s.style === 'mamianSkirt' ? '腰围' : '胸围';
  const row = s.rows.find((r) => r.part === part);
  return `
  <div style="margin-top:14px">
    <div class="side-head" style="margin-bottom:6px">裁剪数据表 ${staleTag}
      ${s.signoff.signed ? '<span class="tag mes">已签核</span>' : '<span class="tag rec">未签核</span>'}
    </div>
    <table><thead><tr><th>部位</th><th class="num">净尺寸</th><th class="num">放量</th><th class="num">成品尺寸</th></tr></thead><tbody>${rows}</tbody></table>
  </div>
  <div style="margin-top:12px">
    <div class="side-head" style="margin-bottom:6px">派生量<span style="font-weight:400;color:var(--ink-3)">只读，由公式决定</span></div>
    <table><tbody>${derived}</tbody></table>
  </div>
  <div style="margin-top:12px">
    <div class="side-head" style="margin-bottom:6px">校验</div>
    <table><thead><tr><th>编号</th><th>项目</th><th class="num">实际</th><th class="num">期望</th><th></th></tr></thead><tbody>${checks}</tbody></table>
  </div>
  <div class="row">
    <span style="font-size:11px;color:var(--ink-3)">成品${part}反解</span>
    <input type="number" step="0.5" data-resolve="finished" style="width:90px" value="${row ? r1(row.finished) : ''}">
    <button class="btn ghost tiny" data-act="resolve" data-part="${part}">反解放量</button>
    ${s.signoff.signed ? '<span class="tag mes">已签核</span>' : '<button class="btn tiny" data-act="sign">签核</button>'}
  </div>
  <p class="hint">反解不会改成品尺寸，而是回写放量表（R3）；改完需重新生成裁剪数据表。</p>`;
}

/* ---- 步骤 5 ---- */
function step5(p) {
  const key = p.cutSheet?.style ?? p.styleKey;
  const gate = gateDraft(p, key);
  const checksOk = p.cutSheet ? p.cutSheet.checks.every((c) => c.severity !== 'error' || c.pass) : false;
  const final = p.cutSheet ? gateFinal(p, checksOk) : null;
  return `<section class="step done">
    <header><span class="n">5</span>制版<span class="sub">闸门通过才出图</span></header>
    <div class="body">
      ${gateHtml(gate, '制版闸门')}
      ${final ? gateHtml(final, '定版闸门') : ''}
      <div class="row">
        <button class="btn primary" data-act="draft" ${gate.ok ? '' : 'disabled'}>制版出图</button>
        <span class="hint" style="margin:0">出图只读裁剪数据表（R4）；每次出图登记一个只读快照</span>
      </div>
    </div>
  </section>`;
}

/* ---------------- 交互 ---------------- */

document.addEventListener('click', (e) => {
  // 量体要点图标：点击展开/收起，点别处自动收起（触屏没有 hover）
  const tipEl = e.target.closest('.measure-tip');
  for (const el of document.querySelectorAll('.measure-tip.on')) {
    if (el !== tipEl) el.classList.remove('on');
  }
  if (tipEl) {
    tipEl.classList.toggle('on');
    return;
  }
  const del = e.target.closest('[data-act="del"]');
  if (del) {
    const id = del.dataset.id;
    if (!confirm(`删除档案 ${id}？`)) return;
    db.ids = db.ids.filter((x) => x !== id);
    delete db.data[id];
    if (curId === id) curId = db.ids[0] ?? null;
    saveDb();
    render();
    return;
  }
  const delC = e.target.closest('[data-act="del-customer"]');
  if (delC) {
    const id = delC.dataset.id;
    const linked = db.ids.filter((pid) => db.data[pid].customerId === id).length;
    const tip = linked
      ? `删除客户档案 ${id}？有 ${linked} 件订单关联，订单内已填入的数据会保留，但会解除关联。`
      : `删除客户档案 ${id}？`;
    if (!confirm(tip)) return;
    for (const pid of db.ids) {
      if (db.data[pid].customerId === id) db.data[pid].customerId = null;
    }
    db.customers.ids = db.customers.ids.filter((x) => x !== id);
    delete db.customers.data[id];
    if (curCustomerId === id) curCustomerId = db.customers.ids[0] ?? null;
    saveDb();
    render();
    return;
  }
  const cli = e.target.closest('#customerList li');
  if (cli) {
    curCustomerId = cli.dataset.id;
    render();
    return;
  }
  const openOrder = e.target.closest('[data-open-order]');
  if (openOrder) {
    curId = openOrder.dataset.openOrder;
    curCustomerId = null;
    shownSnap = 0;
    render();
    return;
  }
  const li = e.target.closest('#profileList li');
  if (li) {
    curId = li.dataset.id;
    curCustomerId = null;
    shownSnap = 0;
    render();
    return;
  }
  const bodyTag = e.target.closest('.chip[data-body-tag]');
  if (bodyTag) {
    const c = curCustomer();
    if (!c) return;
    const tag = bodyTag.dataset.bodyTag;
    const list = Array.isArray(c.meta.postureIssues) ? c.meta.postureIssues : [];
    c.meta.postureIssues = list.includes(tag) ? list.filter((x) => x !== tag) : [...list, tag];
    saveDb();
    render();
    return;
  }
  const chipStyle = e.target.closest('.chip[data-style-key]');
  if (chipStyle) {
    const p = curCustomer() ? null : cur();
    const key = chipStyle.dataset.styleKey;
    if (p) {
      if (p.styleKey !== key) {
        const prevLabel = styleLabel(p.styleKey);
        p.styleKey = key;
        p.cutSheet = null; // 换款式＝换一件衣服，裁剪数据表必须重新生成
        // 成衣名未改过时，跟随新的基础版型名
        if (!p.meta.garmentName || p.meta.garmentName === prevLabel) p.meta.garmentName = styleLabel(key);
        // 新款式若缺放量项，用该款式的默认值补齐
        for (const k of STYLES[key]?.easeItems ?? []) {
          if (p.ease.values[k] === undefined) p.ease.values[k] = recommendedEase(p, k);
        }
        saveDb();
      }
    } else {
      const prevLabel = styleLabel(pendingStyle);
      pendingStyle = key;
      if (!pendingMeta.garmentName || pendingMeta.garmentName === prevLabel) {
        pendingMeta.garmentName = styleLabel(key);
      }
    }
    render();
    return;
  }
  const act = e.target.closest('[data-act]');
  if (!act) return;
  const p = curCustomer() ? null : cur();
  const c = curCustomer();
  switch (act.dataset.act) {
    case 'new': {
      const prev = curCustomer() ? null : cur();
      if (prev) pendingStyle = prev.styleKey;
      curId = null;
      curCustomerId = null;
      pendingMeta = defaultMeta();
      pendingTier = null;
      pendingCustomerId = null;
      render();
      break;
    }
    case 'new-customer': {
      newCustomer();
      render();
      break;
    }
    case 'new-order-for-customer': {
      if (!c) break;
      curId = null;
      curCustomerId = null;
      pendingMeta = defaultMeta();
      Object.assign(pendingMeta, {
        name: c.meta.name ?? '',
        phone: c.meta.phone ?? '',
        sex: c.meta.sex,
        height: c.meta.height,
        weight: c.meta.weight,
        size: c.meta.size,
        garmentName: styleLabel(pendingStyle),
        ...bodyFieldsFrom(c),
      });
      pendingTier = null;
      pendingCustomerId = c.customerId;
      render();
      break;
    }
    case 'create': {
      const tierNode = document.querySelector('[data-tier]');
      const customer = pendingCustomerId ? db.customers.data[pendingCustomerId] : null;
      try {
        newProfile({ ...pendingMeta, ...readMeta(null) }, tierNode ? tierNode.value : pendingTier, customer);
      } catch (err) {
        alert(err.message);
      }
      render();
      break;
    }
    case 'pull-customer': {
      if (!p) break;
      const pc = db.customers.data[p.customerId];
      if (!pc) {
        alert('关联的客户档案本机已不存在，无法重新填入');
        break;
      }
      if (p.cutSheet && !confirm('从客户档案重新填入会使当前裁剪数据表作废，继续？')) break;
      applyCustomerToProfile(p, pc);
      saveDb();
      render();
      break;
    }
    case 'push-customer': {
      if (!p) break;
      const pc = db.customers.data[p.customerId];
      if (!pc) {
        alert('关联的客户档案本机已不存在，无法回写');
        break;
      }
      const n = pushProfileToCustomer(p, pc);
      saveDb();
      render();
      alert(n ? `已把 ${n} 项量体数据回写到客户档案 ${pc.customerId}` : '客户档案已是最新，无需回写');
      break;
    }
    case 'save-customer': {
      if (!p) break;
      const cid = nextCustomerId();
      const nc = customerFromProfile(p, cid);
      nc.customerId = cid;
      db.customers.ids.push(cid);
      db.customers.data[cid] = nc;
      p.customerId = cid;
      saveDb();
      render();
      alert(`已存为客户档案 ${cid}（${nc.meta.name || '未命名'}），后续订单可直接从该档案取数`);
      break;
    }
    case 'reset-customer-measure': {
      if (!c) break;
      resetCustomerMeasure(c, act.dataset.key);
      saveDb();
      render();
      break;
    }
    case 'refresh':
      refreshReference(cur());
      saveDb();
      render();
      break;
    case 'reset-measure':
      resetMeasure(p, act.dataset.key);
      saveDb();
      render();
      break;
    case 'reset-ease':
      resetEase(p, act.dataset.key);
      saveDb();
      render();
      break;
    case 'build':
      buildCurrent();
      break;
    case 'sign':
      signSheet(p, '裁缝');
      saveDb();
      render();
      break;
    case 'draft':
      draftCurrent();
      break;
    case 'resolve': {
      const input = document.querySelector('[data-resolve="finished"]');
      const part = act.dataset.part;
      const style = p.styleParams[p.styleKey];
      try {
        resolveEase(p, part, Number(input.value), style);
        saveDb();
        render();
      } catch (err) {
        alert(err.message);
      }
      break;
    }
    case 'export-one': {
      if (c) {
        const safe = (c.meta.name ?? '').replace(/[\\/:*?"<>|\s]/g, '');
        download(`${c.customerId}${safe ? '-' + safe : ''}-customer.json`, JSON.stringify(wrapCustomer(c), null, 2));
        break;
      }
      if (!p) {
        alert('先建档');
        break;
      }
      const safe = (p.meta.name ?? '').replace(/[\\/:*?"<>|\s]/g, '');
      const linked = p.customerId ? db.customers.data[p.customerId] ?? null : null;
      download(
        `${p.personId}${safe ? '-' + safe : ''}.json`,
        JSON.stringify(wrapProfile(p, linked), null, 2)
      );
      break;
    }
    case 'export-all': {
      if (!db.ids.length && !db.customers.ids.length) {
        alert('还没有档案');
        break;
      }
      const day = new Date().toISOString().slice(0, 10);
      download(`mukesewing-backup-${day}.json`, JSON.stringify(wrapBackup(db), null, 2));
      break;
    }
    case 'copy-order': {
      if (!p) {
        alert('先建档');
        break;
      }
      const saved = p.personId;
      const id = copyAsNewOrder(db, p);
      curId = id;
      curCustomerId = null;
      shownSnap = 0;
      saveDb();
      render();
      alert(`已复制为新订单 ${id}（沿用 ${saved} 的量体与放量，裁剪数据表与纸样需重新生成）`);
      break;
    }
    case 'import':
      document.getElementById('importFile').click();
      break;
    case 'add-image': {
      uploadKind = act.dataset.kind;
      const fileInput = document.getElementById('noteImageFile');
      fileInput.value = '';
      fileInput.click();
      break;
    }
    case 'remove-image': {
      const block = blockFor(act.dataset.kind);
      if (!block) break;
      const target = act.dataset.kind === 'body' ? (c ? c.meta : p ? p.meta : pendingMeta) : p ? p.meta : pendingMeta;
      const list = target[block.imgKey] ?? [];
      const next = list.filter((img) => img.id !== act.dataset.id);
      if (next.length === list.length) break;
      target[block.imgKey] = next;
      if (c || p) saveDb();
      render();
      break;
    }
    case 'view-image': {
      const block = blockFor(act.dataset.kind);
      if (!block) break;
      const target = act.dataset.kind === 'body' ? (c ? c.meta : p ? p.meta : pendingMeta) : p ? p.meta : pendingMeta;
      const img = (target[block.imgKey] ?? []).find((x) => x.id === act.dataset.id);
      if (img) showLightbox(img.dataUrl);
      break;
    }
    case 'show-snap':
      shownSnap = Number(act.dataset.i);
      renderPreview(p);
      break;
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  const c = curCustomer();
  if (t.dataset.customerMeta) {
    if (!c) return;
    try {
      setCustomerMeta(c, t.dataset.customerMeta, t.value);
      saveDb();
    } catch (err) {
      alert(err.message);
    }
    render();
    return;
  }
  if (t.dataset.customerMeasure) {
    if (!c) return;
    try {
      setCustomerMeasure(c, t.dataset.customerMeasure, Number(t.value), '客户实测');
      saveDb();
    } catch (err) {
      alert(err.message);
    }
    render();
    return;
  }
  if (t.dataset.customerSelect !== undefined) {
    const id = t.value || null;
    const target = c ? null : cur();
    if (target) {
      if (!id) {
        target.customerId = null;
        saveDb();
        render();
        return;
      }
      const pc = db.customers.data[id];
      if (!pc) {
        alert('找不到客户档案');
        render();
        return;
      }
      if (target.cutSheet && !confirm('从客户档案取数会使当前裁剪数据表作废，继续？')) {
        render();
        return;
      }
      applyCustomerToProfile(target, pc);
      saveDb();
      render();
    } else {
      const pc = id ? db.customers.data[id] : null;
      pendingCustomerId = id;
      if (pc) {
        Object.assign(pendingMeta, {
          name: pc.meta.name ?? '',
          phone: pc.meta.phone ?? '',
          sex: pc.meta.sex,
          height: pc.meta.height,
          weight: pc.meta.weight,
          size: pc.meta.size,
          ...bodyFieldsFrom(pc),
        });
      }
      render();
    }
    return;
  }
  const p = c ? null : cur();
  if (t.dataset.easeReason !== undefined) {
    easeReason = t.value;
    return;
  }
  if (t.dataset.tier !== undefined) {
    if (p) {
      setLengthTier(p, t.value); // 只重算未实测的衣长
      saveDb();
      render();
    } else {
      pendingTier = t.value; // 建档前：先记住，建档时一起提交
    }
    return;
  }
  if (!p) {
    if (t.dataset.meta) {
      pendingMeta[t.dataset.meta] = t.value;
      // 建档前切性别：档位没手选过时跟着性别默认走
      if (t.dataset.meta === 'sex' && pendingTier === null) {
        const node = document.querySelector('[data-tier]');
        if (node) node.value = LENGTH_TIER_DEFAULT[t.value] ?? '中长';
      }
    }
    return;
  }
  if (t.dataset.measure) {
    setMeasure(p, t.dataset.measure, Number(t.value), '裁缝实测');
    saveDb();
    render();
    return;
  }
  if (t.dataset.ease) {
    setEase(p, t.dataset.ease, Number(t.value), easeReason);
    saveDb();
    render();
    return;
  }
  if (t.dataset.style) {
    const v = Number(t.value);
    if (Number.isFinite(v)) {
      p.styleParams[p.styleKey][t.dataset.style] = v;
      saveDb();
      render();
    }
    return;
  }
  if (t.dataset.meta) {
    if (applyMeta(p, t.dataset.meta, t.value)) {
      saveDb();
      render();
    } else {
      render();
    }
  }
});

function readMeta(p) {
  const val = (name, fallback) => {
    const node = document.querySelector(`[data-meta="${name}"]`);
    return node ? node.value : fallback;
  };
  const base = p?.meta ?? pendingMeta;
  return {
    name: val('name', base.name ?? ''),
    phone: val('phone', base.phone ?? ''),
    sex: val('sex', base.sex),
    height: Number(val('height', base.height)),
    weight: Number(val('weight', base.weight)),
    size: val('size', base.size),
  };
}

/* 姓名／联系方式／基础信息：逐字写入，且只刷新侧栏，避免整页重绘吞掉正在输入的另一个字段 */
document.addEventListener('input', (e) => {
  const t = e.target;
  const c = curCustomer();
  if (t.dataset.customerMeta) {
    if (!c) return;
    const field = t.dataset.customerMeta;
    if (field === 'name' || field === 'phone') {
      c.meta[field] = t.value;
      saveDb();
      renderCustomerList(c);
    } else if (field === 'bodyNote') {
      c.meta.bodyNote = t.value;
      saveDb();
    }
    return;
  }
  const p = c ? null : cur();
  if (t.dataset.note) {
    const target = p ? p.meta : pendingMeta;
    target[t.dataset.note] = t.value;
    if (p) saveNotesSoon();
    return;
  }
  if (!p) {
    // 建档前先把输入同步进草稿，避免切款式/重绘时丢失
    if (t.dataset.meta) pendingMeta[t.dataset.meta] = t.value;
    return;
  }
  if (t.dataset.contact) {
    p.meta[t.dataset.contact] = t.value.trim();
    saveDb();
    renderList(p);
    return;
  }
  if (t.dataset.meta) {
    applyMeta(p, t.dataset.meta, t.value, true); // 静默写入，失焦时再统一重算
    saveDb();
  }
});

document.getElementById('importFile').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) await importJson(file);
});

document.getElementById('noteImageFile').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files ?? []);
  e.target.value = '';
  const block = blockFor(uploadKind);
  if (!block || !files.length) return;
  const c = curCustomer();
  const p = c ? null : cur();
  const target = uploadKind === 'body' ? (c ? c.meta : p ? p.meta : pendingMeta) : p ? p.meta : pendingMeta;
  const prev = target[block.imgKey] ?? [];
  const room = MAX_IMAGES - prev.length;
  if (room <= 0) {
    alert(`每类最多上传 ${MAX_IMAGES} 张图片`);
    return;
  }
  const picked = files.filter((f) => f.type.startsWith('image/'));
  if (!picked.length) {
    alert('请选择图片文件');
    return;
  }
  if (picked.length > room) alert(`每类最多 ${MAX_IMAGES} 张，已忽略多余的 ${picked.length - room} 张`);
  const next = [...prev];
  for (const file of picked.slice(0, room)) {
    try {
      const dataUrl = await compressImage(file);
      next.push({
        id: 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        name: file.name,
        dataUrl,
        at: nowIso(),
      });
    } catch (err) {
      console.warn('图片处理失败', err);
      alert(`图片「${file.name}」无法读取，已跳过`);
    }
  }
  if (next.length === prev.length) return;
  target[block.imgKey] = next;
  if ((c || p) && !saveDb()) {
    target[block.imgKey] = prev;
    alert('本地存储空间不足，图片未保存。请删除部分图片或先导出备份。');
  }
  render();
});

document.getElementById('lightbox').addEventListener('click', (e) => {
  e.currentTarget.hidden = true;
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.getElementById('lightbox').hidden = true;
});

/* 首次渲染 */
render();
