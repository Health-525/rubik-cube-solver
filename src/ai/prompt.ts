import { FACE_COLOR_NAME, FACES, Face } from '../cube/facelets';
import { holdInstruction, plainMove } from '../cube/plain';

/** 页面把当前魔方状态交给 AI 教练时用的快照 */
export interface CoachContext {
  facelets: string;
  solution: string[];
  /** 已经转完的步数 */
  applied: number;
}

const FACE_LABEL: Record<Face, string> = {
  U: '上',
  R: '右',
  F: '前',
  D: '下',
  L: '左',
  B: '后',
};

const RULES = [
  '硬性要求：',
  '- 只输出讲解文字，不要读写任何文件，不要运行命令或调用工具。',
  '- 不要自己重新计算或验证魔方状态，直接采用上面给出的数据和步骤。',
  '- 篇幅控制在 900 字以内，用小标题和短句，方便用户一边转一边看。',
  '- 不要建议用户改动步骤顺序或换一种解法；这串步骤程序已经验证过，照做一定能还原。',
  '- 用户是完全的新手，看不懂"层""顺时针""U / R / F"这些名词。',
  '- 每一步都用"把最上面那一层往左推一格"这样的说法，并且直接照抄上面给出的原句，不要自己改写方向。',
  '- 不要用"顺时针""逆时针"描述方向；实在要提，必须写清是从哪边看。',
  '- 提醒用户：只有要转的那一层在动，魔方整体不要转。',
  '- 语气耐心、具体；不确定的地方直接说不确定，不要编造。',
].join('\n');

/** 把 54 位状态串写成人能读的六个面 */
export function describeState(facelets: string): string {
  return FACES.map((face, f) => {
    const cells = facelets
      .slice(f * 9, f * 9 + 9)
      .split('')
      .map((ch) => FACE_COLOR_NAME[ch as Face] ?? '?');
    const rows = [0, 1, 2].map((r) => cells.slice(r * 3, r * 3 + 3).join(' '));
    return `${face}（${FACE_LABEL[face]}面，中心是${FACE_COLOR_NAME[face]}）：\n${rows.join('\n')}`;
  }).join('\n\n');
}

function describeSolution(solution: string[]): string {
  return solution
    .map((move, index) => {
      const plain = plainMove(move);
      return `${index + 1}. ${plain?.text ?? move}（公式 ${move}）`;
    })
    .join('\n');
}

function describeProgress(ctx: CoachContext): string {
  const total = ctx.solution.length;
  const done = Math.min(Math.max(ctx.applied, 0), total);
  if (done === 0) return `【用户进度】还没开始转，共 ${total} 步。`;
  if (done >= total) return `【用户进度】${total} 步已经全部转完，魔方已还原。`;
  return `【用户进度】已经转完前 ${done} 步，还剩 ${total - done} 步；下一步是第 ${done + 1} 步。`;
}

function contextBlock(ctx: CoachContext): string {
  const hold = holdInstruction(ctx.facelets);
  return [
    `【拿法】${hold.items.map((item) => item.text).join('；')}。整个过程都这样拿，魔方整体不要转。`,
    '',
    '【当前魔方状态】每个面 3×3，从外侧正对着这个面看，从左到右、从上到下：',
    describeState(ctx.facelets),
    '',
    `【还原步骤】共 ${ctx.solution.length} 步，程序已经验证过，照做一定能还原。每一步后面的括号里是给已经会的人看的公式，可以完全不管：`,
    describeSolution(ctx.solution),
    '',
    describeProgress(ctx),
  ].join('\n');
}

/** 讲解整个还原过程 */
export function explainAllPrompt(ctx: CoachContext): string {
  return [
    '你是一位耐心的三阶魔方教练。用户正在用「魔方还原助手」这个网页小工具还原魔方，请你用中文把还原过程讲给完全的新手听。',
    '',
    contextBlock(ctx),
    '',
    '请严格按下面的格式输出，不要写开场白、总结或鼓励的话：',
    '第一行只写：一共 N 步。（N 用上面的总步数）',
    '之后每一步占一行，格式为：',
    '第 k 步：<照抄上面这一步的大白话>；<转完这一下，这一层整体去了哪里>。',
    '每行不超过 40 个字，全部用中文，不要合并步骤，不要漏步，不要出现字母公式。',
    '只描述这一层整体怎么动，不要猜具体色块的颜色。',
    '最后一行写一句最容易转错的地方。',
    '',
    RULES,
  ].join('\n');
}

/** 只讲第 index 步（0 起） */
export function explainStepPrompt(ctx: CoachContext, index: number): string {
  const move = ctx.solution[index];
  const plain = plainMove(move);
  return [
    '你是一位耐心的三阶魔方教练。用户正在用「魔方还原助手」还原魔方，请只详细讲解其中一步。',
    '',
    contextBlock(ctx),
    '',
    `请只讲第 ${index + 1} 步：${plain?.text ?? move}。`,
    '用三行说清楚：',
    '第 1 行：照抄上面这句原话，再补一句怎么在手上的魔方里找到这一层。',
    '第 2 行：转完之后这一层整体去了哪里（只说层的走向，不要逐格报颜色）。',
    '第 3 行：一句手法提示，并提醒魔方整体不要转。',
    '不要重复讲其他步骤。',
    '',
    RULES,
  ].join('\n');
}

/** 追问：带上当前进度，模型不需要依赖上一轮的记忆 */
export function followUpPrompt(question: string, ctx: CoachContext): string {
  return [
    `用户接着问：${question}`,
    '',
    '下面是当前的魔方情况，请直接回答这个问题，不要重复整段讲解：',
    '',
    contextBlock(ctx),
    '',
    RULES,
  ].join('\n');
}
