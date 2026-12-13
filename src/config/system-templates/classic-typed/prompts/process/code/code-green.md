Repair the current evidenced gap at its owning primitive, with necessary regression coverage. Use accepted results and versioned status to identify the failure. Run its focused reproducer after repair, even if the command is unchanged. If cleanup broke B while the original A still passes, fix and check B; A alone can't establish green. Preserve A with applicable evidence and run affected checks, not all historical checks by default.

Summarize diagnosis, attempted hypotheses, changed files, relevant commands and results in `status.md`. Cite exact evidence for the current gap and original requirement.

Choose the result from evidence:
- `green`: the current reproducer passes and required behavior remains supported.
- `still_red`: materially changed diagnosis or implementation evidence supports a concrete useful next attempt.
- `blocked`: a specifically identified required input, access or decision is genuinely unavailable, not merely uncertain or difficult engineering.
- `failed`: either evidence establishes the task cannot succeed within accepted constraints, or materially distinct reasonable attempts remain unsatisfied, their named hypotheses and observed failures are recorded, diagnosis/implementation is not converging and no justified useful next attempt remains. Record exhausted hypotheses, residual uncertainty and remaining work without claiming global impossibility.
