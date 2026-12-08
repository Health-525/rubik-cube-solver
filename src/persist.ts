/**
 * 把填好的魔方状态存到 Mini App 的 Node 服务（落在 dataDir 里），
 * 这样页面被宿主回收后重新打开，填色不会丢。
 *
 * 只有 Mini App 页面才启用：Node 服务会在页面头部注入一个标记，
 * 独立打开（双击 / 普通网页）时没有这个服务，直接跳过，不产生任何请求。
 */

const ENDPOINT = '/api/state';

function enabled(): boolean {
  return document.querySelector('meta[name="mcode-miniapp"]') !== null;
}

export async function loadFacelets(): Promise<string | null> {
  if (!enabled()) return null;
  try {
    const response = await fetch(ENDPOINT, { headers: { accept: 'application/json' } });
    if (!response.ok) return null;
    const data = (await response.json()) as { facelets?: unknown };
    return typeof data.facelets === 'string' ? data.facelets : null;
  } catch {
    return null;
  }
}

let timer: number | null = null;
let latest: string | null = null;

function flush(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  if (latest === null) return;
  const body = JSON.stringify({ facelets: latest });
  latest = null;
  void fetch(ENDPOINT, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => undefined);
}

/** 状态一变就存（做了防抖，避免点一下发一次请求） */
export function saveFacelets(facelets: string): void {
  if (!enabled()) return;
  latest = facelets;
  if (timer !== null) clearTimeout(timer);
  timer = window.setTimeout(flush, 500);
}

// 页面被隐藏时立刻落盘：不依赖 unload，被回收的页面可能收不到卸载事件
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush();
});
