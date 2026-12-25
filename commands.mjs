/**
 * 三张表 + 闸门的命令实现（规格书 1.3 / 第 7 章）。
 *
 *   node cli.mjs init   --id p155 --sex female --height 155 --weight 50 --size S
 *   node cli.mjs set    --id p155 --item B=86 --item N=33.5
 *   node cli.mjs refresh --id p155
 *   node cli.mjs ease   --id p155 --preset 常规 --item eB=18
 *   node cli.mjs resolve --id p155 --part 胸围 --finished 100
 *   node cli.mjs build  --id p155 --tier 短衫
 *   node cli.mjs sign   --id p155
 *   node cli.mjs draft  --id p155
 */
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_STYLE, FABRIC_WIDTH, LEGACY_STYLE_IDS, LENGTH_TIERS, LENGTH_TIER_DEFAULT, STYLES } from './engine/core/data.mjs';
import { draftMandarinJacket, solveCollar, MANDARIN_JACKET_DEFAULTS } from './engine/styles/mandarinJacket.mjs';
import { draftMamianSkirt, MAMIAN_SKIRT_DEFAULTS } from './engine/styles/mamianSkirt.mjs';
import { renderSheet } from './engine/core/svg.mjs';
import * as store from './engine/core/store.mjs';
import {
  createProfile,
  refreshReference,
  setMeasure,
  applyPreset,
  setEase,
  resolveEase,
  buildCutSheet,
  signSheet,
  MEASURE_LABELS,
} from './engine/core/profile.mjs';
import { gateDraft, gateFinal, printGate } from './engine/core/gates.mjs';

const parse = (args) => {
  const opts = { items: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--item') {
      opts.items.push(args[++i]);
      continue;
    }
    if (a.startsWith('--')) {
      opts[a.slice(2)] = args[++i];
      continue;
    }
  }
  return opts;
};
const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
const r1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '—');
const SOURCE_CN = { recommended: '推荐', measured: '实测', adjusted: '调整', preset: '预设' };
const measureOf = (p) => ({
  B: p.measurements.B.value,
  W: p.measurements.W.value,
  N: p.measurements.N.value,
  S: p.measurements.S.value,
});

function makeStyle(profile, ease, opts) {
  const collar = solveCollar(profile.measurements.N.value + ease.eN);
  const tier = opts.tier ?? LENGTH_TIER_DEFAULT[profile.meta.sex] ?? '中长';
  const ratio = num(opts.ratio, LENGTH_TIERS[tier]);
  if (ratio === undefined) throw new Error(`未知衣长档位：${tier}`);
  let L;
  if (opts['back-length'] !== undefined) L = num(opts['back-length'], 0) + collar.dBN;
  else if (opts.length !== undefined) L = num(opts.length, MANDARIN_JACKET_DEFAULTS.L);
  else L = profile.meta.height * ratio;
  return {
    ...MANDARIN_JACKET_DEFAULTS,
    L,
    TL: num(opts.sleeve, MANDARIN_JACKET_DEFAULTS.TL),
    CF: num(opts.cuff, MANDARIN_JACKET_DEFAULTS.CF),
    d: num(opts.d, MANDARIN_JACKET_DEFAULTS.d),
  };
}

function makeSkirtStyle(opts) {
  return {
    ...MAMIAN_SKIRT_DEFAULTS,
    L: num(opts.length, MAMIAN_SKIRT_DEFAULTS.L),
    pw: num(opts.pw, MAMIAN_SKIRT_DEFAULTS.pw),
    n: num(opts.n, MAMIAN_SKIRT_DEFAULTS.n),
    r: num(opts.r, MAMIAN_SKIRT_DEFAULTS.r),
    hW: num(opts.hw, MAMIAN_SKIRT_DEFAULTS.hW),
    sA: num(opts.sa, MAMIAN_SKIRT_DEFAULTS.sA),
    fabric: num(opts.fabric, FABRIC_WIDTH),
  };
}

