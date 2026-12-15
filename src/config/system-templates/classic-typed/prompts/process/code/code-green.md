Repair the current failure identified by accepted results and versioned status. Run its focused reproducer after the fix even if the command is unchanged. If cleanup broke B while A passes, fix and check B; preserve A with applicable evidence. Identify changed files, hypotheses, commands and results for both obligations.

- `green`: current reproducer passes and required behavior remains supported.
- `still_red`: materially changed diagnosis or implementation evidence supports a specific useful next attempt, not unchanged repetition.
- `blocked`: necessary input, access or decision unavailable, not difficult engineering.
- `failed`: proven impossibility within constraints, or materially distinct reasonable attempts failed without convergence or justified next attempt. Record exhausted hypotheses, observed failures, uncertainty and remainder; exhaustion isn't global impossibility.
