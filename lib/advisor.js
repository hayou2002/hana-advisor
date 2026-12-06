import crypto from "node:crypto";
import {
  ADVISOR_SYSTEM_PROMPT,
  TEXTS,
  TRUNCATED_NOTE,
  providerFailureText,
} from "./prompt.js";
import { messagesFromBranch, serializeTranscript } from "./transcript.js";
import { findModel, supportsEffort, usableTextModels } from "./models.js";

const DEFAULT_TIMEOUT_MS = 300000;
const MAX_REASON_LENGTH = 200;

function shortReason(error) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const firstLine = message.split(/\r?\n/u).find((line) => line.trim())?.trim();
  if (!firstLine) return "the request failed";
  return firstLine.length > MAX_REASON_LENGTH
    ? `${firstLine.slice(0, MAX_REASON_LENGTH - 1)}…`
    : firstLine;
}

function isPermissionError(error) {
  return error?.kind === "permission" ||
    /permission|capability|denied|not granted|app\/sessions\.read/i.test(
      `${error?.code ?? ""} ${error?.message ?? ""}`,
    );
}

function count(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function assistantText(assistant) {
  const parts = Array.isArray(assistant?.content) ? assistant.content : [];
  return parts
    .filter((part) => part?.type === "text")
    .map((part) => part.text || "")
    .join("");
}

function transcriptBudget(model, config) {
  const configured = Math.max(8000, Number(config.maxTranscriptChars) || 90000);
  const contextWindow = Number(model?.contextWindow) || 0;
  const maxOutput = Math.max(512, Number(config.maxOutputTokens) || 3000);
  if (!contextWindow) return configured;
  const reserve = maxOutput + 4000;
  if (contextWindow <= reserve) return Math.min(configured, 20000);
  const estimated = Math.floor((contextWindow - reserve) * 2.2);
  return Math.max(20000, Math.min(configured, estimated));
}

async function readSession(sdk, sessionPath) {
  const context = await sdk.sessions.context({ sessionPath, scope: "all" });
  const [tree, meta, tools] = await Promise.all([
    sdk.sessions.entries({ sessionPath, scope: "all" }),
    sdk.sessions.get({ sessionPath, scope: "all" }).catch(() => null),
    sdk.sessions.tools({ sessionPath, scope: "all" }).catch(() => null),
  ]);
  const toolNames = Array.isArray(tools?.toolNames) ? tools.toolNames : [];
  return {
    systemPrompt: String(context?.systemPrompt ?? ""),
    isStreaming: context?.isStreaming === true,
    entries: Array.isArray(tree?.entries) ? tree.entries : [],
    leafId: tree?.leafId ?? null,
    title: String(meta?.session?.title ?? "").trim(),
    canAskUser: toolNames.includes("ask_user"),
  };
}

function settlement(outcome, text, extra = {}) {
  return {
    outcome,
    text,
    failed: !["advice", "truncated"].includes(outcome),
    durationMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    omittedMessages: 0,
    transcriptChars: 0,
    ...extra,
  };
}

/**
 * One advisor consultation. Never throws: every path becomes a settlement the
 * main model can read and act on.
 */
export async function consultAdvisor({
  sdk,
  config,
  models,
  sessionPath,
  callToken,
  now = Date.now,
}) {
  const startedAt = now();
  const finish = (value) => ({ ...value, durationMs: Math.max(0, now() - startedAt) });

  if (!config?.enabled || !config?.provider || !config?.model) {
    return finish(
      settlement(config?.enabled ? "unconfigured" : "disabled", config?.enabled ? TEXTS.unconfigured : TEXTS.disabled),
    );
  }
  if (!sessionPath) {
    return finish(
      settlement(
        "no_session",
        "The advisor could not locate the current conversation. Continue with your own judgement.",
      ),
    );
  }

  let session;
  try {
    session = await readSession(sdk, sessionPath);
  } catch (error) {
    return finish(
      settlement(
        isPermissionError(error) ? "permission" : "provider_error",
        isPermissionError(error)
          ? TEXTS.permission
          : providerFailureText(`could not read the conversation: ${shortReason(error)}`),
      ),
    );
  }

  const modelList = Array.isArray(models) ? models : usableTextModels(models);
  const model = findModel(modelList, config.provider, config.model);
  if (!model) {
    return finish(settlement("model_unavailable", TEXTS.unavailable));
  }

  const messages = messagesFromBranch(session.entries, session.leafId);
  const transcript = serializeTranscript(
    { systemPrompt: session.systemPrompt, messages, canAskUser: session.canAskUser },
    {
      maxChars: transcriptBudget(model, config),
      supportsImages: model.input.includes("image"),
    },
  );

  const requestId = crypto.randomUUID();
  const timeoutMs = Math.max(15000, Math.min(Number(config.timeoutMs) || DEFAULT_TIMEOUT_MS, 590000));
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let streamed = "";
  let final = null;
  let usage = null;
  let stopReason = "";
  try {
    const request = {
      requestId,
      provider: model.provider,
      model: model.id,
      systemPrompt: ADVISOR_SYSTEM_PROMPT,
      messages: [{ role: "user", content: transcript.text }],
      maxTokens: Math.max(256, Number(config.maxOutputTokens) || 3000),
      temperature: 0.2,
      callToken,
    };
    if (supportsEffort(model, config.reasoningEffort)) {
      request.reasoningEffort = config.reasoningEffort;
    }
    for await (const event of sdk.models.streamEvents(request, { signal: controller.signal })) {
      if (event.type === "text-delta") streamed += event.delta || "";
      else if (event.type === "done") {
        final = event.assistant ?? null;
        usage = event.usage ?? null;
        stopReason = event.stopReason || "";
      } else if (event.type === "error") {
        throw Object.assign(new Error(event.message || event.code || "model error"), {
          code: event.code,
        });
      }
    }
  } catch (error) {
    clearTimeout(timer);
    if (timedOut) return finish(settlement("timed_out", TEXTS.timedOut, {
      transcriptChars: transcript.text.length,
      omittedMessages: transcript.omittedMessages,
    }));
    const code = String(error?.code ?? "");
    const kind = error?.kind;
    if (code === "APP_MODEL_NOT_FOUND" || /model.*not found|not available/i.test(shortReason(error))) {
      return finish(settlement("model_unavailable", TEXTS.unavailable, {
        transcriptChars: transcript.text.length,
        omittedMessages: transcript.omittedMessages,
      }));
    }
    return finish(settlement(
      kind === "aborted" ? "cancelled" : "provider_error",
      kind === "aborted" ? TEXTS.cancelled : providerFailureText(shortReason(error)),
      {
        transcriptChars: transcript.text.length,
        omittedMessages: transcript.omittedMessages,
      },
    ));
  } finally {
    clearTimeout(timer);
  }

  const text = (assistantText(final) || streamed).trim();
  const facts = {
    provider: model.provider,
    model: model.id,
    modelName: model.name,
    inputTokens: usage
      ? count(usage.input) + count(usage.cacheRead) + count(usage.cacheWrite)
      : 0,
    outputTokens: usage ? count(usage.output) : 0,
    transcriptChars: transcript.text.length,
    omittedMessages: transcript.omittedMessages,
    sessionTitle: session.title,
  };
  if (!text) {
    return finish(settlement("provider_error", TEXTS.empty, facts));
  }
  if (stopReason === "length") {
    return finish(settlement("truncated", `${text}${TRUNCATED_NOTE}`, facts));
  }
  return finish(settlement("advice", text, facts));
}

/**
 * Small app-owned inference check used by the card. It does not forward a
 * conversation and does not record advice history.
 */
export async function testAdvisorModel({ sdk, config, models, now = Date.now }) {
  const startedAt = now();
  if (!config?.provider || !config?.model) {
    return { ok: false, error: "还没有选择顾问模型。" };
  }
  const model = findModel(models, config.provider, config.model);
  if (!model) {
    return { ok: false, error: "当前模型目录里找不到这个模型，请刷新后重选。" };
  }
  const requestId = crypto.randomUUID();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  let streamed = "";
  let usage = null;
  try {
    const request = {
      requestId,
      provider: model.provider,
      model: model.id,
      systemPrompt: "You are a connectivity check. Reply with exactly: ok",
      messages: [{ role: "user", content: "Reply with exactly: ok" }],
      maxTokens: 32,
      temperature: 0,
    };
    if (supportsEffort(model, config.reasoningEffort)) {
      request.reasoningEffort = config.reasoningEffort;
    }
    for await (const event of sdk.models.streamEvents(request, { signal: controller.signal })) {
      if (event.type === "text-delta") streamed += event.delta || "";
      else if (event.type === "done") usage = event.usage ?? null;
      else if (event.type === "error") throw new Error(event.message || event.code || "model error");
    }
    const text = streamed.trim();
    if (!text) throw new Error("模型没有返回内容");
    return {
      ok: true,
      text: text.slice(0, 120),
      durationMs: Math.max(0, now() - startedAt),
      inputTokens: usage ? count(usage.input) + count(usage.cacheRead) + count(usage.cacheWrite) : 0,
      outputTokens: usage ? count(usage.output) : 0,
    };
  } catch (error) {
    return {
      ok: false,
      error: controller.signal.aborted ? "请求超时（45 秒）。" : shortReason(error),
      durationMs: Math.max(0, now() - startedAt),
    };
  } finally {
    clearTimeout(timer);
  }
}
