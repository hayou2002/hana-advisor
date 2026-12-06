import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineApp } from "./sdk/app-contract/server-client.js";
import { createConfigStore, isAdvisorConfigured, normalizeConfig } from "./lib/config.js";
import { createHistoryStore } from "./lib/history.js";
import { ADVISOR_TOOL_DESCRIPTION } from "./lib/prompt.js";
import { consultAdvisor, testAdvisorModel } from "./lib/advisor.js";
import { findModel, usableTextModels } from "./lib/models.js";

export const name = "hana-advisor";

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const HANA_HOME = path.resolve(APP_DIR, "..", "..");
const DATA_DIR = path.join(HANA_HOME, "app-data", "hana-advisor");
const MODEL_CACHE_MS = 30000;

function appVersion() {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(APP_DIR, "manifest.json"), "utf8"));
    return String(manifest.version || "0.1.0");
  } catch {
    return "0.1.0";
  }
}

function textResult(text, details, isError = false) {
  return {
    content: [{ type: "text", text }],
    details,
    ...(isError ? { isError: true } : {}),
  };
}

const OUTCOME_LABELS = {
  disabled: "未开启",
  unconfigured: "未选择模型",
  unavailable: "模型不可用",
  permission: "缺少权限",
  timed_out: "超时",
  cancelled: "已取消",
  provider_error: "模型请求失败",
  empty: "空回复",
  model_unavailable: "模型不可用",
  no_session: "找不到当前会话",
};

const ADVISOR_REMINDER = `<advisor>
本会话已启用 advisor 工具。调用它会把当前整段会话交给更强的审阅模型，返回建议。它没有参数；要问具体问题，就在调用前的回复里写出来，例如「先请顾问审阅一下：重点看卡片封面比例」。

在实质工作前调用：开始写文件、改代码、把某种理解当成结论、或在未验证的假设上继续构建之前。若任务需要先定位（找文件、读代码），可以先做，再调用；定位不算实质工作，写、改、宣布答案算。

也要在这些时候调用：
- 你认为任务完成时。调用前先让交付物落地：写文件、保存结果。
- 卡住时：错误反复、方案不收敛。
- 考虑换方案时。

下一步完全由刚读到的工具输出决定的短任务，可以不调用。

认真对待建议。若某一步实测失败，或一手证据与某条具体说法矛盾，就调整。若证据指向一边、顾问指向另一边，不要静默改口：在回复里说明冲突，并再调用一次顾问。
</advisor>`;

function advisorBanner(result, config, ordinal) {
  const seconds = (Math.max(0, Number(result.durationMs) || 0) / 1000).toFixed(1);
  if (result.outcome === "advice" || result.outcome === "truncated") {
    const name = result.modelName || result.model || config.model;
    const cut = result.outcome === "truncated" ? " · 输出被截断" : "";
    return `🩵 顾问审阅 #${ordinal} · ${name} · ${seconds}s${cut}`;
  }
  const label = OUTCOME_LABELS[result.outcome] || result.outcome;
  return `🩵 顾问未返回建议 · ${label} · ${seconds}s`;
}

