/**
 * 把转动符号翻译成"不用懂名词也能照着做"的大白话。
 *
 * 约定：用户正对着魔方的前面（默认是绿面朝自己、白面朝上、红面在右）。
 * 描述统一用"推"：把某一层最靠近你的那一排，往某个方向推一格（四分之一圈）。
 *
 * 方向不是手写的：PUSH_FOR_CLOCKWISE 里的每个值都由 CubeModel 的几何决定，
 * scripts/verify.ts 会拿模型逐个对拍，改错了会报错。
 */
import { FACE_COLOR_NAME, Face, faceletIndex, parseMove } from './facelets';

export type PushDirection = 'left' | 'right' | 'up' | 'down' | 'half';

/** 顺时针转 90° 时，这一层"推"的方向；逆时针取反 */
export const PUSH_FOR_CLOCKWISE: Record<Face, Exclude<PushDirection, 'half'>> = {
  U: 'left',
  D: 'right',
  R: 'up',
  L: 'down',
  F: 'right',
  B: 'left',
};

/** 对拍用：每一层里"最靠近你"的那个参考小方块的位置 */
export const REFERENCE_CUBIE: Record<Face, [number, number, number]> = {
  U: [0, 1, 1],
  D: [0, -1, 1],
  R: [1, 0, 1],
  L: [-1, 0, 1],
  F: [0, 1, 1],
  B: [0, 1, -1],
};

const LAYER_NAME: Record<Face, string> = {
  U: '最上面那一层',
  D: '最下面那一层',
  R: '最右边那一层',
  L: '最左边那一层',
  F: '最前面那一层',
  B: '最后面那一层',
};

const SHORT_LAYER: Record<Face, string> = {
  U: '顶层',
  D: '底层',
  R: '右层',
  L: '左层',
  F: '前层',
  B: '后层',
};

/** 前层和后层是"正对着你的那一面"，说清是"上面那一排"往哪推才不会有歧义 */
const ROW_HINT: Record<Face, string> = {
  U: '',
  D: '',
  R: '',
  L: '',
  F: '的上面那一排',
  B: '的上面那一排',
};

const PUSH_WORD: Record<Exclude<PushDirection, 'half'>, string> = {
  left: '往左推',
  right: '往右推',
  up: '往上推',
  down: '往下推',
};

const OPPOSITE: Record<Exclude<PushDirection, 'half'>, Exclude<PushDirection, 'half'>> = {
  left: 'right',
  right: 'left',
  up: 'down',
  down: 'up',
};

/** 懂公式的人看的补充：从哪边看是顺时针还是逆时针 */
const VIEW_FROM: Record<Face, string> = {
  U: '从上往下看',
  D: '从下往上看',
  R: '从右往左看',
  L: '从左往右看',
  F: '正对着前面看',
  B: '绕到背面看',
};

const LAYER_NOTE: Record<Face, string> = {
  U: '只转这一层，魔方整体不要动。',
  D: '只转这一层，魔方整体不要动。',
  R: '只转这一层，魔方整体不要动。',
  L: '只转这一层，魔方整体不要动。',
  F: '这一层就是你正对着的那一面。只转这一层，魔方整体不要动。',
  B: '这一层在背面，你看不到它；照着左边 3D 魔方上的箭头转，只转这一层，魔方整体不要动。',
};

export interface PlainMove {
  face: Face;
  /** 推的方向（对拍用） */
  direction: PushDirection;
  /** 一整句大白话 */
  text: string;
  /** 补充提醒 */
  note: string;
  /** 步骤清单里用的短说法 */
  short: string;
  /** 给懂公式的人看的补充 */
  clock: string;
}

/** 把 R / R' / R2 翻译成大白话；认不出来就返回 null */
export function plainMove(move: string): PlainMove | null {
  const parsed = parseMove(move);
  if (!parsed) return null;
  const { face, turns } = parsed;

  const direction: PushDirection =
    turns === 2 ? 'half' : turns === 1 ? PUSH_FOR_CLOCKWISE[face] : OPPOSITE[PUSH_FOR_CLOCKWISE[face]];

  const action = direction === 'half' ? '转半圈' : `${PUSH_WORD[direction]}一格`;
  const shortAction =
    direction === 'half'
      ? '转半圈'
      : `${ROW_HINT[face] === '' ? '' : '上排'}${PUSH_WORD[direction]}`;

  const clock =
    turns === 2
      ? `${VIEW_FROM[face]}，转半圈`
      : `${VIEW_FROM[face]}，是${turns === 1 ? '顺时针' : '逆时针'}`;

  const note =
    direction === 'half'
      ? `转半圈就是转两格，往哪边转都行。${LAYER_NOTE[face]}`
      : LAYER_NOTE[face];

  return {
    face,
    direction,
    text: `把${LAYER_NAME[face]}${ROW_HINT[face]}${action}`,
    note,
    short: `${SHORT_LAYER[face]} ${shortAction}`,
    clock,
  };
}

export interface HoldItem {
  face: Face;
  text: string;
}

export interface HoldInfo {
  items: HoldItem[];
  /** 一行提醒，转起来之后一直显示 */
  short: string;
}

/** 按用户填的中心块颜色，告诉他魔方该怎么拿 */
export function holdInstruction(facelets: string): HoldInfo {
  const front = facelets[faceletIndex('F', 4)] as Face;
  const up = facelets[faceletIndex('U', 4)] as Face;
  const right = facelets[faceletIndex('R', 4)] as Face;
  const name = (face: Face) => FACE_COLOR_NAME[face] ?? '?';
  return {
    items: [
      { face: front, text: `${name(front)}色那一面，正对着你自己` },
      { face: up, text: `${name(up)}色那一面，朝上` },
      { face: right, text: `${name(right)}色那一面，在你的右手边` },
    ],
    short: `拿法别变：${name(front)}面朝你 · ${name(up)}面朝上 · ${name(right)}面在右`,
  };
}
