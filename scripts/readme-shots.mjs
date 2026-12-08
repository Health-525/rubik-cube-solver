/**
 * 给 README 拍配图：真实打开 dist/index.html（file://），走一遍
 * 「随机打乱 -> 求解 -> 点第 5 步 -> 播放到还原」，用无头 Chrome 截两张整页图到 docs/。
 *
 * 不装任何依赖：启动本机 Chrome/Edge 的无头模式，用 Node 自带的 WebSocket 走 DevTools 协议。
 *
 * 用法：npm run build && node scripts/readme-shots.mjs [chrome|edge]
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const BROWSERS = {
  chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  edge: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
};

const which = (process.argv[2] || 'chrome').toLowerCase();
const browserPath = process.env.BROWSER_PATH || BROWSERS[which];
if (!browserPath || !existsSync(browserPath)) {
  console.error(`找不到浏览器：${browserPath}`);
  process.exitCode = 2;
  throw new Error('browser not found');
}

const baseUrl = 'file:///' + resolve('dist/index.html').replace(/\\/g, '/');
const port = 9334;
const profile = mkdtempSync(join(tmpdir(), 'cube-readme-shots-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const outDir = resolve('docs');
mkdirSync(outDir, { recursive: true });

const child = spawn(
  browserPath,
  [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

let exitCode = 1;
try {
  let target = null;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(250);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
    } catch {
      // 调试端口还没起来
    }
  }
  if (!target) throw new Error('浏览器调试端口没有响应');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error('无法连接 DevTools'));
  });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve: ok, reject: bad } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) bad(new Error(msg.error.message));
      else ok(msg.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((ok, bad) => {
      const id = ++seq;
      pending.set(id, { resolve: ok, reject: bad });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };
  const waitFor = async (expression, timeoutMs, label) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await evaluate(expression)) return;
      await sleep(300);
    }
    throw new Error(`超时（${timeoutMs}ms）：${label}`);
  };
  const clickBySelector = async (selector) => {
    const box = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('找不到元素 ' + ${JSON.stringify(selector)});
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  };
  const shoot = async (name) => {
    const { contentSize } = await send('Page.getLayoutMetrics');
    const shot = await send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: Math.ceil(contentSize.width), height: Math.ceil(contentSize.height), scale: 1 },
    });
    const file = join(outDir, name);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    console.log('📸 ' + file);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  await send('Page.navigate', { url: baseUrl });
  await waitFor('document.readyState === "complete"', 20000, '页面加载');
  await waitFor(
    `document.getElementById('solver-badge').textContent.includes('求解器已就绪')`,
    45000,
    '求解器初始化',
  );

  await clickBySelector('#btn-scramble');
  await sleep(1500);
  await clickBySelector('#btn-solve');
  await waitFor(`document.getElementById('status').textContent.includes('求解完成')`, 30000, '求解');

  const steps = await evaluate(`document.querySelectorAll('#step-list .step-row').length`);
  if (steps < 5) throw new Error(`步数太少，拍不出效果：${steps}`);
  console.log(`求解完成：${steps} 步`);

  // 刚开始：整块显示「先这样拿好魔方」和第 1 步的大白话
  await sleep(400);
  await shoot('screenshot-start.png');

  await clickBySelector('#step-list li:nth-child(5) .step-row');
  await waitFor(
    `document.getElementById('step-progress').textContent.includes('第 6 步')`,
    20000,
    '转到第 5 步',
  );
  await sleep(300);
  await shoot('screenshot-steps.png');

  await clickBySelector('#btn-play');
  await waitFor(`document.getElementById('step-progress').textContent.includes('全部完成')`, 120000, '播放到还原');
  await sleep(300);
  await shoot('screenshot-solved.png');

  exitCode = 0;
  ws.close();
} catch (error) {
  console.error('❌ 失败：' + (error instanceof Error ? error.message : String(error)));
} finally {
  child.kill();
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // 临时目录删不掉也无妨
  }
}
process.exitCode = exitCode;
