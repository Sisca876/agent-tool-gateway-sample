// Idempotent tool-call gateway for AI agents.
//
// Problem: an agent calls a tool (send email, charge card, create ticket).
// The call times out. Did the side effect happen? The agent retries.
// Without protection the side effect happens twice.
//
// Contract implemented here:
// 1. Every tool call carries a caller-generated callId (idempotency key).
// 2. Same callId + same tool/args -> the stored outcome is returned;
//    the tool is NOT executed again.
// 3. Same callId + different tool/args -> rejected loudly (key reuse bug).
// 4. Concurrent retries with the same callId join the in-flight execution
//    instead of starting a second one.
// 5. A failed execution is recorded as failed and is NOT silently
//    re-executed on retry: after a failure the side effect may or may not
//    have happened, so retrying blindly is exactly the bug. The caller
//    must reconcile (check downstream state) or use a new callId for a
//    genuinely new attempt.
//
// Honest scope: in-memory, single process. A production version needs a
// durable store (e.g. Postgres unique key) shared across replicas, plus
// tool-side idempotency where the downstream API supports it. This sample
// proves the contract and the failure modes, not a distributed system.

import { createHash } from "node:crypto";

function fingerprint(tool, args) {
  return createHash("sha256")
    .update(tool)
    .update("\0")
    .update(JSON.stringify(args ?? null))
    .digest("hex");
}

export class KeyReuseError extends Error {
  constructor(callId) {
    super(`callId "${callId}" was already used with different tool/args`);
    this.name = "KeyReuseError";
    this.code = "KEY_REUSE";
  }
}

export class ToolCallFailedError extends Error {
  constructor(callId, cause) {
    super(
      `tool call "${callId}" previously failed; side effect state is ` +
        `unknown, reconcile before retrying with a new callId`
    );
    this.name = "ToolCallFailedError";
    this.code = "PREVIOUSLY_FAILED";
    this.cause = cause;
  }
}

export function createToolGateway() {
  // callId -> { fingerprint, status: "pending"|"completed"|"failed",
  //             promise, result, error }
  const records = new Map();

  async function execute({ callId, tool, args, run }) {
    if (!callId || typeof callId !== "string") {
      throw new TypeError("callId (idempotency key) is required");
    }
    if (typeof run !== "function") {
      throw new TypeError("run must be a function");
    }
    const fp = fingerprint(tool, args);
    const existing = records.get(callId);

    if (existing) {
      if (existing.fingerprint !== fp) throw new KeyReuseError(callId);
      if (existing.status === "completed") return existing.result;
      if (existing.status === "failed") {
        throw new ToolCallFailedError(callId, existing.error);
      }
      // pending: join the in-flight execution, do not start a second one
      return existing.promise;
    }

    const record = { fingerprint: fp, status: "pending" };
    record.promise = (async () => {
      try {
        const result = await run();
        record.status = "completed";
        record.result = result;
        return result;
      } catch (err) {
        record.status = "failed";
        record.error = err;
        throw err;
      }
    })();
    records.set(callId, record);
    return record.promise;
  }

  return { execute, _records: records };
}

// Negative control: what most agent loops do today — retry means re-run.
export async function naiveExecute({ run }) {
  return run();
}
