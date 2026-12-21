# block-notes

给虎鲸笔记（Orca Note）的块文字内容加「备注」：选中一段文字后可以在弹出的编辑工具条里为它添加备注；有备注的文字会高亮显示，鼠标悬停时以自定义样式的浮层显示备注内容，点击浮层可再次编辑。

## 安装

### 从插件市场安装

打开右上角菜单 → 插件市场，找到「块备注」（Block Notes）点击「安装」；如未自动启用，再到 设置 → Plugins 里打开 `block-notes` 的开关。

### 手动安装

1. 把本插件文件夹（`block-notes/`）放到 `<用户文档目录>/orca/plugins/` 下（macOS/Linux 通常为 `<用户主目录>/Documents/orca/plugins/`，Windows 通常为 `<用户主目录>\Documents\orca\plugins\`），文件夹里应包含 `dist/`、`icon.svg`、`package.json`、`LICENSE`、`README.md`。也可从 [Releases](https://github.com/sethyuan/orca-plugin-block-notes/releases) 下载 `block-notes-v<版本>.zip`，解压后把其中的 `block-notes/` 文件夹放到该目录。
2. 重启 Orca Note。
3. 打开 设置 → Plugins → 选中 `block-notes` → 打开开关。

## 使用方法

1. 在任意文字块里选中一段文字，编辑器会弹出格式工具条；工具条末尾新增一个「备注」按钮（便签图标）。
2. 点击「备注」按钮，弹出多行输入框：输入备注内容后按 `Enter` 保存，`Shift+Enter` 换行，`Esc` 取消（点击输入框外部也会取消）。
3. 保存后，被备注的文字会显示黄色高亮底纹与下划线，与普通文字区分。
4. 鼠标悬停到有备注的文字上，会以自定样式的浮层（与默认 Tooltip 不同）显示备注内容；浮层底部有「点击编辑」提示。
5. 点击浮层即可再次编辑该备注：`Enter` 保存并更新，`Delete`（删除）按钮或清空内容后保存会删除该条备注。
6. 同一个块里可以选中多段文字分别备注，一个块可有多条备注；备注随块保存，重启应用、停用再启用插件后仍然存在。

说明与限制：

- 一次备注只能针对同一个块内的一段连续文字；跨块选择不会创建备注（会提示先在同一块内选中文字）。
- 备注正文首尾空白会被去掉；空内容不会创建备注，编辑时清空内容保存等于删除该条备注。
- 备注按「块 + 文字片段」关联：保存的是选中文字的快照（`text`）和它在块纯文本中的字符区间（`start`/`end`）。之后若该块文字被修改，插件会优先按字符区间定位，区间不再匹配时按 `text` 就近重新定位；如果那段文字被删掉或改得找不到，对应备注不再显示（数据仍保留在块的 `notes` 属性里）。
- 备注显示在块的只读/镜像实例上（同一块内容出现多处时都会高亮）。
- 备注的高亮与浮层是覆盖在文字之上的只读图层，不影响正常的选中、编辑与复制粘贴。
- 添加/修改/删除备注走编辑器的 `core.editor.setProperties` / `core.editor.deleteProperties` 命令，可用编辑器撤销（`Cmd/Ctrl+Z`）回退。
- 插件没有设置项。

## 数据模型（`notes` 属性）

备注保存在块属性里，属性名固定为 `notes`，属性类型为 JSON（`PropType.JSON`，`type: 0`），值为**数组**，一个块可以有多条备注：

```jsonc
// block.properties 中的一项
{
  "name": "notes",
  "type": 0, // PropType.JSON
  "value": [
    {
      "id": "note_m5k2x9_a1b2c3", // 备注唯一 id（插件生成）
      "text": "被备注的文字",      // 选中文字的快照
      "start": 6,                  // 选中文字在块纯文本中的起始字符偏移（含）
      "end": 12,                   // 结束字符偏移（不含），end > start
      "note": "备注正文",          // 备注内容（已去掉首尾空白）
      "createdAt": 1766290000000,  // 创建时间（毫秒时间戳）
      "updatedAt": 1766290000000   // 最近修改时间（毫秒时间戳）
    }
  ]
}
```

- `start` / `end` 是相对块纯文本（`content` 各片段纯文本拼接；无 `content` 时取 `text` 去掉末尾换行）的字符偏移，按 Unicode 码元计数。
- 默认值：没有备注的块没有 `notes` 属性；某块最后一条备注被删除时，`notes` 属性会被一并删除（不保留空数组）。
- 读取时会过滤掉结构不合法的条目（缺字段、`end <= start` 等）。
- 备注不写块内容（`content`），不会改变块的纯文本与导出结果。

## 开发与构建

```bash
yarn install
yarn build   # 产物在 dist/index.js；重新部署 dist/ 后在设置里关闭再打开插件（或重启应用）
```

- 源码工程只有这一份；部署时把 `dist/`、`icon.svg`、`package.json`、`LICENSE`、`README.md` 复制到插件目录。
- 发布包为 Releases 中的 `block-notes-v<版本>.zip`，根目录为 `block-notes/`，内含 `dist/`、`icon.svg`、`package.json`、`LICENSE`、`README.md`。
- 插件 API 文档见 `plugin-docs/`；类型定义见 `src/orca.d.ts`。

## 许可证

MIT（见 `LICENSE`）。
