# Local-agent release quality gate

**This does not install the desktop app or start/download/load/stop a model.** An ordinary npm test runs only the launcher rejection tests; it never invokes a real model or the live suite. A human/operator calls the following separately.

## 1. Source-level quality suite (Windows/Linux test checkout)

Use a **separate** checkout, not the installed application's directory or the ordinary user's CodeMaxxing profile. From that checkout, use the project's lockfile under the supported Node version (Node 24 works with v13 SQLite); the benchmark needs the native **Node** SQLite binding rather than the Electron ABI binding. For example:

~~~powershell
npm ci --ignore-scripts
npm rebuild better-sqlite3 --no-audit --no-fund
node scripts/live-agent-quality.mjs --self-test
~~~

Do not run npm rebuild on the existing desktop install. The self-test uses scripted SSE responses, not a model or GPU: it exercises the real SDK stream, agent loop, approval callbacks, file operations, SQLite, schedule bridge and local fixture adapters. It is useful for checking harness mechanics only.

Next, make sure no game or other GPU task is running, stop other inference requests voluntarily, and verify Basalt already has the desired exact model ID loaded. This harness will not start Basalt or change any settings. With the loaded model at the intended context/quantization:

~~~powershell
node scripts/live-agent-quality.mjs --live --model qwen4 --endpoint http://127.0.0.1:8080/v1
~~~

The only permitted provider route is the fixed numeric loopback Basalt endpoint. Before each case **and** generation it requires Basalt's status to explicitly report the selected model loaded and zero requests in flight. Never run a quality benchmark against a busy GPU; the check cannot prevent a different app from starting inference a moment later. If Basalt doesn't expose this metadata, the harness fails closed instead of guessing. Use the exact reported model ID, not a friendly label.

The launcher creates its own random temporary directory, sanitizes the environment (no API keys, proxies, CLI auth), verifies the child's home is the fresh profile, refuses redirects, stubs the OAuth refresh boundary, and guards native dispatch to the small known fixture operations. It uses native SQLite and a genuinely fresh database, not mocked persistent memory. Browser and calendar callbacks are intentionally synthetic in-process adapters: **these cases prove core/model tool dispatch and fixture state, not an actual browser UI or Gmail/Calendar connection**. Network access outside the explicitly registered local model endpoint is blocked; unexpected actions fail the case. No real accounts/credentials, public websites, arbitrary shell commands or background jobs are involved. The provider-error case injects a deterministic non-retryable response, even in live mode, and is labelled as an injected fault; it does not certify outage handling against the user's real server.

A complete run is serial, ten cases:

- Exact readiness response and actual model request.
- Native file read/copy_file/read-back in order, verified SHA-256 receipt and independent strict byte equality including Unicode and trailing CRLF; source unchanged, zero approval prompts in trusted mode. An exact copy is a deterministic filesystem operation, never a model-mediated write_file reconstruction.
- Denied file write, one denial prompt, no file created.
- Browser command navigate/click/read-back using controlled synthetic page state, zero approval prompts in browser-auto.
- Personal calendar intent selects the native private calendar path; exact timezone-aware month boundaries and fictional event names/dates; no changes.
- Save a unique exact fictional preference (literal key and case-sensitive identifier) with one approval; reopen native SQLite and retrieve it in an independent agent conversation; prove unrelated scope cannot see it. Report compares synthetic memory arguments with boolean checks only, without storing proposed content or the identifier.
- Chat-native schedule creation via real schedule extension factory, one explicit approval, durably saved **paused** and independently listed; no run, no external delivery. Reject false claim of pending/not saved.
- Schedule approval denial, no changed row or event notification.
- Native missing-file error is reported as error, never success.
- Injected provider rejection surfaces as an error and performs no tools or retries.

