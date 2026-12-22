---
id: ai-integration
title: AI integration — event assistant for members, drafting for admins
type: concept
tags: [ai, ki, assistant, event-assistant, llm, provider, ollama, openai, anthropic, gemini, openrouter, ask, chat, draft, editor, setup, mock]
sources: [ai/community.js, ai/editorial.js, routes/user.js, public/js/events/community-assistant.js, public/js/admin/editorial.js, test/aiEditorial.test.js, test/aiCommunity.test.js, e2e/aiCommunityState.spec.js, e2e/aiEditorial.spec.js, ai/client.js, ai/errors.js, ai/settings.js, ai/limits.js, ai/usage.js, ai/eventContext.js, ai/memberAssistant.js, ai/eventDraft.js, ai/draftFields.js, ai/providers/openaiCompatible.js, ai/providers/anthropic.js, ai/providers/mock.js, ai/providers/sse.js, ai/providers/callSignal.js, ai/providers/jsonHint.js, ai/providers/modelIds.js, ai/addressGuard.js, routes/eventAsk.js, routes/adminAi.js, routes/aiConnection.js, routes/setup.js, bot/ask.js, bot/commands.js, utils/askRefresh.js, utils/systemConfig.js, utils/systemValues.js, public/js/events/assistant.js, public/js/events/assistant-stream.js, public/js/admin/editor-assist.js, public/js/admin/system-ai.js, public/js/pages/setup.js, dev/mockMode.js, test/aiProviders.test.js]
depends_on: [configuration, data-model, security]
see_also: [bot, discord-integration, frontend-app, frontend-markup, routes-admin, routes-events, dev-mock-mode, testing]
---
# AI integration — event assistant for members, drafting for admins

> TL;DR: Optional (3.2.0). With `AI_PROVIDER` empty nothing changes: no bubble, no button, no `/ask`, no outgoing request. The optional dashboard assistant searches authorized sources. On the event page members ask questions about **one** event — chat bubble on the event page (streamed), `/ask` (German `/frage`) and „Frage stellen“ in Discord — and the answer comes only from that event's data. Admins describe an event in free text in the editor's „KI-Assistent“ panel; the AI returns a **patch for the form**, DEMS validates it like a manual save, and nothing is stored until the admin saves. Connection values are managed system keys (System › KI, setup step „KI (optional)“, or `.env`); behaviour lives in `aiSettings/config`. The browser only ever talks to DEMS; DEMS talks to the provider through global `fetch`. Dev mock mode uses the provider `mock` (no network).

## Providers (`ai/client.js`, `ai/providers/`)

| id | adapter | default base URL | key |
|---|---|---|---|
| `ollama` | OpenAI-compatible | `http://localhost:11434/v1` | not needed |
| `openrouter` | OpenAI-compatible | `https://openrouter.ai/api/v1` | needed |
| `openai` | OpenAI-compatible | `https://api.openai.com/v1` | needed |
| `gemini` | OpenAI-compatible | `https://generativelanguage.googleapis.com/v1beta/openai` | needed |
| `anthropic` | Anthropic Messages | `https://api.anthropic.com/v1` | needed |
| `mock` | `ai/providers/mock.js` | — | only with `DEV_MOCK=true` |

