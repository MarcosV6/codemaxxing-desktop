# Changelog

## [2.0.0-beta.20] – Productivity workspaces preview

- Email: theme-aware reader, searchable Gmail inbox and Sent, pagination, unread filtering, reply and compose, account/error feedback. IMAP keeps a recent-inbox filter.
- Calendar: month/week/agenda, civil-day navigation, selected-day details, timed event creation, all-day display and bounded Google pagination.
- Preserve Google local-only agent privacy and explicit user send/event actions. No live account data or OAuth credentials are included.

## Unreleased — Connections and plugins

- Add Settings → Connections, a publisher-configured Google desktop OAuth entry point, honest unavailable/partial-permission states, and collapsed advanced legacy setup. Live account activation requires CodeMaxxing’s own registered client and provider review.
- Add optional built-in public Wikipedia, GitHub and US Weather plugins with explicit opt-in, bounded API requests and approval-gated calls. No separate package installation or credentials.

## 2.0.0-beta.12 — Workflow refinement preview

- Reclaim the browser workspace with compact top navigation, on-demand collections/bookmarks and a single temporary workspace navigation drawer.
- Give assistants a configurable visual identity and use the same welcome experience for new chats and app startup.
- Automatically discover the running Basalt service and its reported model catalog through the shared provider picker.
- Enable per-session Creator auto approval for routine local steps through a structured tool; external actions, risky commands, existing exports and project-boundary violations retain safeguards.
- Allow bounded read-only Windows port diagnostics in a trusted coding session; arbitrary shell commands still require review.
- Correct the local web preview connection and prevent encoded screenshots from consuming the conversation context as text.

## 2.0.0-beta.11 — Local runtime control

- Windows Basalt runtime panel in Local Models: discover existing installations and model files, launch a loopback-only managed process, stop or unload when idle, and tune context, KV precision, RAM budget, VRAM headroom, vision and reasoning.
- Reports measured hardware and server timing instead of guessed values. Existing Basalt configurations remain untouched; unmanaged processes are not killed.
- Experimental 256K+ or non-INT8 cache settings require hardware validation. Start is always user initiated.

All notable changes to Codemaxxing Desktop will be documented in this file.

The format is loosely based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) once it hits v1.0.0 stable.

## [2.0.0-beta.10] — Provider audit preview

- Harden provider authorization and account-specific model discovery, including official OpenRouter PKCE, validated vendor endpoints, explicit Gemini routing, and Qwen API-key migration.
- Preserve the official Claude Code workspace and replace the obsolete Copilot token exchange with an official native Copilot workspace.
- Distinguish loaded local context from an estimated budget; show measured or approximate generation speed only with real runtime/token evidence. Hide unreported cloud metrics.
- Preserve Beta 9, the public Beta 5 release, main branch and existing user data. Live paid-account and target-GPU QA remain separate from automated tests.

## [2.0.0-beta.5] — Windows preview

- Integrate native Windows caption buttons into the themed workspace header, retaining window snap/maximize/minimize/close. On views with right-hand panels, reserve a compact themed drag lane so native controls do not obscure toolbar buttons. Native Linux and macOS window chrome remains unchanged.

## [2.0.0-beta.4] — Windows preview

- Experimental Local Creator mode, with loopback-only model selection, optional local Whisper transcription and vision-assisted timestamp planning.
- Bundle an FFmpeg-based toolkit to render episodes and vertical clips, thumbnail frames, upload-text drafts, and a local review gallery with selectable clips. Source footage and previous exports remain unchanged.
- The model, FFmpeg, Python and optional Whisper weights are separate prerequisites. No automatic publishing or cloud fallback. Real Qwen4 and full-length footage QA are pending; generated artwork, scoring and advanced meme effects are not built in.

## [Unreleased]

### Security and verification

- Updated Electron, MCP, HTTP server, OpenAI SDK, mail dependencies, Zod, and HTML parser packages following a dependency audit. Production dependency audit reports zero known advisories at the checked registry snapshot. Regression tests cover the updated SDK’s streaming/function calls, HTML email parsing and local mail composition.
- Improved the floating browser assistant’s compact layout, local endpoint configuration validation, and web connection indicator. The release remains a draft pending native desktop and live GPU verification.

