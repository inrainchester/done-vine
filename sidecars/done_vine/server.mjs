import os from 'node:os';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  addItem,
  deleteItem,
  loadDoneList,
  restoreItem,
  updateItem
} from './markdown_store.mjs';
import { getAssetsDir, readMediaBuffer, saveUploadedMedia } from './media_store.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const homeDir = os.homedir();

const ANTIGRAVITY_CONFIG_PATH = join(homeDir, '.gemini', 'config', 'done_vine_config.json');
const STANDALONE_CONFIG_PATH = join(homeDir, '.done-vine', 'config.json');
const DEFAULT_DONE_LIST_PATH = join(homeDir, 'Documents', 'DoneVine', '每日Done_List.md');

function resolveConfigPath() {
  if (process.env.DONE_VINE_CONFIG_PATH) {
    return process.env.DONE_VINE_CONFIG_PATH;
  }
  if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || existsSync(ANTIGRAVITY_CONFIG_PATH)) {
    return ANTIGRAVITY_CONFIG_PATH;
  }
  return STANDALONE_CONFIG_PATH;
}

function readConfigDoneListPath(cfgPath) {
  if (!cfgPath || !existsSync(cfgPath)) return '';
  try {
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf-8'));
    if (cfg && typeof cfg.doneListPath === 'string' && cfg.doneListPath.trim()) {
      return cfg.doneListPath.trim();
    }
  } catch (_) {}
  return '';
}

export function getDoneListPath() {
  if (process.env.DONE_LIST_PATH) {
    return process.env.DONE_LIST_PATH;
  }
  const primary = readConfigDoneListPath(resolveConfigPath());
  if (primary) return primary;
  if (!process.env.DONE_VINE_CONFIG_PATH) {
    const fallback = readConfigDoneListPath(STANDALONE_CONFIG_PATH) || readConfigDoneListPath(ANTIGRAVITY_CONFIG_PATH);
    if (fallback) return fallback;
  }
  return DEFAULT_DONE_LIST_PATH;
}

const HTML_PATH = join(__dirname, 'index.html');

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-cache, no-store, must-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0'
};

class FallbackResponse {
  constructor(body, { contentType = 'text/plain', status = 200, headers } = {}) {
    this.body = body;
    this.contentType = contentType;
    this.status = status;
    this.headers = headers;
  }
}

class StandaloneApp {
  #port;
  #pages = new Map();
  #apis = new Map();

  constructor(port) {
    this.#port = port;
  }

  page(path, handler) {
    this.#pages.set(path, handler);
  }

  api(path, handler, method = 'POST') {
    if (!this.#apis.has(path)) {
      this.#apis.set(path, new Map());
    }
    this.#apis.get(path).set(method.toUpperCase(), handler);
  }

  run() {
    this.#pages.set('/preload.js', () => new FallbackResponse('', { contentType: 'application/javascript' }));
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, `http://127.0.0.1:${this.#port}`);
      if (req.method === 'GET' && this.#pages.has(url.pathname)) {
        const content = await this.#pages.get(url.pathname)();
        if (content instanceof FallbackResponse || (content && content.contentType && content.body !== undefined)) {
          res.writeHead(content.status || 200, { 'Content-Type': content.contentType, ...content.headers });
          res.end(content.body);
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(content);
        return;
      }

      if (this.#apis.has(url.pathname)) {
        const methodMap = this.#apis.get(url.pathname);
        if (!methodMap.has(req.method)) {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method Not Allowed' }));
          return;
        }
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          try {
            const data = {};
            for (const [k, v] of url.searchParams.entries()) {
              data[k] = v;
            }
            if (body) Object.assign(data, JSON.parse(body));
            const result = await methodMap.get(req.method)(data);
            if (result instanceof FallbackResponse || (result && typeof result === 'object' && result.contentType && result.body !== undefined)) {
              const status = result.status || 200;
              const respBody = typeof result.body === 'string' ? result.body : Buffer.from(result.body);
              res.writeHead(status, { 'Content-Type': result.contentType, ...result.headers });
              res.end(respBody);
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: err.message }));
          }
        });
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    return new Promise((resolveListen) => {
      server.listen(this.#port, '127.0.0.1', () => {
        const actualPort = server.address().port;
        console.log(`DONE_VINE_READY http://127.0.0.1:${actualPort}`);
        resolveListen(server);
      });
    });
  }
}

let SidecarApp;
let Response = FallbackResponse;
const isStandalone =
  !process.env.ANTIGRAVITY_SIDECAR_WEB_PORT &&
  (Boolean(process.env.STANDALONE_PORT) || process.argv.includes('--standalone'));

