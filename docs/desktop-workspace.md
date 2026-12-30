# CodeMaxxing Studio preview (Beta 10 development branch)

This branch builds on Beta 7 stabilization. The public Beta 5 installer does not contain these changes. Beta 10 is a development test build, not a public release or a production-readiness claim. Back up your existing CodeMaxxing data directory before testing; do not run older and newer builds against the same data directory concurrently.

## Studio design preview

The main navigation now stays available when opening the browser and utility workspaces, with a narrow icon rail where space is needed. Home offers a staged chat draft; new chats reuse the last model only if the provider still reports it, otherwise explicit setup is shown. The draft is not sent automatically. The conversation composer owns model selection, permissions, and a prominent Stop control. Files and web/terminal preview are tabs in one inspector rather than two competing columns.

Assistants and Scheduled are full-page workspaces with templates, search, local-only availability guidance, memory context and run history. Documents, Email, Calendar and Notes use compact layouts with collapsible lists and an assistant overlay. Workspace assistant UI explicitly identifies shared chat context. Creator has a dedicated project panel that stages an editorial instruction for each step; it does not start media processing without sending the instruction. Desktop Control retains opt-in screen access and action permissions. Settings groups and searches categories; model studio distinguishes reported from loaded models; theme semantic text colors are adjusted for legibility while all curated palettes remain available.

Compare and Research have clearer result layouts; research can copy or save a report. The command palette stages file references and slash commands into the composer for review. Approval dialogs require explicit action (a global accidental Enter no longer grants permission).

## A cleaner desktop

The sidebar groups secondary workspaces and makes Chat, Coding agent, Browser, Assistants, and Scheduled easy to find. Recent chats have search on demand. At narrower window widths the sidebar and side panels can overlay the main content instead of compressing the conversation. Existing models, themes, browser tabs, Creator, and settings are retained.

## Chat permissions

The shield in the composer opens permission settings for the active chat. **Ask** is the default. **Auto approve** explicitly permits routine new-file writes and focused, unambiguous edits inside a dedicated project folder, plus working-directory and supported numeric Windows port/PID diagnostics. It is visible in the composer; click the shield again to revoke. Trust is scoped to that chat and folder and resets on app restart or folder change. Existing-file overwrites, bulk replacements, protected paths, other shell commands, git writes and external actions require approval. Desktop Control retains stricter boundaries; Creator can auto-approve its bundled routine pipeline steps but not arbitrary shell commands. Scheduled tasks are never granted interactive chat trust.

## Assistants

Open **Assistants** in the sidebar, choose **New assistant**, and give it a name, instructions, and provider/model. Open its most recent conversation or start a new one. Updated instructions apply to future turns; updated model choices apply to new chats. Deleting a profile leaves its previous conversations intact. Each assistant has its own persistent local memory. Ordinary chats keep separate memory, and a saved global memory can be explicitly shared into a chat or assistant. A profile does not autonomously initiate work; scheduled tasks are separate.

## Scheduled tasks

Open **Scheduled** in the sidebar or type `/schedule <prompt>` in a chat to start a draft using its current provider/model. Choose a one-time date or a recurring frequency/time and save. Run now, pause future occurrences, stop a queued or active occurrence, edit, or view run history and provider errors. A cancelled one-shot can be explicitly retried. The desktop can notify on completion. The PC, app (window open or kept alive in the tray), and configured provider must remain available. Recurring occurrences missed while the app is closed are skipped; a one-shot scheduled time missed while closed runs at the next launch. Local time follows the desktop clock. Tasks are queued one at a time and restricted to public search and model reasoning, not file changes, shell execution, authenticated browser actions, email, or third-party writes. New task records live separately from older betas; old cron jobs are imported paused to avoid accidental execution. Do not run older and newer schedulers concurrently for the same task.

## Local context

A self-hosted runtime that advertises its loaded context in `/v1/models` is no longer clamped to 8K. Tests cover 128K, 256K, 512K and 1M. Actual usable context and speed depend on the model server and hardware; an advertised context is not a hardware benchmark.

## Reliability and boundaries

History, drafts, workspace documents and interrupted Creator outputs are preserved more reliably. Active runs must stop before switching their project/mode or deleting their session. Agent mode requires an explicitly selected dedicated project folder. Browser research uses public HTTP(S) destinations only; native authenticated browser actions remain separately scoped. Local runtime model endpoints are unaffected. Where the OS credential vault is unavailable, new credentials are session-only and the UI reports this. Scheduling is local and requires a running app and available model.

The development build needs real-provider testing, including fresh ChatGPT authorization, Claude Code and Copilot native accounts, OpenRouter, Gemini and Qwen API keys, LM Studio/Basalt, actual Desktop Control, and Creator projects. Automated fixtures are not a substitute for those checks.