### Added

- Rune, an original obsidian violet, antique gold and moonlit iris palette. The curated collection offers ten themes; fourteen retired palettes remain compatible with existing saved settings.
- Local Model Studio with connection checks for LM Studio, Ollama, and custom OpenAI-compatible endpoints, alongside loaded context, quantization, supported capabilities, and GPU allocation where reported.
- Direct Chat, Coding Agent, and Browser workspace entry points, searchable conversation history, and a model studio shortcut within the browser.

### Changed

- Modern graphite theme and calmer chat prompts, composer, sidebar, and workspace navigation. Existing theme choices, sessions, memory, browser tabs, and approval modes remain intact.
- Updated LM Studio native v1 model discovery with legacy compatibility, plus Ollama runtime metadata. Use actual loaded model IDs and distinguish loaded context from trained model limits.
- Custom endpoints can be configured without an API key when their server allows it. Model changes reset stale context and speed statistics.
- Cancellation no longer executes partial streamed tool calls, and compatible chat models can respond without tools when the server explicitly rejects tool support.

## [1.3.11] — 2026-08-03

Visual identity and interface polish release.

### Security

- Updated Hono, `fast-uri`, and `ip-address` dependency paths to resolve the
  current production audit advisories; `npm audit --omit=dev` reports zero
  known vulnerabilities.

### Changed

- Redesigned the main workspace, chat surfaces, session launcher, onboarding,
  status chrome, code blocks, and supporting controls around a more dimensional
  and cohesive visual system.
- Brought the built-in browser, browser spaces, new-tab page, and page-aware
  assistant up to the same visual standard as the rest of the application.
- Introduced the signature midnight workbench theme with improved light-theme
  surface separation and more consistent responsive behavior.
- Replaced the terminal prompt brand mark with the new `>_<` identity throughout
  the UI and regenerated the macOS, Windows, and Linux application icons.
- The macOS Terminal installer now doubles as an updater, reports the resolved
  release, and verifies the downloaded app against `SHA256SUMS.txt` before
  replacing an existing installation.
- GitHub releases now publish checked-in, human-readable release notes alongside
  the native installers and checksums.

### Tests

- Verified typecheck, lint, 50 unit tests, production bundling, native macOS
  packaging, code signing, and packaged-app UI smoke flows.

## [1.3.10] — 2026-07-24

### Fixed

- Give the Windows NSIS installer a deterministic, space-free filename so its
  published GitHub asset name exactly matches `SHA256SUMS.txt`.

## [1.3.9] — 2026-07-24

### Fixed

- Terminate the complete Xvfb/Electron process group after the Linux packaged
  launch smoke window, preventing an otherwise successful CI smoke test from
  waiting indefinitely on child processes.

## [1.3.8] — 2026-07-24

### Fixed

- Run the packaged Linux launch smoke under Xvfb with `--no-sandbox`, because
  GitHub's unprivileged hosted runner cannot configure Chromium's setuid
  helper. Normal Linux application launches remain sandboxed.
- Upgraded the GitHub checkout, Node setup, artifact, and release actions to
  their current Node 24-based versions.

## [1.3.7] — 2026-07-24

Beta-readiness hardening release.

### Security

- Upgraded Electron, SQLite, Anthropic, mail, Hono, and packaging dependencies;
  the production dependency audit now reports zero known vulnerabilities.
- Restricted privileged renderer navigation, external URL schemes, popups,
  webview permissions, and Content Security Policy.
- Added a 1 MB remote API body limit and pairing-attempt throttling.

### Changed

- Added native macOS, Windows, and Linux CI checks plus packaged-app launch
  smoke tests before GitHub publishes a tagged release.
- A failed or missing platform artifact now blocks the release; successful
  releases include `SHA256SUMS.txt`.
