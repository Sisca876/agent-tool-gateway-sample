# Your agent retried. The customer got charged twice.

An AI agent calls a tool: charge the card, send the receipt, create the
ticket, trigger the deploy. The call times out. The agent does the
reasonable thing and retries.

That retry is the bug. A timeout does not mean "it didn't happen." It
means "you don't know whether it happened." If the first call actually
charged the card and only the response was lost, the retry charges it
again. The agent loop cannot tell these two worlds apart from the
outside, so the protection has to live in the contract between the
agent and its tools — not in the prompt, and not in hope.

This article builds that contract: a small tool-call gateway where
every call carries an idempotency key, retries return the stored
outcome instead of re-executing, and the dangerous cases fail loudly.
Every claim below is covered by a test in this repo, including a
negative control that really does double-execute.

## The failure, first

Most agent loops retry by simply running the tool again:

```js
await naiveExecute({ run: sendReceiptEmail });
await naiveExecute({ run: sendReceiptEmail }); // retry after lost response
// two emails sent
```

That is not a strawman; it is what "retry the tool call" means in most
frameworks today. The test suite pins it: the naive path sends two
emails. Any fix has to beat that baseline under the same retry.

## The contract

Four rules do the work:

1. **Every tool call carries a caller-generated `callId`.** The agent
   runtime mints it once per intended action — not per attempt. A
   retry of the same action reuses the same `callId`; a genuinely new
   action gets a new one. If the key is missing, the gateway rejects
   the call before anything runs. No key, no side effect.
2. **Same key, same tool and arguments: return the stored outcome.**
   The retry after a lost response gets the original result — the same
   message ID, the same charge ID — and the tool does not run again.
   From the agent's perspective the retry simply succeeds, which is
   exactly what it wanted.
3. **Same key, different tool or arguments: reject loudly.** Reusing a
   key for a different action is a programming error, and silently
   returning the first result would hide it. The gateway fingerprints
   the tool name and arguments and refuses mismatches, so the bug
   surfaces in development instead of in a customer's inbox.
4. **Concurrent retries join the in-flight execution.** Agents retry
   aggressively, and parallel tool calls make it worse: twenty retries
   can arrive while the first attempt is still running. They all wait
   on the same execution and share its outcome. One execution, twenty
   identical answers.

The implementation is deliberately small — a map from `callId` to a
record holding the fingerprint, status, and outcome:

```js
const gateway = createToolGateway();

const result = await gateway.execute({
  callId: "order-8412-charge",       // minted once per intended action
  tool: "charge_card",
  args: { amount: 4900, currency: "usd" },
  run: () => payments.charge({ amount: 4900, currency: "usd" }),
});
```

Retry that exact call after any failure to *observe* the result, and
`payments.charge` still runs only once.

## The case everyone gets wrong: the tool itself failed

What if the tool throws? Now the state is genuinely unknown: the
charge may have gone through before the error, or not at all. The
tempting move — let the retry re-execute — reintroduces the original
double-charge bug through the back door.

So the gateway records the failure and refuses to silently re-run.
A retry with the same key gets a `ToolCallFailedError` that says, in
so many words: the side effect state is unknown; reconcile before
trying again. Reconciling means checking downstream state — query the
payment provider, look for the ticket, read the sent folder — and only
then deciding. If the action truly never happened, the agent mints a
new `callId` for the new attempt, and that runs normally. The test
suite covers both halves: failure is not re-executed, and a new key
is a clean path forward.

This is the part worth stealing even if you build nothing else:
**"failed" and "unknown" are different states, and your retry policy
should treat them differently.** Retrying an unknown outcome is how
one intended action becomes two real ones.

## What the tests prove

Twelve tests, all green in CI:

- First execution runs once; retry returns the stored result with no
  second side effect.
- Twenty concurrent retries produce exactly one execution.
- Key reuse with different arguments, or a different tool, is
  rejected and the tool does not run.
- A failed execution is not re-run on retry; a new key runs cleanly.
- Missing key is rejected before anything executes.
- Concurrent joiners of a failing call all see the same failure, from
  one execution.
- Negative control: the naive retry really does execute twice.

## Honest limits

This sample proves a contract, not a distributed system. The store is
in-memory and single-process: restart the process and the records are
gone; run two replicas and each has its own map. Production needs the
records in a durable store shared across replicas — a Postgres table
with a unique key on `callId` is the usual answer — and, where the
downstream API supports it, tool-side idempotency keys as a second
line of defence. The argument fingerprint is a hash of the JSON
encoding, which is key-order sensitive; the test suite pins that
behaviour rather than pretending canonicalisation exists. Records
also need an expiry policy in real systems, sized to your retry
window.

None of that changes the shape of the solution. Mint the key per
intended action, store the outcome, return it on retry, reject key
reuse, join concurrent attempts, and never silently re-execute an
unknown outcome. Agents will keep timing out. With this contract,
the retry stops being the most dangerous line in the loop.
