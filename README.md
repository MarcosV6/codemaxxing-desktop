<p align="center"><img src="public/icon.png" width="88" alt="CodeMaxxing >_< logo"></p>

<h1 align="center">CodeMaxxing Desktop</h1>

<p align="center"><strong>Your AI workspace. Your models. Your desktop.</strong></p>

<p align="center">
  <a href="https://github.com/MarcosV6/codemaxxing-desktop/releases"><img src="https://img.shields.io/badge/Download-GitHub%20Releases-74E3BC?style=flat-square&logo=github" alt="Download on GitHub Releases"></a>
  <a href="https://github.com/MarcosV6/codemaxxing-desktop/releases/tag/v2.0.0-beta.5"><img src="https://img.shields.io/badge/Windows%20preview-2.0.0--beta.5-E6C78A?style=flat-square" alt="Windows v2 beta prerelease"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT license"></a>
</p>

CodeMaxxing is an open-source desktop AI workspace for chatting, coding, browsing and working with local or hosted models. Bring your own provider, explore the web alongside an assistant, or use an agent to work on your projects. It is the desktop sibling of the [CodeMaxxing CLI](https://github.com/MarcosV6/codemaxxing).

## Download

> **Try the v2 Windows beta.** The redesigned Windows x64 test build is now available on [GitHub Releases](https://github.com/MarcosV6/codemaxxing-desktop/releases): **[download v2.0.0-beta.5](https://github.com/MarcosV6/codemaxxing-desktop/releases/tag/v2.0.0-beta.5)**. The beta is not currently offered for macOS or Linux. [Beta 4](https://github.com/MarcosV6/codemaxxing-desktop/releases/tag/v2.0.0-beta.4), [Beta 3](https://github.com/MarcosV6/codemaxxing-desktop/releases/tag/v2.0.0-beta.3), [Beta 2](https://github.com/MarcosV6/codemaxxing-desktop/releases/tag/v2.0.0-beta.2) and [Beta 1](https://github.com/MarcosV6/codemaxxing-desktop/releases/tag/v2.0.0-beta.1) remain available. Beta 5 blends the native Windows caption controls into the app and retains Beta 4’s experimental Local Creator mode and Beta 3’s supported ChatGPT authorization flow. Existing Beta 1/2 ChatGPT credentials require reconnecting.

| Channel | Platform | Download |
|---|---|---|
| v2 Preview (beta) | Windows 10/11 x64 | [Windows beta installer and ZIP](https://github.com/MarcosV6/codemaxxing-desktop/releases/tag/v2.0.0-beta.5) |
| Existing release | Windows x64, Apple Silicon macOS, Linux x64 | [Latest regular release](https://github.com/MarcosV6/codemaxxing-desktop/releases/latest) |

For the Windows beta, expand **Assets** and choose `Codemaxxing.Setup.2.0.0-beta.5.exe` for the installer, or the Windows ZIP for a portable copy. Verify your download against the release's `SHA256SUMS.txt`. The build may be unsigned if a signing certificate is unavailable. Do not use the automatically generated source ZIP as an installer.

> **Development branch:** Beta 10 audits provider connections and local telemetry, building on the Beta 8 Studio redesign and Beta 9 native Claude Code workspace. It is an experimental development preview, not the public release. See [workspace changes and testing limitations](docs/desktop-workspace.md).

The beta is for testing. The new UI and features shown below describe **v2**, not all features of the previous release. The Windows beta passed native packaging, automated checks and a launch smoke test; real GPU inference, Local Creator with full recordings, and native DeskDive interaction still need hands-on testing.

<p align="center"><img src="docs/screenshots/v2-home.jpg" width="960" alt="CodeMaxxing v2 home screen with Chat, Coding agent, Browser, Desktop control and Local model studio, using the Signal backdrop"></p>

*The v2 interface, captured from the built renderer with demonstration data. Images of model availability, chat, and desktop control are illustrative UI previews, not live GPU benchmarks or proof of native automation.*

## An AI workspace, not just a chat window

- **Chat:** a clean conversation workspace, markdown, code blocks, attachments, search and per-session model selection.
- **Coding agent:** file, shell, git, web and MCP tools, plan mode, configurable approval modes, skills, checkpoints and subagents. Tool calling depends on model support.
- **Browser:** tabs, spaces, collections and a page-aware assistant docked beside the web; switch to a floating assistant when you want more room.
- **Local Creator (experimental):** local-model-assisted gameplay editing, FFmpeg renders, timestamped speech and a review gallery. [Creator setup](creator/README.md).
- **Local AI:** connect LM Studio, Ollama or a compatible custom endpoint, inspect model metadata and select loaded models from Local Model Studio.
- **Desktop control:** optional, experimental DeskDive integration with explicit screen access and action approvals.
- **Personal workspace:** Cookbook, Compare, Deep Research, Notes & Tasks, Documents, Email and Calendar. Persistent sessions, memory, hooks, background agents and scheduled tasks.

### Chat and browser

<p align="center"><img src="docs/screenshots/v2-chat.jpg" width="820" alt="Chat with the signature mint and cyan theme, a sample conversation, code block and composer"></p>

<p align="center"><img src="docs/screenshots/v2-browser.jpg" width="820" alt="Built-in browser start page with docked page-aware assistant and Signal background"></p>

### One model chooser across the workspace

Choose a provider, search its reported models, and select the model you want. The same picker is available in session headers and composers, the browser, workspace assistants, Compare/Council, Deep Research and task setup. A provider choice does not switch your session until you select a model. New sessions remember the last choice; Local Model Studio can switch your current session or start a new chat.

Cloud model choices are obtained from the selected provider’s authenticated catalog whenever available; a listed model is not proof that generation, tools or vision will succeed. Manual exact IDs are limited to compatible local/custom endpoints and Qwen when its catalog cannot be reached, and are explicitly marked unverified. The app never substitutes another provider or model automatically.

<p align="center"><img src="docs/screenshots/v2-model-picker.jpg" width="820" alt="Searchable provider and model selector in the chat composer with a preserved draft"></p>

### Make it yours

Ten curated themes: CodeMaxxing, Rune, Light, Paper, High Contrast Light, Ember, Rosé Pine, Tokyo Night, TUI and Cyberpunk Neon. Fourteen retired theme IDs still resolve if already saved, but they are no longer offered in the picker.

Choose from **Match theme, Signal, Aurora, Blueprint, Terminal and Minimal** in Settings → Backgrounds. Artwork is limited to Home and blank browser tabs, with optional gentle motion that respects your reduced-motion setting. Conversations and loaded web pages stay uncluttered.

<p align="center"><img src="docs/screenshots/v2-rune.jpg" width="820" alt="Rune theme with obsidian violet, antique gold, and moonlit iris palette"></p>

## Quick start with local AI

1. Install and launch CodeMaxxing.
2. Start a compatible local model server:
   - **LM Studio:** download and load a model, then start the server (default `http://127.0.0.1:1234/v1`).
   - **Ollama:** pull and run a suitable model, then use the local endpoint (default `http://127.0.0.1:11434/v1`).
   - **Custom:** set the actual OpenAI-compatible base URL in Settings → Providers. An API key is optional if the local server allows that.
3. Open **Local model studio** from Home or the sidebar. Select a model and start a Chat, Coding agent or Browser session.
4. For hosted providers, configure credentials in Settings → Providers instead.

<p align="center"><img src="docs/screenshots/v2-local-studio.jpg" width="820" alt="Local Model Studio with LM Studio, Ollama, custom provider, model discovery and loaded-model information"></p>

The studio reports quantization, context, capabilities and GPU allocation when the server provides them. A model listed by a server is not necessarily loaded, GPU-resident or tool-capable. Actual speed and memory requirements depend on the model, quantization, context and runtime. A local endpoint alone does not guarantee that a server never forwards traffic.

### Provider authentication

| Provider | Connection for CodeMaxxing chats | Model discovery |
|---|---|---|
| OpenAI / ChatGPT | [Continue with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source) on an eligible plan, or separate OpenAI API key | Account catalog |
| Anthropic (Claude) | Anthropic API key | API catalog |
| OpenRouter | [Official OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth) or OpenRouter API key (uses your OpenRouter credits) | Account-filtered catalog |
| Gemini | Google AI Studio API key | Gemini API catalog |
| Qwen | DashScope / Model Studio API key, with the region or plan URL matching the key | Provider catalog when supported; otherwise explicit exact ID |
| LM Studio, Ollama, Custom | Configured runtime, optional key for Custom | Server-reported models |
| GitHub Copilot | Official native GitHub Copilot workspace, not an ordinary chat provider | Native client model picker |

The old Qwen CLI token import is not a valid subscription integration; only an explicitly configured DashScope API key is imported. Google account sign-in for Email and Calendar is separate from the Gemini AI API. Removing an OpenRouter OAuth connection locally does not revoke the generated key remotely; use [OpenRouter Keys](https://openrouter.ai/keys) to revoke it. Cloud accounts and API usage are subject to the respective provider's access rules and billing. Qwen Coding/Token Plan keys are interactive-only and cannot be used for unattended scheduled or background tasks.

**Runtime telemetry:** local servers show actual reported context allocation and latest input token usage when available. Native reported generation speed is preferred; an observed rate is marked approximate and missing data stays unmeasured. An estimated context budget is not a runtime context capacity. Cloud TPS is hidden and cloud model capacity is only displayed when reported.

**Claude Pro / Max:** Expand **Workspaces** in the sidebar and open **Claude Code**. On Windows, choose **Install Claude Code** if the official client is not installed, and approve the native WinGet installer prompts inside the workspace. Alternatively, follow the [official Claude Code setup](https://code.claude.com/docs/en/setup). Choose a project folder or keep the dedicated default workspace, then select **Start Claude Code** and sign in inside the embedded official client. Claude Code owns its native model selection (/model), sessions (/resume), and tool permissions. CodeMaxxing never imports or refreshes Claude subscription tokens or persists the terminal transcript. The separate CodeMaxxing chat/workspace provider uses an Anthropic API key (separate usage billing). This distinction follows [Anthropic’s authentication guidance](https://code.claude.com/docs/en/legal-and-compliance).

**GitHub Copilot:** Under **Workspaces → GitHub Copilot**, install the official CLI if necessary, start it in a dedicated folder, then use its /login and /model commands. Its eligible account, sessions, model catalog and tool permissions remain with the native client. The older direct token method was retired; CodeMaxxing will not reuse old Copilot tokens. This is a separate official-client workspace, not a standard CodeMaxxing chat provider. See [GitHub’s installation instructions](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli).

## Desktop control (DeskDive beta)

<p align="center"><img src="docs/screenshots/v2-desktop-control.jpg" width="820" alt="Desktop control preview with setup, task prompt, explicit screen access and optional action permissions"></p>

The experimental **Desktop control** launcher on Home, the sidebar and the Desktop chip in the composer opens a scoped local screen assistant built on [DeskDive](https://github.com/lymvista/DeskDive), a separate MIT OR Apache-2.0 Rust project. It is not bundled or automatically downloaded.

1. Download and verify the appropriate [DeskDive release](https://github.com/lymvista/DeskDive/releases), select its executable (`deskdive.exe` on Windows), and review [upstream platform documentation](https://github.com/lymvista/DeskDive/tree/main/docs) for OS permissions. The app remembers the path and fingerprint; select it again if the binary changes.
2. Start LM Studio, Ollama or a custom **loopback** OpenAI-compatible server with a loaded model supporting both vision and tool calling.
3. Launch Desktop control and grant screen access for each task. Read-only is the default. If you opt into actions, each proposed click, scroll, text entry or key chord requires approval in CodeMaxxing. DeskDive's native review remains in force.
4. Stop at any time. CodeMaxxing closes the separate MCP connection and attempts DeskDive's stop command; use DeskDive's native stop control if stopping cannot be confirmed. Do not run another DeskDive automation concurrently.

Screen images are provided to the chosen loopback model as vision input, not stored in CodeMaxxing conversation history. Desktop tools are not available to ordinary chat, background agents or the remote API. Review DeskDive's own provider and recording settings separately. The integration has mock-backed tests; native OS automation and local model behavior need validation on the target machine.

## Other platforms and building from source

For the existing multi-platform release, refer to [GitHub Releases](https://github.com/MarcosV6/codemaxxing-desktop/releases/latest):

| Platform | Regular release asset | Local packaging |
|---|---|---|
| Windows x64 | Setup `.exe` or Windows `.zip` | `npm run electron:build:win` |
| macOS Apple Silicon | arm64 macOS `.zip` | `npm run electron:build:mac` |
| Linux x64 | `.AppImage`, `.deb`, `.tar.gz` | `npm run electron:build:linux` |

On macOS, the existing [Terminal installer](install-mac.sh) follows the latest regular release and verifies its checksum. On Linux, download the AppImage, mark it executable and launch it, or install the Debian package. Confirm the release and checksums before running an unsigned package.

**From source** (Node.js 22+, npm and Git):

```sh
git clone https://github.com/MarcosV6/codemaxxing-desktop.git
cd codemaxxing-desktop
npm ci
npm run electron:dev
```

The default clone follows `main`. To build the v2 beta source, check out `v2.0.0-beta.5` before dependency installation. Building locally needs the native toolchain for the selected platform; see [Building from source](docs/BUILDING.md). Development checks are `npm run typecheck`, `npm run lint`, and `npm test`. `npm run build:app` creates the app bundles without packaging; native packaging output is written to `release/`.

## Agent controls and data

- **Approvals:** `suggest` asks for edits and sensitive tools; `auto-edit` permits file edits but retains shell approvals; `full-auto` reduces tool approvals. Review your selected model, permissions and working directory before running an agent, especially in full-auto mode.
- **Reasoning:** off, low, medium, high or max when supported by the selected provider/model.
- **Sessions and memory:** local SQLite history, checkpoints, per-project memory/search and session management.
- **Tools and integrations:** MCP, reusable [Agent Skills](https://agentskills.io), lifecycle hooks, background agents and cron. Useful commands include `/diff`, `/status`, `/compact`, `/memory`, `/skills`, `/cookbook`, `/research`, `/settings` and `/help`.
- **Remote access:** optional HTTP/SSE API with revocable per-device pairing tokens. Keep it on trusted networks; see [Remote API documentation](docs/REMOTE_API.md).
- **Local-first, not inherently offline:** sessions are stored locally; requests go to the selected provider, and connected services may send data externally. Credentials use Electron's OS-backed encryption when available; review your platform's credential-storage behavior.

## Stack

Electron 43 · React 19 · TypeScript · Vite 7 · Zustand 5 · Tailwind CSS 3 · SQLite · Hono · electron-builder.

## Contributing and security

Read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting PRs. Report bugs with your app version, OS and reproduction steps. Avoid posting API keys, logs containing secrets, or private screenshots. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

[CodeMaxxing CLI](https://github.com/MarcosV6/codemaxxing) is the terminal sibling. The desktop ships its own port of the agent runtime rather than importing the CLI.

MIT · Built by [Marcos Vallejo](https://github.com/MarcosV6).


### Workspace overhaul (development preview)

See the [desktop workspace preview guide](docs/desktop-workspace.md) for the new navigation, chat permission modes, assistants and local scheduled tasks. These changes are under development and are not in the Beta 5 installer.

### Basalt runtime control (Beta 11 preview)

Open **Local models → Runtime control** on Windows. Locate an installed Basalt 0.11 release and select a .basalt file; the common %USERPROFILE%/Basalt layout is detected automatically. The 128K INT8 baseline uses the same format as the previously tested RTX 5070 setup. Start only when you have sufficient GPU headroom. Beginning with Beta 12, the shared model picker discovers the running Basalt instance and its reported model IDs (such as qwen4) automatically, without an API key or a manually entered URL. Choose **Basalt** in the model picker or open the Installed / reported tab to start a chat. Existing Custom connections and conversations remain intact. Stop the managed server to free resources; unload alone permits automatic reload on the next client request. Settings are written to CodeMaxxing’s separate managed config, not the installed Basalt config. External server processes are never terminated by the panel. Fully quitting CodeMaxxing stops its managed server. Longer contexts and alternate cache types remain experimental.
