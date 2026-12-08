import type {
  MiniAppAgentAPI,
  MiniAppAgentQuestionAnswer,
  MiniAppAgentQuestionnaire,
  MiniAppAgentRunEvent,
  MiniAppAgentRunResult,
} from './client-api';
import { explainAllPrompt, explainStepPrompt, followUpPrompt, type CoachContext } from './prompt';
import { renderReply } from './render';

/** 一轮回复里的一段落：text.delta 累积，message.committed 定稿 */
type TurnBlock = { el: HTMLElement; text: string; closed: boolean };

const OTHER_VALUE = '__other__';

const ERROR_TEXT: Record<string, string> = {
  NOT_PERMITTED: '这个插件没有声明 AI 权限（agent:run），AI 教练不可用。',
  PERMISSION_DENIED: 'AI 权限被关掉了：在插件详情里打开对应的开关后重试。',
  BUSY: 'AI 正忙（上一个请求还没结束），稍等一下再试。',
  RUNTIME_UNAVAILABLE: 'AI 运行时暂时不可用，稍后重试。',
  RESULT_UNKNOWN: '这次请求的结果不确定，可能已经执行过。请先在聊天里看一眼，再决定要不要重发。',
  CANCELLED: '已取消。',
  SESSION_NOT_FOUND: '这个对话已经不存在了，请点「新对话」重新开始。',
  INVALID_ARGUMENTS: '请求参数有问题，AI 教练没能开始讲解。',
  REQUEST_NOT_FOUND: '那个请求已经结束了。',
  TEXT_TOO_LARGE: '内容太长，超过了 AI 一次能接收的上限。',
};

function need<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`找不到元素 #${id}`);
  return el as T;
}

