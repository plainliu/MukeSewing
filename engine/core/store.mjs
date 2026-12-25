import fs from 'node:fs';
import path from 'node:path';
import { migrateStyleIds } from './profile.mjs';

const DIR = path.resolve('profiles');

export function save(profile) {
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `${profile.personId}.json`);
  fs.writeFileSync(file, JSON.stringify(profile, null, 2), 'utf8');
  return file;
}

export function load(id) {
  const file = path.join(DIR, `${id}.json`);
  if (!fs.existsSync(file)) throw new Error(`找不到人档案：${file}，先执行 init`);
  return migrateStyleIds(JSON.parse(fs.readFileSync(file, 'utf8')));
}
