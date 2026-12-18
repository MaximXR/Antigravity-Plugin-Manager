/**
 * Проверка всех `SKILL.md` в подключённых складах по строгим правилам загрузчика DSH
 * (`@deepseek-ai/dsh-skill-filesystem/lib/index.js`):
 *   1. Первая строка ровно `---`, закрывающий `---`, валидный YAML-объект.
 *   2. `name` и `description` обязаны быть непустыми строками; `name` — kebab-case.
 *   3. Legacy-ключи (`disableModelInvocation`, `modelInvocable`, `userInvocable`) отклоняются с ошибкой;
 *      `disable-model-invocation` и `user-invocable` принимают только строгую булеву грамматику
 *      (`boolean`, `1`/`0`, `"true"`/`"yes"`/`"on"`/`"1"`, `"false"`/`"no"`/`"off"`/`"0"`).
 *   4. Предупреждение о дублях имён скиллов между наборами и папками навыков.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SKILL_NAME_PATTERN, parseFrontmatter } from './host/skills.js';

let SET_STORES = ['E:\\AI\\plugins', 'E:\\AI\\plugins-corp', 'E:\\AI\\plugins-external'];
let BARE_SKILL_STORES = ['E:\\AI\\skills'];
let tempFallbackRoot = null;

if (![...SET_STORES, ...BARE_SKILL_STORES].some((dir) => existsSync(dir))) {
  tempFallbackRoot = mkdtempSync(join(tmpdir(), 'dsh-verify-skills-'));
  const demoStore = join(tempFallbackRoot, 'plugins');
  const demoSkills = join(tempFallbackRoot, 'skills');
  mkdirSync(join(demoStore, 'demo-set', 'skills', 'demo-skill'), { recursive: true });
  writeFileSync(
    join(demoStore, 'demo-set', 'skills', 'demo-skill', 'SKILL.md'),
    ['---', 'name: demo-skill', 'description: Synthetic fixture skill', '---', '', 'Body.'].join('\n'),
    'utf8'
  );
  mkdirSync(join(demoSkills, 'ai-architect'), { recursive: true });
  writeFileSync(
    join(demoSkills, 'ai-architect', 'SKILL.md'),
    ['---', 'name: ai-architect', 'description: Synthetic standalone skill', 'disable-model-invocation: true', '---', '', 'Body.'].join('\n'),
    'utf8'
  );
  SET_STORES = [demoStore];
  BARE_SKILL_STORES = [demoSkills];
}
const LEGACY_KEYS = ['disableModelInvocation', 'modelInvocable', 'userInvocable'];

let parseYaml;
try {
  const req = createRequire('E:/Program Files/DeepSeekHarness/node_modules/@deepseek-ai/dsh-skill-filesystem/lib/index.js');
  parseYaml = req('yaml').parse;
} catch {
  parseYaml = undefined;
}

function strictSkillBool(val) {
  if (val === undefined) return true;
  if (typeof val === 'boolean') return true;
  if (val === 1 || val === 0) return true;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'true' || s === 'yes' || s === 'on' || s === '1'
      || s === 'false' || s === 'no' || s === 'off' || s === '0';
  }
  return false;
}

const line = (raw, from) => {
  const nl = raw.indexOf('\n', from);
  const end = nl < 0 ? raw.length : nl;
  return { text: raw.slice(from, end).replace(/\r$/, ''), next: nl < 0 ? -1 : nl + 1 };
};

function splitFrontmatter(raw) {
  const first = line(raw, 0);
  if (first.text !== '---') return { error: 'первая строка не "---"' };
  let pos = first.next;
  while (pos >= 0) {
    const cur = line(raw, pos);
    if (cur.text === '---') return { block: raw.slice(first.next, pos) };
    if (cur.next < 0) break;
    pos = cur.next;
  }
  return { error: 'нет закрывающего "---"' };
}

function parseFields(raw, block) {
  if (parseYaml) {
    try {
      const data = parseYaml(block);
      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        return { error: 'frontmatter не объект' };
      }
      return { data };
    } catch (e) {
      return { error: `невалидный YAML: ${e.message}` };
    }
  }
  const data = parseFrontmatter(raw);
  return data ? { data } : { error: 'не удалось разобрать frontmatter' };
}

const problems = [];
const locationsByName = new Map();
let total = 0;

function inspectSkillFile(label, file) {
  if (!existsSync(file)) {
    problems.push([label, 'нет SKILL.md']);
    return;
  }
  total += 1;
  const raw = readFileSync(file, 'utf8');
  const fm = splitFrontmatter(raw);
  if (fm.error) {
    problems.push([label, `${fm.error} → скилл выкидывается`]);
    return;
  }
  const parsed = parseFields(raw, fm.block);
  if (parsed.error) {
    problems.push([label, parsed.error]);
    return;
  }
  const { data } = parsed;
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const description = typeof data.description === 'string' ? data.description.trim() : '';
  if (!name || !description) {
    problems.push([label, `name и description обязаны быть непустыми строками (name=${JSON.stringify(data.name)})`]);
    return;
  }
  if (!SKILL_NAME_PATTERN.test(name)) {
    problems.push([label, `имя "${name}" не kebab-case`]);
    return;
  }
  for (const legacy of LEGACY_KEYS) {
    if (Object.hasOwn(data, legacy)) {
      problems.push([label, `legacy-ключ "${legacy}" отклонён загрузчиком DSH`]);
      return;
    }
  }
  for (const invKey of ['disable-model-invocation', 'user-invocable']) {
    if (!strictSkillBool(data[invKey])) {
      problems.push([label, `недопустимое значение ${invKey}: ${JSON.stringify(data[invKey])}`]);
      return;
    }
  }

  const key = name.toLowerCase();
  const list = locationsByName.get(key) ?? [];
  list.push(label);
  locationsByName.set(key, list);
}

for (const store of SET_STORES) {
  if (!existsSync(store)) continue;
  for (const set of readdirSync(store, { withFileTypes: true })) {
    if ((!set.isDirectory() && !set.isSymbolicLink()) || set.name.startsWith('.')) continue;
    const skillsDir = join(store, set.name, 'skills');
    if (!existsSync(skillsDir) || !statSync(skillsDir).isDirectory()) continue;
    for (const skill of readdirSync(skillsDir, { withFileTypes: true })) {
      if ((!skill.isDirectory() && !skill.isSymbolicLink()) || skill.name.startsWith('.')) continue;
      inspectSkillFile(`${set.name}/${skill.name}`, join(skillsDir, skill.name, 'SKILL.md'));
    }
  }
}

for (const bareRoot of BARE_SKILL_STORES) {
  if (!existsSync(bareRoot)) continue;
  for (const skill of readdirSync(bareRoot, { withFileTypes: true })) {
    if ((!skill.isDirectory() && !skill.isSymbolicLink()) || skill.name.startsWith('.')) continue;
    inspectSkillFile(`skills/${skill.name}`, join(bareRoot, skill.name, 'SKILL.md'));
  }
}

const duplicates = [...locationsByName.entries()].filter(([, list]) => list.length > 1);

console.log(`YAML-парсер: ${parseYaml ? 'настоящий (yaml из установки DSH)' : 'резервный'}`);
console.log(`Проверено скиллов: ${total}, загрузится: ${total - problems.length}, отклонено: ${problems.length}`);
if (problems.length === 0) {
  console.log('\nПроблем валидации нет.');
} else {
  console.log('');
  for (const [where, why] of problems) console.log(`  ✗ ${where} — ${why}`);
}

console.log(`\nУникальных имён скиллов: ${locationsByName.size}`);
if (duplicates.length > 0) {
  console.log(`Предупреждение — дубли имён скиллов (${duplicates.length}):`);
  for (const [name, list] of duplicates) {
    console.log(`  ⚠ "${name}" встречается в: ${list.join(', ')}`);
  }
}
if (tempFallbackRoot) {
  rmSync(tempFallbackRoot, { recursive: true, force: true });
}
process.exit(problems.length === 0 ? 0 : 1);
