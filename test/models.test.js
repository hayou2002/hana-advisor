import assert from "node:assert/strict";
import test from "node:test";
import { findModel, normalizeModel, pickDefaultModel, supportsEffort, usableTextModels } from "../lib/models.js";

test("normalizeModel accepts common catalog shapes", () => {
  assert.deepEqual(
    normalizeModel({
      providerId: "magpie",
      modelId: "deepseek-v4.1-flash",
      label: "DeepSeek",
      contextWindow: 128000,
      input: ["text", "image"],
    }),
    {
      provider: "magpie",
      id: "deepseek-v4.1-flash",
      name: "DeepSeek",
      contextWindow: 128000,
      maxOutputTokens: 0,
      input: ["text", "image"],
      effortOptions: [],
      isCurrent: false,
    },
  );
});

test("usableTextModels drops non-text models and sorts", () => {
  const models = usableTextModels([
    { provider: "b", id: "embed-3", input: ["text"] },
    { provider: "b", id: "chat-b", input: ["text"] },
    { provider: "a", id: "chat-a", input: ["text"] },
    { provider: "c", id: "image-gen", input: [] },
  ]);
  assert.deepEqual(
    models.map((model) => `${model.provider}/${model.id}`),
    ["a/chat-a", "b/chat-b"],
  );
});

test("findModel and pickDefaultModel use exact provider and id", () => {
  const models = [
    { provider: "p", id: "m1", name: "M1", input: ["text"], isCurrent: true },
    { provider: "p", id: "m2", name: "M2", input: ["text"] },
  ];
  assert.equal(findModel(models, "p", "m2")?.name, "M2");
  assert.equal(findModel(models, "p", "m1")?.name, "M1");
  assert.equal(findModel(models, "p", "m3"), null);
  assert.equal(pickDefaultModel(models)?.name, "M1");
});

test("supportsEffort allows unknown catalogs and checks known options", () => {
  assert.equal(supportsEffort({ effortOptions: [] }, "high"), true);
  assert.equal(supportsEffort({ effortOptions: ["low", "high"] }, "high"), true);
  assert.equal(supportsEffort({ effortOptions: ["low"] }, "high"), false);
  assert.equal(supportsEffort({ effortOptions: ["low"] }, ""), false);
});
