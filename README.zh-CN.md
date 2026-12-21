# Highlight Ask · 高亮问答

简体中文 · [English](README.md)

Highlight Ask 使用 Obsidian 原生彩色高亮，把问题、答案和个人批注整理成边栏卡片。点击正文高亮，右侧边栏就会定位到对应卡片。无需安装其他高亮插件。

![手冲咖啡对照笔记，正文中的蓝色、黄色和紫色高亮分别对应右侧的已回答问题、批注和待答疑问题](docs/images/zh/overview.png)

想亲自试试？下载[手冲咖啡对照笔记](examples/zh/手冲咖啡对照笔记.md)的原始 Markdown 文件，放进已启用插件的笔记库。示例包含两张问答卡和两张独立批注卡。

## 选择安装内容

| 你想做什么 | 下载入口 | 运行环境 |
|---|---|---|
| 在边栏查看高亮、写批注、管理问答 | [Highlight Ask 插件文件](https://github.com/BitToBlaze/obsidian-highlight-ask/releases/latest) | Obsidian 桌面版 1.14.4 或更高版本 |
| 在 Codex 中扫描笔记、拟定问题、写回答案 | [obsidian-ask Skill 0.1.2（ZIP）](https://github.com/BitToBlaze/obsidian-highlight-ask/releases/download/skill-0.1.2/obsidian-ask-0.1.2.zip) | Codex 和 Node.js，建议使用 Node.js 22 或更新版本 |

插件和 Skill 可以单独使用。一起使用时，Skill 写入的问答可以在插件边栏查看。要通过「定位原文」链接跳回卡片，需要在对应笔记库启用插件。

### 安装 Highlight Ask 插件

1. 在插件发布页的 **Assets** 下下载 `main.js`、`manifest.json` 和 `styles.css`，将这三个文件直接放入笔记库下的 `.obsidian/plugins/highlight-ask/` 目录。
2. 在 Obsidian 的「设置 → 第三方插件」中刷新列表，启用 **Highlight Ask**。如果使用过旧版 `obsidian-highlight-qa`，请先停用旧版，避免重复加载。

### 安装 obsidian-ask Skill

1. 解压 Skill 压缩包，把其中的 `obsidian-ask` 文件夹放到用户主目录的 `.agents/skills/` 下。确认文件路径为 `~/.agents/skills/obsidian-ask/SKILL.md`，并保留同目录的 `highlight-qa.cjs` 和 `agents/`。如果已经安装过同名 Skill，请更新原目录，避免重复安装。
2. 在 Codex 中打开包含笔记的工作区，输入 `$obsidian-ask 请扫描「阅读笔记.md」，先列出待答疑内容。`，把文件名换成你的笔记。若找不到 Skill，可重启 Codex。详见 [Codex 技能安装目录](https://developers.openai.com/codex/skills/)。

## 用原生高亮提问和批注

**首次使用前请留意**，边栏打开时，插件会在当前笔记中为尚未登记的紫色、蓝色和黄色高亮自动添加编号和记录。即使只打开已有笔记，也可能写入并同步这些 Markdown 注释。停用或卸载插件后，注释仍保留在笔记中。可以先用示例副本体验。

1. 在命令面板运行「打开高亮问答」。
2. 选中笔记里想提问的一句话，在 Obsidian 的格式菜单中选择**紫色高亮**。你可以在右侧卡片中填写问题和答案，也可以将问题留空，稍后在 Codex 中调用 `obsidian-ask`，让它推荐问题供你确认。
3. 要记下自己的想法，选中另一段文字，在同一个菜单中选择**黄色高亮**，然后在批注卡片中填写内容。
4. 想继续追问时，先退出卡片编辑状态，再选中卡片中的文字，右键选择「追问」。

紫色用于标记待答疑的问题。`obsidian-ask` 成功写回答案后会把高亮改为蓝色。在边栏手动保存答案会保留原来的颜色。如果选中已有的紫色或蓝色高亮，再从菜单中选择黄色，插件会追加一条批注，保留原有问答和高亮颜色。

**黄色高亮和普通高亮在默认主题下看起来很像。** 记批注时请明确选择黄色。普通高亮（`==文字==`）不会生成卡片。

### 从提问到追问

动图从一份没有高亮的笔记开始。把「只改变研磨粗细」标成紫色，在边栏写下问题。答案写回后，选中答案里的「注水节奏」，右键选择「追问」。下载的示例笔记已包含第一条答案，可以直接从选词追问开始。

![在 Obsidian 中标记紫色高亮、填写问题、查看答案，并选词追问](docs/images/zh/walkthrough.gif)

动图只展示 Obsidian 窗口。两次回答都通过 `obsidian-ask` 的写回工具填入预先准备的示例内容。实际使用时，需要你在 Codex 中主动调用 Skill。

### 搜索和筛选

在边栏搜索「研磨」，可以同时找到原文、问题、答案或批注中含有这个词的卡片。清空搜索后，选择「批注」就能单独查看自己的记录。

<details>
<summary>查看「研磨」的搜索结果</summary>

![搜索研磨，显示一张问答卡和两张批注卡](docs/images/zh/search.png)

</details>

<details>
<summary>只看两条独立批注</summary>

![批注筛选下的两条个人记录，正文中的问答高亮保持原样](docs/images/zh/annotations.png)

</details>

## 界面与回答语言

插件跟随 Obsidian 的界面语言。简体中文和繁体中文各自显示对应的中文文案，其他语言显示英文。切换语言后，`Q3·原文` 会显示为 `Q3·Highlight` 或对应的中文标签，原文、编号、批注和已有问答保持原样。

`obsidian-ask` 优先按你指定的语言回答，未指定时跟随你在 Codex 中使用的语言。即使 Obsidian 使用英文界面，你也可以输入 `$obsidian-ask 请用中文回答「阅读笔记.md」里已经写好的问题。`

## 笔记与数据

插件把问答和批注保存在原笔记的 `%%hqa:…%%` 注释中。注释内容未经加密，分享 Markdown 文件时也会一起分享。

在编辑器中取消正文高亮，会保留原文，并删除该处关联的问答、追问和批注。误操作时可立即撤销。若高亮被换行拆开或标记不完整，卡片可能暂时消失。插件会保留已有记录，恢复单行高亮格式后可重新查看。不要手动删除记录注释。

### 保存笔记时的文件访问

为避免插件和配套工具同时写入同一篇笔记，两者在保存时都会在笔记文件实际所在的目录中临时创建一个锁目录（`.highlight-qa-….lock`）。如果符号链接指向笔记库外的文件，锁目录也可能位于库外。配套工具写回时还会在目标文件所在的目录中创建临时文件。

### 网络访问与可选的 AI 服务

Highlight Ask 的本地功能无需额外账号或付费，插件也不会自动调用 AI 服务。查看或搜索答案时，插件会使用 Obsidian 渲染 Markdown。如果答案中嵌入了远程图片等资源，Obsidian 可能向答案中指定的网站请求这些资源。即使卡片已收起，搜索时也可能触发请求。

只有你主动调用 `obsidian-ask` 时，Codex 才会通过这个 Skill 读取指定笔记并在答疑时写回。账号要求、网络使用和费用取决于你的 Codex 配置和所用的模型服务。

扫描结果可能包含高亮上下文、已有问答、个人批注以及定位链接中的本机绝对路径。批注不会单独生成问题，但内容可能随对话交给所用的模型服务处理。请在调用前检查敏感内容，分享对话或定位链接前检查本机路径。

## 从源码打包

在仓库根目录依次运行 `npm ci` 和 `npm run package`。Windows 使用系统自带的 `tar.exe`，macOS 和 Linux 需要 `zip` 命令。

两个压缩包都生成在 `dist/`。插件和 Skill 的文件名分别使用 `package.json` 中的 `version` 和 `skillVersion`。仓库的 `skill/` 目录只包含技能说明和配置，运行所需的脚本由构建生成。

### 构建发布文件与验证来源

插件和 Skill 在同一仓库分别发布。推送对应标签后，[发布工作流](.github/workflows/release-build.yml)会为该产品准备发布文件。

| 产品 | 标签 | 发布附件 | GitHub 最新版标记 |
|---|---|---|---|
| Highlight Ask | `x.y.z`，须与 `manifest.json` 和 `package.json` 中的 `version` 一致 | `main.js`、`manifest.json`、`styles.css` | 将此版本标为最新版 |
| obsidian-ask | `skill-x.y.z`，数字部分须与 `package.json` 中的 `skillVersion` 一致 | `obsidian-ask-x.y.z.zip` | 保留原有标记 |

测试通过并生成构建来源证明后，下载并解压 `release-<标签>-<运行次数>`。构建插件时还会单独生成供手动安装的桌面版压缩包，两个 Release 都不附带这个压缩包。

工作流摘要会显示 GitHub CLI 发布命令。核对附件并确认发布后，才在解压目录中执行该命令。Skill 发布后，将两份 README 的下载链接更新为本仓库的 `releases/download/skill-x.y.z/obsidian-ask-x.y.z.zip`。

要验证通过该工作流构建的文件，请在下载目录中执行对应产品的命令，将 `<version>` 替换为该产品的纯数字版本号（如 `0.1.2`）。

```sh
gh attestation verify main.js --repo BitToBlaze/obsidian-highlight-ask --source-ref "refs/tags/<version>"
gh attestation verify styles.css --repo BitToBlaze/obsidian-highlight-ask --source-ref "refs/tags/<version>"
gh attestation verify "obsidian-ask-<version>.zip" --repo BitToBlaze/obsidian-highlight-ask --source-ref "refs/tags/skill-<version>"
```

## 许可证

Highlight Ask 和配套的 `obsidian-ask` 采用 [MIT 许可证](LICENSE)。你可以使用、修改、分发和商用。分发软件副本或其中的实质部分时，请保留版权声明和许可声明。

第三方依赖沿用各自的许可证。插件的 `main.js` 和配套工具的 `highlight-qa.cjs` 末尾均附有对应的版权和许可声明。

---

**BitToBlaze**\
Bit by bit, a spark becomes a blaze.\
用技术，让事半功倍。
