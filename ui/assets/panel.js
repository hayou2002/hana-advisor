import { hana } from "./sdk.js";
import { createArmedAction, createCardKit } from "./hana-card.js";

const kit = createCardKit({
  route: "/api/apps/hana-advisor/routes",
  hana,
  errorText: "无法连接到 Hana 顾问服务",
});

const $ = (id) => document.getElementById(id);

const CAPABILITIES = [
  {
    capability: "app/models.infer",
    title: "模型推理",
    note: "读取模型目录并调用第二个模型",
  },
  {
    capability: "app/sessions.read",
    title: "读取会话",
    note: "读取当前会话的消息、工具调用与结果",
  },
  {
    capability: "app/tools.expose-to-model",
    title: "工具可见",
    note: "让主 Agent 在工具列表里看到 advisor",
  },
];

const OUTCOME = {
  advice: { label: "已返回建议", tone: "ok" },
  truncated: { label: "建议被截断", tone: "warn" },
  disabled: { label: "未开启", tone: "bad" },
  unconfigured: { label: "未配置", tone: "bad" },
  model_unavailable: { label: "模型不可用", tone: "bad" },
  timed_out: { label: "超时", tone: "bad" },
  provider_error: { label: "调用失败", tone: "bad" },
  permission: { label: "权限不足", tone: "bad" },
  no_session: { label: "找不到会话", tone: "bad" },
  cancelled: { label: "已取消", tone: "warn" },
};

const STATUS = {
  always: { label: "已开启", tone: "ok" },
  session: { label: "仅本次会话", tone: "warn" },
  not_asked: { label: "未开启", tone: "bad" },
  denied: { label: "已拒绝", tone: "bad" },
};

const view = {
  data: null,
  models: [],
  loading: false,
  expanded: "",
};

function outcomeOf(value) {
  return OUTCOME[value] || { label: value || "未知", tone: "warn" };
}

function formatDuration(ms) {
  const value = Number(ms) || 0;
  if (value < 1000) return `${value}ms`;
  return `${(value / 1000).toFixed(1)}s`;
}

function badge(text, tone = "") {
  const node = document.createElement("span");
  node.className = `badge${tone ? ` ${tone}` : ""}`;
  node.textContent = text;
  return node;
}

function capabilityStatus(name) {
  const row = (view.data?.capabilities || []).find((item) => item.capability === name);
  return STATUS[row?.status] || { label: "未知", tone: "warn" };
}

function renderModels() {
  const select = $("modelSelect");
  const current = view.data?.config;
  select.replaceChildren();
  if (!view.models.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = view.data?.modelError ? "模型目录读取失败" : "没有可用模型";
    select.append(option);
    select.disabled = true;
    $("modelHint").textContent =
      view.data?.modelError || "请先在 Hana 的模型设置里配置至少一个文本模型。";
    return;
  }
  select.disabled = false;
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "选择一个顾问模型";
  select.append(placeholder);
  let selection = "";
  view.models.forEach((model, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `${model.name} · ${model.provider}`;
    if (current?.provider === model.provider && current?.model === model.id) {
      selection = String(index);
    }
    select.append(option);
  });
  select.value = selection;
  const selected = view.data?.selectedModel;
  $("modelHint").textContent = selected
    ? `上下文 ${selected.contextWindow ? `${Math.round(selected.contextWindow / 1000)}k` : "未知"} · ${
        selected.input.includes("image") ? "支持图片输入" : "纯文本"
      }`
    : "选择一个模型后会自动开启 advisor。不会自动回退到主模型。";
}

function renderCapabilities() {
  const list = $("capabilityList");
  list.replaceChildren();
  for (const item of CAPABILITIES) {
    const row = document.createElement("div");
    row.className = "capability-row";
    const copy = document.createElement("div");
    copy.className = "capability-copy";
    const title = document.createElement("strong");
    title.textContent = item.title;
    const note = document.createElement("span");
    note.textContent = item.note;
    copy.append(title, note);
    const status = capabilityStatus(item.capability);
    row.append(copy, badge(status.label, status.tone));
    list.append(row);
  }
  const local = document.createElement("div");
  local.className = "capability-row";
  const copy = document.createElement("div");
  copy.className = "capability-copy";
  const title = document.createElement("strong");
  title.textContent = "顾问工具";
  const note = document.createElement("span");
  note.textContent = view.data?.tool.error || "advisor 是否已注册到当前 App 进程";
  copy.append(title, note);
  local.append(
    copy,
    badge(
      view.data?.tool.registered ? "已注册" : "未注册",
      view.data?.tool.registered ? "ok" : "bad",
    ),
  );
  list.append(local);
}

