import './style.css';
import { CoachPanel } from './ai/coach';
import { CubeModel } from './cube/CubeModel';
import { CubeView } from './cube/CubeView';
import {
  FACE_COLOR,
  SOLVED,
  normalizeSolution,
  parseMove,
  randomScramble,
  validateFacelets,
} from './cube/facelets';
import { holdInstruction, plainMove } from './cube/plain';
import { NetPainter } from './net';
import { loadFacelets, saveFacelets } from './persist';
import { SolverClient } from './solverClient';

/** 打开页面就能看到效果的示例打乱 */
const DEMO_SCRAMBLE = "R U2 F' D B2 L' U R2 D' F B L2 U' R D2 F' B2 U L'".split(' ');

const BASE_DURATION = 650; // 1x 速度下每步的动画时长（毫秒）

const ICON = {
  play: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7-4.5z" fill="currentColor"/></svg>',
  pause:
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3.5H7v9H4.5zM9 3.5h2.5v9H9z" fill="currentColor"/></svg>',
  replay:
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3a5 5 0 1 1-4.6 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M3.2 2.6v3.6h3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const state = {
  facelets: SOLVED,
  solution: [] as string[],
  /** 已经应用到模型上的步数 */
  applied: 0,
  playing: false,
  /** 正在放"先看一遍"的演示动画 */
  previewing: false,
  speed: 1,
};

/** 播放令牌：每次暂停/重置都会让它失效，用来中断播放循环 */
let playToken = 0;

/** 跳转令牌：点步骤清单时用来中断上一段"转过去"的动画 */
let jumpToken = 0;

/** 反向转动：R -> R'，R' -> R，R2 -> R2 */
function invertMove(move: string): string {
  const parsed = parseMove(move);
  if (!parsed) return move;
  return parsed.face + (parsed.turns === 1 ? "'" : parsed.turns === 3 ? '' : '2');
}

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`找不到元素 #${id}`);
  return el as T;
}

