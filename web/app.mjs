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
import { profilesFrom, mergeProfiles, copyAsNewOrder, wrapProfile, wrapBackup, ensureShape } from './importer.mjs';
import {
  BODY_LIMITS,
  DEFAULT_STYLE,
  EASE_LABELS,
  EASE_RANGE,
  FABRIC_WIDTH,
  LENGTH_TIERS,
  LENGTH_TIER_DEFAULT,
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
};
const defaultMeta = () => ({ ...DEFAULT_META, fabricImages: [], designImages: [] });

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

let db = loadDb();
let curId = db.ids[0] ?? null;
let pendingStyle = DEFAULT_STYLE; // 建档前的款式选择
let pendingTier = null; // 建档前的衣长档位；null 表示跟着性别默认走
let pendingMeta = defaultMeta(); // 建档前的表单草稿，切款式/重绘不丢输入
let easeReason = REASONS[0];
let shownSnap = 0;
let uploadKind = null; // 当前触发文件选择的图片类别（fabric / design）
let noteSaveTimer = null;

const r1 = (v) => (Number.isFinite(Number(v)) ? (Math.round(Number(v) * 10) / 10).toFixed(1) : '—');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nowIso = () => new Date().toISOString().replace('T', ' ').slice(0, 16);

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
const styleLabel = (styleKey) => STYLES[styleKey]?.label ?? STYLES[DEFAULT_STYLE].label;
const garmentNameOf = (p) => p?.meta?.garmentName || styleLabel(p?.styleKey ?? pendingStyle);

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
  if (!incoming.length) {
    alert('文件里没有可识别的档案（需要 MukeSewing 导出的 JSON）');
    return;
  }
  const report = mergeProfiles(db, incoming);
  if (report.ids.length) {
    curId = report.ids[report.ids.length - 1];
    shownSnap = 0;
    saveDb();
    render();
  }
  alert(`导入完成：新增 ${report.added}，重名改号 ${report.renamed}，跳过 ${report.skipped}`);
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

function newProfile(meta, tier) {
  const id = nextProfileId();
  const p = createProfile({ id, body: meta, styleKey: pendingStyle, tier: tier || undefined });
  p.styleParams = {
    mandarinJacket: { ...MANDARIN_JACKET_DEFAULTS },
    mandarinVest: { ...MANDARIN_VEST_DEFAULTS },
    mamianSkirt: { ...MAMIAN_SKIRT_DEFAULTS, fabric: FABRIC_WIDTH },
  };
  db.ids.push(id);
  db.data[id] = p;
  curId = id;
  pendingMeta = defaultMeta();
  pendingTier = null;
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
  return draftMandarinJacket({ measure, ease, style });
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
  const p = cur();
  renderList(p);
  const html = [step1(p), step2(p)];
  if (p) html.push(step3(p), step4(p), step5(p));
  document.getElementById('steps').innerHTML = html.join('');
  renderBadge(p);
  renderPreview(p);
}