function renderHistory() {
  const records = view.data?.history || [];
  const list = $("historyList");
  list.replaceChildren();
  $("historyCount").textContent = `${view.data?.stats?.total || 0} 条`;
  if (!records.length) {
    const empty = document.createElement("p");
    empty.className = "history-empty";
    empty.textContent =
      "还没有顾问记录。在对话里说「先请顾问看一下」，模型调用 advisor 后，聊天里会出现「🩵 顾问审阅」，这里会留下模型、耗时和 token。";
    list.append(empty);
    return;
  }
  for (const record of records) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "history-item";
    item.dataset.id = record.id;
    item.setAttribute("aria-expanded", view.expanded === record.id ? "true" : "false");

    const when = document.createElement("span");
    when.className = "history-when";
    when.textContent = kit.displayDate(record.at);
    const meta = document.createElement("span");
    meta.className = "history-meta";
    const outcome = outcomeOf(record.outcome);
    meta.append(badge(outcome.label, outcome.tone));
    const time = document.createElement("span");
    time.textContent = formatDuration(record.durationMs);
    meta.append(time);
    const model = document.createElement("span");
    model.className = "history-model";
    model.textContent = `${record.model || "?"} · ${record.provider || "?"}`;
    const preview = document.createElement("span");
    preview.className = "history-preview";
    preview.textContent =
      record.preview || (record.outcome === "advice" ? "(无摘要)" : "本次没有返回建议文本。");
    item.append(when, meta, model, preview);
    item.addEventListener("click", () => showHistory(record.id));
    list.append(item);
  }
}

async function showHistory(id) {
  const detail = $("historyDetail");
  if (view.expanded === id) {
    view.expanded = "";
    detail.hidden = true;
    renderHistory();
    return;
  }
  view.expanded = id;
  renderHistory();
  try {
    const data = await kit.get(`/history?id=${encodeURIComponent(id)}`);
    const record = data.record;
    $("historyDetailTitle").textContent = `${outcomeOf(record.outcome).label} · ${kit.displayDate(
      record.at,
    )}`;
    $("historyDetailBody").textContent = record.advice || "本次没有返回建议文本。";
    detail.hidden = false;
    detail.scrollIntoView({ block: "nearest" });
  } catch (error) {
    kit.notify(String(error?.message || error), "bad");
  }
}

function render() {
  const data = view.data;
  if (!data) return;
  view.models = Array.isArray(data.models) ? data.models : [];
  renderModels();
  renderCapabilities();
  renderHistory();

  const config = data.config;
  const enabled = config.enabled === true;
  const selected = data.selectedModel;
  $("enabledSwitch").checked = enabled;
  $("enabledSwitch").disabled = !selected;
  $("maxCharsInput").value = String(config.maxTranscriptChars);
  $("maxTokensInput").value = String(config.maxOutputTokens);
  $("timeoutInput").value = String(Math.round((Number(config.timeoutMs) || 300000) / 1000));

  const effort = $("effortSelect");
  effort.replaceChildren();
  const follow = document.createElement("option");
  follow.value = "";
  follow.textContent = "跟随默认";
  effort.append(follow);
  for (const option of selected?.effortOptions || []) {
    const node = document.createElement("option");
    node.value = option;
    node.textContent = option;
    effort.append(node);
  }
  effort.value = config.reasoningEffort || "";
  effort.disabled = !selected;

  let summary = "还没有选择顾问模型";
  let tone = "idle";
  let mode = "未配置";
  let modeTone = "warn";
  if (selected) {
    mode = enabled ? "已开启" : "已选择";
    modeTone = enabled ? "ok" : "blue";
    summary = enabled
      ? data.tool.registered
        ? `已就绪 · ${selected.name}`
        : "已开启，但工具还未注册成功"
      : `已选择 ${selected.name}，尚未开启`;
    tone = enabled ? (data.tool.registered ? "ok" : "bad") : "idle";
  }
  if (data.tool.error) {
    tone = "bad";
    summary = "advisor 工具注册失败";
  }
  if (!data.tool.error && data.stats?.total) {
    const when = data.stats.lastAt ? kit.displayDate(data.stats.lastAt) : "";
    summary += ` · 已调用 ${data.stats.total} 次${when ? `，上次 ${when}` : ""}`;
  }
  $("summary").textContent = summary;
  $("statusDot").dataset.tone = tone;
  const modeBadge = $("modeBadge");
  modeBadge.textContent = mode;
  modeBadge.className = `badge ${modeTone}`;
  $("enableNote").textContent = data.tool.registered
    ? "advisor 已注册，下一轮对话可用。"
    : "开启后会注册 advisor；已有对话建议新开一轮。";
  $("versionText").textContent = `Hana 顾问 v${data.version || ""}`;
  $("testBtn").disabled = !selected;
}