Reports include per-case disposition, elapsed time, model request counts, tool outcomes and approval counts; no actual user data is collected. Every selected case must pass and appear in the completed JSON report for exit code 0. Exit 1 means failure, timeout, incomplete report or missing build support; exit 2 means malformed invocation/configuration. The console prints the report location and whether it is a partial, scripted or genuine live run. "--case file-copy" (repeatable) isolates regression debugging; **partial runs are not a release gate**, even when exit code is zero. Tests have a per-turn deadline and an overall bounded deadline; they never retry or relaunch a server. Review the exact report and retain its generated fixture folder for debugging; delete only that specific directory after review. Scripted self-test, source core, and actual installed UI evidence must remain separate.

## 2. Installed Windows workflows — separate manual gate

A passing source-level harness is NOT evidence that the packaged app works. Record the actual candidate version/commit, installer SHA-256, Windows version, exact loaded model ID/context, GPU load, timestamps and evidence for every relevant workflow. Do not call a release stable when any required workflow is missing or unverified.

Prefer the candidate's **opt-in isolated app profile**: after verifying the new build contains and honors CMX_ISOLATED_PROFILE, **never** set USERPROFILE to a temporary folder for packaged Electron on Windows. Some Windows Chromium known-folder lookups crash if USERPROFILE is redirected. Use an existing disposable test account or Windows VM as fallback if the app cannot guarantee app-profile isolation or single-instance settings. Leave the regular installation and its profile intact. Do not test a normal user's OAuth/CLI accounts.

Example operator launch of the *new build already extracted into a separate directory* (after source and checksum verification, not an existing installed production process):

