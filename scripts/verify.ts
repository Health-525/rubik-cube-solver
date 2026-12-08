/**
 * 自检脚本：确认 3D 模型（src/cube/CubeModel.ts）的转动语义和 cubejs 完全一致。
 * 运行：npm run verify
 */
import { createRequire } from 'node:module';
import { CubeModel } from '../src/cube/CubeModel';
import { FACES, SOLVED, randomScramble, validateFacelets } from '../src/cube/facelets';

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

console.log(failed === 0 ? '\n🎉 全部通过' : `\n💥 有 ${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
