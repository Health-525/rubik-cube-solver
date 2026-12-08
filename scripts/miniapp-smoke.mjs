/**
 * 冒烟测试：用一个假的 context 直接启动 Mini App 的 Node 入口，
 * 确认页面能取到、状态能存取、错误分支返回正确。
 * 用法：npm run test:miniapp
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const packageRoot = resolve('miniapps/rubik-cube-solver');
const dataDir = mkdtempSync(join(tmpdir(), 'miniapp-smoke-'));
const port = 4399;
const base = `http://127.0.0.1:${port}`;

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : ' ' + extra}`);
  if (!ok) failed++;
};

const { start } = await import(pathToFileURL(join(packageRoot, 'miniapp/node/server.mjs')).href);
const controller = new AbortController();
const lifecycle = await start({
  pluginId: 'rubik-cube-solver',
  pluginRoot: packageRoot,
  dataDir,
  listen: { host: '127.0.0.1', port },
  signal: controller.signal,
  logger: { info: () => {}, warn: () => {}, error: () => {} },
});

try {
  const page = await fetch(`${base}/solver`);
  const html = await page.text();
  check('GET /solver 返回页面', page.status === 200 && html.includes('魔方还原助手'));
  check('页面带有 Mini App 标记', html.includes('name="mcode-miniapp"'));

  const empty = await (await fetch(`${base}/api/state`)).json();
  check('初始没有存档', empty.facelets === null);

  const facelets = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
  const saved = await fetch(`${base}/api/state`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ facelets }),
  });
  check('PUT 合法状态返回 200', saved.status === 200);

  const loaded = await (await fetch(`${base}/api/state`)).json();
  check('读回的状态一致', loaded.facelets === facelets);

  const bad = await fetch(`${base}/api/state`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ facelets: 'XYZ' }),
  });
  check('非法状态返回 400', bad.status === 400);

  const notJson = await fetch(`${base}/api/state`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: 'not json',
  });
  check('非 JSON 请求体返回 400', notJson.status === 400);

  check('未知路径返回 404', (await fetch(`${base}/nope`)).status === 404);
  check('页面路由拒绝 POST', (await fetch(`${base}/solver`, { method: 'POST' })).status === 405);
  check('状态路由拒绝 DELETE', (await fetch(`${base}/api/state`, { method: 'DELETE' })).status === 405);
} finally {
  await lifecycle.dispose();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // 临时目录删不掉也无妨
  }
}

console.log(failed === 0 ? '\n🎉 全部通过' : `\n💥 有 ${failed} 项失败`);
// 不用 process.exit：Windows 上在 fetch 连接还没收干净时强行退出会触发 libuv 断言
process.exitCode = failed === 0 ? 0 : 1;
