# Revision log (editor notes, self-initiated)

- Draft 1 led with the gateway API. Moved the double-charge failure to
  the top: readers need the stakes before the contract.
- Draft 1 claimed "exactly-once tool execution." Cut. The honest claim
  is narrower: one execution per key in one process, with stated
  limits. Overclaiming is how technical content loses developers.
- Added the failed-vs-unknown distinction as its own section after
  noticing the first draft silently re-executed failed calls — the
  exact bug the article warns about. Added tests for it.
- Added the naive negative control so the fix is measured against the
  real baseline, not asserted.
- Pinned the key-order fingerprint limit with a test instead of
  hiding it in prose.
- Trimmed framework name-dropping; the contract is framework-agnostic
  and naming vendors without testing them would break the brief.
