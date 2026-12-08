import cubeSrc from 'cubejs/lib/cube.js?raw';
import solveSrc from 'cubejs/lib/solve.js?raw';

export interface CubeInstance {
  solve(maxDepth?: number): string;
}

export interface CubeCtor {
  new (): CubeInstance;
  initSolver(): void;
  fromString(facelets: string): CubeInstance;
}

/**
 * 加载 cubejs 并返回 Cube 构造器。
 *
 * cubejs 用的是老式 IIFE 写法（靠 this.Cube / require 互相引用），
 * 直接 import 进 ESM 时 this 会是 undefined，所以把源码当文本读进来，
 * 用一个受控的 module/require 环境执行。
 */
export function loadCubejs(): CubeCtor {
  const module = { exports: {} as unknown };
  const require = () => module.exports;
  new Function('module', 'require', cubeSrc).call(module.exports, module, require);
  const Cube = module.exports as CubeCtor;
  new Function('module', 'require', solveSrc).call(Cube, module, require);
  return Cube;
}
