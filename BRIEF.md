# Client brief (mock, labelled as such)

This brief is self-initiated and fictional. It exists to show the full
agency workflow — brief, article, revision log, tested code — not to
imply client work.

- Audience: developers shipping AI agents that call tools with real
  side effects (email, payments, tickets, deploys).
- Angle: the retry after a timeout is where agents double-execute.
  Show the failure, then the contract that prevents it.
- Must include: runnable code, a negative control that really fails,
  negative cases, and an honest limits section.
- Must not claim: distributed exactly-once delivery, production
  readiness, or that any named vendor behaves a specific way.
- Length: about 1,000 words; density over padding.
- Tone: direct, failure-mode first, no hype.
