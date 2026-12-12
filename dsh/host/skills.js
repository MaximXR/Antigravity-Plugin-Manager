/**
 * Unified SKILL.md parser, validator, frontmatter mark editor, and skill root
 * reader for `@maximxr/dsh-project-sets` (backed by vendored `shared-core`).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileCacheKey, fileStamp, messageOf, setBoundedMap, stripFrontmatter } from './util.js';
import { artifactCore } from './vendor.js';

export const {
  SKILL_NAME_PATTERN,
  frontmatterBoolean,
  parseFrontmatter,
  inspectSkillText,
  writeSkillMarks,
} = artifactCore;

function parseSkillCandidate(candidate, stamp) {
  const record = {
    name: candidate.label,
    problem: undefined,
    note: undefined,
    file: candidate.file,
    dir: dirname(candidate.file),
    stamp,
  };
  let text;
  try {
    text = readFileSync(candidate.file, 'utf8');
  } catch (error) {
    record.problem = `не читается: ${messageOf(error)}`;
    return Object.freeze(record);
  }
  const inspected = inspectSkillText(text, { allowLegacyKeys: false });
  if (inspected.name) record.name = inspected.name;
  if (!inspected.ok) {
    record.problem = inspected.reason;
    return Object.freeze(record);
  }
  record.description = inspected.description;
  record.content = stripFrontmatter(text);
  record.hidden = inspected.hidden;
  record.manual = inspected.manual;
  record.note = inspected.note;
  return Object.freeze(record);
}

export function readSkillRoot(skillsDir, cache, visitedKeys) {
  const candidates = [];
  try {
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory() || entry.isSymbolicLink()) {
        const file = join(skillsDir, entry.name, 'SKILL.md');
        if (existsSync(file)) candidates.push({ file, label: entry.name });
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        candidates.push({ file: join(skillsDir, entry.name), label: entry.name.replace(/\.md$/i, '') });
      }
    }
  } catch {
    return { total: 0, usable: 0, entries: [] };
  }

  const entries = [];
  for (const candidate of candidates) {
    const key = fileCacheKey(candidate.file);
    visitedKeys?.add(key);
    const stamp = fileStamp(candidate.file);
    const cached = cache?.get(key);
    if (cached !== undefined && stamp !== undefined && cached.stamp === stamp) {
      entries.push(cached.record);
      continue;
    }
    const record = parseSkillCandidate(candidate, stamp);
    entries.push(record);
    if (cache !== undefined && stamp !== undefined) {
      setBoundedMap(cache, key, { stamp, record });
    }
  }
  return {
    total: entries.length,
    usable: entries.filter(entry => entry.problem === undefined).length,
    entries,
  };
}

export function toSkillRegistration(entry) {
  if (entry === undefined || entry.problem !== undefined) return undefined;
  if (typeof entry.description !== 'string' || typeof entry.content !== 'string') return undefined;
  return {
    name: entry.name,
    description: entry.description,
    content: entry.content,
    source: 'custom',
    path: entry.file,
    resourceBase: { kind: 'directory', path: entry.dir },
    invocation: { modelInvocable: entry.hidden !== true, userInvocable: entry.manual !== false },
  };
}
