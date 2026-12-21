# 独立批注桌面验收

使用 `npm run build` 构建后，准备一个名称以 `hqa-check-` 开头的空白 Obsidian 桌面库。验收插件会操作卡片、改写示例笔记并保存删除前的快照。请只在专用测试库运行。

在库根目录创建非空文件 `fixture-only.txt` 和以下 `例子.md`。

```md
分期 ==🟡首付款和尾款可能分属两个季度==。中间 ==普通==。

合同 ==🔵交付节奏==。
```

将 `dist/obsidian-plugin` 复制到库内的 `.obsidian/plugins/highlight-ask`。在相邻的 `annotation-acceptance` 目录中将 `acceptance/annotations.cjs` 复制为 `main.js`，并创建 `manifest.json`。

```json
{"id":"annotation-acceptance","name":"批注验收","version":"0.1.0","minAppVersion":"1.7.2","description":"仅适用于空白隔离库","author":"Codex","isDesktopOnly":true}
```

在 `.obsidian/community-plugins.json` 中填入 `["highlight-ask","annotation-acceptance"]`。打开测试库并允许加载本地插件。等待 `result.json` 写入，再关闭测试库。在项目目录执行 `node acceptance/check-annotations.mjs <测试库路径>`。脚本用桌面验收前后的笔记副本核对扫描、选文、来源链接、写回与过期回答。每次重跑请恢复上面的初始示例并核对结果文件的更新时间。

## 联调已打开的笔记

可选的在线写回验收只用于上面创建的隔离库。在启动前额外创建非空的 `live-check.txt`。本次运行生成 `before-delete.txt` 后，立即执行 `node acceptance/check-annotations.mjs <测试库路径> --live`。该命令核对测试选文、问题和笔记快照后，写回测试库中的「哪两次？」。验收插件会检查边栏能否自动显示答案并变蓝，然后继续删除测试。关闭测试库后再执行一次不带 `--live` 的检查。
