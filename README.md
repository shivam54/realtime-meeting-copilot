# TwinMind - Live Suggestions Web App

Implementation for TwinMind real-time meeting copilot.

The app listens to live mic audio, transcribes in rolling chunks, generates exactly 3 contextual suggestion cards, and streams detailed answers in chat. The project is optimized for prompt quality, context selection, low latency, and clean maintainable code.

## Submission links

- Deployed URL: `https://realtime-meeting-copilot.vercel.app/`
- GitHub repo: `https://github.com/shivam54/realtime-meeting-copilot`

## What this app does

- 3-column layout matching the requested UX:
  - left: mic + transcript
  - middle: live suggestions (exactly 3 per refresh)
  - right: chat for clicked suggestions and typed questions
- Auto refresh every ~30 seconds while recording
- Manual refresh button (flush/update transcript first, then suggestions)
- Session export (transcript + suggestion batches + chat history with timestamps)
- Settings page for API key, prompts, context windows, and generation knobs

## Required models and provider

All generation and transcription use Groq, per assignment:

| Use | Model ID |
|---|---|
| Speech-to-text | `whisper-large-v3` |
| Live suggestions | `openai/gpt-oss-120b` |
| Detailed answers + chat | `openai/gpt-oss-120b` |

## Tech stack

- Next.js 15 (App Router)
- TypeScript
- Tailwind CSS 4
- Zod validation for strict structured suggestions
- Browser MediaRecorder API for mic capture
- Streaming chat via OpenAI-compatible SSE

## Architecture

### Client flow

1. Start mic with `MediaRecorder` in ~30s chunks
2. Upload chunk to `/api/transcribe`
3. Append transcript chunk with timestamp
4. Generate new suggestion batch from `/api/suggestions`
5. Show newest batch at top, keep older batches below (faded)
6. Click suggestion to stream expanded answer in chat via `/api/chat`

### API routes

- `app/api/transcribe/route.ts`
  - proxies audio to Groq transcription endpoint
  - normalizes file metadata for better media compatibility
- `app/api/suggestions/route.ts`
  - requests strict JSON suggestions
  - validates exactly 3 cards with Zod
  - retries when JSON generation truncates
  - repairs malformed model output once
  - deterministic fallback to 3 cards if still invalid
- `app/api/chat/route.ts`
  - streams LLM response to client for low time to first token

## Prompt and context strategy

### Live suggestions

- Uses 2 context blocks:
  - `PRIORITY`: most recent transcript chunk (what just happened)
  - `RECENT`: bounded rolling window for continuity
- Enforces variety and utility:
  - exactly 3 suggestions
  - mixed kinds (`question`, `talking_point`, `answer`, `fact_check`, `clarify`)
  - previews useful even if not clicked
- Adds `anchor` field:
  - short verbatim phrase from transcript to increase trust and grounding

### Detailed answers and chat

- Separate system prompts for:
  - clicked suggestion expansion
  - direct user chat
- Full transcript context (bounded by settings)
- Explicit anti-fabrication behavior:
  - if transcript lacks evidence, say what is missing and what to verify

## Latency and responsiveness work

- Chat uses streaming SSE for fast first token
- Suggestion output token cap is configurable (`maxSuggestionTokens`)
- Pipeline is serialized to preserve chunk order and avoid race conditions
- Real-time UI state indicators:
  - `TRANSCRIBING`, `GENERATING...`, `STREAMING...`
- Loading skeletons for suggestions
- Auto-scroll transcript and chat to latest content

## Reliability improvements added

- Handles browsers where mic APIs are unavailable with clear error messages
- Secure context checks for microphone support
- Audio MIME normalization for transcription uploads
- Graceful behavior when a chunk is invalid:
  - continue session
  - keep generating suggestions from existing transcript
- Transient warnings shown as amber status strip (auto-hide), while hard errors stay red
- Handles double-encoded JSON model outputs
- Handles cases where model returns fewer than 3 suggestions

## Settings

User-editable in `/settings`:

- Groq API key (user-pasted, no hard-coded key)
- live suggestion prompt
- detailed answer prompt
- chat prompt
- live context window
- detailed answer context window
- chat context window
- suggestion temperature
- chat temperature
- max suggestion output tokens
- max chat reply tokens

## Export format

Export button downloads JSON including:

- transcript chunks with timestamps
- every suggestion batch with timestamps
- full chat history with timestamps

This is intended for assignment reviewer evaluation.

## Local development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`, go to `Settings`, paste Groq API key, save, and test end-to-end.

If you have old saved prompts, click `Reset defaults` in settings to pick up latest tuned prompts.

## Build and run

```bash
npm run build
npm run start
```

## Deployment (recommended: Vercel)

1. Push repo to GitHub
2. Import project in Vercel
3. Deploy with default Next.js settings
4. Verify public URL:
   - paste Groq key in settings
   - record/transcribe
   - generate suggestions
   - click suggestion to stream detailed answer
   - export session JSON

## Project structure

- `app/page.tsx` - main app screen
- `app/settings/page.tsx` - settings UI
- `components/TwinMindApp.tsx` - primary client workflow and UI state
- `app/api/transcribe/route.ts` - Groq Whisper proxy
- `app/api/suggestions/route.ts` - suggestion generation, validation, recovery
- `app/api/chat/route.ts` - chat streaming proxy
- `lib/default-settings.ts` - tuned defaults and prompt text
- `lib/context-window.ts` - transcript windowing logic
- `lib/parse-suggestions.ts` - robust JSON parsing for model output
- `lib/client-api.ts` - client API calls and stream parsing
- `lib/types.ts` - shared schema/types

## Tradeoffs

- 30-second chunk cadence follows assignment and Whisper long-form behavior
- API proxy layer adds one hop but improves key handling and centralized recovery logic
- Reliability safeguards (repair/retry/fallback) may occasionally trade perfect purity for continuity, which is preferable during live meetings
