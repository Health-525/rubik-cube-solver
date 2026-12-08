/**
 * 实测：双击打开 dist/index.html（file:// 协议）能不能正常工作。
 *
 * 不装任何依赖：启动本机 Chrome/Edge 的无头模式，用 Node 自带的 WebSocket
 * 走 DevTools 协议，真实加载文件、真实鼠标点击、收集控制台报错。
 *
 * 用法：node scripts/file-test.mjs [chrome|edge]
 * 会依次测试两种模式：
 *   1. 默认（Web Worker 求解）
 *   2. ?solver=main（强制主线程兜底）
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  process.exit(2);
}

// 默认测本地文件；设置 TEST_URL 可以改成测 http 服务，例如 TEST_URL=http://localhost:4173/
const baseUrl = process.env.TEST_URL || 'file:///' + resolve('dist/index.html').replace(/\\/g, '/');
const expectedProtocol = new URL(baseUrl).protocol;
const port = 9333;
const profile = mkdtempSync(join(tmpdir(), 'cube-file-test-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const child = spawn(
  browserPath,
  [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    // 故意不加 --allow-file-access-from-files：要测的是双击打开时的默认策略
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
  let problems = [];
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve: ok, reject: bad } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) bad(new Error(msg.error.message));
      else ok(msg.result);
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      problems.push(`未捕获异常：${d.exception?.description ?? d.text}`);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
      problems.push(`console.${msg.params.type}：${msg.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      const entry = msg.params.entry;
      problems.push(`日志错误：${entry.text}${entry.url ? ' @ ' + entry.url : ''}`);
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
      const value = await evaluate(expression);
      if (value) return value;
      await sleep(300);
    }
    throw new Error(`超时（${timeoutMs}ms）：${label}`);
  };
  const clickById = async (id) => {
    const box = await evaluate(`(() => {
      const el = document.getElementById('${id}');
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  // 无头模式默认窗口只有 800x600，按钮会在屏幕外点不到
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });

  const clickBySelector = async (selector) => {
    const box = await evaluate(`(() => {
      const el = document.querySelector('${selector}');
      if (!el) throw new Error('找不到元素 ' + '${selector}');
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  };

  const runFlow = async (url, label, screenshotName) => {
    problems = [];
    console.log(`\n=== ${label} ===`);
    await send('Page.navigate', { url });
    await waitFor('document.readyState === "complete"', 20000, '页面加载');

    const info = await evaluate(`({
      protocol: location.protocol,
      title: document.title,
      hasCanvas: !!document.querySelector('#stage canvas'),
      cells: document.querySelectorAll('#net .cell').length,
    })`);
    console.log('页面信息：', JSON.stringify(info));
    if (info.protocol !== expectedProtocol) {
      throw new Error(`协议不对：期望 ${expectedProtocol}，实际 ${info.protocol}`);
    }

    // 求解器跑在 Web Worker 里，这是 file:// 下最容易出问题的地方
    await waitFor(
      `document.getElementById('solver-badge').textContent.includes('求解器已就绪')`,
      45000,
      '求解器初始化',
    );
    const badge = await evaluate(`document.getElementById('solver-badge').textContent`);
    console.log('✅ 求解器初始化成功：' + badge);

    await clickById('btn-solve');
    const solved = await waitFor(
      `document.getElementById('status').textContent.includes('求解完成')`,
      30000,
      '点击求解',
    );
    const steps = await evaluate(`document.querySelectorAll('#step-list .step-row').length`);
    console.log(`✅ 求解完成（${steps} 步）`);

    // 逐步模式：求解后必须停在第 1 步，不能自己连播；同时要告诉新手怎么拿魔方
    const startInfo = await evaluate(`({
      progress: document.getElementById('step-progress').textContent,
      plain: document.getElementById('step-plain').textContent,
      hold: !document.getElementById('hold-card').hidden,
    })`);
    if (!startInfo.progress.includes('第 1 步') || startInfo.plain.trim() === '' || !startInfo.hold) {
      throw new Error('求解后应停在第 1 步并显示拿法：' + JSON.stringify(startInfo));
    }
    console.log(`✅ 求解后停在第 1 步，并提示怎么拿魔方（${startInfo.plain}）`);

    // 「先看一遍动画」只是演示，演示完魔方状态不能变
    await clickById('btn-preview');
    await sleep(1800);
    const afterPreview = await evaluate(`document.getElementById('step-progress').textContent`);
    if (afterPreview !== startInfo.progress) throw new Error(`演示后进度变了：${afterPreview}`);
    console.log('✅ 点「先看一遍动画」后魔方状态没变');

    await clickById('btn-next');
    await waitFor(
      `document.getElementById('step-progress').textContent.includes('第 2 步')`,
      15000,
      '点「我转好了」',
    );
    console.log('✅ 点「我转好了，看下一步」转了一步');

    // 填色区折叠：收起来再展开
    await clickById('toggle-net');
    const collapsed = await evaluate(`({
      hidden: document.getElementById('net-body').hidden,
      expanded: document.getElementById('toggle-net').getAttribute('aria-expanded'),
      text: document.getElementById('toggle-net-text').textContent,
    })`);
    if (!collapsed.hidden || collapsed.expanded !== 'false') {
      throw new Error('点「收起」后填色区没有折叠：' + JSON.stringify(collapsed));
    }
    await clickById('toggle-net');
    const reopened = await evaluate(`({
      hidden: document.getElementById('net-body').hidden,
      expanded: document.getElementById('toggle-net').getAttribute('aria-expanded'),
    })`);
    if (reopened.hidden || reopened.expanded !== 'true') {
      throw new Error('点「展开」后填色区没有恢复：' + JSON.stringify(reopened));
    }
    console.log('✅ 填色区可以收起和展开');

    // 点步骤清单里的第 5 步：应该一格一格转过去，而不是瞬间跳
    await clickBySelector('#step-list li:nth-child(5) .step-row');
    const midway = await evaluate(`document.getElementById('step-progress').textContent`);
    if (midway.includes('第 6 步')) {
      throw new Error('点第 5 步后直接跳过去了，没有动画：' + midway);
    }
    await waitFor(
      `document.getElementById('step-progress').textContent.includes('第 6 步')`,
      20000,
      '转到第 5 步',
    );
    console.log(`✅ 点第 5 步：逐格转过去（点击后立刻是「${midway}」）`);

    const arrowShot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync('file-test-arrow.png', Buffer.from(arrowShot.data, 'base64'));
    console.log('📸 截图（带箭头）：file-test-arrow.png');

    await clickBySelector('#step-list li:nth-child(2) .step-row');
    await waitFor(
      `document.getElementById('step-progress').textContent.includes('第 3 步')`,
      20000,
      '转回第 2 步',
    );
    console.log('✅ 点第 2 步：按相反方向转回来');

    await clickById('btn-play');
    await waitFor(
      `document.getElementById('step-progress').textContent.includes('全部完成')`,
      90000,
      '播放到还原',
    );
    console.log('✅ 播放到还原完成');

    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(screenshotName, Buffer.from(shot.data, 'base64'));
    console.log('📸 截图：' + screenshotName);

    if (problems.length > 0) {
      console.log('⚠️ 控制台问题：');
      for (const p of problems) console.log('   - ' + p);
      return false;
    }
    console.log('✅ 控制台无报错');
    return true;
  };

  const okWorker = await runFlow(baseUrl, '默认模式（Web Worker）', 'file-test-worker.png');
  const okMain = await runFlow(baseUrl + '?solver=main', '兜底模式（主线程）', 'file-test-main.png');
  exitCode = okWorker && okMain ? 0 : 1;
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
process.exit(exitCode);
