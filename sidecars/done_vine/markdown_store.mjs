import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { sanitizeMediaName } from './media_store.mjs';

const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const HEADER_RE = /^##\s+(\d{4}-\d{2}-\d{2})(?:[（(]([^）)]+)[）)])?\s*$/;
const ITEM_RE = /^([-*]\s+)(?!(\*\*|__)?明日待办)(.+)$/;
const STAR_RE = /^★\s*/;
const WIKI_IMG_RE = /!\[\[(?:[^\]|]*\/)?([^\]|/\\]+\.(?:jpe?g|png|webp|gif|heic|heif))(?:\|[^\]]*)?\]\]/gi;
const MD_IMG_RE = /!\[[^\]]*\]\((?:\.?\/?(?:[^)\s/\\]+\/)*)?([^)\s/\\]+\.(?:jpe?g|png|webp|gif|heic|heif))\)/gi;

// Module-level stat cache to skip disk reads & parsing when file hasn't changed
let stateCache = null;

/**
 * Return local YYYY-MM-DD string without UTC drift.
 */
export function getLocalToday(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Compute Chinese weekday ("周日".."周六") from YYYY-MM-DD in local time.
 */
export function getChineseWeekday(dateStr) {
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
  const [y, m, d] = parts;
  const dt = new Date(y, m - 1, d);
  return WEEKDAYS_ZH[dt.getDay()] || '';
}

/**
 * Compute stable version hash over file content and current local date.
 */
export function computeVersion(content, today = getLocalToday()) {
  return createHash('sha256')
    .update(String(content || ''))
    .update('|')
    .update(String(today))
    .digest('hex')
    .slice(0, 16);
}

function extractPhotosAndText(rawBody) {
  const photos = [];
  const pushPhoto = (fname) => {
    try {
      const clean = sanitizeMediaName(fname);
      if (!photos.includes(clean)) photos.push(clean);
    } catch (_) {}
  };

  let stripped = String(rawBody || '').replace(WIKI_IMG_RE, (_, fname) => {
    pushPhoto(fname);
    return ' ';
  });
  stripped = stripped.replace(MD_IMG_RE, (_, fname) => {
    pushPhoto(fname);
    return ' ';
  });

  const text = stripped.replace(/\s{2,}/g, ' ').trim();
  return { text, photos };
}

function normalizePhotoList(photos) {
  if (!Array.isArray(photos)) return [];
  const out = [];
  for (const p of photos) {
    try {
      const clean = sanitizeMediaName(p);
      if (!out.includes(clean)) out.push(clean);
    } catch (_) {}
  }
  return out;
}

/**
 * Parse 每日Done_List.md into a lossless AST preserving preamble, order,
 * non-item lines (such as 明日待办), image embeds, and blank lines.
 */
export function parseDoneList(content) {
  const normalized = String(content || '').replace(/\r\n/g, '\n');
  const hadTrailingNewline = normalized.endsWith('\n');
  const lines = normalized.length === 0 ? [] : normalized.split('\n');
  if (hadTrailingNewline && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const preambleLines = [];
  const sections = [];
  let current = null;

  for (const line of lines) {
    const headerMatch = line.match(HEADER_RE);
    if (headerMatch) {
      const date = headerMatch[1];
      const weekday = (headerMatch[2] || '').trim() || getChineseWeekday(date);
      current = {
        date,
        weekday,
        headerRaw: line,
        nodes: []
      };
      sections.push(current);
      continue;
    }

    if (!current) {
      preambleLines.push(line);
      continue;
    }

    const itemMatch = line.match(ITEM_RE);
    if (itemMatch) {
      const bulletPrefix = itemMatch[1];
      const rawBody = itemMatch[3];
      const highlighted = STAR_RE.test(rawBody);
      const bodyWithoutStar = highlighted ? rawBody.replace(STAR_RE, '') : rawBody;
      const { text, photos } = extractPhotosAndText(bodyWithoutStar);
      if (text || photos.length > 0) {
        const itemIdx = current.nodes.filter((n) => n.kind === 'item').length;
        current.nodes.push({
          kind: 'item',
          id: `${current.date}#${itemIdx}`,
          text,
          photos,
          highlighted,
          bulletPrefix
        });
        continue;
      }
    }

    current.nodes.push({
      kind: 'preserved',
      raw: line
    });
  }

  return { preambleLines, sections, hadTrailingNewline };
}

/**
 * Serialize parsed Done List AST back to Obsidian-compatible Markdown string.
 */
export function serializeDoneList(doc) {
  const out = [...doc.preambleLines];

  for (const sec of doc.sections) {
    out.push(sec.headerRaw || `## ${sec.date}（${sec.weekday || getChineseWeekday(sec.date)}）`);
    for (const node of sec.nodes) {
      if (node.kind === 'item') {
        const prefix = node.bulletPrefix || '- ';
        const star = node.highlighted ? '★ ' : '';
        const parts = [];
        if (node.text) parts.push(node.text);
        if (Array.isArray(node.photos)) {
          for (const p of node.photos) {
            parts.push(`![[Done_List_Assets/${p}]]`);
          }
        }
        out.push(`${prefix}${star}${parts.join(' ')}`);
      } else {
        out.push(node.raw);
      }
    }
  }

  let result = out.join('\n');
  if (doc.hadTrailingNewline && result.length > 0 && !result.endsWith('\n')) {
    result += '\n';
  }
  return result;
}

function readDocOrEmpty(filePath) {
  if (!existsSync(filePath)) {
    return {
      raw: '',
      doc: parseDoneList('# 每日 Done List\n\n---\n')
    };
  }
  const raw = readFileSync(filePath, 'utf-8');
  return { raw, doc: parseDoneList(raw) };
}

function writeDocAtomic(filePath, doc) {
  const dir = dirname(filePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const serialized = serializeDoneList(doc);
  const tmpPath = `${filePath}.tmp`;
  writeFileSync(tmpPath, serialized, 'utf-8');
  renameSync(tmpPath, filePath);
  stateCache = null;
  return serialized;
}

function cleanItemText(text) {
  return String(text || '').replace(/\r?\n+/g, ' ').trim();
}

function validateItemContent(text, photos) {
  const cleanedText = cleanItemText(text);
  const cleanPhotos = normalizePhotoList(photos);
  if (!cleanedText && cleanPhotos.length === 0) {
    throw new Error('请填写事项内容或添加至少一张照片');
  }
  return { text: cleanedText, photos: cleanPhotos };
}

function validateDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) {
    throw new Error(`无效日期格式: ${dateStr}`);
  }
  return String(dateStr);
}

function ensureSection(doc, date) {
  const existing = doc.sections.find((s) => s.date === date);
  if (existing) return existing;

  const weekday = getChineseWeekday(date);
  const created = {
    date,
    weekday,
    headerRaw: `## ${date}（${weekday}）`,
    nodes: []
  };

  let insertAt = doc.sections.findIndex((s) => s.date > date);
  if (insertAt === -1) insertAt = doc.sections.length;

  if (insertAt === 0 && doc.preambleLines.length > 0) {
    const lastPre = doc.preambleLines[doc.preambleLines.length - 1];
    if (lastPre.trim() !== '') {
      doc.preambleLines.push('');
    }
  }

  if (insertAt > 0) {
    const prev = doc.sections[insertAt - 1];
    const lastNode = prev.nodes[prev.nodes.length - 1];
    if (!lastNode || lastNode.kind !== 'preserved' || lastNode.raw.trim() !== '') {
      prev.nodes.push({ kind: 'preserved', raw: '' });
    }
  }

  if (insertAt < doc.sections.length) {
    created.nodes.push({ kind: 'preserved', raw: '' });
  }

  doc.sections.splice(insertAt, 0, created);
  return created;
}

function reindexSectionItems(section) {
  let idx = 0;
  for (const node of section.nodes) {
    if (node.kind === 'item') {
      node.id = `${section.date}#${idx++}`;
    }
  }
}

/**
 * Load Done List state ready for UI rendering, backed by statSync mtime+size cache.
 */
export function loadDoneList(filePath) {
  const today = getLocalToday();
  const exists = existsSync(filePath);

  if (exists) {
    const st = statSync(filePath);
    if (
      stateCache &&
      stateCache.filePath === filePath &&
      stateCache.mtimeMs === st.mtimeMs &&
      stateCache.size === st.size &&
      stateCache.today === today
    ) {
      return stateCache.state;
    }
  }

  const raw = exists ? readFileSync(filePath, 'utf-8') : '';
  const doc = parseDoneList(raw);

  const byDate = new Map();
  for (const sec of doc.sections) {
    const items = sec.nodes
      .filter((n) => n.kind === 'item')
      .map((n) => ({
        id: n.id,
        text: n.text,
        photos: n.photos || [],
        highlighted: n.highlighted
      }));
    if (items.length === 0) continue;

    if (!byDate.has(sec.date)) {
      byDate.set(sec.date, {
        date: sec.date,
        weekday: sec.weekday || getChineseWeekday(sec.date),
        items
      });
    } else {
      byDate.get(sec.date).items.push(...items);
    }
  }

  const days = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  let totalItems = 0;
  let highlightedItems = 0;
  let totalPhotos = 0;
  for (const day of days) {
    totalItems += day.items.length;
    for (const item of day.items) {
      if (item.highlighted) highlightedItems++;
      totalPhotos += (item.photos || []).length;
    }
  }

  const state = {
    version: computeVersion(raw, today),
    today,
    todayWeekday: getChineseWeekday(today),
    filePath,
    days,
    stats: {
      totalDays: days.length,
      totalItems,
      highlightedItems,
      totalPhotos
    }
  };

  if (exists) {
    const stAfter = statSync(filePath);
    stateCache = {
      filePath,
      mtimeMs: stAfter.mtimeMs,
      size: stAfter.size,
      today,
      state
    };
  } else {
    stateCache = null;
  }

  return state;
}

/**
 * Add a completed item (text, photo(s), or both) to the specified date.
 */
export function addItem(filePath, { date, text = '', photos = [], highlighted = false }) {
  const validDate = validateDate(date);
  const validContent = validateItemContent(text, photos);
  const { doc } = readDocOrEmpty(filePath);
  const section = ensureSection(doc, validDate);

  let lastItemIdx = -1;
  for (let i = section.nodes.length - 1; i >= 0; i--) {
    if (section.nodes[i].kind === 'item') {
      lastItemIdx = i;
      break;
    }
  }

  const insertPos = lastItemIdx >= 0 ? lastItemIdx + 1 : 0;
  const newNode = {
    kind: 'item',
    id: '',
    text: validContent.text,
    photos: validContent.photos,
    highlighted: Boolean(highlighted),
    bulletPrefix: '- '
  };
  section.nodes.splice(insertPos, 0, newNode);
  reindexSectionItems(section);
  writeDocAtomic(filePath, doc);

  return {
    createdItemId: newNode.id,
    state: loadDoneList(filePath)
  };
}

/**
 * Update text, photos, and/or highlight state of an existing item.
 */
export function updateItem(filePath, { date, itemId, text, photos, highlighted }) {
  const validDate = validateDate(date);
  const { doc } = readDocOrEmpty(filePath);
  const section = doc.sections.find((s) => s.date === validDate);
  if (!section) {
    throw new Error(`未找到日期分组: ${validDate}`);
  }

  const target = section.nodes.find((n) => n.kind === 'item' && n.id === itemId);
  if (!target) {
    throw new Error(`未找到事项: ${itemId}`);
  }

  const nextText = text !== undefined ? text : target.text;
  const nextPhotos = photos !== undefined ? photos : target.photos;
  const validContent = validateItemContent(nextText, nextPhotos);

  target.text = validContent.text;
  target.photos = validContent.photos;
  if (highlighted !== undefined) {
    target.highlighted = Boolean(highlighted);
  }

  writeDocAtomic(filePath, doc);
  return loadDoneList(filePath);
}

/**
 * Delete an item and return a snapshot sufficient for undo restore.
 */
export function deleteItem(filePath, { date, itemId }) {
  const validDate = validateDate(date);
  const { doc } = readDocOrEmpty(filePath);
  const secIdx = doc.sections.findIndex((s) => s.date === validDate);
  if (secIdx === -1) {
    throw new Error(`未找到日期分组: ${validDate}`);
  }

  const section = doc.sections[secIdx];
  let itemOrder = 0;
  let targetNodeIdx = -1;
  for (let i = 0; i < section.nodes.length; i++) {
    const n = section.nodes[i];
    if (n.kind === 'item') {
      if (n.id === itemId) {
        targetNodeIdx = i;
        break;
      }
      itemOrder++;
    }
  }

  if (targetNodeIdx === -1) {
    throw new Error(`未找到事项: ${itemId}`);
  }

  const [removed] = section.nodes.splice(targetNodeIdx, 1);
  const hasItems = section.nodes.some((n) => n.kind === 'item');
  const hasNonEmptyPreserved = section.nodes.some(
    (n) => n.kind === 'preserved' && n.raw.trim() !== ''
  );

  if (!hasItems && !hasNonEmptyPreserved) {
    doc.sections.splice(secIdx, 1);
  } else {
    reindexSectionItems(section);
  }

  writeDocAtomic(filePath, doc);
  return {
    deleted: {
      date: validDate,
      text: removed.text,
      photos: removed.photos || [],
      highlighted: removed.highlighted,
      insertIndex: itemOrder
    },
    state: loadDoneList(filePath)
  };
}

/**
 * Restore a previously deleted item at its original relative item slot.
 */
export function restoreItem(filePath, { date, text = '', photos = [], highlighted = false, insertIndex = null }) {
  const validDate = validateDate(date);
  const validContent = validateItemContent(text, photos);
  const { doc } = readDocOrEmpty(filePath);
  const section = ensureSection(doc, validDate);

  let insertPos = 0;
  if (typeof insertIndex === 'number' && insertIndex >= 0) {
    let seenItems = 0;
    let placed = false;
    for (let i = 0; i < section.nodes.length; i++) {
      if (section.nodes[i].kind === 'item') {
        if (seenItems === insertIndex) {
          insertPos = i;
          placed = true;
          break;
        }
        seenItems++;
        insertPos = i + 1;
      }
    }
    if (!placed && seenItems === 0) {
      insertPos = 0;
    }
  } else {
    let lastItemIdx = -1;
    for (let i = section.nodes.length - 1; i >= 0; i--) {
      if (section.nodes[i].kind === 'item') {
        lastItemIdx = i;
        break;
      }
    }
    insertPos = lastItemIdx >= 0 ? lastItemIdx + 1 : 0;
  }

  const restoredNode = {
    kind: 'item',
    id: '',
    text: validContent.text,
    photos: validContent.photos,
    highlighted: Boolean(highlighted),
    bulletPrefix: '- '
  };
  section.nodes.splice(insertPos, 0, restoredNode);
  reindexSectionItems(section);
  writeDocAtomic(filePath, doc);

  return loadDoneList(filePath);
}
