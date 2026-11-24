# DuckDAW 实现差距与交付计划

> 本文记录 2026-08-17 当前工作树。状态变化以代码、测试、类型检查、构建和独立审查为依据。

## 1. 能力状态矩阵

| 能力 | 需求 ID | 当前状态 | 主要证据 |
|---|---|---|---|
| 新建/保存/另存为 | FR-PROJ-01/02 | 已实现 | `projectLifecycle.test.ts`, `saveProject.test.ts` |
| ZIP/legacy 打开 | FR-PROJ-03 | 已实现 | `projectStorage.test.ts`, `dawStore.test.ts` |
| 最近项目 | FR-PROJ-04 | 已实现，平台受限 | `projectStorage.ts` |
| dirty/离页 | FR-PROJ-05 | 已实现 | `dawStore.test.ts`, `DAWApp.tsx` |
| 恢复快照 | FR-PROJ-06 | 已实现 | `recovery.test.ts`, `DAWApp.tsx` |
| 模板 | FR-PROJ-07 | 已实现 | `projectLifecycle.test.ts` |
| GitHub 同步 | FR-PROJ-08 | 已实现，授权/网络受限 | `SettingsModal.tsx`, `complianceContracts.test.ts` |
| 传输/拍号/网格/循环/标记 | FR-TRN-01~06 | 已实现 | `time.test.ts`, `complianceContracts.test.ts` |
| 多编排 | FR-ARR-01 | 已实现 | `editingInvariants.test.ts` |
| 轨道/片段 | FR-TRK-01/02, FR-CLIP-01~03 | 已实现 | `editingInvariants.test.ts`, `dawStore.ts` |
| 钢琴卷帘/量化/MIDI 录音 | FR-MIDI-01~03 | 已实现 | `midiInput.test.ts`, `PianoRoll.tsx`, `DAWApp.tsx` |
| 音频导入/录音 | FR-AUD-01/02 | 已实现 | `recorder.test.ts`, `ArrangeView.tsx` |
| 混音/资源生命周期 | FR-MIX-01~03 | 已实现 | `mixSettings.test.ts`, `audioEngine.test.ts` |
| 离线导出 | FR-EXP-01 | 已实现 | `exportPlan.test.ts`, `ExportModal.tsx` |
| 撤销/主题/反馈/快捷键 | FR-UI-01~04 | 已实现 | `editingInvariants.test.ts`, `complianceContracts.test.ts` |

## 2. 差距闭环

以下基线差距均已闭环：

| GAP | 原问题 | 完成实现与证据 |
|---|---|---|
| GAP-001 | 工程加载不完整 | `PersistedProjectState` 全字段原子往返；`projectStorage.test.ts`, `dawStore.test.ts` |
| GAP-002 | 保存静默遗漏音频 | Blob 失败使打包失败；`projectStorage.test.ts` |
| GAP-003 | 无恢复快照 | 独立 IDB 快照、2 秒防抖、恢复/丢弃/稍后；`recovery.test.ts` |
| GAP-004 | 新建/打开无保护 | dirty 确认、全状态/句柄/历史清理；`projectLifecycle.test.ts` |
| GAP-005 | 工程身份不稳定 | Save/Save As 保持 ID/createdAt，New/Template 生成新身份；存储/生命周期测试 |
| GAP-006 | 模板包含内容 | 结构模板、删除入口、新工程语义；`projectLifecycle.test.ts` |
| GAP-007 | Arrangement 无隔离 | `Clip.arrangementId`、迁移/隔离/复制/级联；`editingInvariants.test.ts` |
| GAP-008 | 撤销范围/快捷键不完整 | 全工程 partialize、Z/Shift+Z/Y、拖拽事务、加载清栈 |
| GAP-009 | Cut 后无法 Paste | 剪贴板 DTO + `pasteClips`，定位播放头并生成新 ID；编辑不变量测试 |
| GAP-010 | MIDI Record 仅状态 | Web MIDI 捕获、目标约束、Note On/Off、停止一次提交；`midiInput.test.ts` |
| GAP-011 | 非 4/4 错误 | 统一 quarter-beat 时间模块并覆盖 3/4、6/8、7/8；`time.test.ts` |
| GAP-012 | 录音元数据粗略 | Recorder 返回 URL/MIME/实际秒时长；`recorder.test.ts` |
| GAP-013 | GitHub token/冲突风险 | sessionStorage、风险说明/清除、编码、SHA 和 409 提示；合规契约测试 |
| GAP-014 | 资源释放/类型约束 | Tone 节点 dispose、Blob URL 所有权、跨类型拒绝；音频/编辑测试 |
| GAP-015 | 反馈/基础可访问性不统一 | Toast、业务 alert/console-only 清零、dialog/aria/button 语义；合规契约测试 |

