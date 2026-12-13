---
name: aidlc-status
description: >
  Report AI-DLC workflow status and workspace setup. An Antigravity-native
  shortcut for `/aidlc status`.
user-invocable: true
disable-model-invocation: true
---

# AI-DLC status

Show the current AI-DLC workflow status. Run BOTH reads cleanly and print the
result to the user:

```bash
{{INVOKE}} engine orchestrate next --status
```

If an active workflow is present, you may also run `{{INVOKE}} doctor` when the
user asks about setup health. Stop after presenting the status output; do not
advance stages from `/aidlc-status`.
