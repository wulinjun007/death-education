# 浏览器自查

`browser-check.cjs` 用 Playwright 驱动 Chromium，对本地服务器上的站点做真实点击、按键、多尺寸截图和对比度计算。它不是单元测试，也不检查内容是否正确；它检查的是页面能不能用。

## 运行

```sh
# 1. 在仓库根目录起一个静态服务器
python3 -m http.server 8765 --bind 127.0.0.1

# 2. 另开一个终端
NODE_PATH=$(npm root -g) node tests/browser-check.cjs
```

需要本机已安装 `playwright`（`npm i -g playwright`）和它的 Chromium（`npx playwright install chromium`）。

可以只跑一部分：`A` 桌面逐页、`B` 交互、`C` 手机宽度、`D` 深色与纯文字外观、`E` 文字对比度、`F` 图片与动画。

## 输出

- `tests/result.json`：每一项检查的名称、通过与否、实际值；页面高度；控制台与网络错误；对比度明细。
- `tests/shots/`：截图。桌面每页按 1700px 分段截，手机 390 和 320 宽，另有深色、纯文字、来源卡、动画各幕等。

这两个路径都在 `.gitignore` 里。
