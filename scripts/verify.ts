/**
 * 自检脚本：确认 3D 模型（src/cube/CubeModel.ts）的转动语义和 cubejs 完全一致。
 * 运行：npm run verify
 */
import { createRequire } from 'node:module';
import { CubeModel } from '../src/cube/CubeModel';
import { FACES, SOLVED, randomScramble, validateFacelets } from '../src/cube/facelets';
import { REFERENCE_CUBIE, holdInstruction, plainMove } from '../src/cube/plain';

const require = createRequire(import.meta.url);
const Cube = require('cubejs');

let failed = 0;
function check(name: string, ok: boolean, extra = '') {
  console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : ' ' + extra}`);
  if (!ok) failed++;
}

// 1. 初始状态
check('初始模型 = 已还原状态串', new CubeModel().toFacelets() === SOLVED);

// 2. 18 种基本转动逐一对比
const suffixes = ['', "'", '2'];
let moveOk = true;
for (const face of FACES) {
  for (const suffix of suffixes) {
    const move = face + suffix;
    const model = new CubeModel();
    model.applyMove(move);
    const mine = model.toFacelets();
    const theirs = new Cube().move(move).asString();
    if (mine !== theirs) {
      moveOk = false;
      console.log(`   ${move}: 我的=${mine}\n        cubejs=${theirs}`);
    }
  }
}
check('18 种基本转动与 cubejs 一致', moveOk);

// 3. 随机打乱 200 次对比
let scrambleOk = true;
for (let i = 0; i < 200; i++) {
  const scramble = randomScramble(25);
  const mine = CubeModel.scramble(SOLVED, scramble.split(' '));
  const theirs = new Cube().move(scramble).asString();
  if (mine !== theirs) {
    scrambleOk = false;
    console.log(`   打乱公式 ${scramble}\n   我的=${mine}\n   cubejs=${theirs}`);
    break;
  }
}
check('200 组随机打乱与 cubejs 一致', scrambleOk);

// 4. 求解器：解开随机状态，并确认模型最终还原
console.log('⏳ 初始化 cubejs 求解器（约 5 秒）…');
Cube.initSolver();
let solveOk = true;
let totalMoves = 0;
const rounds = 20;
for (let i = 0; i < rounds; i++) {
  const scramble = randomScramble(25);
  const facelets = CubeModel.scramble(SOLVED, scramble.split(' '));
  const solution: string = Cube.fromString(facelets).solve();
  const moves = solution.trim() === '' ? [] : solution.trim().split(/\s+/);
  totalMoves += moves.length;
  const model = new CubeModel(facelets);
  model.applyMoves(moves);
  if (!model.isSolved()) {
    solveOk = false;
    console.log(`   第 ${i + 1} 组未还原：${scramble} -> ${solution}`);
    break;
  }
}
check(`${rounds} 组随机状态求解后模型均还原（平均 ${(totalMoves / rounds).toFixed(1)} 步）`, solveOk);

// 5. 校验函数
check('校验：已还原状态合法', validateFacelets(SOLVED) === null);
check('校验：颜色数量不对时报错', validateFacelets('U'.repeat(54)) !== null);
check('校验：长度不对时报错', validateFacelets('UUU') !== null);

// 6. 大白话指令：每句"往哪推"必须和模型里实际发生的转动一致
// 教错一步整串就白转了，所以这句人话也要机器对拍。
const DIRECTION_WORD: Record<string, string> = {
  left: '往左推',
  right: '往右推',
  up: '往上推',
  down: '往下推',
  half: '转半圈',
};
let plainOk = true;
for (const face of FACES) {
  for (const suffix of suffixes) {
    const move = face + suffix;
    const plain = plainMove(move);
    if (!plain) {
      plainOk = false;
      console.log(`   ${move}: 没有对应的大白话`);
      continue;
    }
    const model = new CubeModel();
    const [rx, ry, rz] = REFERENCE_CUBIE[face];
    const ref = model.cubies.find((c) => c.pos.x === rx && c.pos.y === ry && c.pos.z === rz);
    if (!ref) {
      plainOk = false;
      console.log(`   ${move}: 找不到参考方块`);
      continue;
    }
    const before = model.cubies.map((c) => c.pos.clone());
    model.applyMove(move);
    const moved = model.cubies.filter((c, i) => !c.pos.equals(before[i])).length;
    const p = ref.pos;
    // 参考方块转完落在哪一侧，就是这句话里"推"的方向
    const actual =
      plain.direction === 'half'
        ? 'half'
        : face === 'R' || face === 'L'
          ? p.y > 0
            ? 'up'
            : 'down'
          : p.x < 0
            ? 'left'
            : 'right';
    const wordOk = plain.text.includes(DIRECTION_WORD[plain.direction]);
    const shortOk = plain.short.includes(DIRECTION_WORD[plain.direction]);
    // 一层 9 块里中心块原地自转、位置不变，所以位移的是 8 块
    if (actual !== plain.direction || !wordOk || !shortOk || moved !== 8) {
      plainOk = false;
      console.log(
        `   ${move}: 说的是"${plain.text}"（${plain.direction}），模型里实际是 ${actual}，动了 ${moved} 块`,
      );
    }
  }
}
check('18 种转动的大白话方向与模型一致（且每次只动这一层）', plainOk);

const hold = holdInstruction(SOLVED);
check(
  '拿法提示按中心块颜色给出（绿面朝自己、白面朝上、红面在右）',
  hold.items.length === 3 &&
    hold.items[0].text.includes('绿') &&
    hold.items[1].text.includes('白') &&
    hold.items[2].text.includes('红') &&
    hold.short.includes('绿面朝你'),
);

console.log(failed === 0 ? '\n🎉 全部通过' : `\n💥 有 ${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