## 3. 数据安全边界

工程加载在状态替换前执行：
1. 压缩包总大小、条目数量和 ZIP 路径检查；
2. manifest/project 解压大小限制；
3. 格式、semver 主版本、manifest/project ID/BPM 一致性；
4. Track/Clip/Arrangement/Marker/Note ID、数值范围和引用校验；
5. 音频资源名称、声明、存在性、单文件和总解压大小校验；
6. legacy JSON 复用同一项目不变量校验。

边界值定义于 `projectStorage.ts`；未来若调整必须同时更新格式规格和拒绝测试。

## 4. 测试追踪矩阵

| 测试 ID | 场景 | 覆盖需求 | 当前证据 |
|---|---|---|---|
| T-PKG-01 | ZIP 基础/全字段/音频往返 | FR-PROJ-02/03, FR-AUD-01 | `projectStorage.test.ts` |
| T-PKG-02 | 版本、身份、schema、引用、缺资源拒绝 | FR-PROJ-03 | `projectStorage.test.ts` |
| T-SAVE-01 | saved/downloaded/skipped/cancelled | FR-PROJ-02 | `saveProject.test.ts` |
| T-RECOVERY-01 | IDB 快照保存/恢复/清除 | FR-PROJ-06 | `recovery.test.ts` |
| T-NEW-01 | dirty 新建、重置、模板、删除 | FR-PROJ-01/05/07 | `projectLifecycle.test.ts` |
| T-TIME-01 | 3/4、6/8、7/8、秒/beat/Transport | FR-TRN-02/04, FR-MIX-03 | `time.test.ts` |
| T-EDIT-01 | 编排隔离/复制/删除、类型、Cut→Paste | FR-ARR-01, FR-CLIP-02/03 | `editingInvariants.test.ts` |
| T-UNDO-01 | 原子加载、dirty、marker undo | FR-UI-01 | `dawStore.test.ts`, `editingInvariants.test.ts` |
| T-MIDI-01 | Note On/Off、velocity 0、结束关闭 | FR-MIDI-03 | `midiInput.test.ts` |
| T-MIC-01 | MIME、实际时长、输入关闭 | FR-AUD-02 | `recorder.test.ts` |
| T-MIX-01 | 共享混音参数、节点 dispose | FR-MIX-02, FR-EXP-01 | `mixSettings.test.ts`, `audioEngine.test.ts` |
| T-EXPORT-01 | sample rate、full/selection、空工程 | FR-EXP-01 | `exportPlan.test.ts` |
| T-UI-01 | Grid/Marker/GitHub/Theme/Toast/A11y 静态契约 | FR-TRN-03/06, FR-PROJ-08, FR-UI-02/03 | `complianceContracts.test.ts` |
| T-REG-01 | undo/redo dirty、空栈、UI-only 不入栈、Blob 撤销恢复、负 start/时长钳制、轨道插入位、音色默认 env、录音不预设播放 | FR-UI-01, FR-CLIP-02, FR-TRK-01 | `bugfixRegression.test.ts` |
| T-SAVE-02 | 保存期间发生编辑时保持 dirty | FR-PROJ-02 | `saveProject.test.ts` |

