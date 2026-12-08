# 魔方还原助手

![封面](docs/readme-hero.jpg)

把三阶魔方当前的样子填进去，它算出还原步骤，再用 3D 动画一步一步教你怎么转。全程说人话，不需要懂任何魔方术语。

## 它能做什么

- **填色**：六个面 54 格，选好颜色点格子就行；中心块固定不用改。懒得填可以直接点「随机打乱」。
- **求解**：在浏览器本地算出还原步骤，不需要联网。
- **先教你怎么拿魔方**：按你填的中心块颜色告诉你哪一面朝自己、哪一面朝上。拿错姿势，后面全白转。
- **每一步都是大白话**：比如「把最上面那一层往左推一格」。字母公式（U、R、F…）只作为小字附在后面，看不懂可以完全不管。
- **3D 魔方把要转的那一层抬出来**，再用蓝色箭头标出转向。拿不准就点「先看一遍动画」，那一层会转过去再转回来。
- **一步一步跟着转**：转好一步点「我转好了，看下一步」。点清单里任意一步可以直接跳过去，转错了点「退一步」。
- **名词解释**：面板底部有「看不懂？点这里看解释」，把"层""推一格""转半圈"都说清楚。
- **AI 教练**：让它把整个过程或某一步再讲一遍，没看懂可以继续追问。

## 界面

刚开始：先告诉你怎么拿魔方，再给第 1 步的大白话。

![开始：先这样拿好魔方](docs/screenshot-start.png)

转到中间：左边 3D 魔方上抬出来的那一层就是接下来要转的。

![跟着步骤还原](docs/screenshot-steps.png)

播放到还原完成：

![还原完成](docs/screenshot-solved.png)

## 快速开始

需要 Node.js（建议用最新 LTS）和 npm。

```bash
npm install
npm run build
```

然后双击 `dist/index.html` 就能用。打包出来的是单个文件，不需要起服务器，也不需要联网。

开发时用 `npm run dev`。

## 怎么用

1. 在「把魔方当前的样子填进去」里，把六个面的颜色填成你手上魔方的样子。
2. 点「求解」。
3. 按右边「先这样拿好魔方」说的姿势拿好魔方。
4. 照着卡片上那句话转手上的魔方，转好点「我转好了，看下一步」。整个过程魔方都按同一个姿势拿着，只有要转的那一层在动。

## 项目结构

```
index.html              页面骨架
src/main.ts             主流程：填色 -> 求解 -> 播放
src/net.ts              填色区
src/cube/CubeModel.ts   魔方状态与转动
src/cube/CubeView.ts    three.js 3D 视图、转动动画、转向箭头、抬层
src/cube/facelets.ts    颜色与转动公式的换算
src/cube/plain.ts       把转动符号翻译成大白话（方向由模型对拍验证）
src/solver/             cubejs 求解器与 worker 源码
src/solverClient.ts     求解器调度（worker 优先，主线程兜底）
src/ai/                 AI 教练
src/persist.ts          Mini App 版的状态持久化
scripts/                验证与截图脚本
docs/                   README 配图
```

## 脚本

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 本地开发 |
| `npm run build` | 类型检查并打包成单文件 `dist/index.html` |
| `npm run verify` | 自己的魔方模型和 cubejs 对拍；并确认每句大白话的方向与模型一致 |
| `npm run test:file` | 用无头 Chrome 真实打开 `dist/index.html` 实测一遍 |
| `npm run shots` | 重新拍 `docs/` 里的 README 配图 |
| `npm run build:miniapp` | 打包并复制到 Mini App 插件目录 |
| `npm run test:miniapp` | Mini App 入口冒烟 |

`test:file` 和 `shots` 默认找本机的 Chrome，找不到可以用环境变量 `BROWSER_PATH` 指定浏览器路径。地址后面加 `?solver=main` 可以强制用主线程求解（排查兼容问题时用）。

## 说明

- 双击版（`dist/`）和 Mini App 插件包（`miniapps/`）都是构建产物，没有放进这个仓库。
- AI 教练只在 MiniMax Code 的插件面板里可用；双击打开的网页版没有 AI，按钮是灰的。填色的保存也只在插件版里生效。
- 仓库里还没有 LICENSE，默认保留所有权利。
