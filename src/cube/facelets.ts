/**
 * 魔方状态与符号的公共定义。
 *
 * 状态用 54 个字符表示，顺序为 U R F D L B，每个面 9 个（从外侧看，从左到右、从上到下）。
 * 这与 cubejs / Kociemba 标准一致。
 */

export type Face = 'U' | 'R' | 'F' | 'D' | 'L' | 'B';

export const FACES: Face[] = ['U', 'R', 'F', 'D', 'L', 'B'];

/** 展开图上各面的中文名（按层来描述，转动时更好理解） */
export const FACE_LAYER_NAME: Record<Face, string> = {
  U: '顶层',
  R: '右层',
  F: '前层',
  D: '底层',
  L: '左层',
  B: '后层',
};

export const FACE_COLOR_NAME: Record<Face, string> = {
  U: '白',
  R: '红',
  F: '绿',
  D: '黄',
  L: '橙',
  B: '蓝',
};

/** 标准配色：白顶、绿前、红右 */
export const FACE_COLOR: Record<Face, string> = {
  U: '#f4f4f0',
  R: '#c8102e',
  F: '#00a651',
  D: '#ffd60a',
  L: '#ff6a13',
  B: '#0b5ed7',
};

export const SOLVED = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

/** 各面在 3D 空间中的外法线方向（Y 轴朝上，Z 轴朝前） */
export const FACE_NORMAL: Record<Face, [number, number, number]> = {
  U: [0, 1, 0],
  R: [1, 0, 0],
  F: [0, 0, 1],
  D: [0, -1, 0],
  L: [-1, 0, 0],
  B: [0, 0, -1],
};

/**
 * 某个面上第 i 个色块（0..8）所在的 3D 坐标。
 * 与标准展开图的摆放一致：U 在 F 上方，L-F-R-B 横向排列，D 在 F 下方。
 */
export function faceletPosition(face: Face, i: number): [number, number, number] {
  const row = Math.floor(i / 3);
  const col = i % 3;
  switch (face) {
    case 'U':
      return [col - 1, 1, row - 1];
    case 'R':
      return [1, 1 - row, 1 - col];
    case 'F':
      return [col - 1, 1 - row, 1];
    case 'D':
      return [col - 1, -1, 1 - row];
    case 'L':
      return [-1, 1 - row, col - 1];
    case 'B':
      return [1 - col, 1 - row, -1];
  }
}

/** 在 54 位状态串中，某个面某个色块的下标 */
export function faceletIndex(face: Face, i: number): number {
  return FACES.indexOf(face) * 9 + i;
}

export interface ParsedMove {
  face: Face;
  /** 顺时针转 90° 的次数：1 = 顺时针，2 = 180°，3 = 逆时针 */
  turns: 1 | 2 | 3;
}

/** 解析 R / R' / R2 这样的转动符号 */
export function parseMove(move: string): ParsedMove | null {
  const m = /^([URFDLB])(['2]?)$/.exec(move.trim());
  if (!m) return null;
  const suffix = m[2];
  const turns = suffix === '' ? 1 : suffix === "'" ? 3 : 2;
  return { face: m[1] as Face, turns };
}

/** 把转动符号翻译成中文说明，例如 R' -> 右层 逆时针 90° */
export function describeMove(move: string): string {
  const parsed = parseMove(move);
  if (!parsed) return move;
  const layer = FACE_LAYER_NAME[parsed.face];
  if (parsed.turns === 1) return `${layer} 顺时针转 90°`;
  if (parsed.turns === 3) return `${layer} 逆时针转 90°`;
  return `${layer} 转 180°`;
}

/** 校验 54 位状态串，返回错误信息；合法则返回 null */
export function validateFacelets(str: string): string | null {
  if (str.length !== 54) {
    return `需要 54 个色块，当前只有 ${str.length} 个`;
  }
  const counts = new Map<string, number>();
  for (const ch of str) {
    if (!FACES.includes(ch as Face)) return `出现无法识别的颜色标记：${ch}`;
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  const wrong = FACES.filter((f) => counts.get(f) !== 9);
  if (wrong.length > 0) {
    const detail = wrong
      .map((f) => `${FACE_COLOR_NAME[f]}色 ${counts.get(f) ?? 0} 个`)
      .join('、');
    return `每种颜色必须正好 9 个，现在是：${detail}`;
  }
  return null;
}

/** 生成一个随机打乱公式（20 步，不依赖求解器） */
export function randomScramble(length = 20): string {
  const faces = FACES.slice();
  const suffixes = ['', "'", '2'];
  const moves: string[] = [];
  let last = '';
  let secondLast = '';
  while (moves.length < length) {
    const face = faces[Math.floor(Math.random() * faces.length)];
    // 避免同一面连续转，以及 A B A 这种等价于单面的组合
    if (face === last) continue;
    if (last !== '' && face === secondLast && isOpposite(face, last)) continue;
    moves.push(face + suffixes[Math.floor(Math.random() * suffixes.length)]);
    secondLast = last;
    last = face;
  }
  return moves.join(' ');
}

/** 两个面是否相对（U-D、R-L、F-B） */
function isOpposite(a: string, b: string): boolean {
  return FACES.indexOf(a as Face) === (FACES.indexOf(b as Face) + 3) % 6;
}

/** 求解结果里常见的连续转动合并，例如 "R R'" -> 去掉 */
export function normalizeSolution(moves: string[]): string[] {
  const out: string[] = [];
  for (const move of moves) {
    const prev = out[out.length - 1];
    const a = prev ? parseMove(prev) : null;
    const b = parseMove(move);
    if (a && b && a.face === b.face) {
      out.pop();
      const total = (a.turns + b.turns) % 4;
      if (total !== 0) {
        const suffix = total === 1 ? '' : total === 2 ? '2' : "'";
        out.push(b.face + suffix);
      }
    } else {
      out.push(move);
    }
  }
  return out;
}
