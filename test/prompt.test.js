import assert from "node:assert/strict";
import test from "node:test";
import {
  ADVISOR_SYSTEM_PROMPT,
  ADVISOR_TOOL_DESCRIPTION,
  TEXTS,
} from "../lib/prompt.js";

test("tool description explains the zero-parameter contract and when to call", () => {
  assert.match(ADVISOR_TOOL_DESCRIPTION, /takes NO parameters/i);
  assert.match(ADVISOR_TOOL_DESCRIPTION, /BEFORE substantive work/i);
  assert.match(ADVISOR_TOOL_DESCRIPTION, /when you believe the task is complete/i);
});

test("advisor system prompt keeps the three review sections", () => {
  assert.match(ADVISOR_SYSTEM_PROMPT, /1\. Requirements/);
  assert.match(ADVISOR_SYSTEM_PROMPT, /2\. Risks/);
  assert.match(ADVISOR_SYSTEM_PROMPT, /3\. Earlier advice/);
  assert.match(ADVISOR_SYSTEM_PROMPT, /do not call tools/i);
  assert.match(ADVISOR_SYSTEM_PROMPT, /same language/i);
});

test("fallback texts tell the main model to continue", () => {
  assert.match(TEXTS.disabled, /Continue with your own judgement/);
  assert.match(TEXTS.permission, /app\/sessions\.read/);
  assert.match(TEXTS.timedOut, /Continue with your own judgement/);
});
