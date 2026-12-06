import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_CONFIG,
  createConfigStore,
  isAdvisorConfigured,
  normalizeConfig,
} from "../lib/config.js";

test("normalizeConfig keeps defaults and clamps numbers", () => {
  const next = normalizeConfig({
    enabled: true,
    provider: "  magpie ",
    model: " deepseek ",
    maxTranscriptChars: 10,
    maxOutputTokens: 999999,
    timeoutMs: 1,
  });
  assert.equal(next.enabled, true);
  assert.equal(next.provider, "magpie");
  assert.equal(next.model, "deepseek");
  assert.equal(next.maxTranscriptChars, 8000);
  assert.equal(next.maxOutputTokens, 32000);
  assert.equal(next.timeoutMs, 15000);
  assert.equal(isAdvisorConfigured(next), true);
});

test("config store persists and merges patches", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hana-advisor-config-"));
  try {
    const store = createConfigStore(dir);
    assert.deepEqual(store.read(), DEFAULT_CONFIG);
    const saved = store.write({ provider: "magpie", model: "m1" });
    assert.equal(saved.provider, "magpie");
    assert.equal(store.read().model, "m1");
    const toggled = store.write({ enabled: true });
    assert.equal(toggled.enabled, true);
    assert.equal(toggled.provider, "magpie");
    assert.ok(toggled.updatedAt);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("isAdvisorConfigured requires all three fields", () => {
  assert.equal(isAdvisorConfigured({ enabled: true, provider: "p", model: "m" }), true);
  assert.equal(isAdvisorConfigured({ enabled: false, provider: "p", model: "m" }), false);
  assert.equal(isAdvisorConfigured({ enabled: true, provider: "p", model: "" }), false);
});