## 5. Definition of Done

本轮完成标准：
1. 33 条需求均有实现和自动化/源码契约证据；
2. 项目格式和迁移与 `04-project-format.md` 一致；
3. 正常、边界、取消和失败路径有明确结果；
4. `npm test`、`npm run lint`、`npm run build` 通过；
5. 无新增未释放 Tone 节点、MediaStream 或 Blob URL；
6. 功能规格、审计矩阵和测试追踪无过期现状；
7. 独立审查提出的候选缺口逐项回查源码，真实缺口修复，误报以精确代码证据关闭。

## 6. 本轮缺陷修复与交互优化（2026-11-24）

审计发现规格矩阵之外的真实缺陷，已修复并以单测 + 真实 Chrome（Playwright）E2E 验证：

1. **导出完全失效**：`Tone.Offline` 回调内误用绑定主上下文的全局 `Tone.Destination`/`Tone.Transport`，导致跨上下文 connect 抛错且事件调度到主 Transport。改用回调参数 `destination`/`transport`；E2E 验证导出 WAV 含真实音频（RMS≈0.14）。
2. **撤销栈污染**：zundo 未配置 `equality`，任何 set（选择、播放、dirty）都产生空撤销步，且 undo 包装的 `set({isDirty})` 会清空 redo 栈。新增 partialized 浅比较 equality。
3. **导出进度假显示**：离线渲染阶段改为不确定态动画，编码阶段仅显示 ffmpeg 真实进度。
4. **保存竞态**：`saveProject` 仅在打包快照后工程未再变化时清 dirty/恢复快照。
5. **文件句柄串扰**：Settings 本地导入、GitHub 加载、恢复快照均清除 `FILE_HANDLE_KEY`，避免 Ctrl+S 写回旧文件；GitHub legacy JSON 补 `validatePersistedProjectState`。
6. **AudioContext 泄漏**：波形解码改用单一共享上下文；无音频/解码失败显示诚实占位波形而非假正弦。
7. **交互补齐**：音色选择与轨道颜色 UI、力度编辑 lane（拖拽/键盘）、多音符拖动、clip 左/右 resize 撤销事务与 pointercancel 恢复、非 4/4 标尺/网格、loop 拖动防抖、marquee 偏移修正、audio 轨双击导入音频、粘贴/复制音符保持相对偏移并锚定播放头、Esc 关闭面板/取消选择、恢复快照改用 ConfirmModal、顶栏 1366px 不溢出、真实 Transport 时间显示、录音自动启动 Transport、麦克风录音前启动 AudioContext。
8. **MP3/OGG 导出失效**：Vite 预打包使 ffmpeg 的 `new URL("./worker.js", import.meta.url)` 失效（worker 加载失败且 `load()` 永久挂起）。修复：`optimizeDeps.exclude` + 通过 `@ffmpeg/ffmpeg/worker?worker&url` 传入打包后的 `classWorkerURL`；module worker 无法 import UMD core，改用 ESM core；`load()` 增加 60s 超时与失败 terminate，错误以 toast 呈现。dev 与 production build 均 E2E 验证 MP3/WAV 导出成功。

E2E 脚本位于仓库外 `../duckdaw-e2e/`（full.cjs / export.cjs），20 项交互检查与导出音频校验全部通过；`npm test` 69/69、`npm run lint`、`npm run build` 通过。

## 7. 后续规划（不属于当前 33 条验收）
- 标准 MIDI 文件导入导出；
- OAuth/PKCE 托管部署与 GitHub 冲突历史；
- Automation、Tempo Track UI、总线/编组/发送；
- 音频裁切、fade、stretch；
- 大型工程基准、浏览器矩阵和端到端视觉/键盘回归。

历史资料仍按 `docs/specs/README.md` 的权威顺序处理，不覆盖本矩阵。
