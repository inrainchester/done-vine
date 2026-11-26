import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';

const IS_MAC = process.platform === 'darwin';
const ALLOWED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif']);
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_THUMB_BYTES = 1024 * 1024;

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif'
};

const EXT_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif'
};

export function getAssetsDir(doneListPath) {
  return join(dirname(doneListPath), 'Done_List_Assets');
}

export function getThumbsDir(doneListPath) {
  if (process.env.DONE_VINE_CACHE_DIR) {
    return process.env.DONE_VINE_CACHE_DIR;
  }
  const absPath = resolve(doneListPath);
  const tmpRoot = resolve(os.tmpdir());
  if (absPath.startsWith('/tmp/') || absPath.startsWith(`${tmpRoot}${sep}`)) {
    return join(dirname(absPath), '.done_vine_thumbs');
  }
  const dirHash = createHash('sha1').update(getAssetsDir(absPath)).digest('hex').slice(0, 8);
  if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
    return join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'done-vine', 'done_vine', 'data', 'thumbs', dirHash);
  }
  return join(os.homedir(), '.done-vine', 'cache', 'thumbs', dirHash);
}

/**
 * Sanitize a media filename so it cannot escape Done_List_Assets/.
 */
export function sanitizeMediaName(name) {
  const raw = String(name || '').trim();
  if (!raw || raw.includes('..') || raw.includes('\\')) {
    throw new Error('无效图片文件名');
  }
  const stripped = raw.replace(/^\.?\/?(?:Done_List_Assets\/)+/i, '');
  if (!stripped || stripped.includes('/') || stripped.includes('..')) {
    throw new Error('无效图片路径');
  }
  const clean = basename(stripped);
  const ext = extname(clean).toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) {
    throw new Error(`不支持的图片格式: ${ext || '未知'}`);
  }
  return clean;
}

function ensureMediaDirs(doneListPath) {
  const assetsDir = getAssetsDir(doneListPath);
  const thumbsDir = getThumbsDir(doneListPath);
  if (!existsSync(assetsDir)) mkdirSync(assetsDir, { recursive: true });
  if (!existsSync(thumbsDir)) mkdirSync(thumbsDir, { recursive: true });
  return { assetsDir, thumbsDir };
}

function makeThumbWithSips(srcPath, outPath, maxDim, quality = 78) {
  if (!IS_MAC) {
    throw new Error('sips unavailable');
  }
  execFileSync(
    'sips',
    ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), '-Z', String(maxDim), srcPath, '--out', outPath],
    { stdio: 'pipe' }
  );
}

function detectImageExtFromBuffer(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return '.gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return '.webp';
  }
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heif'].includes(brand)) {
      return '.heic';
    }
  }
  return '';
}

function decodeBase64Payload(rawStr) {
  let mimeFromUri = '';
  let b64Payload = String(rawStr || '').trim();
  const uriMatch = b64Payload.match(/^data:([^;,]*)(?:;[^,]*)?,(.*)$/i);
  if (uriMatch) {
    mimeFromUri = (uriMatch[1] || '').toLowerCase();
    b64Payload = uriMatch[2] || '';
  }
  return {
    mimeFromUri,
    buffer: Buffer.from(b64Payload, 'base64')
  };
}

/**
 * Persist an uploaded base64 image into Done_List_Assets/ and write a 360px JPEG thumbnail
 * (preferring client-generated canvas thumbBase64 for cross-platform compatibility, falling back to sips on macOS).
 */
