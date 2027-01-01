# Shared agent core and quality gates

This change is a stabilization branch, not a stable release. The initial RTX 5070 test compared two real local engines on the same loaded Qwen4/Basalt model (262,144-token context). CodeMaxxing completed readiness, file-content, fictional calendar, memory, and actual isolated headless browser tasks faster in those one-off trials. Both missed a trailing newline in a strict copy task. Hermes could create a paused schedule from chat, whereas CodeMaxxing's chat lacked a schedule tool; Hermes then misreported its saved state. A five-task sample is not a performance ranking, and the synthetic connector/browser adapters did not prove the native UI or live OAuth flows.

## Design references

- [Hermes agent architecture](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/developer-guide/architecture.md): separate capability registration, selection and runtime dispatch; use a common source for the provider schema and executable capability.
- [Hermes tools runtime](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/developer-guide/tools-runtime.md): capability gating before dispatch; explicit dangerous-command approval.
- [OpenCode permissions](https://opencode.ai/docs/permissions/): action/resource-specific allow, ask, and deny; hard-deny stays enforceable after an approval decision.

These are design references, not vendored code, services or OAuth credentials. CodeMaxxing keeps its native local runtime and its own connections, and does not acquire another provider's OAuth identity.

## Boundaries and release gates

1. A tool advertised to the selected model must correspond to an executable capability for the current session, and a fabricated tool call never expands permissions. Workers, private connected-account chats and remote sessions keep their existing limitations.
2. Approvals explain the actual operation. Trust is scoped to the current session and canonical workspace, and never a blanket grant to perform sensitive or destructive actions. Review or complete sensitive browser workflows manually.
3. Schedule creation from chat uses the actual native scheduler, the bound local model/identity and the current assistant/project or chat scope. Each mutation is reviewed; the agent reports persisted state, not its own prediction. Unattended runs remain read-only and require the PC/app/model to be available.
4. Report verified tool effects separately from model prose. A failure or denial cannot become a success just because the model said it succeeded. Unknown or unconfirmed effects remain unverified.
5. CI unit and packaged launch tests are necessary, not sufficient. Before a stable release, exercise installed Windows UI with a real local model on disposable data: chat and provider selection, exact file edit/readback, browser control and approval, calendar/inbox lookup using synthetic data first, memory across new sessions, create/pause/list schedules, stopped and denied actions, and reconnect/abort paths. Explicitly label untested live Google/other account connectors and all mocked/synthetic paths. Do not assume a paid account supports a model simply because a selector lists it.

### Isolated installed-app QA profile

A developer can start a packaged app with `CMX_ISOLATED_PROFILE` pointing at a newly created direct child of the OS temp directory whose name begins `cmx-isolated-`. The application validates the path and marker, directs native app databases and Chromium session data into that test folder, and refuses to fall back to a normal profile on invalid input. Existing Windows known folders (`USERPROFILE`, `APPDATA`, `LOCALAPPDATA`) stay unchanged. In this mode remote access, startup registration, background update checks, model-server start/stop/unload, imported existing CLI API keys and non-built-in-local agent providers are disabled. A pre-existing Basalt endpoint can be used. This isolates application storage, not operating system filesystem/network permissions: use a separate fixture project, never sign into real account/CLI connectors, do not run arbitrary shell commands. No profile isolation flag is required for normal use.

For the packaged renderer/preload/main integration gate on Windows, after confirming the existing Basalt `qwen4` server is idle, use PowerShell to create a fresh temp folder and launch the preview executable with both `CMX_ISOLATED_PROFILE` and `CMX_QA_MODEL=qwen4` explicitly set. The readiness, exact-byte file write/read-back, approved paused schedule and denied schedule cases run through the real renderer IPC and write `installed-agent-qa.json` to the isolated folder. The launcher never starts Basalt or sets approval for unrelated actions. Only this synthetic fixture suite is automatic. Browser/Google account/UI click flows still need their respective real or explicitly synthetic tests; this gate must not be described as full end-to-end coverage.


### Real-model gate findings, initial corrective pass
The Jan 1 full Qwen4 live core suite (first integration commit) passed **8/10**. Actual schedule creation, approval denial, browser, calendar, read-only/denied mutation and provider/tool error handling passed. Strict byte-preserving copy and exact persistent-memory identifier failed. This is not a release approval. Repair: expose a deterministic exclusive native `copy_file` capability in eligible local coding sessions instead of asking the model to regenerate a file, verify actual bytes and readback, and strengthen guidance for preserving literal saved memory identifiers. Re-run the exact-copy and memory cases against real Qwen4, and keep the full suite gate strict.
