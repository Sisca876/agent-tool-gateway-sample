import assert from "node:assert/strict";
import {
  createToolGateway,
  naiveExecute,
  KeyReuseError,
  ToolCallFailedError,
} from "./tool-gateway.js";

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

// A tool with an observable side effect: sending one email.
function makeEmailTool() {
  const sent = [];
  return {
    sent,
    run: async () => {
      sent.push({ to: "user@example.com", subject: "receipt" });
      return { messageId: `msg-${sent.length}` };
    },
  };
}

await test("first execution runs the tool once and returns its result", async () => {
  const gw = createToolGateway();
  const tool = makeEmailTool();
  const out = await gw.execute({
    callId: "call-1", tool: "send_email", args: { to: "user@example.com" },
    run: tool.run,
  });
  assert.equal(out.messageId, "msg-1");
  assert.equal(tool.sent.length, 1);
});

await test("retry after timeout returns stored result, no second email", async () => {
  const gw = createToolGateway();
  const tool = makeEmailTool();
  const call = {
    callId: "call-2", tool: "send_email", args: { to: "user@example.com" },
    run: tool.run,
  };
  const first = await gw.execute(call);
  const retry = await gw.execute(call); // agent never saw the first result
  assert.deepEqual(retry, first);
  assert.equal(tool.sent.length, 1);
});

await test("20 concurrent retries join one execution", async () => {
  const gw = createToolGateway();
  let executions = 0;
  const run = async () => {
    executions += 1;
    await new Promise((r) => setTimeout(r, 25));
    return { ok: true };
  };
  const results = await Promise.all(
    Array.from({ length: 20 }, () =>
      gw.execute({ callId: "call-3", tool: "charge", args: { amount: 10 }, run })
    )
  );
  assert.equal(executions, 1);
  assert.ok(results.every((r) => r.ok === true));
});

await test("same callId with different args is rejected, tool not run", async () => {
  const gw = createToolGateway();
  const tool = makeEmailTool();
  await gw.execute({
    callId: "call-4", tool: "send_email", args: { to: "a@example.com" },
    run: tool.run,
  });
  await assert.rejects(
    gw.execute({
      callId: "call-4", tool: "send_email", args: { to: "b@example.com" },
      run: tool.run,
    }),
    KeyReuseError
  );
  assert.equal(tool.sent.length, 1);
});

await test("same callId with a different tool is rejected", async () => {
  const gw = createToolGateway();
  await gw.execute({ callId: "call-5", tool: "send_email", args: {}, run: async () => 1 });
  await assert.rejects(
    gw.execute({ callId: "call-5", tool: "charge", args: {}, run: async () => 2 }),
    KeyReuseError
  );
});

await test("failed execution is not silently re-executed on retry", async () => {
  const gw = createToolGateway();
  let executions = 0;
  const run = async () => {
    executions += 1;
    throw new Error("downstream timeout after possible side effect");
  };
  await assert.rejects(
    gw.execute({ callId: "call-6", tool: "charge", args: {}, run }),
    /downstream timeout/
  );
  await assert.rejects(
    gw.execute({ callId: "call-6", tool: "charge", args: {}, run }),
    ToolCallFailedError
  );
  assert.equal(executions, 1);
});

await test("a genuinely new attempt uses a new callId and runs", async () => {
  const gw = createToolGateway();
  let executions = 0;
  const flaky = async () => {
    executions += 1;
    if (executions === 1) throw new Error("boom");
    return { ok: true };
  };
  await assert.rejects(
    gw.execute({ callId: "call-7a", tool: "charge", args: {}, run: flaky })
  );
  const out = await gw.execute({
    callId: "call-7b", tool: "charge", args: {}, run: flaky,
  });
  assert.equal(out.ok, true);
  assert.equal(executions, 2);
});

await test("different callIds are independent calls", async () => {
  const gw = createToolGateway();
  const tool = makeEmailTool();
  await gw.execute({ callId: "call-8a", tool: "send_email", args: {}, run: tool.run });
  await gw.execute({ callId: "call-8b", tool: "send_email", args: {}, run: tool.run });
  assert.equal(tool.sent.length, 2);
});

await test("missing callId is rejected before anything runs", async () => {
  const gw = createToolGateway();
  let ran = false;
  await assert.rejects(
    gw.execute({ tool: "send_email", args: {}, run: async () => { ran = true; } }),
    TypeError
  );
  assert.equal(ran, false);
});

await test("documented limit: arg key order changes the fingerprint", async () => {
  // Honest limit: JSON.stringify is order-sensitive, so {a,b} vs {b,a}
  // fingerprint differently and are treated as key reuse. This test pins
  // that documented behaviour instead of pretending canonicalisation.
  const gw = createToolGateway();
  await gw.execute({
    callId: "call-9", tool: "t", args: { a: 1, b: 2 }, run: async () => "x",
  });
  await assert.rejects(
    gw.execute({
      callId: "call-9", tool: "t", args: { b: 2, a: 1 }, run: async () => "x",
    }),
    KeyReuseError
  );
});

await test("negative control: naive retry really does double-execute", async () => {
  const tool = makeEmailTool();
  await naiveExecute({ run: tool.run });
  await naiveExecute({ run: tool.run }); // retry after a lost response
  assert.equal(tool.sent.length, 2);
});

await test("concurrent failure: all joiners see the same failure, one execution", async () => {
  const gw = createToolGateway();
  let executions = 0;
  const run = async () => {
    executions += 1;
    await new Promise((r) => setTimeout(r, 10));
    throw new Error("nope");
  };
  const settled = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      gw.execute({ callId: "call-10", tool: "charge", args: {}, run })
    )
  );
  assert.equal(executions, 1);
  assert.ok(settled.every((s) => s.status === "rejected"));
});

console.log(`\n${passed}/12 PASS`);
if (passed !== 12) process.exit(1);
