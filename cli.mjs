#!/usr/bin/env node
/**
 * M1 命令行入口：立领对襟上衣出图 + 尺寸表 + 校验报告。
 *
 *   node cli.mjs --height 155 --weight 50 --size S --sex female --tier 短衫
 */
import fs from 'node:fs';
import path from 'node:path';
import { EASE_BASE, LENGTH_TIERS, LENGTH_TIER_DEFAULT, easeDefaults } from './engine/core/data.mjs';
import { recommend } from './engine/core/measure.mjs';
import { draftMandarinJacket, solveCollar, MANDARIN_JACKET_DEFAULTS } from './engine/styles/mandarinJacket.mjs';
import { buildCutSheet, sheetTables } from './engine/core/profile.mjs';
import { renderSheet } from './engine/core/svg.mjs';

// 三张表 + 闸门模式（带子命令）；无子命令时走下面的即时制版模式
const COMMANDS = new Set(['init', 'show', 'set', 'refresh', 'ease', 'resolve', 'build', 'sign', 'draft']);
if (process.argv[2] && COMMANDS.has(process.argv[2])) {
  const { run } = await import('./commands.mjs');
  const code = await run(process.argv[2], process.argv.slice(3));
  process.exit(code);
}

const argv = process.argv.slice(2);
const opts = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) {
    opts[argv[i].slice(2)] = argv[i + 1];
    i += 1;
  }
}
const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
const r1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '—');
const line = (s, n = 22) => String(s).padEnd(n, ' ');

const body = {
  sex: opts.sex ?? 'female',
  height: num(opts.height, 155),
  weight: num(opts.weight, 50),
  size: opts.size ?? 'S',
};
const tier = opts.tier ?? LENGTH_TIER_DEFAULT[body.sex] ?? '中长';
if (LENGTH_TIERS[tier] === undefined) {
  throw new Error(`未知衣长档位：${tier}（可选 ${Object.keys(LENGTH_TIERS).join(' / ')}）`);
}
const measure = recommend(body, tier);
const ease = easeDefaults('mandarinJacket', body.sex);
for (const key of Object.keys(EASE_BASE)) {
  if (opts[key] !== undefined) ease[key] = Number(opts[key]);
}

// 衣长/通袖长/领高都在量体表里，命令行允许覆盖但不改档案
let lengthBasis = `身高 ${body.height} × ${tier}系数 ${LENGTH_TIERS[tier]}`;
if (opts['back-length'] !== undefined) {
  const collarRef = solveCollar(measure.N + ease.eN);
  measure.BL = num(opts['back-length'], 0) + collarRef.dBN;
  lengthBasis = `后中长 ${opts['back-length']} + 后领深 ${collarRef.dBN.toFixed(1)}（档位 ${tier} 未使用）`;
} else if (opts.length !== undefined) {
  measure.BL = num(opts.length, measure.BL);
  lengthBasis = `手填肩线下量（档位 ${tier} 未使用）`;
}
if (opts.sleeve !== undefined) measure.SL = num(opts.sleeve, measure.SL);
if (opts['collar-height'] !== undefined) measure.CH = num(opts['collar-height'], measure.CH);

const style = {
  ...MANDARIN_JACKET_DEFAULTS,
  CF: num(opts.cuff, MANDARIN_JACKET_DEFAULTS.CF),
  d: num(opts.d, MANDARIN_JACKET_DEFAULTS.d),
  eH: num(opts.hem, MANDARIN_JACKET_DEFAULTS.eH),
};

const result = draftMandarinJacket({ measure, ease, style });

console.log('');
console.log(`立领对襟上衣 · 一人一版  |  ${body.sex} ${body.height}cm ${body.weight}kg ${body.size}码`);
console.log('='.repeat(66));

console.log('\n[1] 推荐量体表（规格书 2.5：码表锚定 + 身高缩放 + BMI 修正）');
const m = measure.meta;
console.log(`  ${line('胸围 B')} ${r1(measure.B)}   = 84 × fB ${m.fB.toFixed(4)}`);
console.log(`  ${line('领围 N')} ${r1(measure.N)}   = 33 × sH ${m.sH.toFixed(4)}`);
console.log(`  ${line('肩宽 S')} ${r1(measure.S)}   = 38 × sH ${m.sH.toFixed(4)}`);
console.log(`  ${line('衣长 BL')} ${r1(measure.BL)}  ${line('领高 CH')} ${r1(measure.CH)}`);
console.log(`  ${line('通袖长 SL')} ${r1(measure.SL)}  ${line('腹围 A')} ${r1(measure.A)}`);
console.log(`  ${line('胸高 BH')} ${r1(measure.BH)}  ${line('腰高 WH')} ${r1(measure.WH)}`);
console.log(`  ${line('袖笼围 AH')} ${r1(measure.AH)}  ${line('袖肥 UA')} ${r1(measure.UA)}`);
console.log(`  BMI ${m.bmi.toFixed(2)}   置信度 ${m.confidence.toFixed(2)}  （未实测项，制图需加"待实测"标记）`);

console.log('\n[2] 放量表（按款式+性别给建议，逐项可调）');
console.log(
  `  胸围 eB ${ease.eB}   领围 eN ${ease.eN}   腹围 eA ${ease.eA}   袖笼围 eAH ${ease.eAH}   袖肥 eUA ${ease.eUA}`
);
console.log(`  肩宽 eS ${ease.eS}   袖口 eC ${ease.eC}   单侧撇摆 eH ${style.eH}（款式参数）`);
console.log(`  衣长来源：${lengthBasis}（可改 --tier / --length / --back-length）`);

