# AGENTS 工作日志与约定（最新）

## 2025-12-04 本次更新
- 新增 `src/converter.ts`：实现 5etools 怪物 JSON → Clash StatBlock 的通用转换逻辑（字段映射、标签转骰子、宽容解析）。
- 重写前端界面（`src/App.tsx`、`src/App.css`、`src/index.css`）：提供左右双栏粘贴/转换/复制的简约深色 UI，并内置示例输入。
- 扩展转换覆盖：特性/传奇动作/反应/奖励动作映射到 Clash 对应字段；施法与天生施法拆分到 `spellActions` 与 `spellList`；保留汇总文本；先攻可接受 5etools initiative 覆盖。
- 新增“阵营/生物种类”权威名词表（`converter.ts`）：将 5etools alignment 与 creature type 映射为中英双语，并在输出中优先显示中文、括号保留英文。

## 协作约定
- 所有代码与注释保持中文、教学化，函数头需写明输入/输出/核心思路。
- 修改或新增文件后务必 `git add` + `git commit`，提交信息建议使用 Conventional Commits。
- 若再扩展映射（尺寸、类型、标签），优先在 `converter.ts` 内追加表驱动配置，避免散落条件分支。
- 前端样式已采用深色玻璃风格与 Space Grotesk / Noto Sans SC 字体，后续调整请保持一致的视觉基调。*** End Patch