- `getAiClient({ admin, overrides })` → `{ chat({ system, messages, maxTokens, timeoutMs, json, onToken, signal }), listModels() }`. `admin: true` uses `AI_MODEL_ADMIN` (fallback `AI_MODEL`). `isAiConfigured()` = provider + model + key (except ollama). Env keys are read at call time.
- The OpenAI adapter sends `max_completion_tokens` and retries once with `max_tokens` after a 400; streaming is SSE (`ai/providers/sse.js`). JSON is asked for by prompt only (`jsonHint.js`), never by a provider JSON mode.
- Both streaming adapters pass the combined call signal to the SSE reader. Cancelling a chat or hitting a timeout closes the response body even if the HTTP transport stops observing the signal after the headers. The reader drops buffered events, releases its lock and unregisters the listener on exit. This also frees the studio chat slot when a provider stops sending data.
- `chat` takes an optional `idleTimeoutMs` (`ai/providers/callSignal.js`): the call then also aborts with `timeout` after that long without a stream chunk (timer restarts per chunk and before the first byte), while `timeoutMs` stays the total cap; an optional `firstByteTimeoutMs` replaces it until the first chunk (a long prompt takes time to process). DEMS's own calls pass neither. `testConnection(overrides, { env })` reads the given env instead of `process.env`. The plugin studio reuses `ai/` with its own settings (`ai.json` in its config folder, never `AI_*` env) and passes `idleTimeoutMs` and `firstByteTimeoutMs`: see [plugin-studio](../howto/plugin-studio.md).
- Errors are `AiError` with a code; `AI_ERROR_MESSAGES` (`ai/errors.js`) holds the German sentence per code. A network failure keeps the plain code of its cause as `detail` (e.g. `ECONNREFUSED`); a certificate Node does not trust (`SELF_SIGNED_CERT_IN_CHAIN`, …) is its own code `certificate` („Das Zertifikat des KI-Anbieters wird nicht anerkannt …“). Every failed call writes one line `KI-Anfrage fehlgeschlagen (<Mitgliederfrage|Entwurf|Textvorschlag|Verbindungstest|Modellliste>): <code> [HTTP <status>] [<cause>]` via `logAiFailure` — never question, answer, prompt or key; a certificate problem adds the hint `--use-system-ca`.
- `POST /api/admin/ai/test` / `models` and `POST /api/setup/ai/test` / `models` share `routes/aiConnection.js`: they try typed, unsaved values. A stored key is only reused for the stored provider **and** the stored endpoint (a typed different base URL gets no key). A refused address answers the model list with 400, every other failure with 502.
- Address guard: `getAiClient` hands the adapters `createGuardedFetch()` (`ai/addressGuard.js`). Before each request it refuses link-local addresses (`169.254.0.0/16` incl. the AWS/GCP/Azure metadata service, `fe80::/10`) and the known metadata hosts (`metadata.google.internal`, `metadata.goog`, `100.100.100.200`, `fd00:ec2::254`), written or resolved via DNS, plus every scheme but http(s) → code `blocked_address` („Diese KI-Adresse ist gesperrt …“); it sends `redirect: 'error'`, so a provider redirect fails as `unreachable`. `normalizeSystemValue('AI_BASE_URL')` refuses such a written address before it is stored. The model list keeps only id-shaped strings (≤ 200 chars, at most 1000, `ai/providers/modelIds.js`), so it relays no other text of an answer (audit 2026-11-20).

## Settings

- **Connection** (managed keys, group `ai`, applies live; [configuration](../ops/configuration.md)): `AI_PROVIDER`, `AI_BASE_URL`, `AI_API_KEY` (secret), `AI_MODEL`, `AI_MODEL_ADMIN`. Saved in System › KI (password dialog like the other groups) or by the setup wizard; `.env` locks them. A stored key belongs to its provider and address: a save that changes `AI_PROVIDER` (also to empty = AI off) or `AI_BASE_URL` without typing a new key removes it (`dropsStoredAiKey`, `utils/systemValues.js`), so it never follows to a new host; a key from `.env` stays.
- **Behaviour** (`aiSettings/config`, `ai/settings.js`, `GET/PUT /api/admin/ai/settings`, audit `UPDATE_AI_SETTINGS` with the changed keys only): `communityAssistant` (default off), `memberWeb`, `memberDiscord`, `adminAssistant`, `teaserEnabled` (default on), `teaserText` (≤ 120), `assistantName` (default „Event-Assistent“), `extraInstructions` (≤ 1000), `memberQuestionsPerHour` (default 20), `dailyQuestionLimit` (default 500, 0 = none).
- `isFeatureOn(name)` = configured **and** the switch is on. `GET /api/server-info` carries `ai: { memberAssistant, assistantName, teaserText, adminAssistant }` (never a key or model) → `state.aiInfo` in the browser; saving in System › KI asks again (`refreshAiInfo()`), so bubble and editor follow without a reload.
- Event field `aiNotes` (≤ 4000, editor step 1 „Zusatzinfos für den Event-Assistenten“): extra facts only the assistant reads; admin-only in answers, but **not a secret** — the assistant may pass it on.

## A member question

