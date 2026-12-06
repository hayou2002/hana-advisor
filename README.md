<p align="center">
  <img src="assets/readme/hero.svg" width="100%" alt="Hana 顾问：在写代码之前，先停下来让第二个模型审阅整段会话">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.3-0057FF?style=flat-square" alt="version 0.1.3">
  <img src="https://img.shields.io/badge/Hana-v2%20App-009BFF?style=flat-square" alt="Hana v2 App">
  <img src="https://img.shields.io/badge/license-MIT-00DBFF?style=flat-square" alt="MIT License">
</p>

# Hana 顾问

仿照 MiniMax Code 的 Advisor：主 Agent 在写代码、改文件、下结论之前，把当前整段会话交给第二个模型审阅，拿回结构化建议再继续。

## 它做什么

- **零参数工具**：`advisor` 不需要传路径或问题，调用时自动转发当前会话分支的完整转写。
- **三段建议**：需求逐条核对（引用用户原话）、风险与验证方式、此前建议有没有落实。
- **看得见**：调用前先说一句「先请顾问审阅一下：…」，结果以 `🩵 顾问审阅 #N · 模型 · 耗时` 开头，卡片里留下调用次数和记录。
- **不接管主流程**：顾问只给建议，不执行工具；超时、缺权限或模型不可用时返回可读的降级文案，主模型继续用自己的判断。

## 自动调用规则

和 MiniMax Code 一样，靠系统提示注入规则，不做定时器或强制调度。顾问开启时，每轮对话会带上这段规则：

- 实质工作前调用：写文件、改代码、把某种理解当结论、在未验证的假设上继续构建。
- 找文件、读代码属于定位，可以先做再调用；写、改、宣布答案才算实质工作。
- 任务完成时调用；调用前先让交付物落地（写文件、保存结果）。
- 卡住时调用：错误反复、方案不收敛。
- 考虑换方案时调用。
- 下一步完全由刚读到的工具输出决定的短任务，可以跳过。

建议要认真对待；如果一手证据与顾问说法冲突，不要静默改口，先说明冲突，再调用一次。

## 安装

1. 从 [Releases](https://github.com/hayou2002/hana-advisor/releases) 下载 `hana-advisor-0.1.3.zip`。
2. 在 Hana 的扩展/应用安装入口选择本地包，确认安装。
3. 打开「卡片中心」里的「Hana 顾问」，选择第二个模型并开启 `advisor`。
4. 点一次「测试顾问模型」确认凭据和网络可用。

安装时会请求四条能力：

| 能力 | 用途 |
| --- | --- |
| `app/hooks.agent-before-start` | 在顾问开启时注入自动调用规则 |
| `app/models.infer` | 调用顾问模型 |
| `app/sessions.read` | 读取当前会话分支 |
| `app/tools.expose-to-model` | 把 `advisor` 注册给模型 |

安装后可在「设置 → 安全 → 应用能力」逐条复查。某个 Agent 看不到工具时，到它的工具启停里确认一次。

## 使用

- 正常对话即可，不需要每次手动说「请顾问看一下」；规则会在实质工作前提醒主模型调用。
- 想让它重点看某件事，就在调用前写清楚，例如：`先请顾问审阅一下：重点看卡片封面比例。`
- 卡片里的「测试顾问模型」只是连通性自检，不会审阅当前会话。

## 数据目录

`{HANA_HOME}/app-data/hana-advisor/`

- `config.json`：顾问模型、开关、转写上限、输出上限、超时、推理档位。
- `history.json`：最近 50 次调用记录（模型、耗时、token、建议全文）。

清空记录只清空 `history.json`，不影响配置。

## 开发

```powershell
git clone https://github.com/hayou2002/hana-advisor.git
cd hana-advisor
node --test test/*.test.js
node "C:\path\to\hana-toolkit\tools\pack-app.mjs" --app . --out .\outputs --force
```

安装包写入 `outputs/`，该目录不进版本库。更新安装走 Hana 的扩展安装流程，需要用户在确认页批准能力。

## 已知限制

- 会话超长时按模型上下文预算截断，中间用省略标记说明；顾问看不到被省略的消息。
- 自动调用是提示约束，不是宿主强制执行；主模型仍可能跳过。
- 顾问建议不保证正确，最终判断仍由主 Agent 和用户负责。

## License

[MIT](LICENSE)