function newRequestId(): string {
  const c = globalThis.crypto;
  return typeof c?.randomUUID === 'function'
    ? c.randomUUID()
    : `coach-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function errorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    return String((error as { code: unknown }).code);
  }
  return '';
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * AI 教练面板：把当前魔方状态和还原步骤交给宿主 Agent，用中文讲解，并支持继续追问。
 * 页面被回收或刷新后对话不会保留，这是有意的：AI 讲解依赖当时的魔方状态。
 */
export class CoachPanel {
  private readonly agent: MiniAppAgentAPI | undefined;
  private rootSessionId?: string;
  private activeRequestId?: string;
  private pending?: MiniAppAgentRunResult['pendingQuestion'];
  private blocks: TurnBlock[] = [];
  private statusEl?: HTMLElement;

  private readonly log = need<HTMLElement>('coach-log');
  private readonly approvalsEl = need<HTMLElement>('coach-approvals');
  private readonly questionEl = need<HTMLElement>('coach-question');
  private readonly noteEl = need<HTMLElement>('coach-note');
  private readonly input = need<HTMLInputElement>('coach-input');
  private readonly sendButton = need<HTMLButtonElement>('coach-send');
  private readonly explainAllButton = need<HTMLButtonElement>('coach-explain-all');
  private readonly explainStepButton = need<HTMLButtonElement>('coach-explain-step');
  private readonly cancelButton = need<HTMLButtonElement>('coach-cancel');
  private readonly newButton = need<HTMLButtonElement>('coach-new');
  private readonly openButton = need<HTMLButtonElement>('coach-open');

  constructor(private readonly getContext: () => CoachContext) {
    this.agent = window.miniapp?.agent;
    this.bind();
    this.refresh();
  }

  /** 魔方状态或步骤变了之后由页面调用，同步按钮与提示 */
  refresh(): void {
    const { solution } = this.getContext();
    const hasSteps = solution.length > 0;
    const busy = this.activeRequestId !== undefined;
    const blocked = !this.agent || !!this.pending;

    this.explainAllButton.disabled = blocked || busy || !hasSteps;
    this.explainStepButton.disabled = blocked || busy || !hasSteps;
    this.explainStepButton.textContent = `只讲第 ${this.targetStepIndex() + 1} 步`;
    this.cancelButton.disabled = !busy;
    this.newButton.disabled = !this.agent || busy;
    this.openButton.disabled = !this.agent || !this.rootSessionId;
    this.input.disabled = !this.agent;
    this.sendButton.disabled = blocked || busy || !hasSteps;

    if (!this.agent) {
      this.noteEl.textContent =
        'AI 教练只在 MiniMax Code 的插件面板里可用；独立打开的网页版没有 AI。';
    } else if (!hasSteps) {
      this.noteEl.textContent = '先点上面的「求解」生成还原步骤，再让 AI 教练讲解。';
    } else {
      this.noteEl.textContent =
        'AI 会先告诉你一共多少步，再逐条说每一步怎么转；没看懂可以继续追问。';
    }
  }

  /** 下一步要转的那一步；全部转完时就是最后一步 */
  private targetStepIndex(): number {
    const { solution, applied } = this.getContext();
    if (solution.length === 0) return 0;
    return Math.min(Math.max(applied, 0), solution.length - 1);
  }

  private bind(): void {
    const agent = this.agent;
    if (!agent) return;

    this.explainAllButton.addEventListener('click', () => {
      this.ask(explainAllPrompt(this.getContext()), '讲解整个还原过程', true);
    });
    this.explainStepButton.addEventListener('click', () => {
      const index = this.targetStepIndex();
      this.ask(explainStepPrompt(this.getContext(), index), `讲解第 ${index + 1} 步`, true);
    });
    this.cancelButton.addEventListener('click', () => {
      if (this.activeRequestId) agent.cancel(this.activeRequestId);
    });
    this.newButton.addEventListener('click', () => {
      this.rootSessionId = undefined;
      this.pending = undefined;
      this.questionEl.textContent = '';
      this.approvalsEl.textContent = '';
      this.addNote('已开启新对话。');
      this.refresh();
    });
    this.openButton.addEventListener('click', () => {
      const sessionId = this.rootSessionId;
      if (!sessionId) return;
      agent.open(sessionId).catch((error: unknown) => {
        const code = errorCode(error);
        this.addNote(
          code === 'NOT_PERMITTED'
            ? '这个面板不是从聊天里打开的，没法在聊天窗口里显示这段对话。'
            : `没能打开聊天窗口：${ERROR_TEXT[code] ?? code}`,
          'error',
        );
      });
    });

    need<HTMLFormElement>('coach-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const question = this.input.value.trim();
      if (question === '') return;
      this.input.value = '';
      this.ask(followUpPrompt(question, this.getContext()), question, this.rootSessionId === undefined);
    });

    for (const chip of document.querySelectorAll<HTMLButtonElement>('[data-coach-question]')) {
      chip.addEventListener('click', () => {
        this.input.value = chip.dataset.coachQuestion ?? '';
        this.input.focus();
      });
    }
  }

  /** 发一轮：label 是页面上显示的"用户说了什么"，newSession 决定是否另起一个对话 */
  private ask(text: string, label: string, newSession: boolean): void {
    const agent = this.agent;
    if (!agent || this.activeRequestId || this.pending) return;
    if (newSession) {
      this.rootSessionId = undefined;
      this.questionEl.textContent = '';
    }
    const sessionId = this.rootSessionId;
    this.addUserMessage(label);
    void this.call((id, onEvent) => agent.run({ text, sessionId, requestId: id }, { onEvent }));
  }

  private answer(answers: readonly MiniAppAgentQuestionAnswer[], summary: string): void {
    const agent = this.agent;
    const question = this.pending;
    const sessionId = this.rootSessionId;
    if (!agent || !question || !sessionId || this.activeRequestId) return;
    this.questionEl.textContent = '';
    this.addUserMessage(summary);
    void this.call((id, onEvent) =>
      agent.answer({ sessionId, questionId: question.requestId, answers, requestId: id }, { onEvent }),
    );
  }

  /** 一次 run / answer 的完整生命周期：期间按钮处于"执行中"，结束后才放开 */
  private async call(
    invoke: (id: string, onEvent: (event: MiniAppAgentRunEvent) => void) => Promise<MiniAppAgentRunResult>,
  ): Promise<void> {
    if (this.activeRequestId) return;
    const id = newRequestId();
    this.activeRequestId = id;
    this.blocks = [];
    this.setStatus('AI 正在思考…');
    this.refresh();
    try {
      const result = await invoke(id, (event) => this.onEvent(event));
      this.rootSessionId = result.sessionId;
      this.pending = result.pendingQuestion;
      this.finishTurn(result);
      this.renderQuestion(this.pending?.request);
    } catch (error) {
      this.showFailure(error);
    } finally {
      this.activeRequestId = undefined;
      this.setStatus(null);
      this.refresh();
    }
  }

  private onEvent(event: MiniAppAgentRunEvent): void {
    // 留一份事件轨迹：AI 调用出问题时，插件详情里的控制台能看出卡在哪一步
    console.debug('[coach] event', event.type, {
      status: 'status' in event ? event.status : undefined,
      toolName: 'toolName' in event ? event.toolName : undefined,
      error: 'error' in event ? event.error : undefined,
    });
    switch (event.type) {
      case 'run.queued':
        this.setStatus(`排队中，前面还有 ${event.position} 个请求…`);
        break;
      case 'turn.started':
        this.rootSessionId = event.sessionId;
        this.setStatus('AI 正在讲解…');
        break;
      case 'text.delta':
        this.setStatus(null);
        this.appendDelta(event.text);
        break;
      case 'message.committed':
        this.setStatus(null);
        this.commitMessage(event.text);
        break;
      case 'tool.started':
        this.setStatus(`AI 正在使用工具：${event.name}`);
        break;
      case 'tool.finished':
        this.setStatus('AI 正在讲解…');
        break;
      case 'permission.requested':
        this.renderApproval(event);
        break;
      // question.requested 要等这一轮结束后再渲染问卷，turn.finished 与结果一致
      default:
        break;
    }
  }

  private appendDelta(text: string): void {
    let block = this.blocks[this.blocks.length - 1];
    if (!block || block.closed) block = this.newBlock();
    block.text += text;
    renderReply(block.el, block.text);
    this.scrollToEnd();
  }

  private commitMessage(text: string): void {
    const last = this.blocks[this.blocks.length - 1];
    if (last && !last.closed) {
      last.text = text;
      last.closed = true;
      renderReply(last.el, text);
      this.scrollToEnd();
      return;
    }
    this.newBlock(text, true);
  }

  private newBlock(text = '', closed = false): TurnBlock {
    const el = document.createElement('div');
    el.className = 'coach-msg coach-ai';
    this.log.appendChild(el);
    const block: TurnBlock = { el, text, closed };
    this.blocks.push(block);
    if (text !== '') renderReply(el, text);
    this.scrollToEnd();
    return block;
  }

  private finishTurn(result: MiniAppAgentRunResult): void {
    const finalText = result.text ?? '';
    const joined = this.blocks.map((block) => block.text).join('');
    const same =
      joined === finalText || joined.replace(/\s+/g, '') === finalText.replace(/\s+/g, '');
    if (finalText !== '' && !same) {
      // 事件被丢弃过：以最终回复为准
      for (const block of this.blocks) block.el.remove();
      this.blocks = [];
      this.newBlock(finalText, true);
    } else {
      for (const block of this.blocks) block.closed = true;
    }

    if (result.status === 'error') {
      const code = result.error?.code ?? '';
      const detail = ERROR_TEXT[code] ?? result.error?.message ?? '未知错误';
      console.warn('[coach] turn failed', { code, message: result.error?.message });
      this.addNote(`AI 这次没讲完：${detail}${code ? `（错误码 ${code}）` : ''}`, 'error');
    } else if (result.status === 'aborted') {
      this.addNote('已取消。');
    } else if (result.status === 'finished' && finalText === '' && this.blocks.length === 0) {
      this.addNote('AI 没有返回内容。');
    }
    if (result.pendingQuestion) {
      this.addNote('AI 有个问题想先问清楚，请在下面回答。');
    }
  }

  private showFailure(error: unknown): void {
    const code = errorCode(error);
    console.warn('[coach] call failed', { code, error });
    this.addNote(ERROR_TEXT[code] ?? `AI 调用失败：${code || '未知错误'}`, 'error');
  }

  private renderApproval(
    event: Extract<MiniAppAgentRunEvent, { type: 'permission.requested' }>,
  ): void {
    const agent = this.agent;
    if (!agent) return;
    const card = document.createElement('div');
    card.className = 'coach-card';

    const title = document.createElement('p');
    title.className = 'coach-card-title';
    title.textContent = `AI 想调用工具「${event.toolName}」`;
    card.appendChild(title);

    if (event.reason) {
      const reason = document.createElement('p');
      reason.className = 'coach-card-text';
      reason.textContent = event.reason;
      card.appendChild(reason);
    }
    if (event.toolInput) {
      const pre = document.createElement('pre');
      pre.textContent = clip(event.toolInput, 600);
      card.appendChild(pre);
    }

    const actions = document.createElement('div');
    actions.className = 'coach-card-actions';
    const allow = document.createElement('button');
    allow.type = 'button';
    allow.className = 'primary';
    allow.textContent = '允许这一次';
    const deny = document.createElement('button');
    deny.type = 'button';
    deny.className = 'ghost';
    deny.textContent = '拒绝';
    actions.append(allow, deny);
    card.appendChild(actions);

    const decide = (decision: 'allowOnce' | 'deny') => {
      allow.disabled = true;
      deny.disabled = true;
      agent
        .reply({ sessionId: event.sessionId, requestId: event.requestId, decision })
        .then(() => card.remove())
        .catch((error: unknown) => {
          const code = errorCode(error);
          if (code !== 'REQUEST_NOT_FOUND') {
            this.addNote(`没能回复这个请求：${ERROR_TEXT[code] ?? code}`, 'error');
          }
          card.remove();
        });
    };
    allow.addEventListener('click', () => decide('allowOnce'));
    deny.addEventListener('click', () => decide('deny'));

    this.approvalsEl.appendChild(card);
    this.scrollToEnd();
  }

  private renderQuestion(request: MiniAppAgentQuestionnaire | undefined): void {
    this.questionEl.textContent = '';
    if (!request) return;

    const form = document.createElement('form');
    form.className = 'coach-card coach-question';

    const title = document.createElement('p');
    title.className = 'coach-card-title';
    title.textContent = request.title ?? 'AI 想先确认一下';
    form.appendChild(title);

    const otherInputs = new Map<number, HTMLInputElement>();

    request.steps.forEach((step, index) => {
      const fieldset = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = step.header ? `${step.header}：${step.question}` : step.question;
      fieldset.appendChild(legend);

      if (step.description) {
        const description = document.createElement('p');
        description.className = 'coach-card-text';
        description.textContent = step.description;
        fieldset.appendChild(description);
      }

      const type = step.selectionMode === 'multiple' ? 'checkbox' : 'radio';
      for (const option of step.options) {
        fieldset.appendChild(this.optionRow(type, `step-${index}`, option.id, option.label, option.description));
      }

      const otherRow = this.optionRow(type, `step-${index}`, OTHER_VALUE, '其他（自己写）');
      const otherInput = document.createElement('input');
      otherInput.type = 'text';
      otherInput.className = 'coach-other';
      otherInput.placeholder = '写你的答案';
      otherInput.setAttribute('aria-label', `${step.question} 的其他答案`);
      otherRow.appendChild(otherInput);
      fieldset.appendChild(otherRow);
      otherInputs.set(index, otherInput);

      form.appendChild(fieldset);
    });

    const message = document.createElement('p');
    message.className = 'coach-card-text';
    message.setAttribute('role', 'alert');
    form.appendChild(message);

    const actions = document.createElement('div');
    actions.className = 'coach-card-actions';
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'primary';
    submit.textContent = '提交回答';
    actions.appendChild(submit);
    form.appendChild(actions);

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const answers: MiniAppAgentQuestionAnswer[] = [];
      const labels: string[] = [];

      request.steps.forEach((step, index) => {
        const checked = Array.from(
          form.querySelectorAll<HTMLInputElement>(`input[name="step-${index}"]:checked`),
        ).map((input) => input.value);
        const selectedOther = checked.includes(OTHER_VALUE);
        const otherText = selectedOther ? (otherInputs.get(index)?.value.trim() ?? '') : '';
        if (checked.length === 0 || (selectedOther && otherText === '')) {
          message.textContent = `请先回答「${step.question}」。`;
          return;
        }
        const ids = checked.filter((value) => value !== OTHER_VALUE);
        answers.push({
          stepId: step.id,
          selectedOptionIds: ids,
          selectedOther,
          ...(otherText !== '' ? { otherText } : {}),
        });
        const names = ids.map(
          (id) => step.options.find((option) => option.id === id)?.label ?? id,
        );
        if (selectedOther) names.push(otherText);
        labels.push(names.join('、'));
      });

      if (answers.length !== request.steps.length) return;
      this.answer(answers, labels.join('；'));
    });

    this.questionEl.appendChild(form);
    this.scrollToEnd();
  }

  private optionRow(
    type: 'radio' | 'checkbox',
    name: string,
    value: string,
    label: string,
    description?: string,
  ): HTMLLabelElement {
    const row = document.createElement('label');
    row.className = 'coach-option';
    const input = document.createElement('input');
    input.type = type;
    input.name = name;
    input.value = value;
    row.appendChild(input);
    const text = document.createElement('span');
    text.textContent = description ? `${label}（${description}）` : label;
    row.appendChild(text);
    return row;
  }

  private addUserMessage(text: string): void {
    const el = document.createElement('div');
    el.className = 'coach-msg coach-user';
    const p = document.createElement('p');
    p.textContent = text;
    el.appendChild(p);
    this.log.appendChild(el);
    this.scrollToEnd();
  }

  private addNote(text: string, kind: 'info' | 'error' = 'info'): void {
    const p = document.createElement('p');
    p.className = 'coach-note-line';
    p.dataset.kind = kind;
    p.textContent = text;
    this.log.appendChild(p);
    this.scrollToEnd();
  }

  private setStatus(text: string | null): void {
    if (text === null) {
      this.statusEl?.remove();
      this.statusEl = undefined;
      return;
    }
    if (!this.statusEl) {
      this.statusEl = document.createElement('p');
      this.statusEl.className = 'coach-status';
      this.log.appendChild(this.statusEl);
    }
    this.statusEl.textContent = text;
    this.scrollToEnd();
  }

  private scrollToEnd(): void {
    this.log.scrollTop = this.log.scrollHeight;
  }
}
