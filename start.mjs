import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const serverScript = join(__dirname, 'sidecars', 'done_vine', 'server.mjs');
const noOpen = process.argv.includes('--no-open');
const preferredPort = parseInt(process.env.PORT || process.env.STANDALONE_PORT || '3842', 10);

function findAvailablePort(startPort) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => {
      const fallback = net.createServer();
      fallback.listen(0, '127.0.0.1', () => {
        const { port } = fallback.address();
        fallback.close(() => resolve(port));
      });
    });
    tester.listen(startPort, '127.0.0.1', () => {
      tester.close(() => resolve(startPort));
    });
  });
}

function waitForServer(url, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(`${url}/api/version`, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          resolve();
        } else if (Date.now() < deadline) {
          setTimeout(check, 120);
        } else {
          reject(new Error(`Server responded ${res.statusCode}`));
        }
      });
      req.on('error', () => {
        if (Date.now() < deadline) {
          setTimeout(check, 120);
        } else {
          reject(new Error('Server startup timeout'));
        }
      });
    };
    check();
  });
}

function openBrowser(url) {
  if (noOpen) return;
  if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

const port = await findAvailablePort(preferredPort);
const env = { ...process.env, STANDALONE_PORT: String(port) };
delete env.ANTIGRAVITY_SIDECAR_WEB_PORT;

const child = spawn(process.execPath, [serverScript], {
  env,
  stdio: ['ignore', 'pipe', 'inherit']
});

child.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
});

const url = `http://127.0.0.1:${port}`;
try {
  await waitForServer(url);
  console.log(`\n时光藤已启动: ${url}`);
  console.log('关闭此窗口或按 Ctrl+C 可停止服务。');
  openBrowser(url);
} catch (err) {
  console.error('启动失败:', err.message);
  child.kill();
  process.exit(1);
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    child.kill(sig);
    process.exit(0);
  });
}

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
