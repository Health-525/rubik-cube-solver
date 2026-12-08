import { loadCubejs, type CubeCtor } from './solver/cubejs';
import { workerSource } from './solver/workerSource';

interface Pending {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
}

export type SolverMode = 'worker' | 'main';

const WORKER_INIT_TIMEOUT = 30000;

/**
 * 求解器入口：优先用 Web Worker（初始化那 5 秒不卡界面），
 * Worker 起不来时自动退到主线程，保证双击打开也能用。
 */
export class SolverClient {
  private seq = 0;
  private pending = new Map<number, Pending>();
  private initPromise: Promise<void> | null = null;
  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private Cube: CubeCtor | null = null;
  private currentMode: SolverMode | null = null;

  constructor(private options: { forceMainThread?: boolean } = {}) {}

  /** 当前实际使用的求解方式 */
  get mode(): SolverMode | null {
    return this.currentMode;
  }

  /** 初始化求解器（Worker 模式约 5 秒） */
  init(): Promise<void> {
    if (!this.initPromise) this.initPromise = this.start();
    return this.initPromise;
  }

  /** 传入 54 位状态串，返回还原公式 */
  async solve(facelets: string): Promise<string> {
    await this.init();
    if (this.currentMode === 'worker') return this.callWorker<string>('solve', { facelets });
    if (!this.Cube) throw new Error('求解器还没初始化完成');
    return this.Cube.fromString(facelets).solve();
  }

  private async start(): Promise<void> {
    if (!this.options.forceMainThread) {
      try {
        await this.startWorker();
        this.currentMode = 'worker';
        return;
      } catch (error) {
        console.warn('Web Worker 不可用，改为在主线程求解：', error);
        this.teardownWorker();
      }
    }
    await this.startMainThread();
    this.currentMode = 'main';
  }

  private startWorker(): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => finish(new Error('求解器线程初始化超时')), WORKER_INIT_TIMEOUT);

      try {
        const blob = new Blob([workerSource], { type: 'text/javascript' });
        this.workerUrl = URL.createObjectURL(blob);
        const worker = new Worker(this.workerUrl);
        this.worker = worker;

        worker.onmessage = (event: MessageEvent) => {
          const { id, ok, solution, error } = event.data as {
            id: number;
            ok: boolean;
            solution?: string;
            error?: string;
          };
          const task = this.pending.get(id);
          if (!task) return;
          this.pending.delete(id);
          if (ok) task.resolve(solution);
          else task.reject(new Error(error ?? '求解失败'));
        };

        worker.onerror = (event) => {
          const error = new Error(event.message || '求解器线程出错');
          for (const task of this.pending.values()) task.reject(error);
          this.pending.clear();
          finish(error);
        };

        this.callWorker<undefined>('init').then(() => finish(), (error: Error) => finish(error));
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private async startMainThread(): Promise<void> {
    // 先让浏览器把"正在初始化"的提示画出来，再开始阻塞式初始化
    await new Promise((resolve) => setTimeout(resolve, 60));
    this.Cube = loadCubejs();
    this.Cube.initSolver();
  }

  private callWorker<T>(cmd: string, payload: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      if (!this.worker) {
        reject(new Error('求解器线程没有启动'));
        return;
      }
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, cmd, ...payload });
    });
  }

  private teardownWorker(): void {
    this.worker?.terminate();
    this.worker = null;
    if (this.workerUrl) URL.revokeObjectURL(this.workerUrl);
    this.workerUrl = null;
    for (const task of this.pending.values()) task.reject(new Error('求解器线程已关闭'));
    this.pending.clear();
  }
}
