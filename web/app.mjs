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
  MEASURE_LABELS,
} from '../engine/core/profile.mjs';
import { gateDraft, gateFinal } from '../engine/core/gates.mjs';
import { draftMandarinJacket, MANDARIN_JACKET_DEFAULTS } from '../engine/styles/mandarinJacket.mjs';
import { draftMamianSkirt, MAMIAN_SKIRT_DEFAULTS } from '../engine/styles/mamianSkirt.mjs';
import { renderSheet } from '../engine/core/svg.mjs';
import { profilesFrom, mergeProfiles, copyAsNewOrder, wrapProfile, wrapBackup, ensureShape } from './importer.mjs';
import {
  DEFAULT_STYLE,
  EASE_RANGE,
  FABRIC_WIDTH,
  LENGTH_TIERS,
  LENGTH_TIER_DEFAULT,
  STYLES,
  easeSuggestion,
} from '../engine/core/data.mjs';

const STORE = 'mukesewing.v1';
const EASE_LABELS = {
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
const REASONS = ['面料厚度', '活动量', '客户偏好', '遮蔽体型', '试身修正'];
const SEX_CN = { female: '女', male: '男' };

let db = loadDb();
let curId = db.ids[0] ?? null;
let pendingStyle = DEFAULT_STYLE; // 建档前的款式选择
let pendingTier = null; // 建档前的衣长档位；null 表示跟着性别默认走
let easeReason = REASONS[0];
let shownSnap = 0;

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
  try {
    localStorage.setItem(STORE, JSON.stringify(db));
  } catch (e) {
    console.warn('存储失败（可能是 SVG 快照过多）', e);
  }
}
const cur = () => (curId ? db.data[curId] : null);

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

function newProfile(meta, tier) {
  const id = 'p' + String(db.ids.length + 1).padStart(4, '0');
  const p = createProfile({ id, body: meta, styleKey: pendingStyle, tier });
  p.styleParams = {
    mandarinJacket: { ...MANDARIN_JACKET_DEFAULTS },
    mamianSkirt: { ...MAMIAN_SKIRT_DEFAULTS, fabric: FABRIC_WIDTH },
  };
  db.ids.push(id);
  db.data[id] = p;
  curId = id;
  saveDb();
  return p;
}

