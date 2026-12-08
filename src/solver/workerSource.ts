import cubeSrc from 'cubejs/lib/cube.js?raw';
import solveSrc from 'cubejs/lib/solve.js?raw';

/**
 * 求解器 Worker 的源码：一段自包含的普通脚本（没有任何 import）。
 *
 * 为什么不用 Vite 自带的 `?worker&inline`：
 * 它创建的是 module worker，而 Chrome 在 file:// 协议下禁止从 blob: URL
 * 启动 module worker（实测：双击打开 index.html 时求解器线程直接报错）。
 * 普通 worker + blob 在 file:// 下是允许的，所以这里自己拼源码、自己起 Worker。
 */
export const workerSource = `(function () {
  var cubeSrc = ${JSON.stringify(cubeSrc)};
  var solveSrc = ${JSON.stringify(solveSrc)};

  function loadCubejs() {
    var module = { exports: {} };
    function require() {
      return module.exports;
    }
    new Function('module', 'require', cubeSrc).call(module.exports, module, require);
    var Cube = module.exports;
    new Function('module', 'require', solveSrc).call(Cube, module, require);
    return Cube;
  }

  var Cube = null;
  var ready = false;

  self.onmessage = function (event) {
    var data = event.data || {};
    try {
      if (data.cmd === 'init') {
        if (!Cube) Cube = loadCubejs();
        if (!ready) {
          Cube.initSolver();
          ready = true;
        }
        self.postMessage({ id: data.id, ok: true });
        return;
      }
      if (data.cmd === 'solve') {
        if (!Cube || !ready) throw new Error('求解器还没初始化完成');
        var solution = Cube.fromString(data.facelets || '').solve();
        self.postMessage({ id: data.id, ok: true, solution: solution });
        return;
      }
      throw new Error('未知指令：' + data.cmd);
    } catch (error) {
      self.postMessage({
        id: data.id,
        ok: false,
        error: error && error.message ? error.message : String(error),
      });
    }
  };
})();
`;
