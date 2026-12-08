/**
 * 把构建好的单文件页面复制到 Mini App 插件包的客户端目录。
 * 用法：npm run build:miniapp
 */
import { copyFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const source = resolve('dist/index.html');
const target = resolve('miniapps/rubik-cube-solver/miniapp/client/index.html');

if (!existsSync(source)) {
  console.error('找不到 dist/index.html，请先运行 npm run build');
  process.exit(1);
}
copyFileSync(source, target);
console.log('已复制到 ' + target);