export function saveUploadedMedia(doneListPath, { date, filename, dataBase64, thumbBase64 = '' }) {
  const rawStr = String(dataBase64 || '').trim();
  if (!rawStr) {
    throw new Error('图片数据为空（可能是尚未下载到本地的 iCloud 照片）');
  }

  const { mimeFromUri, buffer } = decodeBase64Payload(rawStr);
  if (!buffer.length) {
    throw new Error('图片大小为 0（可能是尚未下载到本地的 iCloud 照片）');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('单张图片不能超过 20 MB');
  }

  let ext = filename ? extname(String(filename)).toLowerCase() : '';
  if (!ALLOWED_EXTS.has(ext)) {
    ext = detectImageExtFromBuffer(buffer) || EXT_BY_MIME[mimeFromUri] || '';
  }
  if (!ALLOWED_EXTS.has(ext)) {
    throw new Error(`不支持的图片格式: ${ext || mimeFromUri || '未知'}`);
  }

  const { assetsDir, thumbsDir } = ensureMediaDirs(doneListPath);
  const now = new Date();
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))
    ? String(date)
    : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const hhmmss =
    String(now.getHours()).padStart(2, '0') +
    String(now.getMinutes()).padStart(2, '0') +
    String(now.getSeconds()).padStart(2, '0');
  const suffix = randomBytes(2).toString('hex');
  const stem = `${safeDate}_${hhmmss}_${suffix}`;

  let finalFilename = `${stem}${ext}`;
  let finalPath = join(assetsDir, finalFilename);

  if ((ext === '.heic' || ext === '.heif') && IS_MAC) {
    const tempHeicPath = join(assetsDir, `${stem}${ext}`);
    writeFileSync(tempHeicPath, buffer);
    const convertedName = `${stem}.jpg`;
    const convertedPath = join(assetsDir, convertedName);
    try {
      makeThumbWithSips(tempHeicPath, convertedPath, 2200, 88);
      unlinkSync(tempHeicPath);
      finalFilename = convertedName;
      finalPath = convertedPath;
    } catch (_) {
      finalFilename = `${stem}${ext}`;
      finalPath = tempHeicPath;
    }
  } else {
    writeFileSync(finalPath, buffer);
  }

  // Write 360px JPEG thumbnail: prefer cross-platform client canvas thumbnail, else macOS sips
  const thumbPath = join(thumbsDir, `${finalFilename}.thumb.jpg`);
  let thumbWritten = false;
  if (thumbBase64 && ext !== '.gif') {
    try {
      const { buffer: tBuf } = decodeBase64Payload(thumbBase64);
      if (tBuf.length > 0 && tBuf.length <= MAX_THUMB_BYTES) {
        writeFileSync(thumbPath, tBuf);
        thumbWritten = true;
      }
    } catch (_) {}
  }
  if (!thumbWritten && IS_MAC && ext !== '.gif') {
    try {
      makeThumbWithSips(finalPath, thumbPath, 360, 78);
    } catch (_) {}
  }

  return {
    name: finalFilename,
    markdownRef: `![[Done_List_Assets/${finalFilename}]]`,
    thumbUrl: `/api/media?name=${encodeURIComponent(finalFilename)}&size=thumb`
  };
}

/**
 * Read a thumbnail or full-resolution image buffer safely from Done_List_Assets/.
 */
export function readMediaBuffer(doneListPath, { name, size = 'thumb' }) {
  const cleanName = sanitizeMediaName(name);
  const assetsDir = getAssetsDir(doneListPath);
  const origPath = join(assetsDir, cleanName);
  if (!existsSync(origPath)) {
    return null;
  }
  const thumbsDir = getThumbsDir(doneListPath);
  if (!existsSync(thumbsDir)) {
    mkdirSync(thumbsDir, { recursive: true });
  }

  const origStat = statSync(origPath);
  const ext = extname(cleanName).toLowerCase();
  let targetPath = origPath;
  let contentType = MIME_BY_EXT[ext] || 'application/octet-stream';

  if (size === 'thumb' && ext !== '.gif') {
    const thumbPath = join(thumbsDir, `${cleanName}.thumb.jpg`);
    let thumbValid = false;
    if (existsSync(thumbPath)) {
      try {
        thumbValid = statSync(thumbPath).mtimeMs >= origStat.mtimeMs;
      } catch (_) {}
    }
    if (!thumbValid && IS_MAC) {
      try {
        makeThumbWithSips(origPath, thumbPath, 360, 78);
        thumbValid = existsSync(thumbPath);
      } catch (_) {
        thumbValid = false;
      }
    }
    if (thumbValid) {
      targetPath = thumbPath;
      contentType = 'image/jpeg';
    }
  } else if ((ext === '.heic' || ext === '.heif') && IS_MAC) {
    const fullJpgPath = join(thumbsDir, `${cleanName}.full.jpg`);
    let fullValid = false;
    if (existsSync(fullJpgPath)) {
      try {
        fullValid = statSync(fullJpgPath).mtimeMs >= origStat.mtimeMs;
      } catch (_) {}
    }
    if (!fullValid) {
      try {
        makeThumbWithSips(origPath, fullJpgPath, 2400, 90);
        fullValid = existsSync(fullJpgPath);
      } catch (_) {
        fullValid = false;
      }
    }
    if (fullValid) {
      targetPath = fullJpgPath;
      contentType = 'image/jpeg';
    }
  }

  const buffer = readFileSync(targetPath);
  const etag = `"${createHash('sha1').update(cleanName).update(size).update(String(origStat.mtimeMs)).digest('hex').slice(0, 16)}"`;
  return { buffer, contentType, etag };
}
