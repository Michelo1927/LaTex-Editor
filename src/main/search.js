'use strict';
// Project-wide search & replace. Lines are 1-based, columns are 1-based (UTF-16 units).
const fs = require('fs');
const path = require('path');
const { decode, encode, writeAtomic } = require('./textfile');

const MAX_RESULTS = 2000;
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const PREVIEW_LEN = 160;
const WORD = '[\\p{L}\\p{N}]';

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
}

function buildRegex({ query, regex, caseSensitive, wholeWord } = {}) {
  if (typeof query !== 'string' || query === '') {
    throw new Error('Espressione regolare non valida: ricerca vuota');
  }
  let source = regex ? query : escapeRegex(query);
  if (wholeWord) source = `(?<!${WORD})(?:${source})(?!${WORD})`;
  try {
    return new RegExp(source, caseSensitive ? 'gu' : 'giu');
  } catch (e) {
    throw new Error('Espressione regolare non valida: ' + (e && e.message ? e.message : String(e)));
  }
}

// Resolve a project-relative path without escaping projectDir; null if unsafe.
function resolveSafe(projectDir, rel) {
  if (typeof rel !== 'string' || rel === '') return null;
  const root = path.resolve(projectDir);
  const full = path.resolve(root, rel);
  const r = path.relative(root, full);
  if (!r || r.startsWith('..') || path.isAbsolute(r)) return null;
  return full;
}

async function readText(projectDir, rel, onError = () => {}) {
  const full = resolveSafe(projectDir, rel);
  if (!full) return null;
  try {
    const st = await fs.promises.stat(full);
    if (!st.isFile() || st.size > MAX_FILE_SIZE) return null;
    const { text, encoding, bom } = decode(await fs.promises.readFile(full));
    if (text.indexOf('\0') !== -1) return null;
    return { full, text, encoding, bom };
  } catch (e) {
    if (e.code !== 'ENOENT') onError(e);
    return null;
  }
}

// Split into [content, eol] pairs, preserving original line endings.
function splitLines(text) {
  const parts = text.split(/(\r\n|\n|\r)/);
  const lines = [];
  for (let i = 0; i < parts.length; i += 2) lines.push([parts[i], parts[i + 1] || '']);
  return lines;
}

function makePreview(line, start, length) {
  const matchLen = Math.min(length, PREVIEW_LEN);
  const room = Math.max(0, PREVIEW_LEN - matchLen);
  let from = Math.max(0, start - Math.floor(room / 2));
  let to = Math.min(line.length, from + PREVIEW_LEN);
  from = Math.max(0, Math.min(from, to - PREVIEW_LEN));
  const mEnd = Math.min(start + length, to);
  const before = (from > 0 ? '…' : '') + line.slice(from, start);
  const match = line.slice(start, mEnd);
  const after = line.slice(mEnd, to) + (to < line.length ? '…' : '');
  return { preview: before + match + after, before, match, after };
}

async function searchProject(projectDir, relFiles, opts = {}) {
  if (!opts.query) return { results: [], truncated: false };
  const re = buildRegex(opts);
  const files = [...new Set(relFiles || [])].sort();
  const results = [];
  let truncated = false;
  for (const rel of files) {
    const f = await readText(projectDir, rel);
    if (!f) continue;
    const lines = splitLines(f.text);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i][0];
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line)) !== null) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        if (results.length >= MAX_RESULTS) { truncated = true; break; }
        results.push({
          file: rel, line: i + 1, column: m.index + 1, length: m[0].length,
          ...makePreview(line, m.index, m[0].length),
        });
      }
      if (truncated) break;
    }
    if (truncated) break;
  }
  return { results, truncated };
}

/** skipped: i file rimasti com'erano perché non si leggono o non si scrivono. */
async function replaceInProject(projectDir, relFiles, opts = {}) {
  if (!opts.query) return { files: [], count: 0, skipped: [] };
  const re = buildRegex(opts);
  const replacement = typeof opts.replacement === 'string' ? opts.replacement : '';
  const changed = [];
  const skipped = [];
  let count = 0;
  const files = [...new Set(relFiles || [])].sort();
  for (const rel of files) {
    const f = await readText(projectDir, rel, () => skipped.push(rel));
    if (!f) continue;
    let fileCount = 0;
    const out = splitLines(f.text).map(([line, eol]) => {
      re.lastIndex = 0;
      const replaced = line.replace(re, (...args) => {
        const m = args[0];
        if (m.length === 0) return m;
        fileCount++;
        if (!opts.regex) return replacement;
        // groups are args[1..n]; stop at the offset (first number after the groups)
        const groups = [];
        for (let k = 1; k < args.length && typeof args[k] !== 'number'; k++) groups.push(args[k]); // named-groups object comes after the offset
        return replacement.replace(/\$([$&1-9])/g, (_, c) => {
          if (c === '$') return '$';
          if (c === '&') return m;
          const g = groups[Number(c) - 1];
          return g === undefined ? '' : g;
        });
      });
      return replaced + eol;
    }).join('');
    if (fileCount > 0 && out !== f.text) {
      try {
        await writeAtomic(f.full, encode(out, f));
      } catch {
        skipped.push(rel);
        continue;
      }
      changed.push(rel);
      count += fileCount;
    }
  }
  return { files: changed, count, skipped };
}

module.exports = { buildRegex, searchProject, replaceInProject };
