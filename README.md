# AI agent tool calls that can't double-execute

Self-initiated sample (mock brief, labelled as such) showing the full
technical-writing workflow: brief -> article -> revision log -> tested
code.

- [BRIEF.md](BRIEF.md) — the mock client brief this was written to
- [ARTICLE.md](ARTICLE.md) — the article
- [REVISION-LOG.md](REVISION-LOG.md) — what changed between drafts and why
- [tool-gateway.js](tool-gateway.js) — idempotent tool-call gateway
- [test.js](test.js) — 12 tests, including a naive-retry negative control
- [TEST-OUTPUT.txt](TEST-OUTPUT.txt) — committed test output

Run it:

```bash
npm test
```

## What this proves

- Retry after a lost response returns the stored outcome; the tool
  runs once.
- Twenty concurrent retries join one in-flight execution.
- Key reuse with different tool/args is rejected loudly.
- A failed execution is never silently re-executed; unknown outcome
  must be reconciled, then retried under a new key.
- The naive retry baseline really does double-execute.

## What this does not prove

- Distributed exactly-once execution. The store is in-memory and
  single-process; production needs a durable shared store (e.g.
  Postgres unique key) plus tool-side idempotency where available.
- Canonical argument fingerprinting: JSON key order matters, pinned
  by a test.
- Record expiry/retention policy, auth, or multi-tenancy.
