import { MEASURE_LABELS } from './profile.mjs';
import { DEFAULT_STYLE, STYLES } from './data.mjs';

/**
 * 阶段闸门（规格书 7.2）。返回 { ok, blocking[], warnings[] }。
 * blocking 非空即不允许进入下一步；warnings 允许通过但必须显式呈现。
 */
export function gateDraft(profile, styleKey = DEFAULT_STYLE) {
  const blocking = [];
  const warnings = [];
  const spec = STYLES[styleKey] ?? STYLES[DEFAULT_STYLE];

  // R2：必需量体项必须存在；推荐值可出图但要打标
  for (const key of spec.required) {
    const item = profile.measurements[key];
    if (!item || item.value === null || item.value === undefined) {
      blocking.push(`必需量体项缺失：${MEASURE_LABELS[key]}（${key}）`);
    } else if (item.source === 'recommended') {
      warnings.push(`${MEASURE_LABELS[key]} 仍为推荐值（未实测），图面需加「待实测」标记`);
    }
  }

  // R4：制版只读裁剪数据表；表未生成或已过期都不许出图
  if (!profile.cutSheet) {
    blocking.push('裁剪数据表尚未生成，先执行 build');
  } else if (profile.cutSheet.measurementVersion !== profile.measureVersion) {
    blocking.push(
      `裁剪数据表已过期：量体表 v${profile.measureVersion}，裁剪数据 v${profile.cutSheet.measurementVersion}，需重新 build`
    );
  }

  // 放量表与裁剪数据表不一致（改了放量但没重建表）
  if (profile.cutSheet && profile.ease?.values) {
    const stale = Object.keys(profile.ease.values).filter(
      (k) => profile.ease.values[k] !== profile.cutSheet.easeValues?.[k]
    );
    if (stale.length) blocking.push(`放量表已改动（${stale.join(' / ')}）但裁剪数据表未重建`);
  }

  return { ok: blocking.length === 0, blocking, warnings };
}

/** 定版闸门：签核 + 校验全绿 */
export function gateFinal(profile, checksOk) {
  const blocking = [];
  const warnings = [];
  if (!profile.cutSheet?.signoff?.signed) blocking.push('裁剪数据表未签核');
  if (!checksOk) blocking.push('存在 error 级校验未通过');
  return { ok: blocking.length === 0, blocking, warnings };
}

export function printGate(gate, label) {
  const status = gate.ok ? '通过' : '阻断';
  console.log(`\n[闸门] ${label}：${status}`);
  for (const b of gate.blocking) console.log(`  × ${b}`);
  for (const w of gate.warnings) console.log(`  ! ${w}`);
  return gate.ok;
}
