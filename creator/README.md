# Local Creator (experimental)
A local-first workflow for turning recordings into edited episodes and vertical clips. This is a new **Local Creator** session from Home/sidebar; it retains its own mode and only accepts explicitly configured loopback model servers. It uses the existing agent approval system and ordinary shell tools for local execution. The local model server itself must be configured not to forward requests; no cloud upload or publishing is provided by the toolkit. Shell commands are still powerful: review approvals.

## Setup
- Python 3.10+ and FFmpeg/FFprobe on PATH.
- Qwen4-35B-A3B served by a local multimodal OpenAI-compatible server (e.g. Basalt), listening on an explicit local HTTP /v1 endpoint. In Settings → Providers → Custom, configure the exact endpoint and select the reported model ID. LM Studio and Ollama loopback endpoints are also supported. The direct toolkit currently expects a server that does not require an API key.
- For speech recognition, install faster-whisper and download a CTranslate2 Whisper model to an explicitly selected local folder beforehand. **The toolkit never downloads dependencies or model weights.** CPU transcription uses two threads; processing multi-hour footage may still take a while. Alternatively use a timestamped JSON transcript `[{"start":1.2,"end":3.4,"text":"clip this","track":0}]`. Vision without a transcript is sparse timestamp sampling, not reliable audio/event identification.
- Begin with a 2–5 minute scratch clip and a local model with vision and tool calling. Use a new project folder next to your recording, not the source folder itself.

## Workflow
From Local Creator, select the recording folder and local model; tell the agent what to edit. On Windows the packaged script is under the app's resources directory, exposed to approved shell commands as `%CODEMAXXING_CREATOR_SCRIPT%`. In source builds use `python creator/creator.py` (or `python3`).
The explicit command sequence below also works outside the UI (replace placeholders with your own locations):
```
python creator/creator.py check
python creator/creator.py inspect --source "recording.mkv"
python creator/creator.py prepare --source "recording.mkv" --project "Creator Project" --speech-tracks 1,2 --whisper-model "local-whisper-model"
python creator/creator.py plan --project "Creator Project" --endpoint http://127.0.0.1:8080/v1 --model qwen4 --vision
python creator/creator.py render --project "Creator Project" --audio-tracks 1,2,3 --gains 1,0.8,0.45 --review-name Review --outro "approved-outro.mp4"
```
Audio track indexes are examples, not defaults for all recordings. Inspect OBS tracks and select non-overlapping mic, Discord, gameplay streams. Default audio is track 0; otherwise specify indexes and gains. Default vertical render fits the whole image in 9:16; use `--crop-shorts` only when losing side UI is acceptable. Long jobs should use the agent's approved background command and status tools. Pause gaming before loading the model/rendering.

The preparation step records source metadata, timestamps, sampled frames and optional local transcripts. Preparation validates cached frames and local audio and repairs invalid generated caches. Planning samples across each window, keeps your brief in every ranking stage, validates final candidate IDs and requested format/durations, and checkpoints analysis. For strict output constraints pass `--format shorts --max-short-seconds 60` (or `--format episode --max-episode-seconds 600`). It saves an editable edit-plan.json; old analysis caches with different planner settings need to be archived first. Review and adjust it before rendering. Rendering creates a new output folder with MP4s, a local HTML review page, a thumbnail **frame**, upload-text draft and chapter timings, and validates durations. It never overwrites prior renders or the source. To revise, choose a new review folder and edit the plan deliberately. If an identical render was interrupted, repeat the exact command with `--resume`; it reuses only checksummed, validated outputs, quarantines invalid generated media, and preserves manual edits to the upload draft. Existing folders from older builds do not have a resume manifest and require a new review name.

## Boundaries
- Current toolkit is a single-recording pipeline, not a full nonlinear editing GUI. It does not generate custom artwork/music/SFX, native meme overlays/animated zooms, or guarantee automatic story quality. Reuse your own authorized outro; don't claim third-party content rights. The agent can still propose separate local workflows, with approval.
- No automatic posting, cloud inference, or sharing. Review clip quality/consent, audio mix, captions and platform requirements before posting.
- Real local model, actual gameplay, and Windows performance require user-side QA. Test suite uses synthetic footage and a mocked Qwen decision.