async function load(refresh = false) {
  if (view.loading) return;
  view.loading = true;
  $("statusDot").dataset.tone = "busy";
  try {
    view.data = await kit.get(`/state${refresh ? "?refresh=1" : ""}`);
    render();
  } catch (error) {
    kit.notify(String(error?.message || error), "bad");
    $("statusDot").dataset.tone = "bad";
  } finally {
    view.loading = false;
  }
}

async function saveConfig(patch, message = "已保存") {
  try {
    await kit.post("/config", patch);
    await load();
    if (message) kit.notify(message);
  } catch (error) {
    kit.notify(String(error?.message || error), "bad");
  }
}

$("refreshBtn").addEventListener("click", async () => {
  const button = $("refreshBtn");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  await load(true);
  button.disabled = false;
  button.removeAttribute("aria-busy");
});

$("rescanBtn").addEventListener("click", async () => {
  const button = $("rescanBtn");
  button.disabled = true;
  try {
    const data = await kit.post("/rescan", {});
    view.models = data.models || [];
    view.data.models = view.models;
    renderModels();
    kit.notify(`模型目录已刷新：${view.models.length} 个可用文本模型`);
  } catch (error) {
    kit.notify(String(error?.message || error), "bad");
  } finally {
    button.disabled = false;
  }
});

$("modelSelect").addEventListener("change", async (event) => {
  const index = Number(event.target.value);
  const model = view.models[index];
  if (!model) return;
  await saveConfig(
    { provider: model.provider, model: model.id, enabled: true },
    `已选择 ${model.name}，顾问已开启`,
  );
});

$("enabledSwitch").addEventListener("change", async (event) => {
  const wanted = event.target.checked;
  if (wanted && !view.data?.selectedModel) {
    event.target.checked = false;
    kit.notify("请先选择顾问模型", "bad");
    return;
  }
  await saveConfig({ enabled: wanted }, wanted ? "顾问已开启" : "顾问已关闭");
});

$("testBtn").addEventListener("click", async () => {
  const button = $("testBtn");
  const result = $("testResult");
  kit.setBusy(button, true, "测试中…");
  result.className = "field-note";
  result.textContent = "正在发一条最小请求…";
  const badgeNode = $("testBadge");
  badgeNode.textContent = "测试中";
  badgeNode.className = "badge";
  try {
    const data = await kit.post("/test", {});
    if (data.ok) {
      result.className = "field-note ok";
      result.textContent = `通过 · ${formatDuration(data.result.durationMs)} · 输入 ${
        data.result.inputTokens || 0
      } / 输出 ${data.result.outputTokens || 0} token · “${data.result.text}”`;
      badgeNode.textContent = "通过";
      badgeNode.className = "badge ok";
    } else {
      result.className = "field-note bad";
      result.textContent = `失败 · ${data.result?.error || "未知错误"}`;
      badgeNode.textContent = "失败";
      badgeNode.className = "badge bad";
    }
  } catch (error) {
    result.className = "field-note bad";
    result.textContent = String(error?.message || error);
    badgeNode.textContent = "失败";
    badgeNode.className = "badge bad";
  } finally {
    kit.setBusy(button, false);
  }
});

$("saveAdvancedBtn").addEventListener("click", async () => {
  const button = $("saveAdvancedBtn");
  kit.setBusy(button, true, "保存中…");
  try {
    await kit.post("/config", {
      maxTranscriptChars: Number($("maxCharsInput").value),
      maxOutputTokens: Number($("maxTokensInput").value),
      timeoutMs: Number($("timeoutInput").value) * 1000,
      reasoningEffort: $("effortSelect").value,
    });
    await load();
    kit.notify("参数已保存");
  } catch (error) {
    kit.notify(String(error?.message || error), "bad");
  } finally {
    kit.setBusy(button, false);
  }
});

$("historyDetailClose").addEventListener("click", () => {
  view.expanded = "";
  $("historyDetail").hidden = true;
  renderHistory();
});

createArmedAction($("clearBtn"), {
  idleLabel: "清空",
  armedLabel: "确认清空",
  onConfirm: async () => {
    try {
      await kit.post("/clear-history", {});
      view.expanded = "";
      $("historyDetail").hidden = true;
      await load();
      kit.notify("顾问记录已清空");
    } catch (error) {
      kit.notify(String(error?.message || error), "bad");
    }
  },
});

await load();