function renderList(p) {
  const ul = document.getElementById('profileList');
  ul.innerHTML = db.ids
    .map((id) => {
      const it = db.data[id];
      const on = id === curId ? 'on' : '';
      const fullName = [it.meta.name, garmentNameOf(it)].filter(Boolean).join('-');
      const title = fullName ? esc(fullName) : `<span class="pid">${id}</span>`;
      const bits = [
        it.meta.name ? id : '',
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

function renderBadge(p) {
  const b = document.getElementById('gateBadge');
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

/* ---- 步骤 1 ---- */
function step1(p) {
  const m = p?.meta ?? pendingMeta;
  const styleKey = p?.styleKey ?? pendingStyle;
  const styleChips = Object.entries(STYLES)
    .map(([k, s]) => `<span class="chip ${styleKey === k ? 'on' : ''}" data-style-key="${k}">${s.label}</span>`)
    .join('');
  // 已有档案时联系方式即时生效（不触发表格重算）；建档时随表单一起提交
  const attr = (f) => (p ? `data-contact="${f}"` : `data-meta="${f}"`);
  return `<section class="step done">
    <header><span class="n">1</span>建档 · 客户与款式<span class="sub">先定款式，再填量体</span></header>
    <div class="body">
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
        const rows = spec.measureItems
          .map((k) => {
            const it = p.measurements[k];
            const tag = it.source === 'recommended' ? '<span class="tag rec">推荐</span>' : '<span class="tag mes">实测</span>';
            const rec = r1(p.reference[k]);
            const changed = it.source === 'measured' || Number(it.value) !== Number(p.reference[k]);
            const note = it.source === 'recommended' ? '置信 ' + (it.confidence * 100).toFixed(0) + '%' : '手工录入';
            const role = required.has(k) ? '' : '<span class="tag" style="margin-left:4px">仅记录</span>';
            return `<tr>
              <td>${MEASURE_LABELS[k]}<span style="color:var(--ink-3);font-size:11px;margin-left:4px">${k}</span></td>
              <td style="width:96px"><input type="number" step="0.5" data-measure="${k}" value="${it.value}"></td>
              <td>${tag}${role}</td>
              <td style="color:var(--ink-3);font-size:11px">${note}
                <div style="margin-top:3px">推荐 ${rec}
                  ${changed ? `<button class="btn ghost tiny" data-act="reset-measure" data-key="${k}" title="重置为推荐值 ${rec}" style="margin-left:6px">重置</button>` : ''}
                </div>
              </td>
            </tr>`;
          })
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
      ${bodyHtml}
      ${actionHtml}
      ${measureHtml}
    </div>
  </section>`;
}

/* ---- 步骤 3 ---- */
function step3(p) {
  const spec = STYLES[p.styleKey] ?? STYLES[DEFAULT_STYLE];
  const sp = p.styleParams[p.styleKey] ?? {};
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
      const net = measureKey ? p.measurements[measureKey]?.value : k === 'eC' ? sp.CF : undefined;
      const netText = net === undefined || net === null || !Number.isFinite(Number(net)) ? '—' : r1(net);
      const netTitle = measureKey ? '量体表数值，只读' : k === 'eC' ? '袖口围（款式参数，只读）' : '无对应净尺寸';
      return `<tr>
        <td>${EASE_LABELS[k]}<span style="color:var(--ink-3);font-size:11px;margin-left:4px">${k}</span></td>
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
          ['d', '后片加放'],
          ['eH', '单侧撇摆'],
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
      ([f, label]) =>
        `<div class="field"><label>${label}</label><input type="number" step="0.5" data-style="${f}" value="${sp[f]}"></div>`
    )
    .join('');

  return `<section class="step done">
    <header><span class="n">4</span>裁剪数据 · ${esc(spec.label)}<span class="sub">净尺寸 + 放量 → 成品规格</span></header>
    <div class="body">
      <div class="side-head" style="margin-bottom:8px">款式在步骤 1 选定
        <span style="font-weight:400;color:var(--ink-3)">${
          key === DEFAULT_STYLE
            ? '衣长/领高/通袖长在量体表里'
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
  const li = e.target.closest('.plist li');
  if (li) {
    curId = li.dataset.id;
    shownSnap = 0;
    render();
    return;
  }
  const chipStyle = e.target.closest('.chip[data-style-key]');
  if (chipStyle) {
    const p = cur();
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
  const p = cur();
  switch (act.dataset.act) {
    case 'new': {
      const meta = { ...readMeta(p), name: '', phone: '' };
      if (p) pendingStyle = p.styleKey;
      try {
        newProfile(meta, p ? p.tier : pendingTier);
      } catch (err) {
        alert(err.message);
      }
      render();
      break;
    }
    case 'create': {
      const tierNode = document.querySelector('[data-tier]');
      try {
        newProfile({ ...pendingMeta, ...readMeta(null) }, tierNode ? tierNode.value : pendingTier);
      } catch (err) {
        alert(err.message);
      }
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
      if (!p) {
        alert('先建档');
        break;
      }
      const safe = (p.meta.name ?? '').replace(/[\\/:*?"<>|\s]/g, '');
      download(`${p.personId}${safe ? '-' + safe : ''}.json`, JSON.stringify(wrapProfile(p), null, 2));
      break;
    }
    case 'export-all': {
      if (!db.ids.length) {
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
      const block = NOTE_BLOCKS.find((b) => b.kind === act.dataset.kind);
      if (!block) break;
      const target = p ? p.meta : pendingMeta;
      const list = target[block.imgKey] ?? [];
      const next = list.filter((img) => img.id !== act.dataset.id);
      if (next.length === list.length) break;
      target[block.imgKey] = next;
      if (p) saveDb();
      render();
      break;
    }
    case 'view-image': {
      const block = NOTE_BLOCKS.find((b) => b.kind === act.dataset.kind);
      if (!block) break;
      const target = p ? p.meta : pendingMeta;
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
  const p = cur();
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
  const p = cur();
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
  const block = NOTE_BLOCKS.find((b) => b.kind === uploadKind);
  if (!block || !files.length) return;
  const p = cur();
  const target = p ? p.meta : pendingMeta;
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
  if (p && !saveDb()) {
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