async function boot(): Promise<void> {
  const model = new CubeModel(SOLVED);

  let view: CubeView;
  try {
    view = new CubeView($('stage'), model);
  } catch (error) {
    setStatus('你的浏览器不支持 WebGL，无法显示 3D 魔方。请换用新版 Chrome / Edge / Safari。', 'error');
    console.error(error);
    return;
  }

  const net = new NetPainter($('net'), $('palette'), (facelets) => {
    state.facelets = facelets;
    model.setFacelets(facelets);
    view.rebuild();
    clearSolution();
    renderHold();
    updateStatus();
    saveFacelets(facelets);
  });

  // 地址后面加 ?solver=main 可以强制用主线程求解（排查兼容问题时用）
  const forceMainThread = new URLSearchParams(location.search).get('solver') === 'main';
  const solver = new SolverClient({ forceMainThread });

  // AI 教练：读当前状态和步骤，交给宿主 Agent 讲解
  const coach = new CoachPanel(() => ({
    facelets: state.facelets,
    solution: state.solution,
    applied: state.applied,
  }));

  // ---------- 状态切换 ----------

  function setFacelets(facelets: string): void {
    state.facelets = facelets;
    model.setFacelets(facelets);
    view.rebuild();
    net.setFacelets(facelets);
    clearSolution();
    renderHold();
    updateStatus();
    saveFacelets(facelets);
  }

  /** 按中心块颜色，把"魔方该怎么拿"写出来 */
  function renderHold(): void {
    const hold = holdInstruction(state.facelets);
    const list = $('hold-list');
    list.textContent = '';
    for (const item of hold.items) {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = FACE_COLOR[item.face];
      const text = document.createElement('span');
      text.textContent = item.text;
      li.append(dot, text);
      list.appendChild(li);
    }
    $('hold-mini').textContent = hold.short;
  }

  function clearSolution(): void {
    pause();
    jumpToken++;
    state.solution = [];
    state.applied = 0;
    renderSteps();
    updatePlayback();
  }

  /** 直接跳到第 n 步（不播放动画） */
  function applyUpTo(n: number): void {
    pause();
    jumpToken++;
    model.setFacelets(state.facelets);
    model.applyMoves(state.solution.slice(0, n));
    view.rebuild();
    state.applied = n;
    renderSteps();
    updatePlayback();
  }

  /** 下一步要转的那一步；没有就返回 null（用来画箭头） */
  function nextMove(): string | null {
    if (state.playing) return null;
    if (state.applied >= state.solution.length) return null;
    return state.solution[state.applied];
  }

  /**
   * 转到第 n 步：一格一格转过去，不瞬间跳。
   * 往回退时按相反方向把已转过的步骤转回来。
   */
  async function goToStep(n: number): Promise<void> {
    pause();
    const goal = Math.min(Math.max(n, 0), state.solution.length);
    if (goal === state.applied) return;
    view.settle();
    const token = ++jumpToken;
    const distance = Math.abs(goal - state.applied);
    // 一次跨好几步时每步转快一点，整段大约 1.2 秒
    const duration = Math.min(moveDuration(), 1200 / distance);
    while (state.applied !== goal && token === jumpToken) {
      const forward = state.applied < goal;
      const move = forward
        ? state.solution[state.applied]
        : invertMove(state.solution[state.applied - 1]);
      state.applied += forward ? 1 : -1;
      updatePlayback();
      view.showArrow(move);
      await view.animateMove(move, duration);
      renderSteps();
      updatePlayback();
    }
    if (token === jumpToken) {
      // 以防万一：按状态串重新对齐一次模型
      model.setFacelets(state.facelets);
      model.applyMoves(state.solution.slice(0, state.applied));
      view.rebuild();
      updatePlayback();
    }
  }

  function moveDuration(): number {
    // 系统开了"减少动态效果"就直接到位，不做转动动画
    return reduceMotion.matches ? 0 : BASE_DURATION / state.speed;
  }

  async function stepForward(): Promise<void> {
    if (state.applied >= state.solution.length) return;
    const move = state.solution[state.applied];
    state.applied++;
    updatePlayback();
    view.showArrow(move);
    await view.animateMove(move, moveDuration());
    renderSteps();
    updatePlayback();
  }

  /** 先看一遍：把下一步那一层转过去再转回来，魔方状态不变 */
  async function previewNext(): Promise<void> {
    const move = nextMove();
    if (!move || state.previewing) return;
    pause();
    view.settle();
    state.previewing = true;
    updatePlayback();
    try {
      await view.previewMove(move, Math.max(moveDuration() * 1.6, 1100));
    } finally {
      state.previewing = false;
      updatePlayback();
    }
  }

  async function play(): Promise<void> {
    if (state.solution.length === 0) return;
    jumpToken++;
    view.settle();
    if (state.applied >= state.solution.length) applyUpTo(0);
    const token = ++playToken;
    state.playing = true;
    updatePlayback();
    while (state.playing && token === playToken && state.applied < state.solution.length) {
      await stepForward();
    }
    if (token === playToken) {
      state.playing = false;
      updatePlayback();
    }
  }

  function pause(): void {
    if (!state.playing) return;
    state.playing = false;
    playToken++;
    updatePlayback();
  }

  async function solve(): Promise<void> {
    pause();
    const invalid = validateFacelets(state.facelets);
    if (invalid) {
      setStatus(invalid, 'error');
      return;
    }

    // cubejs 对已还原的魔方也会给出一串"解法"，这里先拦下来
    if (new CubeModel(state.facelets).isSolved()) {
      setStatus('魔方已经是还原状态，不用转动。', 'ok');
      return;
    }

    const button = $<HTMLButtonElement>('btn-solve');
    button.disabled = true;
    setStatus('正在求解…', 'info');
    try {
      const raw = await solver.solve(state.facelets);
      const moves = normalizeSolution(raw.trim() === '' ? [] : raw.trim().split(/\s+/));

      // 自检：把解法在模型上走一遍，确认真的能还原。
      // 颜色数量对了但状态不可解（色块填错）时，cubejs 也会给出一串"解法"，这里能拦住。
      const check = new CubeModel(state.facelets);
      check.applyMoves(moves);
      if (!check.isSolved()) {
        setStatus('这个状态没法还原，请对照实物检查一遍填色（多半是某个色块填错了）。', 'error');
        return;
      }

      state.solution = moves;
      state.applied = 0;
      model.setFacelets(state.facelets);
      view.rebuild();
      renderSteps();
      updatePlayback();

      if (moves.length === 0) {
        setStatus('魔方已经是还原状态，不用转动。', 'ok');
        return;
      }
      // 不自动连播：新手需要一步一步跟着转，转好一步再点下一步
      setStatus(
        `求解完成：一共 ${moves.length} 步。先按右边说的拿好魔方，再一步一步跟着转。`,
        'ok',
      );
    } catch (error) {
      setStatus(`求解失败：${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      button.disabled = false;
    }
  }

  // ---------- 界面刷新 ----------

  function setStatus(text: string, kind: 'info' | 'ok' | 'error'): void {
    const el = $('status');
    el.textContent = text;
    el.dataset.kind = kind;
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  }

  function updateStatus(): void {
    const invalid = validateFacelets(state.facelets);
    if (invalid) setStatus(invalid, 'error');
    else setStatus('填好了，可以点「求解」。', 'ok');
  }

  function renderSteps(): void {
    const list = $<HTMLOListElement>('step-list');
    const empty = $('steps-empty');
    list.innerHTML = '';
    empty.hidden = state.solution.length > 0;

    state.solution.forEach((move, index) => {
      const item = document.createElement('li');
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'step-row';
      const plain = plainMove(move);
      row.setAttribute('aria-label', `第 ${index + 1} 步：${plain?.text ?? move}`);

      const no = document.createElement('span');
      no.className = 'step-no';
      no.textContent = String(index + 1);
      const desc = document.createElement('span');
      desc.className = 'step-plain';
      desc.textContent = plain?.short ?? move;
      const symbol = document.createElement('span');
      symbol.className = 'step-move';
      symbol.textContent = move;

      row.append(no, desc, symbol);
      // 已经转完的是"做过的"，紧接着的那一条是"接下来要做的"
      if (index < state.applied) row.classList.add('done');
      if (index === state.applied) {
        row.classList.add('next');
        row.setAttribute('aria-current', 'step');
      }
      row.addEventListener('click', () => void goToStep(index + 1));
      item.appendChild(row);
      list.appendChild(item);
    });

    const current = list.querySelector('.next') as HTMLElement | null;
    if (current) {
      // 只滚动步骤列表本身，不影响页面
      const listBox = list.getBoundingClientRect();
      const rowBox = current.getBoundingClientRect();
      list.scrollTop += rowBox.top - listBox.top - listBox.height / 2 + rowBox.height / 2;
    }
  }

  function updatePlayback(): void {
    const total = state.solution.length;
    const done = state.applied;

    const progressEl = $('step-progress');
    const plainEl = $('step-plain');
    const noteEl = $('step-note');
    const formulaEl = $('step-formula');
    const holdCard = $('hold-card');
    const holdMini = $('hold-mini');

    if (total === 0) {
      progressEl.textContent = '还没有步骤';
      plainEl.textContent = '先在左边填好魔方，再点「求解」';
      noteEl.textContent = '';
      formulaEl.textContent = '';
      holdCard.hidden = true;
      holdMini.hidden = true;
      $('step-bar').style.width = '0%';
    } else {
      // 还没开始转时把"怎么拿魔方"整块显示出来；转起来之后只留一行提醒
      const starting = done === 0 && !state.playing;
      holdCard.hidden = !starting;
      holdMini.hidden = starting;

      if (state.playing) {
        const move = state.solution[Math.max(done - 1, 0)];
        const plain = plainMove(move);
        progressEl.textContent = `连续播放中：第 ${done} 步 / 共 ${total} 步`;
        plainEl.textContent = plain?.text ?? move;
        noteEl.textContent = '这是连续演示。想自己动手就点「暂停」，再一步一步来。';
        formulaEl.textContent = `公式：${move}`;
      } else if (done >= total) {
        progressEl.textContent = `全部完成：共 ${total} 步`;
        plainEl.textContent = '魔方已经还原';
        noteEl.textContent = '六个面各自都是同一种颜色，就说明转对了。';
        formulaEl.textContent = '';
      } else {
        // 卡片永远显示"接下来要做什么"，转好一步再点下一步
        const move = state.solution[done];
        const plain = plainMove(move);
        progressEl.textContent = `第 ${done + 1} 步 / 共 ${total} 步`;
        plainEl.textContent = plain?.text ?? move;
        noteEl.textContent = plain?.note ?? '';
        formulaEl.textContent = plain ? `公式：${move}（${plain.clock}）` : `公式：${move}`;
      }
      $('step-bar').style.width = `${(done / total) * 100}%`;
    }

    const playButton = $<HTMLButtonElement>('btn-play');
    const replay = done >= total && total > 0;
    const label = state.playing ? '暂停' : replay ? '重播' : '连续播放';
    const icon = state.playing ? ICON.pause : replay ? ICON.replay : ICON.play;
    playButton.innerHTML = `${icon}<span>${label}</span>`;
    playButton.setAttribute('aria-label', label);

    coach.refresh();

    view.showArrow(nextMove());

    const busy = state.playing || state.previewing;
    $('btn-next-text').textContent = replay ? '已经全部转完' : '我转好了，看下一步';
    $<HTMLButtonElement>('btn-next').disabled = total === 0 || replay || busy;
    $<HTMLButtonElement>('btn-preview').disabled = total === 0 || replay || busy;
    $<HTMLButtonElement>('btn-prev').disabled = done === 0 || state.previewing;
    $<HTMLButtonElement>('btn-restart').disabled = total === 0 || done === 0 || state.previewing;
    playButton.disabled = total === 0 || state.previewing;
  }

  // ---------- 事件绑定 ----------

  $('btn-solve').addEventListener('click', () => void solve());
  $('btn-scramble').addEventListener('click', () => {
    setFacelets(CubeModel.scramble(SOLVED, randomScramble(20).split(' ')));
  });
  $('btn-reset').addEventListener('click', () => setFacelets(SOLVED));

  $('btn-play').addEventListener('click', () => (state.playing ? pause() : void play()));
  $('btn-next').addEventListener('click', () => {
    pause();
    void stepForward();
  });
  $('btn-preview').addEventListener('click', () => void previewNext());
  $('btn-prev').addEventListener('click', () => void goToStep(state.applied - 1));
  $('btn-restart').addEventListener('click', () => void goToStep(0));
  $('view-reset').addEventListener('click', () => view.resetView());

  // 填色区可以收起来：求解完之后它占地方，折叠后把注意力留给步骤和 3D 魔方
  const toggleNet = $<HTMLButtonElement>('toggle-net');
  const netBody = $('net-body');
  const toggleNetText = $('toggle-net-text');
  toggleNet.addEventListener('click', () => {
    const collapsed = !netBody.hidden;
    netBody.hidden = collapsed;
    toggleNet.setAttribute('aria-expanded', String(!collapsed));
    toggleNet.setAttribute('aria-label', collapsed ? '展开填色区' : '收起填色区');
    toggleNetText.textContent = collapsed ? '展开' : '收起';
  });

  const speed = $<HTMLSelectElement>('speed');
  speed.addEventListener('change', () => {
    state.speed = Number(speed.value) || 1;
  });

  // ---------- 启动 ----------

  // 上次填好的状态如果还在（Mini App 会把它存在 Node 服务里），就接着用。
  // 注意不能要求"颜色数量合法"：用户填到一半的状态本来就不合法，丢了等于白填。
  const saved = await loadFacelets();
  const usable = saved !== null && /^[URFDLB]{54}$/.test(saved);
  const initial = usable ? saved : CubeModel.scramble(SOLVED, DEMO_SCRAMBLE);
  setFacelets(initial);

  const badge = $('solver-badge');
  setStatus('正在后台初始化求解器，大约需要 5 秒…', 'info');
  solver
    .init()
    .then(() => {
      badge.textContent = solver.mode === 'main' ? '求解器已就绪（兼容模式）' : '求解器已就绪';
      badge.dataset.state = 'ready';
      updateStatus();
    })
    .catch((error: unknown) => {
      badge.textContent = '求解器加载失败';
      badge.dataset.state = 'error';
      setStatus(`求解器加载失败：${error instanceof Error ? error.message : String(error)}`, 'error');
    });
}

void boot();