/** 基础信息（性别/身高/体重/分码）改动：写入 meta，并按 R1 只重算推荐项 */
function applyMeta(p, field, raw, silent = false) {
  const isNum = field === 'height' || field === 'weight';
  const value = isNum ? Number(raw) : raw;
  if (isNum && !Number.isFinite(value)) return true;
  const limit = { height: [120, 220], weight: [30, 160] }[field];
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
  const styleName = STYLES[sheet.style]?.label ?? STYLES[DEFAULT_STYLE].label;
  const who = [p.meta.name, p.personId].filter(Boolean).join(' · ');
  const svg = renderSheet({
    pieces: draft.pieces,
    title: `${styleName} · 净样${gate.warnings.length ? '（待实测）' : ''}`,
    subtitle: `${who} · ${p.meta.sex === 'male' ? '男' : '女'} ${p.meta.height}cm ${p.meta.weight}kg · 量体表 v${sheet.measurementVersion} · 1单位=1cm · 未含缝份`,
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
  const html = [step1(p)];
  if (p) html.push(step2(p), step3(p), step4(p), step5(p));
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
      const title = it.meta.name ? esc(it.meta.name) : `<span class="pid">${id}</span>`;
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

/* ---- 步骤 1 ---- */
function step1(p) {
  const m = p?.meta ?? { sex: 'female', height: 158, weight: 52, size: 'S', name: '', phone: '' };
  const sizes = ['S', 'M', 'L'];
  const styleKey = p?.styleKey ?? pendingStyle;
  const styleChips = Object.entries(STYLES)
    .map(([k, s]) => `<span class="chip ${styleKey === k ? 'on' : ''}" data-style-key="${k}">${s.label}</span>`)
    .join('');
  // 已有档案时联系方式即时生效（不触发表格重算）；建档时随表单一起提交
  const attr = (f) => (p ? `data-contact="${f}"` : `data-meta="${f}"`);
  const hasLength = (STYLES[styleKey]?.measureItems ?? []).includes('BL');
  const tierVal = p ? tierOf(p) : pendingTier ?? LENGTH_TIER_DEFAULT[m.sex] ?? '中长';
  const tierHtml = hasLength
    ? `<div class="field" style="max-width:200px;margin-bottom:10px"><label>衣长档位</label><select data-tier>${Object.keys(
        LENGTH_TIERS
      )
        .map((o) => `<option ${o === tierVal ? 'selected' : ''}>${o}</option>`)
        .join('')}</select></div>`
    : '';
  return `<section class="step done">
    <header><span class="n">1</span>建档 · 款式与参考量体表<span class="sub">先定款式，再推人体尺寸</span></header>
    <div class="body">
      <div class="field" style="margin-bottom:10px"><label>款式</label><div class="chips">${styleChips}</div></div>
      ${tierHtml}
      <div class="grid">
        <div class="field"><label>姓名</label><input type="text" ${attr('name')} value="${esc(m.name ?? '')}" placeholder="客户姓名"></div>
        <div class="field"><label>联系方式</label><input type="text" ${attr('phone')} value="${esc(m.phone ?? '')}" placeholder="电话 / 微信"></div>
        <div class="field"><label>性别</label>
          <select data-meta="sex">
            <option value="female" ${m.sex === 'female' ? 'selected' : ''}>女</option>
            <option value="male" ${m.sex === 'male' ? 'selected' : ''}>男</option>
          </select>
        </div>
        <div class="field"><label>身高 cm</label><input type="number" step="0.5" data-meta="height" value="${m.height}"></div>
        <div class="field"><label>体重 kg</label><input type="number" step="0.5" data-meta="weight" value="${m.weight}"></div>
        <div class="field"><label>分码</label>
          <select data-meta="size">${sizes.map((s) => `<option ${m.size === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
        </div>
      </div>
      <div class="row">
        ${p ? `<button class="btn ghost" data-act="refresh">重算参考值</button>
               <span class="hint" style="margin:0">改基础信息即时生效，只重算「推荐」项</span>` : `<button class="btn primary" data-act="create">建档并推算</button>`}
      </div>
      ${p ? `<p class="hint">BMI ${p.meta.bmi} · 参考值置信度 ${(p.measurements.B.confidence * 100).toFixed(0)}%${hasLength ? ` · 衣长 ${r1(p.measurements.BL.value)}（${p.measurements.BL.source === 'recommended' ? '档位推荐' : '已实测'}）` : ''}。重算不覆盖已实测项（R1）。</p>` : ''}
    </div>
  </section>`;
}

/* ---- 步骤 2 ---- */
function step2(p) {
  const spec = STYLES[p.styleKey] ?? STYLES[DEFAULT_STYLE];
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
  const lengthHint = spec.measureItems.includes('BL') ? ` · 衣长按「${tierOf(p)}」档推荐（档位在建档里改）` : '';
  return `<section class="step done">
    <header><span class="n">2</span>量体 · ${esc(spec.label)}<span class="sub">只列本款式所需项，改过即记实测</span></header>
    <div class="body">
      <table><thead><tr><th>部位</th><th>值 cm</th><th>来源</th><th>备注</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="hint">仅记录项参与存档与工艺单，不进本版公式${lengthHint}。</p>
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
      return `<tr>
        <td>${EASE_LABELS[k]}<span style="color:var(--ink-3);font-size:11px;margin-left:4px">${k}</span></td>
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
      <table><thead><tr><th>部位</th><th>放量</th><th>建议 / 范围</th><th>来源</th></tr></thead><tbody>${rows}</tbody></table>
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
          key === DEFAULT_STYLE ? '衣长/领高/通袖长在量体表里' : '腰口净尺寸取量体表的腰围'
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
        p.styleKey = key;
        p.cutSheet = null; // 换款式＝换一件衣服，裁剪数据表必须重新生成
        // 新款式若缺放量项，用该款式的默认值补齐
        for (const k of STYLES[key]?.easeItems ?? []) {
          if (p.ease.values[k] === undefined) p.ease.values[k] = recommendedEase(p, k);
        }
        saveDb();
      }
    } else {
      pendingStyle = key;
    }
    render();
    return;
  }
  const act = e.target.closest('[data-act]');
  if (!act) return;
  const p = cur();
  switch (act.dataset.act) {
    case 'new': {
      const meta = { ...(readMeta(p) ?? { sex: 'female', height: 158, weight: 52, size: 'S' }), name: '', phone: '' };
      if (p) pendingStyle = p.styleKey;
      newProfile(meta, p?.tier);
      render();
      break;
    }
    case 'create': {
      const tierNode = document.querySelector('[data-tier]');
      newProfile(
        readMeta(null) ?? { sex: 'female', height: 158, weight: 52, size: 'S' },
        tierNode ? tierNode.value : undefined
      );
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
    // 建档前切性别：档位没手选过时跟着性别默认走
    if (t.dataset.meta === 'sex' && pendingTier === null) {
      const node = document.querySelector('[data-tier]');
      if (node) node.value = LENGTH_TIER_DEFAULT[t.value] ?? '中长';
    }
    return; // 其余项值留在 DOM，点「建档并推算」时统一读取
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
  const base = p?.meta ?? { sex: 'female', height: 158, weight: 52, size: 'S', name: '', phone: '' };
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
  if (!p) return;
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

/* 首次渲染 */
render();
