import {
  ASK_USER_NOTE,
  NO_ASK_USER_NOTE,
  TRANSCRIPT_CLOSING,
  TRANSCRIPT_OPENING,
} from "./prompt.js";

const WRAPPER_TAGS = [
  "transcript",
  "system_prompt",
  "user",
  "assistant",
  "tool_call",
  "tool_result",
  "prev_model_think",
];

const WRAPPER_CLOSING_TAG = new RegExp(
  `<\\/\\s*(${WRAPPER_TAGS.join("|")})\\b[^>]*>`,
  "giu",
);

const SYSTEM_REMINDER_BLOCK = /<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder>/giu;

export function escapeWrapperTags(value) {
  return String(value ?? "").replace(
    WRAPPER_CLOSING_TAG,
    (match) => `&lt;${match.slice(1, -1)}&gt;`,
  );
}

function escapeAttribute(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function stringifyArguments(value) {
  try {
    return JSON.stringify(value ?? {}) ?? "{}";
  } catch {
    return "[unserializable arguments]";
  }
}

export function branchEntries(entries, leafId) {
  const list = Array.isArray(entries) ? entries.filter((entry) => entry && entry.id) : [];
  if (!list.length) return [];
  const byId = new Map(list.map((entry) => [entry.id, entry]));
  const chain = [];
  const seen = new Set();
  let cursor = leafId || list[list.length - 1]?.id;
  while (cursor && byId.has(cursor) && !seen.has(cursor)) {
    seen.add(cursor);
    const entry = byId.get(cursor);
    chain.push(entry);
    cursor = entry.parentId;
  }
  if (!chain.length) return list;
  return chain.reverse();
}

function messageOf(entry) {
  if (!entry || (entry.type && entry.type !== "message")) return null;
  const message = entry.message && typeof entry.message === "object" ? entry.message : entry;
  if (!message || typeof message !== "object") return null;
  if (!["user", "assistant", "toolResult"].includes(message.role)) return null;
  return message;
}

export function messagesFromBranch(entries, leafId) {
  return branchEntries(entries, leafId)
    .map(messageOf)
    .filter(Boolean);
}

function textParts(content) {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? content : [];
}

function writeMessage(message, supportsImages) {
  const lines = [];
  if (message.role === "user") {
    lines.push("<user>");
    for (const part of textParts(message.content)) {
      if (part?.type === "text") lines.push(escapeWrapperTags(part.text));
      else if (part?.type === "image") {
        lines.push(supportsImages ? "[image attached]" : "[image omitted]");
      }
    }
    lines.push("</user>");
    return lines;
  }
  if (message.role === "assistant") {
    lines.push("<assistant>");
    for (const part of textParts(message.content)) {
      if (!part || typeof part !== "object") continue;
      if (part.type === "thinking") {
        const thinking = part.redacted === true ? "" : String(part.thinking ?? "").trim();
        if (thinking) {
          lines.push("<prev_model_think>");
          lines.push(escapeWrapperTags(thinking));
          lines.push("</prev_model_think>");
        } else {
          lines.push("<prev_model_think/>");
        }
      } else if (part.type === "text") {
        lines.push(escapeWrapperTags(part.text));
      } else if (part.type === "toolCall") {
        lines.push(
          `<tool_call name="${escapeAttribute(part.name)}">${escapeWrapperTags(
            stringifyArguments(part.arguments),
          )}</tool_call>`,
        );
      }
    }
    lines.push("</assistant>");
    return lines;
  }
  if (message.role === "toolResult") {
    lines.push(
      `<tool_result name="${escapeAttribute(message.toolName)}" error="${
        message.isError ? "true" : "false"
      }">`,
    );
    for (const part of textParts(message.content)) {
      if (part?.type === "text") lines.push(escapeWrapperTags(part.text));
      else if (part?.type === "image") {
        lines.push(supportsImages ? "[image attached]" : "[image omitted]");
      }
    }
    lines.push("</tool_result>");
    return lines;
  }
  return lines;
}

function renderMessage(message, supportsImages) {
  return `\n${writeMessage(message, supportsImages).join("\n")}`;
}

function isReminderOnlyUser(message) {
  if (message?.role !== "user") return false;
  const onlyReminders = (value) =>
    String(value ?? "").replace(SYSTEM_REMINDER_BLOCK, "").trim() === "";
  if (typeof message.content === "string") return onlyReminders(message.content);
  const parts = textParts(message.content);
  return parts.length > 0 && parts.every((part) => part.type === "text" && onlyReminders(part.text));
}

function taskHeadCount(messages) {
  let index = 0;
  while (isReminderOnlyUser(messages[index])) index += 1;
  if (messages[index]?.role === "user") return index + 1;
  return messages[0]?.role === "user" ? 1 : 0;
}

function omissionMarker(count) {
  return `[${count} earlier message${count === 1 ? "" : "s"} omitted to fit the advisor's context window]`;
}

function frameTranscript(systemPrompt, canAskUser) {
  const note =
    canAskUser === true ? ASK_USER_NOTE : canAskUser === false ? NO_ASK_USER_NOTE : "";
  return `${TRANSCRIPT_OPENING}\n${note ? `${note}\n` : ""}\n<transcript>\n<system_prompt>\n${escapeWrapperTags(
    systemPrompt,
  )}`;
}

const CLOSING_FRAME = `\n</system_prompt>\n</transcript>\n\n${TRANSCRIPT_CLOSING}`;

/**
 * Serialize the branch into one user message for the advisor model.
 * Keeps the system prompt, the first user task and the most recent messages,
 * inserting one omission marker when the middle has to go.
 */
export function serializeTranscript(input, options = {}) {
  const maxChars = Math.max(4000, Number(options.maxChars) || 90000);
  const supportsImages = options.supportsImages === true;
  const messages = Array.isArray(input?.messages) ? input.messages : [];
  const systemBudget = Math.max(4000, Math.floor(maxChars * 0.4));
  const rawSystemPrompt = String(input?.systemPrompt ?? "");
  const systemPrompt =
    rawSystemPrompt.length > systemBudget
      ? `${rawSystemPrompt.slice(0, systemBudget)}\n[system prompt truncated to fit the advisor's context window]`
      : rawSystemPrompt;
  const openFrame = frameTranscript(systemPrompt, input?.canAskUser);
  const rendered = messages.map((message) => renderMessage(message, supportsImages));
  const total = openFrame.length + CLOSING_FRAME.length +
    rendered.reduce((sum, text) => sum + text.length, 0);
  if (total <= maxChars) {
    return {
      text: `${openFrame}${rendered.join("")}${CLOSING_FRAME}`,
      omittedMessages: 0,
      totalMessages: messages.length,
      truncatedSystemPrompt: systemPrompt.length !== rawSystemPrompt.length,
    };
  }

  const last = rendered.length - 1;
  const keep = new Set();
  if (last >= 0) keep.add(last);
  const head = Math.min(taskHeadCount(messages), Math.max(0, last));
  let headCost = 0;
  for (let index = 0; index < head; index += 1) {
    headCost += rendered[index].length;
  }
  const fixed = openFrame.length + CLOSING_FRAME.length + omissionMarker(messages.length).length;
  let remaining = maxChars - fixed - (last >= 0 ? rendered[last].length : 0);
  if (headCost <= remaining) {
    for (let index = 0; index < head; index += 1) keep.add(index);
    remaining -= headCost;
  } else if (head > 0) {
    const taskIndex = head - 1;
    if (rendered[taskIndex].length <= remaining) {
      keep.add(taskIndex);
      remaining -= rendered[taskIndex].length;
    }
  }
  for (let index = last - 1; index >= 0; index -= 1) {
    if (keep.has(index)) continue;
    if (rendered[index].length > remaining) break;
    keep.add(index);
    remaining -= rendered[index].length;
  }

  const omitted = rendered.length - keep.size;
  const parts = [];
  let markerWritten = false;
  for (let index = 0; index < rendered.length; index += 1) {
    if (!keep.has(index)) {
      if (!markerWritten) {
        parts.push(`\n${omissionMarker(omitted)}`);
        markerWritten = true;
      }
      continue;
    }
    parts.push(rendered[index]);
  }
  const finalText = `${openFrame}${parts.join("")}${CLOSING_FRAME}`;
  return {
    text: finalText,
    omittedMessages: omitted,
    totalMessages: messages.length,
    truncatedSystemPrompt: systemPrompt.length !== rawSystemPrompt.length,
  };
}

export { ASK_USER_NOTE, NO_ASK_USER_NOTE };