export default defineApp(async (sdk) => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const configStore = createConfigStore(DATA_DIR);
  const history = createHistoryStore(DATA_DIR);

  let modelCache = [];
  let modelCacheAt = 0;
  let modelLoad = null;

  async function loadModels(force = false) {
    const now = Date.now();
    if (!force && modelCache.length && now - modelCacheAt < MODEL_CACHE_MS) return modelCache;
    if (modelLoad) return modelLoad;
    const load = sdk.models
      .list()
      .then((catalog) => {
        const list = Array.isArray(catalog?.models)
          ? catalog.models
          : Array.isArray(catalog)
            ? catalog
            : [];
        modelCache = usableTextModels(list);
        modelCacheAt = Date.now();
        return modelCache;
      })
      .finally(() => {
        if (modelLoad === load) modelLoad = null;
      });
    modelLoad = load;
    return load;
  }

  let toolRegistration = null;
  const toolState = { name: "advisor", registered: false, error: "" };
  const hookState = { name: "agent/before-start", registered: false, error: "" };

  async function registerAdvisorTool() {
    return sdk.tools.register({
      name: "advisor",
      description: ADVISOR_TOOL_DESCRIPTION,
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      sessionPermission: { readOnly: true },
      execute: async (args) => {
        const context = args?.context && typeof args.context === "object" ? args.context : {};
        const config = configStore.read();
        const models = await loadModels().catch(() => modelCache);
        const result = await consultAdvisor({
          sdk,
          config,
          models,
          sessionPath: context.sessionPath ?? null,
          callToken: context.callToken,
        });
        const ordinal = history.readAll().length + 1;
        const adviceId = crypto.randomUUID().slice(0, 12);
        try {
          history.append({
            id: adviceId,
            at: new Date().toISOString(),
            outcome: result.outcome,
            provider: result.provider ?? config.provider,
            model: result.model ?? config.model,
            sessionTitle: result.sessionTitle ?? "",
            durationMs: result.durationMs,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            omittedMessages: result.omittedMessages,
            transcriptChars: result.transcriptChars,
            advice: result.outcome === "advice" || result.outcome === "truncated" ? result.text : "",
          });
        } catch (error) {
          await sdk.logger
            .warn(`advisor history write failed: ${String(error?.message || error)}`)
            .catch(() => {});
        }
        const banner = advisorBanner(result, config, ordinal);
        return textResult(
          `${banner}\n\n${result.text}`,
          {
            outcome: result.outcome,
            providerId: result.provider ?? config.provider,
            modelId: result.model ?? config.model,
            modelName: result.modelName ?? "",
            durationMs: result.durationMs,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            omittedMessages: result.omittedMessages,
            transcriptChars: result.transcriptChars,
            adviceId,
          },
          result.failed,
        );
      },
    });
  }

  async function syncToolRegistration() {
    const config = configStore.read();
    const want = isAdvisorConfigured(config);
    if (want && !toolRegistration) {
      try {
        toolRegistration = await registerAdvisorTool();
        toolState.registered = true;
        toolState.error = "";
        await sdk.logger.info("advisor tool registered").catch(() => {});
      } catch (error) {
        toolRegistration = null;
        toolState.registered = false;
        toolState.error = String(error?.message || error);
        await sdk.logger.warn(`advisor tool registration failed: ${toolState.error}`).catch(() => {});
      }
      return;
    }
    if (!want && toolRegistration) {
      try {
        await toolRegistration.disposeAsync();
      } catch {
        // Disposing a stale registration is best effort; the next load re-registers.
      }
      toolRegistration = null;
      toolState.registered = false;
      toolState.error = "";
    }
  }

  await syncToolRegistration();

  try {
    await sdk.hooks.onDecision("agent/before-start", async (data = {}) => {
      const config = configStore.read();
      if (!isAdvisorConfigured(config) || !toolState.registered) return undefined;
      const base = typeof data.systemPrompt === "string" ? data.systemPrompt : "";
      if (base.includes("<advisor>")) return undefined;
      return { systemPrompt: `${base}\n\n${ADVISOR_REMINDER}` };
    });
    hookState.registered = true;
    hookState.error = "";
  } catch (error) {
    hookState.registered = false;
    hookState.error = String(error?.message || error);
    await sdk.logger
      .warn(`advisor reminder hook registration failed: ${hookState.error}`)
      .catch(() => {});
  }

  await sdk.routes.register((app) => {
    app.get("/state", async (c) => {
      try {
        const config = configStore.read();
        let models = modelCache;
        let modelError = "";
        try {
          models = await loadModels(c.req.query("refresh") === "1");
        } catch (error) {
          modelError = String(error?.message || error);
        }
        let capabilities = [];
        try {
          const result = await sdk.capabilities.get({});
          capabilities = Array.isArray(result?.capabilities) ? result.capabilities : [];
        } catch (error) {
          capabilities = [
            { capability: "app/models.infer", status: "not_asked" },
            { capability: "app/sessions.read", status: "not_asked" },
            { capability: "app/tools.expose-to-model", status: "not_asked" },
          ];
          modelError = modelError || String(error?.message || error);
        }
        const selected = findModel(models, config.provider, config.model);
        const records = history.summary(20);
        return c.json({
          ok: true,
          version: appVersion(),
          config,
          selectedModel: selected,
          models,
          modelError,
          capabilities,
          tool: { ...toolState },
          hook: { ...hookState },
          history: records.map((record) => ({
            id: record.id,
            at: record.at,
            outcome: record.outcome,
            provider: record.provider,
            model: record.model,
            sessionTitle: record.sessionTitle,
            durationMs: record.durationMs,
            inputTokens: record.inputTokens,
            outputTokens: record.outputTokens,
            preview: record.advice.slice(0, 220),
          })),
          stats: {
            total: records.length,
            lastAt: records[0]?.at ?? "",
            lastOutcome: records[0]?.outcome ?? "",
          },
        });
      } catch (error) {
        return c.json({ ok: false, error: String(error?.message || error) }, 500);
      }
    });

    app.get("/history", async (c) => {
      const record = history.find(c.req.query("id"));
      if (!record) return c.json({ ok: false, error: "这条记录不存在。" }, 404);
      return c.json({ ok: true, record });
    });

    app.post("/config", async (c) => {
      let body = {};
      try {
        body = await c.req.json();
      } catch {
        return c.json({ ok: false, error: "请求不是有效 JSON。" }, 400);
      }
      const current = configStore.read();
      const patch = {};
      for (const key of [
        "enabled",
        "provider",
        "model",
        "maxTranscriptChars",
        "maxOutputTokens",
        "timeoutMs",
        "reasoningEffort",
      ]) {
        if (body?.[key] !== undefined) patch[key] = body[key];
      }
      const next = normalizeConfig({ ...current, ...patch }, current);
      if (next.enabled && (!next.provider || !next.model)) {
        return c.json({ ok: false, error: "开启前请先选择顾问模型。" }, 400);
      }
      if (next.provider && next.model) {
        const models = await loadModels().catch(() => modelCache);
        const selected = findModel(models, next.provider, next.model);
        if (!selected) {
          return c.json({ ok: false, error: "模型目录里没有这个模型，请刷新后重选。" }, 400);
        }
        if (
          next.reasoningEffort &&
          selected.effortOptions.length &&
          !selected.effortOptions.includes(next.reasoningEffort)
        ) {
          next.reasoningEffort = "";
        }
      }
      const saved = configStore.write(next);
      await syncToolRegistration();
      return c.json({ ok: true, config: saved, tool: { ...toolState } });
    });

    app.post("/test", async (c) => {
      const config = configStore.read();
      const models = await loadModels(true).catch(() => modelCache);
      const result = await testAdvisorModel({ sdk, config, models });
      return c.json({ ok: result.ok, result });
    });

    app.post("/clear-history", async (c) => {
      history.clear();
      return c.json({ ok: true });
    });

    app.post("/rescan", async (c) => {
      const models = await loadModels(true);
      return c.json({ ok: true, models });
    });
  });

  await sdk.logger.info(`hana-advisor ${appVersion()} loaded`);
});