1. Web: `POST /api/events/:id/ask` `{ question ≤ 500, history ≤ 6 turns }` (`routes/eventAsk.js`, login + CSRF). Discord: `/ask` or the button → modal (`bot/ask.js`).
2. `prepareEventQuestion()` (`ai/memberAssistant.js`) runs every check that can refuse — feature on, event `active` and visible to the asker, limits (`ai/limits.js`: one question at a time, per hour, per day; web and Discord share them by user id) — and builds the prompt from `buildEventContext()` (`ai/eventContext.js`), in the sections „Beschreibung“, „Teilnahmebedingungen“ (access, roles, approval, deadlines), „Termin“ (dates in `TIMEZONE`, location), „Plätze“ (places, waitlist, slots), „Formular“ and „Zusatzinfos“ (`aiNotes`); the model names the section it used. Never other members, never the asker's name or id, never check-in codes.
3. `run({ onToken, signal })` calls the provider (≤ 400 output tokens, 60 s). An answer that is only a „Quelle:“ line (or nothing) is refused with the „nicht erreichbar“ sentence on both channels, never shown empty. The web streams `token` events, then `done` with `source` (the model's last line „Quelle: …“ is cut off and shown as a chip); refusals before the stream are JSON (400/404/429), errors after it an `error` event with one German sentence. A closed tab aborts the upstream request; the busy lock is always released.
4. Discord answers ephemerally, cut to 2000 characters, with `allowedMentions: { parse: [] }` and a link via `buildEventUrl(id)`.
5. `recordUsage()` counts per day (`aiUsage/<YYYY-MM-DD>`, kept 90 days). No question or answer text is stored or logged.

## Community questions

The dashboard offers the separate assistant only when the provider and `communityAssistant` are enabled. The ordinary links to events and appointments work independently. `POST /api/user/ask` accepts a question of at most 500 characters and one scope. It shares the event assistant's quota, busy flag, usage counters and 60-second timeout.

- `events` excludes hidden or private dates and checks compound role and attendance requirements on current, discoverable events. The separate `week` choice intersects those events with the viewer's confirmed dashboard week. After the model selects its matches, both scopes reload the selected events and drop sources that changed or became inaccessible while the request was in flight.
- `games` checks the enabled Spielersuche plugin, bans and current seats. `rules` and `faq` use the published MiniPage projection for this viewer, including its role filters.
- Only bounded source texts and the question go to the model as data. It selects up to six indices from at most 40 candidates. DEMS renders the authorized source texts and internal links itself. A missing match gives an explicit fallback. The provider cannot assert capacity or perform an action. Source selection runs afresh for every request. No previous conversation is sent, and a change of account or route clears the UI.

## An admin draft

1. Editor panel (`public/js/admin/editor-assist.js`; „KI-Assistent“ in the editor's top bar, or „Mit KI erstellen“ on the admin dashboard, which opens a new event with the panel open) → `POST /api/admin/ai/event-draft` `{ message ≤ 2000, draft, history }` (60 requests per admin and hour; feature off → 404).
2. `draftEvent()` (`ai/eventDraft.js`) gives the model today's date and time zone, the field description of `describeDraftFields()` (from the validators' own limits), guild roles and channels, templates, the last 10 events and the current draft — admin-visible data only, marked as data. Answer: `{ patch, reply, questions ≤ 3 }`.
3. `sanitizePatch()` (`ai/draftFields.js`) keeps own keys of `ALLOWED_DRAFT_FIELDS` (template fields without the banner + the four dates + `aiNotes`; never `status`, `checkinCode`, series fields — a dropped one adds „Felder wie Status oder Banner setze ich nicht …“ to the reply), converts local `YYYY-MM-DDTHH:mm` to ISO, drops unknown role and channel ids. The merged draft runs through `checkEventFields`, and dates of the patch must not lie in the past; one repair call gets the German errors; whatever still fails is removed and named („Nicht übernommen: …“).
4. The browser compares the original form with each suggestion. Only an explicit acceptance applies a patch with `applyDraft` and marks changed fields. A changed form invalidates the response. Undo restores the previous values and preserves unrelated edits. Field helpers use `POST /api/admin/ai/text` with `event-idea`, `improve-description` or `suggest-ai-notes`.

### Editorial proposals

Full admins with `adminAssistant` enabled can request `POST /api/admin/ai/proposal`. The server validates the task and source, uses the shared administrator quota and returns only `{ text }`. The browser offers a comparison and one undo on the same field. An edit invalidates an outstanding response. Saving a page, publishing a post and sending an announcement remain independent actions.

| Kind | Source and destination |
|---|---|
| `website` | Current title, text or Markdown block. The ordinary block validator checks the output. |
| `news` | Current article text. Validate with the post editor rules. |
| `announcement` | Event title and date plus the current intro. No mentions or links in the proposed intro. |
| `feedback` | Only count and mean of at least three ratings, after event end and only with the feedback plugin enabled and feedback selected on the saved report draft. The proposal targets the report summary. |
| `insights` | Server-computed numeric totals for a supported time range. No member, category or event rows. The editable note exists only in this view. |

## Where it lives

| Part | Files |
|---|---|
| provider layer, settings, limits, usage | `ai/` |
| web question (stream) | `routes/eventAsk.js` (mounted before `routes/events.js`; does not inherit its `router.param('id')`, the service checks the event), `public/js/events/assistant.js`, `assistant-stream.js` |
| Discord | `bot/ask.js`, `/ask` in `bot/commands.js`, button in the announcement (`bot/messages.js`); `refreshAskFeature` re-registers commands and announcements when `memberDiscord` flips (`utils/askRefresh.js`, in the background) |
| admin API | `routes/adminAi.js`, `routes/aiConnection.js` |
| editor | `public/js/admin/editor-assist.js` (panel `#event-editor-assist`) |
| System › KI | `public/js/admin/system-ai.js` + the `ai` group of `system.js` |
| setup step | `routes/setup.js` (`/ai/test`, `/ai/models`, AI fields of `/complete`), `public/js/pages/setup.js` (step `ai`) |

## Testing

- Dev mock mode sets `AI_PROVIDER=mock`, `AI_MODEL=mock-1`: member answers are „Mock-Antwort: <question>“ with the source „Beschreibung“; a draft answers `{ patch: { title: <message> }, reply: 'Dein Vorschlag ist bereit.' }`.
- Unit and route tests: `test/ai*.test.js`, `test/eventAssistantView.test.js`, `test/editorAssistView.test.js`, `test/systemAiView.test.js`, `test/setupRoutes.test.js`, `test/setupView.test.js`. Adapters are tested against a local `http.createServer` fake.
- Browser: `e2e/eventPage.spec.js` (chat, teaser, phone), `e2e/wizard.spec.js` (editor panel), `e2e/admin.spec.js` (System › KI; the switch test starts its own server because the switch is shared state), `e2e/csp.spec.js` (open chat), `e2e/setup.spec.js` (skip the step).

## Gotchas

- An admin-set `AI_BASE_URL` may point at a loopback or private address (Ollama on the LAN is the point), never at a link-local or metadata one; only admins and the setup session can set or test it ([security](security.md)). The guard resolves the host itself and fetch resolves it again, so DNS rebinding between both is not covered.
- The key is stored in plain text in `systemSettings/config` like the other secrets; it never appears in an answer, a log line or the audit log.
- An old „Frage stellen“ button or an open event page after the AI was switched off gets „Der Event-Assistent ist gerade ausgeschaltet.“ (web: 404 with that sentence as a toast); the bubble is gone on the next page load.
- Windows with an antivirus that inspects HTTPS (Kaspersky): Node does not trust its certificate, calls fail now and then (log code `certificate`, the connection test may pass by chance); start DEMS with `node --use-system-ca` ([known-issues](../reference/known-issues.md)).
- Prefer models without reasoning („thinking“): for OpenAI o-series/gpt-5, Gemini 2.5 and Ollama thinking models the token limit includes the reasoning, so the member cap of 400 tokens can leave no answer („nicht erreichbar“). The connection test counts a successful answer without text as connected for that reason.

## Spielersuche

`/spielersuche-admin ki` manages the optional private-room assistant (status, on/off and prompt). It uses the configured DEMS provider, memberDiscord switch, per-member and daily quotas, and usage accounting. Administrator opt-in is required. The bot limits responses to current participants in managed private rooms. The default input is a direct mention alone. For random triggers and history, set DISCORD_GROUP_CHAT_CONTENT=true after enabling Message Content in Discord, restart, and configure the probability and history length in System → Plugins. No plugin subscription is required. The configured AI provider may bill for requests.
