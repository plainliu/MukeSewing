#!/usr/bin/env node
/**
 * M1 命令行入口：A 款（立领对襟上衣）出图 + 尺寸表 + 校验报告。
 *
 *   node cli.mjs --height 155 --weight 50 --size S --sex female --preset 常规
 */
import fs from 'node:fs';
import path from 'node:path';
import { EASE_BASE, EASE_PRESETS, LENGTH_TIERS, LENGTH_TIER_DEFAULT } from './engine/core/data.mjs';
import { recommend } from './engine/core/measure.mjs';
import { draftMandarinJacket, solveCollar, MANDARIN_JACKET_DEFAULTS } from './engine/styles/mandarinJacket.mjs';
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
const presetName = opts.preset ?? '常规';
const ease = { ...EASE_BASE, ...(EASE_PRESETS[presetName] ?? {}) };
for (const key of Object.keys(EASE_BASE)) {
  const v = opts[key];
  if (v !== undefined) ease[key] = Number(v);
}
const measure = recommend(body);

// 衣长：肩线下量 L。优先级 后中长 > 手填 L > 系数覆盖 > 档位（性别定默认）
const collarRef = solveCollar(measure.N + ease.eN);
const tier = opts.tier ?? LENGTH_TIER_DEFAULT[body.sex] ?? '中长';
const tierRatio = LENGTH_TIERS[tier];
if (tierRatio === undefined && opts.ratio === undefined) {
  throw new Error(`未知衣长档位：${tier}（可选 ${Object.keys(LENGTH_TIERS).join(' / ')}）`);
}
const ratio = num(opts.ratio, tierRatio);
let L;
let lengthBasis;
if (opts['back-length'] !== undefined) {
  L = num(opts['back-length'], 0) + collarRef.dBN;
  lengthBasis = `后中长 ${opts['back-length']} + 后领深 ${collarRef.dBN.toFixed(1)}（档位 ${tier} 未使用）`;
} else if (opts.length !== undefined) {
  L = num(opts.length, MANDARIN_JACKET_DEFAULTS.L);
  lengthBasis = `手填肩线下量（档位 ${tier} 未使用）`;
} else {
  L = body.height * ratio;
  lengthBasis =
    opts.ratio !== undefined
      ? `身高 ${body.height} × 系数 ${ratio}（覆盖${tier}默认 ${tierRatio}）`
      : `身高 ${body.height} × ${tier}系数 ${ratio}`;
}

const style = {
  ...MANDARIN_JACKET_DEFAULTS,
  L,
  TL: num(opts.sleeve, MANDARIN_JACKET_DEFAULTS.TL),
  CF: num(opts.cuff, MANDARIN_JACKET_DEFAULTS.CF),
  d: num(opts.d, MANDARIN_JACKET_DEFAULTS.d),
};

const result = draftMandarinJacket({ measure, ease, style });

console.log('');
console.log(`立领对襟上衣 · 一人一版  |  ${body.sex} ${body.height}cm ${body.weight}kg ${body.size}码`);
console.log('='.repeat(66));

console.log('\n[1] 推荐尺寸表（规格书 2.5：码表锚定 + 身高缩放 + BMI 修正）');
const m = measure.meta;
console.log(`  ${line('净胸围 B')} ${r1(measure.B)}   = 84 × fB ${m.fB.toFixed(4)}`);
console.log(`  ${line('净腰围 W')} ${r1(measure.W)}   = 68 × fW ${m.fW.toFixed(4)}`);
console.log(`  ${line('净领围 N')} ${r1(measure.N)}   = 33 × sH ${m.sH.toFixed(4)}`);
console.log(`  ${line('总肩宽 S')} ${r1(measure.S)}   = 38 × sH ${m.sH.toFixed(4)}`);
console.log(`  BMI ${m.bmi.toFixed(2)}   置信度 ${m.confidence.toFixed(2)}  （未实测项，制版图需加"待实测"标记）`);

console.log(`\n[2] 放量表（规格书 2.6：预设「${presetName}」+ 逐项可调）`);
console.log(`  胸围 eB ${ease.eB}   领围 eN ${ease.eN}   肩宽 eS ${ease.eS}   袖口 eC ${ease.eC}   下摆 eH ${ease.eH}   后片加放 d ${style.d}`);
console.log(`  衣长来源：${lengthBasis}（可改 --tier / --ratio / --length / --back-length）`);

const d = result.derived;
console.log('\n[3] 派生量');
console.log(`  ${line('领围目标 N_t')} ${r1(d.N_t)}    ${line('肩宽目标 S_t')} ${r1(d.S_t)}`);
console.log(`  ${line('衣身单侧宽 wB')} ${r1(d.wB)}    ${line('腋点深 yArm')} ${r1(d.yArm)}`);
console.log(`  ${line('后片半宽 wBack')} ${r1(d.wBack)}    ${line('前片半宽 wFront')} ${r1(d.wFront)}`);
console.log(`  ${line('横开领 aS')} ${r1(d.aS)}    ${line('前/后领深')} ${r1(d.dFN)} / ${r1(d.dBN)}`);
console.log(`  ${line('领口弧长')} ${r1(d.arcTotal)}    ${line('领子缩放系数')} ${d.collarScale.toFixed(3)}`);
console.log(`  ${line('后肩缝/前肩缝')} ${r1(d.shoulderSeamBack)} / ${r1(d.shoulderSeamFront)}`);
console.log(`  ${line('后袖口/前袖口')} ${r1(d.cHalf)} / ${r1(d.yCF)}    ${line('袖下缝长')} ${r1(d.LsB)}`);
console.log(`  ${line('胸围/下摆总宽')} ${r1(d.chestWidth)} / ${r1(d.hemWidth)}    ${line('单侧撇摆')} ${r1(d.hemB - d.wB)}`);
console.log(`  ${line('衣长(肩线下量)')} ${r1(d.lengthShoulder)}    ${line('后中长/前中长')} ${r1(d.lengthBack)} / ${r1(d.lengthFront)}`);
console.log(`  ${line('通袖长')} ${style.TL}`);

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
  const svg = renderSheet({
    pieces: result.pieces,
    title: '立领对襟上衣（连袖）· 净样',
    subtitle: `${body.sex} ${body.height}cm / ${body.weight}kg / ${body.size}码 · 胸围${r1(measure.B)}+放${ease.eB}=${r1(d.wB * 4)} · 衣长${style.L} · 通袖${style.TL} · 1单位=1cm · 未含缝份`,
  });
  fs.writeFileSync(svgPath, svg, 'utf8');
}

const report = {
  style: 'mandarinJacket',
  input: { body, ease, preset: presetName, lengthTier: tier, lengthRatio: ratio, style },
  measure: {
    B: +measure.B.toFixed(1),
    W: +measure.W.toFixed(1),
    N: +measure.N.toFixed(1),
    S: +measure.S.toFixed(1),
    bmi: +measure.meta.bmi.toFixed(2),
    confidence: +measure.meta.confidence.toFixed(2),
  },
  derived: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Number.isFinite(v) ? +v.toFixed(2) : null])),
  pieces: result.pieces.map((p) => ({ id: p.id, name: p.name, cut: p.cut, mirror: p.mirror, note: p.note })),
  checks: result.checks,
};
fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');

console.log('\n[6] 输出');
console.log(`  ${result.ok ? svgPath : '（校验未通过，未出图）'}`);
console.log(`  ${jsonPath}`);
console.log('');