function draftOf(profile, styleKey, ease, style) {
  const measure = measureOf(profile);
  if (styleKey === 'mamianSkirt') {
    return draftMamianSkirt({ measure, ease, style, fabric: style.fabric, sA: style.sA });
  }
  return draftMandarinJacket({ measure, ease, style });
}

function printProfile(profile) {
  const m = profile.meta;
  console.log(`\n=== 人档案 ${profile.personId} · 量体表 v${profile.measureVersion} ===`);
  console.log(`${m.sex} ${m.height}cm ${m.weight}kg ${m.size}码 · BMI ${m.bmi}`);

  console.log('\n[参考量体表]（草稿，可重生，不进纸样）');
  console.log(
    Object.keys(MEASURE_LABELS)
      .map((k) => `${MEASURE_LABELS[k]} ${r1(profile.reference[k])}`)
      .join('   ')
  );

  console.log('\n[实际量体表]（唯一真源）');
  for (const k of Object.keys(MEASURE_LABELS)) {
    const item = profile.measurements[k];
    const flag = item.source === 'recommended' ? '← 未实测' : '';
    console.log(
      `  ${k}  ${MEASURE_LABELS[k]}  ${r1(item.value)}  ${SOURCE_CN[item.source]}${flag}`
    );
  }

  const e = profile.ease;
  if (e?.values) {
    console.log(`\n[放量表]（预设 ${e.preset ?? '自定义'}）`);
    for (const [k, v] of Object.entries(e.values)) {
      const meta = e.meta?.[k] ?? {};
      console.log(`  ${k} ${v}  ${SOURCE_CN[meta.source] ?? '基线'}${meta.reason ? ` · ${meta.reason}` : ''}`);
    }
  }
}

function printSheet(sheet) {
  const stale = sheet.measurementVersion;
  console.log(`\n[裁剪数据表]（基于量体表 v${stale}，预设 ${sheet.preset}，${sheet.signoff.signed ? '已签核' : '未签核'}）`);
  console.log('  部位              净尺寸   放量      成品尺寸');
  for (const row of sheet.rows) {
    console.log(
      `  ${String(row.part).padEnd(15)} ${String(row.net ?? '—').padStart(6)}   ${String(row.ease ?? '—').padStart(7)}   ${String(row.finished).padStart(7)}`
    );
  }
  console.log('\n  派生量（只读，由公式决定）');
  for (const d of sheet.derived) {
    console.log(`  ${String(d.part).padEnd(18)} ${d.value}`);
  }
  const bad = sheet.checks.filter((c) => !c.pass);
  console.log(`\n  校验：${sheet.checks.length - bad.length}/${sheet.checks.length} 通过${bad.length ? `（${bad.map((b) => b.key).join(',')}）` : ''}`);
}

