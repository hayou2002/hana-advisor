import fs from "node:fs";
import path from "node:path";

export const DEFAULT_CONFIG = Object.freeze({
  enabled: false,
  provider: "",
  model: "",
  maxTranscriptChars: 90000,
  maxOutputTokens: 3000,
  timeoutMs: 300000,
  reasoningEffort: "",
  updatedAt: "",
});

const LIMITS = Object.freeze({
  maxTranscriptChars: { min: 8000, max: 400000 },
  maxOutputTokens: { min: 256, max: 32000 },
  timeoutMs: { min: 15000, max: 590000 },
});

function clampInteger(value, fallback, limits) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(limits.max, Math.max(limits.min, Math.round(number)));
}

function cleanString(value, max = 128) {
  return String(value ?? "").trim().slice(0, max);
}

export function normalizeConfig(value, previous = DEFAULT_CONFIG) {
  const source = value && typeof value === "object" ? value : {};
  const merged = { ...previous, ...source };
  return {
    enabled: merged.enabled === true,
    provider: cleanString(merged.provider),
    model: cleanString(merged.model),
    maxTranscriptChars: clampInteger(
      merged.maxTranscriptChars,
      previous.maxTranscriptChars ?? DEFAULT_CONFIG.maxTranscriptChars,
      LIMITS.maxTranscriptChars,
    ),
    maxOutputTokens: clampInteger(
      merged.maxOutputTokens,
      previous.maxOutputTokens ?? DEFAULT_CONFIG.maxOutputTokens,
      LIMITS.maxOutputTokens,
    ),
    timeoutMs: clampInteger(
      merged.timeoutMs,
      previous.timeoutMs ?? DEFAULT_CONFIG.timeoutMs,
      LIMITS.timeoutMs,
    ),
    reasoningEffort: cleanString(merged.reasoningEffort, 32),
    updatedAt: cleanString(merged.updatedAt, 40),
  };
}

export function createConfigStore(dataDir) {
  const file = path.join(dataDir, "config.json");

  function read() {
    try {
      const raw = fs.readFileSync(file, "utf8");
      return normalizeConfig(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  function write(patch) {
    const current = read();
    const next = normalizeConfig(
      { ...patch, updatedAt: new Date().toISOString() },
      current,
    );
    fs.mkdirSync(dataDir, { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    fs.renameSync(temporary, file);
    return next;
  }

  return { file, read, write };
}

export function isAdvisorConfigured(config) {
  return Boolean(config?.enabled && config?.provider && config?.model);
}
