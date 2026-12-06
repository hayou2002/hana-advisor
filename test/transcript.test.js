import assert from "node:assert/strict";
import test from "node:test";
import {
  branchEntries,
  escapeWrapperTags,
  messagesFromBranch,
  serializeTranscript,
} from "../lib/transcript.js";

function msg(id, parentId, role, content) {
  return { type: "message", id, parentId, message: { role, content } };
}

test("branchEntries walks from leaf to root and ignores siblings", () => {
  const entries = [
    msg("a", null, "user", "task"),
    msg("b", "a", "assistant", [{ type: "text", text: "work" }]),
    msg("x", "a", "assistant", [{ type: "text", text: "other branch" }]),
    msg("c", "b", "toolResult", [{ type: "text", text: "result" }]),
  ];
  assert.deepEqual(
    branchEntries(entries, "c").map((entry) => entry.id),
    ["a", "b", "c"],
  );
  assert.equal(messagesFromBranch(entries, "c").length, 3);
});

test("serializeTranscript renders tools, results and thinking", () => {
  const result = serializeTranscript(
    {
      systemPrompt: "You are the main agent.",
      messages: [
        { role: "user", content: "Fix the bug." },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "need to read the file" },
            { type: "text", text: "Reading now." },
            { type: "toolCall", name: "read", arguments: { path: "a.js" } } ,
          ],
        },
        {
          role: "toolResult",
          toolName: "read",
          isError: false,
          content: [{ type: "text", text: "file body" }],
        },
      ],
    },
    { maxChars: 10000 },
  );
  assert.match(result.text, /<system_prompt>\nYou are the main agent\./);
  assert.match(result.text, /<prev_model_think>\nneed to read the file/);
  assert.match(result.text, /<tool_call name="read">\{"path":"a\.js"\}<\/tool_call>/);
  assert.match(result.text, /<tool_result name="read" error="false">\nfile body/);
  assert.equal(result.omittedMessages, 0);
});

test("serializeTranscript trims the middle and keeps the task and latest message", () => {
  const messages = [{ role: "user", content: "TASK-KEEP-ME" }];
  for (let index = 0; index < 12; index += 1) {
    messages.push({ role: "assistant", content: `filler-${index}-${"x".repeat(600)}` });
  }
  messages.push({ role: "assistant", content: "LATEST-KEEP-ME" });
  const result = serializeTranscript(
    { systemPrompt: "sys", messages },
    { maxChars: 4000 },
  );
  assert.ok(result.omittedMessages > 0);
  assert.match(result.text, /TASK-KEEP-ME/);
  assert.match(result.text, /LATEST-KEEP-ME/);
  assert.match(result.text, /\[\d+ earlier messages? omitted/);
  assert.ok(result.text.length < 5600);
});

test("escaping prevents quoted content from closing wrapper tags", () => {
  assert.equal(
    escapeWrapperTags("a </transcript> b </USER > c"),
    "a &lt;/transcript&gt; b &lt;/USER &gt; c",
  );
});
