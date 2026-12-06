import fs from "node:fs";
import path from "node:path";

const MAX_RECORDS = 50;
const MAX_ADVICE_CHARS = 4000;

function text(value, max) {
  return String(value ?? "").slice(0, max);
}

function normalizeRecord(value) {
  const source = value && typeof value === "object" ? value : {};
  return {
    id: text(source.id, 64),
    at: text(source.at, 40),
    outcome: text(source.outcome, 40) || "unknown",
    provider: text(source.provider, 128),
    model: text(source.model, 128),
    sessionTitle: text(source.sessionTitle, 160),
    durationMs: Math.max(0, Number(source.durationMs) || 0),
    inputTokens: Math.max(0, Number(source.inputTokens) || 0),
    outputTokens: Math.max(0, Number(source.outputTokens) || 0),
    omittedMessages: Math.max(0, Number(source.omittedMessages) || 0),
    transcriptChars: Math.max(0, Number(source.transcriptChars) || 0),
    advice: text(source.advice, MAX_ADVICE_CHARS),
  };
}

export function createHistoryStore(dataDir) {
  const file = path.join(dataDir, "history.json");
  let cache = null;

  function readAll() {
    if (cache) return cache;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      const list = Array.isArray(parsed) ? parsed : parsed?.records;
      cache = Array.isArray(list) ? list.map(normalizeRecord).filter((item) => item.id) : [];
    } catch {
      cache = [];
    }
    return cache;
  }

  function writeAll(records) {
    cache = records.slice(0, MAX_RECORDS);
    fs.mkdirSync(dataDir, { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify({ records: cache }, null, 2)}\n`, "utf8");
    fs.renameSync(temporary, file);
    return cache;
  }

  function append(record) {
    const next = normalizeRecord(record);
    if (!next.id) return readAll();
    return writeAll([next, ...readAll()]);
  }

  function clear() {
    return writeAll([]);
  }

  function find(id) {
    return readAll().find((item) => item.id === String(id || "")) || null;
  }

  function summary(limit = 20) {
    return readAll().slice(0, Math.max(1, Math.min(Number(limit) || 20, MAX_RECORDS)));
  }

  return { file, readAll, append, clear, find, summary };
}
