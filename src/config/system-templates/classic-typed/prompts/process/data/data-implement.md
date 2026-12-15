Implement the scoped data change against the validated schema. Run focused validation on representative inputs, including after fixes even with the same command. Identify changed artifacts, hypotheses, commands, results and invariant evidence.

- `done`: technical acceptance, not owner or policy approval. Routine engineering needs no new signoff.
- `implementation_retry`: materially changed coding diagnosis or implementation evidence supports a specific useful next attempt, not unchanged repetition.
- `schema_revision`: evidence disproves a schema assumption. Return it for revision and renewed validation; don't redesign here.
- `blocked`: mandatory input, access or decision unavailable, not difficult engineering.
- `failed`: proven impossibility within constraints, or materially distinct reasonable attempts failed without convergence or justified next attempt. Record exhausted hypotheses, observed failures, uncertainty and remainder; exhaustion isn't global impossibility.