const d = result.derived;
console.log('\n[3] 派生量');
console.log(`  ${line('领围目标 N_t')} ${r1(d.N_t)}    ${line('肩宽目标 S_t')} ${r1(d.S_t)}`);
console.log(`  ${line('衣身单侧宽 wB')} ${r1(d.wB)}    ${line('腋点深 yArm')} ${r1(d.yArm)}`);
console.log(`  ${line('后片半宽 wBack')} ${r1(d.wBack)}    ${line('前片半宽 wFront')} ${r1(d.wFront)}`);
console.log(`  ${line('横开领 aS')} ${r1(d.aS)}    ${line('前/后领深')} ${r1(d.dFN)} / ${r1(d.dBN)}`);
console.log(`  ${line('领口弧长')} ${r1(d.arcTotal)}    ${line('领子缩放系数')} ${d.collarScale.toFixed(3)}`);
console.log(`  ${line('后肩缝/前肩缝')} ${r1(d.shoulderSeamBack)} / ${r1(d.shoulderSeamFront)}`);
console.log(`  ${line('后袖口/前袖口')} ${r1(d.cHalf)} / ${r1(d.yCF)}    ${line('袖下缝长')} ${r1(d.LsB)}`);
console.log(`  ${line('胸围/下摆总宽')} ${r1(d.chestWidth)} / ${r1(d.hemWidth)}    ${line('单侧撇摆')} ${r1(style.eH)}`);
console.log(`  ${line('衣长(肩线下量)')} ${r1(d.lengthShoulder)}    ${line('后中长/前中长')} ${r1(d.lengthBack)} / ${r1(d.lengthFront)}`);
console.log(`  ${line('通袖长')} ${r1(measure.SL)}`);

console.log('\n[4] 校验（规格书第 6 章）');
for (const c of result.checks) {
  const tag = c.pass ? '通过' : c.severity === 'warn' ? '提示' : '失败';
  console.log(
    `  [${tag}] ${c.key} ${c.label}：期望 ${c.expect} / 实际 ${c.actual}` +
      (c.tol ? `（容差 ±${c.tol}）` : '')
  );
}

// d 敏感性：后片加放会破坏连袖"袖下缝等长"约束
const alt = draftMandarinJacket({ measure, ease, style: { ...style, d: 0.5 } });
const dDiff = Math.abs(alt.derived.cHalf - alt.derived.yCF);
console.log(`\n[5] 附注：后片加放 d 的敏感性`);
console.log(
  `  取 d=0.5 时，前袖口 ${r1(alt.derived.yCF)} / 后袖口 ${r1(alt.derived.cHalf)}，前后差 ${r1(dDiff)}cm。`
);
console.log('  原因：前片变窄 → 袖下缝水平跨度变长 → 为保持等长，前袖口必须大幅下移。');
console.log('  结论：连袖版中 d 与「袖下缝等长」约束冲突，v0.1 取 d=0（前后片等宽）。');

const outDir = path.resolve('output');
fs.mkdirSync(outDir, { recursive: true });
const slug = `mandarinJacket-${body.height}-${body.weight}-${body.size}`;
const svgPath = path.join(outDir, `${slug}.svg`);
const jsonPath = path.join(outDir, `${slug}.json`);

if (!result.ok) {
  console.log('\n[!] 存在 error 级校验未通过，按规格书不出图。');
} else {
  const sheetProfile = {
    styleKey: 'mandarinJacket',
    measurements: Object.fromEntries(
      Object.entries(measure)
        .filter(([k]) => k !== 'meta')
        .map(([k, v]) => [k, { value: v, source: 'recommended' }])
    ),
    measureVersion: 1,
    ease: { values: ease, meta: {} },
  };
  const cutSheet = buildCutSheet({ profile: sheetProfile, draft: result, ease, style });
  const svg = renderSheet({
    pieces: result.pieces,
    title: '立领对襟上衣（连袖）· 净样',
    subtitle: `${body.sex} ${body.height}cm / ${body.weight}kg / ${body.size}码 · 胸围${r1(measure.B)}+放${ease.eB}=${r1(d.wB * 4)} · 衣长${r1(measure.BL)} · 通袖${r1(measure.SL)} · 1单位=1cm · 未含缝份`,
    tables: sheetTables(sheetProfile, cutSheet),
  });
  fs.writeFileSync(svgPath, svg, 'utf8');
}

const report = {
  style: 'mandarinJacket',
  input: { body, ease, lengthTier: tier, style },
  measure: Object.fromEntries(
    Object.entries(measure)
      .filter(([k]) => k !== 'meta')
      .map(([k, v]) => [k, +v.toFixed(1)])
  ),
  derived: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Number.isFinite(v) ? +v.toFixed(2) : null])),
  pieces: result.pieces.map((p) => ({ id: p.id, name: p.name, cut: p.cut, mirror: p.mirror, note: p.note })),
  checks: result.checks,
};
fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');

console.log('\n[6] 输出');
console.log(`  ${result.ok ? svgPath : '（校验未通过，未出图）'}`);
console.log(`  ${jsonPath}`);
console.log('');