if (!isStandalone) {
  const localAppData = process.env.LOCALAPPDATA || join(homeDir, 'AppData', 'Local');
  const sdkCandidates = [
    'sidecar_sdk',
    join(homeDir, '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'index.mjs'),
    join(localAppData, 'Programs', 'Antigravity', 'resources', 'app', 'node_modules', 'sidecar_sdk', 'index.mjs'),
    '/Applications/Antigravity.app/Contents/Resources/app/node_modules/sidecar_sdk/index.mjs'
  ];

  for (const candidate of sdkCandidates) {
    try {
      if (candidate !== 'sidecar_sdk' && !existsSync(candidate)) continue;
      const spec = candidate === 'sidecar_sdk' ? candidate : pathToFileURL(candidate).href;
      const mod = await import(spec);
      if (mod.SidecarApp && mod.Response) {
        SidecarApp = mod.SidecarApp;
        Response = mod.Response;
        break;
      }
    } catch (_) {}
  }

  if (!SidecarApp) {
    console.error('[done_vine] 无法找到 sidecar_sdk。如果在浏览器独立运行，请改用 `node start.mjs` 或 `--standalone`。');
    process.exit(1);
  }
}

function buildState() {
  const filePath = getDoneListPath();
  return {
    ...loadDoneList(filePath),
    capabilities: { photos: true },
    dataConfig: {
      filePath,
      assetsDir: getAssetsDir(filePath),
      isEnvOverride: Boolean(process.env.DONE_LIST_PATH),
      configPath: resolveConfigPath()
    }
  };
}

function serveHtml() {
  if (!existsSync(HTML_PATH)) {
    return new Response('<h1>index.html not found</h1>', {
      status: 404,
      contentType: 'text/html; charset=utf-8'
    });
  }

  let html = readFileSync(HTML_PATH, 'utf-8');
  const state = buildState();
  const safeStateJson = JSON.stringify(state).replace(/<\//g, '<\\/');
  const token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '';
  const injectScript =
    `<script>window.__INITIAL_STATE__ = ${safeStateJson}; window.__SIDECAR_TOKEN__ = ${JSON.stringify(token)};</script>\n</head>`;
  html = html.replace('</head>', injectScript);

  return new Response(html, {
    contentType: 'text/html; charset=utf-8',
    headers: NO_CACHE_HEADERS
  });
}

const standalonePort = parseInt(process.env.STANDALONE_PORT || '3842', 10);
const app = isStandalone ? new StandaloneApp(standalonePort) : new SidecarApp();

app.page('/', serveHtml);
app.page('/index.html', serveHtml);

app.api('/api/state', () => buildState(), 'GET');

app.api('/api/version', () => {
  const s = buildState();
  return { version: s.version, today: s.today };
}, 'GET');

app.api('/api/config/path', (data) => {
  if (process.env.DONE_LIST_PATH) {
    throw new Error('当前通过环境变量指定数据路径，无法在界面内覆盖');
  }
  let raw = String(data?.path || '').trim();
  if (!raw) {
    throw new Error('请输入 Markdown 数据文件路径');
  }
  if (raw === '~') {
    raw = homeDir;
  } else if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    raw = join(homeDir, raw.slice(2));
  }
  if (!isAbsolute(raw)) {
    throw new Error('请输入绝对路径（支持 ~/... 或完整盘符路径）');
  }
  const resolvedPath = resolve(raw);
  if (!/\.md$/i.test(resolvedPath)) {
    throw new Error('数据文件必须以 .md 结尾');
  }
  const cfgPath = resolveConfigPath();
  const cfgDir = dirname(cfgPath);
  if (!existsSync(cfgDir)) {
    mkdirSync(cfgDir, { recursive: true });
  }
  const tmpCfg = `${cfgPath}.tmp`;
  writeFileSync(tmpCfg, JSON.stringify({ doneListPath: resolvedPath }, null, 2) + '\n', 'utf-8');
  renameSync(tmpCfg, cfgPath);
  return buildState();
}, 'POST');

app.api('/api/media', (data) => {
  try {
    const size = data?.size === 'full' ? 'full' : 'thumb';
    const media = readMediaBuffer(getDoneListPath(), { name: data?.name, size });
    if (!media) {
      return new Response('Media not found', { status: 404, contentType: 'text/plain; charset=utf-8' });
    }
    return new Response(media.buffer, {
      status: 200,
      contentType: media.contentType,
      headers: {
        'Cache-Control': 'public, max-age=31536000, immutable',
        'ETag': media.etag
      }
    });
  } catch (err) {
    return new Response(err.message || 'Invalid media request', {
      status: 400,
      contentType: 'text/plain; charset=utf-8'
    });
  }
}, 'GET');

app.api('/api/media/upload', (data) => {
  return saveUploadedMedia(getDoneListPath(), {
    date: data?.date,
    filename: data?.filename,
    dataBase64: data?.dataBase64,
    thumbBase64: data?.thumbBase64
  });
}, 'POST');

app.api('/api/item/add', (data) => {
  const { createdItemId, state } = addItem(getDoneListPath(), {
    date: data?.date,
    text: data?.text,
    photos: data?.photos,
    highlighted: Boolean(data?.highlighted)
  });
  return { ...state, createdItemId };
}, 'POST');

app.api('/api/item/update', (data) => {
  return updateItem(getDoneListPath(), {
    date: data?.date,
    itemId: data?.itemId,
    text: data?.text,
    photos: data?.photos,
    highlighted: data?.highlighted
  });
}, 'POST');

app.api('/api/item/delete', (data) => {
  const { deleted, state } = deleteItem(getDoneListPath(), {
    date: data?.date,
    itemId: data?.itemId
  });
  return { ...state, deleted };
}, 'POST');

app.api('/api/item/restore', (data) => {
  return restoreItem(getDoneListPath(), {
    date: data?.date,
    text: data?.text,
    photos: data?.photos,
    highlighted: Boolean(data?.highlighted),
    insertIndex: typeof data?.insertIndex === 'number' ? data.insertIndex : null
  });
}, 'POST');

app.run();