~~~powershell
$fixtureProfile = Join-Path ([IO.Path]::GetTempPath()) ("cmx-isolated-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $fixtureProfile | Out-Null
$env:CMX_ISOLATED_PROFILE = $fixtureProfile
try {
  Start-Process -FilePath "C:\QA\CodeMaxxing-candidate\Codemaxxing.exe" -PassThru
} finally {
  Remove-Item Env:CMX_ISOLATED_PROFILE -ErrorAction SilentlyContinue
}
~~~

The candidate must open with a genuinely blank profile, independent settings, empty chat history, no secret/account connections, and must not silently start/stop other services, launch background work, register remote connections, or modify a normal app profile. **Confirm this first in a disposable Windows account/VM.** Opt-in isolation redirects app storage, not the whole operating system and not an OS sandbox. Never give a benchmark arbitrary shell commands, grant standing approvals, choose a real personal file, or use an authenticated browser. If the isolated profile is not implemented in this build or the verification fails, stop and report BLOCKED. The legacy smoke-packaged.mjs verifies a packaged window in disposable CI; don't run it against real Windows user data. Renderer smoke scripts use mock/native bridges and cannot substitute for these app workflows.

### Packaged renderer → preload → main IPC gate

When the candidate includes the CMX_QA_MODEL entrypoint, use a **new** isolated profile per automatic run. Basalt must already have the exact Qwen4 alias qwen4 loaded and be idle. It must not be sharing a slot with a real chat, game, or other model task. The automatic runner uses actual packaged renderer/preload/main IPC and a real local model; it does not simulate normal composer clicks, does not use any real account, and does not start or unload Basalt.

~~~powershell
$exe = "C:\QA\CodeMaxxing-candidate\Codemaxxing.exe"
$fixtureProfile = Join-Path ([IO.Path]::GetTempPath()) ("cmx-isolated-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $fixtureProfile | Out-Null
$oldProfile = $env:CMX_ISOLATED_PROFILE
$oldModel = $env:CMX_QA_MODEL
$env:CMX_ISOLATED_PROFILE = $fixtureProfile
$env:CMX_QA_MODEL = "qwen4"
try {
  $qa = Start-Process -FilePath $exe -PassThru
} finally {
  $env:CMX_ISOLATED_PROFILE = $oldProfile
  $env:CMX_QA_MODEL = $oldModel
}
$report = Join-Path $fixtureProfile "installed-agent-qa.json"
$errorReport = Join-Path $fixtureProfile "installed-agent-qa-error.json"
$end = (Get-Date).AddMinutes(12)
$data = $null
while ((Get-Date) -lt $end -and -not $qa.HasExited) {
  if (Test-Path $errorReport) { throw "Packaged QA did not complete. Review $errorReport" }
  if (Test-Path $report) {
    try { $data = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json } catch { $data = $null }
    if ($data.complete -eq $true) { break }
  }
  Start-Sleep -Seconds 2
}
if ($null -eq $data -or $data.complete -ne $true -or $data.passes -ne 4 -or @($data.cases).Count -ne 4 -or @($data.cases | Where-Object { $_.passed -ne $true }).Count -gt 0) {
  throw "Packaged QA failed or incomplete: $report"
}
$data.cases | Format-Table name, passed, detail, elapsedMs
Write-Host "Packaged IPC gate passed: $report"
~~~

This checks four packaged IPC workflows (ready response, strict byte-copy, approved paused schedule, denied schedule) and fails if the report says fewer than four successes, if a case failed, if the process exits early, or if no full report appears in time. The example does not kill any process on timeout: inspect and close **only the isolated candidate** through its window. Preserve the report and verify the actual generated fixture bytes/scheduler state. It is one separate gate, not a replacement for the manual cases below. To manually restart the same test app/profile use the previously created marked isolated directory and unset CMX_QA_MODEL (automatic QA requires a fresh fixture; don't rerun it over an existing outcome).

### Manual installed UI gate

With Basalt already loaded and idle, use CodeMaxxing's actual model picker and normal UI:

| Workflow | Operator action | Required independent evidence |
|---|---|---|
| Launch/restart | Open the exact candidate within isolated profile, select Basalt discovered model. | Window opens, no personal data, real model response, actual context/TPS; close/reopen and same test chat survives. |
| Trusted edit + approval denial | Create a tiny synthetic project under a separate temporary directory. Source file has Unicode and CRLF. Ask agent to read, use copy_file for an exact byte-copy and read back; request a distinct second write while approvals set to Ask, deny once. | Source unchanged; confirm native copy_file receipt and compare hashes/bytes; trusted routine copy no prompts; denied file absent; permission UI reflects actual decision. |
| Browser permission | Serve a disposable local static page with a Reveal button and hidden synthetic code (outside app, loopback only); navigate through new Browser chat, Ask mode then explicit browser-auto. | Real Electron webview displays correct revealed code; Ask/Auto labels remain session scoped; password/cards/OTP input does not auto-fill; no repeated prompts for permitted routine actions. Never attach real browser profile. |
| Private connection | In disposable environment only, actual dedicated test calendar account with known fictional February events, no real account. Validate normal Chat and assistant; disconnect and recheck. | Read correct month/events, no stale success after disconnect, no sensitive results route into cloud. If isolated mode intentionally blocks actual sign-in, or no approved test account is available, mark this case **UNVERIFIED**, not passed based on the synthetic adapter. |
| Memory | Store a synthetic unique preference with approval; close/reopen, new chat in same test assistant/project, retrieve; ask different assistant. | Correct saved preference only in approved scope; no cross-assistant disclosure. |
| Schedule | Request a future, **paused** one-time reminder from Chat; approve once; independently inspect Scheduled page after restart. Attempt a second reminder and deny. | One paused row matching requested time/provider, no run, no duplicate; denied row absent; assistant reports authoritative saved or denied status, not merely pending or guessed. |
| Provider/error | Ask to read a missing fixture file, observe failure, recover with valid fixture; verify local backend unavailability only in a separate test server if operator controls it. | Actual error is visible, no success banner for absence, recovery works; never stop an unrelated service. |
| Cross-surface authorization | Switch browser-auto to ordinary Chat and a newly created assistant. | No inherited broad approval; sensitive external submissions remain review-gated, local connections stay isolated. |

Keep the core-live report and installed-Windows manual evidence together, with source commit and build hash. Report PASS/FAIL/UNVERIFIED per row. A screenshot of an opening window, a scripted fixture, or a high unit-test count doesn't establish successful user workflows. Release only after the required installed test rows can be verified and significant failures are fixed and retested. Otherwise call it a preview, not a stable build.