async function run(cmd, args) {
  const opts = parse(args);
  const id = opts.id;

  if (cmd === 'init') {
    const profile = createProfile({
      id: id ?? 'p0001',
      body: {
        sex: opts.sex ?? 'female',
        height: num(opts.height, 155),
        weight: num(opts.weight, 50),
        size: opts.size ?? 'S',
      },
    });
    const file = store.save(profile);
    printProfile(profile);
    console.log(`\n已建档：${file}`);
    return 0;
  }

  const profile = store.load(id);

  if (cmd === 'show') {
    printProfile(profile);
    if (profile.cutSheet) {
      const stale = profile.cutSheet.measurementVersion !== profile.measureVersion;
      printSheet(profile.cutSheet);
      if (stale) console.log(`\n  ! 裁剪数据表已过期（量体表 v${profile.measureVersion}），需重新 build`);
    }
    printGate(gateDraft(profile, profile.cutSheet?.style ?? DEFAULT_STYLE), '制版闸门');
    return 0;
  }

  if (cmd === 'set') {
    if (!opts.items.length) throw new Error('用法：set --id X --item B=86 [--item N=33.5]');
    for (const item of opts.items) {
      const [key, value] = item.split('=');
      setMeasure(profile, key, Number(value), opts.reason ?? '裁缝实测');
    }
    store.save(profile);
    printProfile(profile);
    console.log('\n裁剪数据表若已存在，现在判定为过期（闸门会阻断出图）。');
    return 0;
  }

  if (cmd === 'refresh') {
    refreshReference(profile);
    store.save(profile);
    printProfile(profile);
    console.log('\n参考表已重算；实测/已锁定的项保持不变。');
    return 0;
  }

  if (cmd === 'ease') {
    if (opts.preset) applyPreset(profile, opts.preset);
    for (const item of opts.items) {
      const [key, value] = item.split('=');
      setEase(profile, key, Number(value), opts.reason ?? '裁缝修正');
    }
    store.save(profile);
    printProfile(profile);
    return 0;
  }

  if (cmd === 'resolve') {
    const style = makeStyle(profile, profile.ease.values, opts);
    resolveEase(profile, opts.part, Number(opts.finished), style);
    store.save(profile);
    printProfile(profile);
    console.log(`\n成品${opts.part} ${opts.finished} 已反解为放量，未直接改动成品尺寸。`);
    return 0;
  }

  if (cmd === 'build') {
    const ease = profile.ease.values;
    const styleKey = LEGACY_STYLE_IDS[(opts.style ?? '').toUpperCase()] ?? opts.style ?? DEFAULT_STYLE;
    const style = styleKey === 'mamianSkirt' ? makeSkirtStyle(opts) : makeStyle(profile, ease, opts);
    const draft = draftOf(profile, styleKey, ease, style);
    profile.cutSheet = buildCutSheet({ profile, draft, ease, style, preset: profile.ease.preset ?? '自定义' });
    store.save(profile);
    printSheet(profile.cutSheet);
    printGate(gateDraft(profile, styleKey), '制版闸门');
    return 0;
  }

  if (cmd === 'sign') {
    signSheet(profile, opts.by ?? '裁缝');
    store.save(profile);
    printSheet(profile.cutSheet);
    console.log('\n已签核。');
    return 0;
  }

  if (cmd === 'draft') {
    const styleKey = profile.cutSheet?.style ?? DEFAULT_STYLE;
    const gate = gateDraft(profile, styleKey);
    if (!printGate(gate, '制版闸门')) return 1;
    if (gate.warnings.length) console.log('  → 出图将标记「待实测」');

    const sheet = profile.cutSheet;
    const draft = draftOf(profile, styleKey, sheet.easeValues, sheet.styleParams);

    const finalGate = gateFinal(profile, draft.ok);
    printGate(finalGate, '定版闸门');

    const outDir = path.resolve('output');
    fs.mkdirSync(outDir, { recursive: true });
    const slug = `${styleKey}-${profile.personId}-v${sheet.measurementVersion}`;
    const svgPath = path.join(outDir, `${slug}.svg`);
    const watermark = gate.warnings.length ? '（含未实测项，待实测）' : '';
    const styleName = STYLES[styleKey]?.label ?? STYLES[DEFAULT_STYLE].label;
    fs.writeFileSync(
      svgPath,
      renderSheet({
        pieces: draft.pieces,
        title: `${styleName} · 净样 ${watermark}`,
        subtitle: `${profile.meta.sex} ${profile.meta.height}cm ${profile.meta.weight}kg · 量体表 v${sheet.measurementVersion} · 1单位=1cm · 未含缝份`,
      }),
      'utf8'
    );
    profile.snapshots.push({
      at: new Date().toISOString(),
      measurementVersion: sheet.measurementVersion,
      signed: sheet.signoff.signed,
      checksOk: draft.ok,
      file: svgPath,
    });
    store.save(profile);
    console.log(`\n[输出] ${svgPath}`);
    console.log(`[快照] 第 ${profile.snapshots.length} 个版本已登记，旧纸样不被覆盖`);
    return draft.ok ? 0 : 1;
  }

  throw new Error(`未知命令：${cmd}`);
}

export { run };