- Windows and Linux use native title bars, and renderer paths now handle both
  `/` and `\` separators.
- macOS builds use hardened runtime and fall back to explicit ad-hoc signing
  until Developer ID credentials are configured.
- Updated the README with release-download, shell install, update, and
  per-platform packaging instructions.
- Made lint warnings fail CI and fixed the existing warnings and accessible
  labels.

### Tests

- Added remote API authentication, request-limit, and throttling coverage.
- Added cross-platform renderer path tests.

## [1.0.0] — 2026-05-04

First public release. macOS arm64 zip ships from GitHub Releases; Windows + Linux are buildable from source.

### Added

- **Native desktop GUI for the codemaxxing agent loop.** Sessions, chat, sidebar, themes (16 built-in), drag-and-drop attachments, slash-command popup, command palette.
- **Multi-provider support.** Anthropic, OpenAI, OpenRouter, Qwen, GitHub Copilot, LM Studio, Ollama, plus any custom OpenAI-compatible endpoint.
- **Approval modes** — `suggest`, `auto-edit`, `full-auto` — surfaced via a real modal instead of TUI prompts.
- **Reasoning effort tiers** for models that support extended thinking.
- **Memory** with FTS5-backed search, project-scoped recall, `/memory` slash command.
- **Skills system** compatible with the [agentskills.io](https://agentskills.io) format.
- **Hooks**: `PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `SessionStart`, `SessionEnd`.
- **Background agents** and **cron-scheduled tasks** with full agent capabilities.
- **Checkpoints** — per-session message snapshots, restore + fork.
- **MCP integration** — connect any MCP server as a tool surface.
- **Plan mode** with structured task tracking.
- **Subagent** primitive — one-shot LLM calls with isolated tool scope.
- **24/7 mode** — `keepAliveInBackground`, launch-at-login, menubar/tray icon, `powerSaveBlocker`.
- **Remote API server** — HTTP+SSE on a configurable port (default `7843`), with per-device pairing tokens and a deep-linkable pairing URI scheme. See [`docs/REMOTE_API.md`](docs/REMOTE_API.md).
- **Cross-platform code paths** — Windows (login items via `--hidden` argv, regular tray icons) and Linux (no autoLaunch primitive — graceful no-op) ready alongside macOS.

### Known issues

- Builds are ad-hoc signed on macOS (no Apple Developer ID yet) — Gatekeeper warns on first launch. Use the one-line installer (`install-mac.sh`) which strips the quarantine flag, or follow the manual System Settings → Privacy & Security → "Open Anyway" flow documented in [README.md](README.md#install).
- Windows + Linux installers are not yet published to GitHub Releases. Build from source with `npm run electron:build:win` / `electron:build:linux`.
- App icon is the default Electron icon. Drop `icon.icns` / `icon.ico` / `icon.png` into `public/` to override.
- Approval prompts auto-raise the desktop window for visibility — this is intentional (so you don't miss prompts when working in another app) but means a paired remote device can interrupt your foreground app.
- Cosmetic: traffic-light padding in the renderer is currently macOS-tuned. Windows/Linux users see a small gap on the top-left of the sidebar header. Tracked in [WINDOWS_RELEASE.md](WINDOWS_RELEASE.md).
- macOS may suspend the agent loop on battery when the lid is closed — `powerSaveBlocker` prevents app suspension but not system sleep.

[Unreleased]: https://github.com/MarcosV6/codemaxxing-desktop/compare/v1.3.11...HEAD
[1.3.11]: https://github.com/MarcosV6/codemaxxing-desktop/compare/v1.3.10...v1.3.11
[1.3.10]: https://github.com/MarcosV6/codemaxxing-desktop/compare/v1.3.9...v1.3.10
[1.3.9]: https://github.com/MarcosV6/codemaxxing-desktop/compare/v1.3.8...v1.3.9
[1.3.8]: https://github.com/MarcosV6/codemaxxing-desktop/compare/v1.3.7...v1.3.8
[1.3.7]: https://github.com/MarcosV6/codemaxxing-desktop/compare/v1.3.6...v1.3.7
[1.0.0]: https://github.com/MarcosV6/codemaxxing-desktop/releases/tag/v1.0.0
