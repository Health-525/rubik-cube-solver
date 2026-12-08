import { Quaternion, Vector3 } from 'three';
import {
  FACE_NORMAL,
  FACES,
  Face,
  faceletIndex,
  faceletPosition,
  parseMove,
  SOLVED,
} from './facelets';

export interface Sticker {
  /** 贴纸在方块自身坐标系里的朝向 */
  normal: Vector3;
  color: Face;
}

export interface Cubie {
  /** 当前所在位置（-1/0/1 的整数格） */
  pos: Vector3;
  /** 当前朝向 */
  quat: Quaternion;
  stickers: Sticker[];
}

export interface MoveResult {
  axis: Vector3;
  /** 动画使用的旋转角度（弧度），已取最短路径 */
  angle: number;
  parts: { cubie: Cubie; fromPos: Vector3; fromQuat: Quaternion }[];
}

/**
 * 纯几何的魔方模型：27 个小方块 + 四元数朝向。
 * 不依赖渲染，可以在 Node 里直接跑（scripts/verify.ts 用它和 cubejs 对拍）。
 */
export class CubeModel {
  cubies: Cubie[] = [];

  constructor(facelets: string = SOLVED) {
    this.setFacelets(facelets);
  }

  /** 按 54 位状态串重建整个模型 */
  setFacelets(facelets: string): void {
    this.cubies = [];
    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        for (let z = -1; z <= 1; z++) {
          const pos = new Vector3(x, y, z);
          const stickers: Sticker[] = [];
          for (const face of FACES) {
            const n = FACE_NORMAL[face];
            // 只有位于该面外侧的小方块才有这个面的贴纸
            if (pos.x * n[0] + pos.y * n[1] + pos.z * n[2] !== 1) continue;
            const localIndex = findFaceletIndex(face, pos);
            stickers.push({
              normal: new Vector3(n[0], n[1], n[2]),
              color: facelets[faceletIndex(face, localIndex)] as Face,
            });
          }
          this.cubies.push({ pos, quat: new Quaternion(), stickers });
        }
      }
    }
  }

  /** 读回当前状态串 */
  toFacelets(): string {
    const out = new Array<string>(54);
    for (const face of FACES) {
      const n = FACE_NORMAL[face];
      const normal = new Vector3(n[0], n[1], n[2]);
      for (let i = 0; i < 9; i++) {
        const p = faceletPosition(face, i);
        const cubie = this.cubies.find((c) => c.pos.x === p[0] && c.pos.y === p[1] && c.pos.z === p[2]);
        const sticker = cubie?.stickers.find(
          (s) => s.normal.clone().applyQuaternion(cubie.quat).distanceTo(normal) < 0.1,
        );
        if (!sticker) {
          throw new Error(`模型状态异常：找不到 ${face}${i + 1} 的贴纸`);
        }
        out[faceletIndex(face, i)] = sticker.color;
      }
    }
    return out.join('');
  }

  /** 六个面是否各自同色（还原完成） */
  isSolved(): boolean {
    const s = this.toFacelets();
    for (let f = 0; f < 6; f++) {
      const block = s.slice(f * 9, f * 9 + 9);
      if (block !== block[0].repeat(9)) return false;
    }
    return true;
  }

  /**
   * 执行一步转动。
   * 约定：符号表示"从该面外侧看顺时针"，对应绕外法线轴旋转 -90°。
   */
  applyMove(move: string): MoveResult {
    const parsed = parseMove(move);
    if (!parsed) throw new Error(`无法识别的转动符号：${move}`);

    const n = FACE_NORMAL[parsed.face];
    const axis = new Vector3(n[0], n[1], n[2]);
    const rotation = new Quaternion().setFromAxisAngle(axis, (-Math.PI / 2) * parsed.turns);

    const affected = this.cubies.filter((c) => c.pos.dot(axis) > 0.5);
    const parts = affected.map((cubie) => ({
      cubie,
      fromPos: cubie.pos.clone(),
      fromQuat: cubie.quat.clone(),
    }));

    for (const cubie of affected) {
      cubie.pos.applyQuaternion(rotation).round();
      cubie.quat.premultiply(rotation);
    }

    // 动画走最短路径：逆时针 3 次 = 顺时针 1 次
    let angle = (-Math.PI / 2) * parsed.turns;
    if (angle < -Math.PI) angle += Math.PI * 2;

    return { axis, angle, parts };
  }

  /** 连续执行多个转动（不返回动画信息） */
  applyMoves(moves: string[]): void {
    for (const move of moves) this.applyMove(move);
  }

  /** 按公式得到打乱后的状态串 */
  static scramble(facelets: string, moves: string[]): string {
    const model = new CubeModel(facelets);
    model.applyMoves(moves);
    return model.toFacelets();
  }
}

function findFaceletIndex(face: Face, pos: Vector3): number {
  for (let i = 0; i < 9; i++) {
    const p = faceletPosition(face, i);
    if (p[0] === pos.x && p[1] === pos.y && p[2] === pos.z) return i;
  }
  throw new Error(`位置 ${pos.toArray().join(',')} 不在 ${face} 面上`);
}
