# Decisions

Decisions that shape maintenance, with the reasoning and the trade-offs
accepted. Behavior differences from the Go implementation are listed in
[migration](migration.md#behavior-changes).

## Runtime and language

- **Node.js 26 LTS, native ESM.** Node 26 runs TypeScript directly by stripping
  types, so `npm run dev` needs no build step or loader. Production runs the
  compiled `dist/` output.
- **TypeScript 6.0, not 7.** TypeScript 7 ships no classic compiler API, and
  typescript-eslint supports TypeScript below 6.1 only. Revisit once
  typescript-eslint supports 7; TypeScript 7.0.2 already type-checks the
  project without errors.
- **Erasable syntax only** (`erasableSyntaxOnly`): no enums, namespaces or
  parameter properties, so type stripping and `tsc` produce the same program.
  Imports use `.ts` extensions, rewritten to `.js` on build.
- **Strict compiler settings**, including `exactOptionalPropertyTypes` and
  `noUncheckedIndexedAccess`, plus type-aware typescript-eslint
  (`strictTypeChecked`).

## Architecture

- **Ports and adapters.** The playback engine depends on interfaces
  (`TrackResolver`, `TrackSuggester`, `VoiceConnector`/`AudioSession`,
  `PlaybackObserver`, `Logger`), not on discord.js, YouTube or FFmpeg. That
  allows deterministic tests of the hardest logic (ordering, cancellation,
  races) and keeps library churn out of `application/`.
- **Constructor injection, composed in `main.ts`.** No DI container and no
  singletons. The object graph is small enough to read in one file.
- **Commands are thin adapters.** Definitions (data sent to Discord) are
  separate from handlers (execution). The registry is an explicit list, not
  file-system discovery. Message commands, in a message's Apps menu, share the
  slash commands' path: refuse before deferring, defer, then reply. Reading a
  message they target needs no Message Content intent.
- **Playback is observed, not polled.** `GuildPlayer` reports to its
  `PlaybackObserver`s, synchronously and in turn, and logs anything one of
  them throws without skipping the rest, so neither the player card nor the
  metrics can change or break playback. The application layer stays free of
  discord.js and Prometheus.
- **Typed error hierarchy** rooted at `SaturnError`. `UserInputError` and
  `ExternalServiceError` are mapped to replies in one place
  (`userErrorMessage`). Anything else gets a generic reply and is logged as an
  error; a button or picker that fails before it was answered gets the generic
  reply privately, so no press ends in Discord's "This interaction failed".
- **Errors are private plain text.** An error, or a control that changes
  nothing, concerns only the member who asked, so it is ephemeral and carries
  no embed. A deferred reply cannot become ephemeral, so a handler can
  `refuse` a command first, from what the interaction carries, without I/O.
  A private reply found after deferring deletes the public "thinking…" reply
  and follows up privately; when Discord refuses the deletion, it edits the
  public reply instead, so the member always gets an answer.

## Dependencies

Every runtime dependency has one purpose. Versions are pinned exactly
(`save-exact`) and installed from the lockfile with `npm ci`.

| Package                 | Purpose                    | Why this one                                                                                                                                            |
| ----------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discord.js`            | Gateway, interactions, API | The maintained, typed Discord library for Node.js. `@discordjs/rest` comes with it.                                                                     |
| `@discordjs/voice`      | Voice connections, audio   | Official voice implementation. It encrypts with Node's built-in AES-256-GCM and bundles the DAVE library, so no sodium or Opus native module is needed. |
| `@distube/ytdl-core`    | YouTube metadata, streams  | Maintained fork of the abandoned `ytdl-core`. Hidden behind `TrackResolver`, so it can be replaced without touching playback.                           |
| `pino`                  | Structured JSON logs       | Fast, small, with built-in redaction.                                                                                                                   |
| `@prometheus-io/client` | Prometheus metrics         | The official successor of `prom-client`, which is deprecated in its favor. Same API.                                                                    |

Not used: `dotenv` (Node's `--env-file`), `glob` (explicit command registry),
`ffmpeg-static` (system FFmpeg), Opus and sodium native modules (see above),
`ts-node`/`tsx` (native type stripping), and the Prisma, axios, yt-search and
node-vibrant dependencies of the historical TypeScript branch.

**YouTube risk.** Extraction depends on YouTube's undocumented behavior.
Expect breakage when YouTube changes, and `BOT_CHECK` refusals from datacenter
IP addresses. An optional signed-in cookie answers YouTube's request to sign
in, at the risk of YouTube suspending the account. Keep `@distube/ytdl-core` current, and swap the
resolver if it stops being maintained.

## Playback engine

- **One FFmpeg process per track**, reading the source stream on stdin and
  writing 48 kHz stereo Ogg/Opus to stdout. `@discordjs/voice` demuxes the Ogg
  pages and sends the Opus packets as they are, so no audio is encoded in
  JavaScript. FFmpeg handles any input codec YouTube serves.
- **Opus is copied, not encoded again** (`OPUS_PASSTHROUGH`, on by default).
  YouTube's preferred formats are stereo Opus in WebM, which FFmpeg moves into
  Ogg pages with `-c:a copy`. On 180 s of 130 kbit/s Opus with FFmpeg 7.1, the
  copy took 0.13 s of CPU against 2.6 s to encode (about 0.07% against 1.5% of
  a core per stream) at the same 50 MB peak memory, and it keeps the audio
  from losing quality to a second lossy encoding. The trade-off: copied audio
  keeps YouTube's bitrate (about 130–160 kbit/s) instead of the channel's.
  Lavaplayer sends YouTube's Opus frames the same way, which relies on them
  being 20 ms, the duration `@discordjs/voice` sends each packet for. Other
  codecs, and every source with `OPUS_PASSTHROUGH=false`, are encoded at the
  channel's bitrate.
- **Seeking cuts in FFmpeg.** A source opened at a position may start at the
  part of the file that holds it (YouTube sends the file's header and seek
  index, then the cluster holding the position) but keeps the file's
  timestamps. FFmpeg then drops what comes before the position with
  `-copyts -ss`, to the packet, whether it copies or encodes.
- **One Opus packet per Ogg page** (`-page_duration 20000`). FFmpeg's default
  page holds a second of audio, so no audio leaves FFmpeg until a second of it
  is encoded: fed the first 20 kB (1.2 s) of a 130 kbit/s Opus stream, it
  wrote only the stream headers in 2 s, against audio after 50–100 ms with
  20 ms pages. On complete input the first packet arrives 25–45 ms sooner.
  Page headers add about 1.4 kB/s, only on the local pipe.
- **Bitrate** follows the voice channel's bitrate, clamped to 8–128 kbit/s.
- **Audio format preference:** audio-only over muxed, then Opus, then the
  highest bitrate. DRM formats are excluded.
- **A query that is not a link searches YouTube** and plays the first of up to
  five results that is not an upcoming premiere, so users need not leave
  Discord to find a link. Only text with a scheme (`https://…`) or starting
  with a YouTube host is read as a link, so `Artist: Song` or `AC/DC` search.
  The search and the metadata lookup share the 20 s deadline.
- **Playlists are looked up lazily.** Listing a playlist is one request;
  looking up each of 100 videos at once would take minutes and risk YouTube's
  rate limit. A video is looked up when it is preloaded or its turn comes, so a
  long playlist costs one lookup per song that plays. The listing's title,
  duration and artwork are enough for the queue and the start estimates until
  then. A lookup that fails for a preload is tried once more at the video's
  turn, since the failure may be transient; one that fails at its turn skips
  the video, without retrying.
- **Only playlist pages are playlists.** A watch link with `&list=` is a video
  someone is listening to, so it plays that video, as before. Mixes and
  account lists are refused: YouTube generates them per session or account,
  and the bot has neither.
- **Streams open shortly before the track starts**, not when it is
  requested. YouTube stream URLs expire, and a long queue would otherwise hold
  dead URLs and open connections. Only the next track is preloaded: its stream
  and FFmpeg start 15 s before the current track ends, by playback position,
  so a pause delays it. It then starts without waiting for YouTube or FFmpeg;
  the gap between tracks dropped from 55 ms plus YouTube's first-byte time to
  under a millisecond, besides the 100 ms of silence `@discordjs/voice` ends
  every track with. A queue edit switches the preload, and a preload that
  failed is opened again when its track starts. Tracks of unknown length,
  such as live streams, preload nothing.
- **FFmpeg is verified at startup** (binary present, `libopus` available), so a
  broken installation fails the process immediately instead of on the first
  `play`. An audio resource is also built once at startup: @discordjs/voice
  probes FFmpeg with a synchronous `ffmpeg -h` the first time it builds one,
  which blocks every guild for about 100 ms.
- **Stall tolerance:** up to 1 MiB of source audio, about a minute, is read
  ahead of playback. ytdl resumes a download whose next chunk takes longer
  than 10 s, so a network stall is absorbed by the read-ahead instead of
  interrupting the track. Once the buffer runs dry, the audio player allows
  250 missed frames (5 s) before it considers the track stuck, and a track
  that delivers no audio within 20 s of starting fails.

## Concurrency: per-guild serialization and epochs

Node.js runs one thread, but every `await` is a point where another
interaction can run. Go's implementation had races between stop/skip,
in-flight resolution and stream completion. The TypeScript design removes them
structurally:

- **`play` requests are ordered per guild.** Arrival order is the order in
  which Discord delivers the interactions. Each one is acknowledged at once,
  but reaches the player only after the previous one of its guild, however
  long Discord takes to answer each acknowledgement. Lookups then run in
  parallel, so a slow one does not delay the others. Enqueueing runs one
  request at a time, in arrival order, chained on a promise tail. Queue
  positions are assigned atomically by `enqueue`, and guilds never wait on each
  other.
- **The bot joins once the first song is ready.** A request that finds the
  bot outside voice reserves its voice channel at once, so requests from other
  channels are refused before any lookup, but joins only after its song is
  found and its audio format chosen. A video YouTube refuses never brings the
  bot into the channel. Requests that finish their lookup meanwhile share
  that join, and if it fails, they fail with it instead of joining again. The
  cost: the first song starts after the lookup and the join, not after the
  slower of the two. Once no request remains, a failed lookup frees the
  reserved channel.
- **Lookups have a deadline.** A YouTube lookup can take several requests, each
  limited to 10 s by ytdl; the whole lookup is limited to 20 s.
- **Controls are synchronous.** `pause`, `resume`, `skip`, `previous`, `stop` and the
  queue edits change state immediately and never queue behind a slow request.
  A pause or resume that arrives in the moment between two tracks is refused
  (the user gets the idle reply) instead of being confirmed and lost.
- **Listeners only.** While the bot is in a voice channel, or about to join one,
  only members in that channel may add songs, use the controls or change the
  queue, commands and buttons alike, so buttons on old messages act only for
  current listeners. Viewing the queue and the current song is open to anyone.
  The channel follows moves made through Discord. A `play` request is checked
  on arrival and again on its turn, since the bot may have been moved
  meanwhile. Anyone allowed to move members can still disconnect the bot
  through Discord, which stops playback.
- **Epochs.** Each activation of a player owns an `AbortController`. `stop`,
  disposal and voice loss abort it, which cancels resolution, connection and
  playback in progress. Every continuation re-checks the signal, so work from a
  previous epoch cannot start a track afterwards. `skip` aborts only the
  current track's controller.
- **Pure state machine.** `PlaybackState` transitions are a pure function, so
  invalid transitions are rejected and unit-tested instead of handled ad hoc.
- **Looping requeues entries instead of replaying in place.** A looped track
  goes back into the queue as it ends, so skip, `skipto`, the queue view, the
  queue limit and the preload all work unchanged. Skipping leaves a track loop,
  since replaying a skipped song would make skip do nothing; in a queue loop a
  skipped song stays in the rotation. `skipto` drops the songs it passes, as
  without a loop. A failed track is not requeued, so a broken video cannot
  loop forever, and the mode resets when the player leaves the channel.
- **Previous requeues too.** Going back puts the remembered track and then the
  current one at the front of the queue and skips, so the queue view, the
  preload and the loop treat them like any other entry, and the interrupted
  song is not lost. Entries are remembered by identity, so in a queue loop the
  remembered track leaves the end of the queue instead of playing twice, and
  repeated presses walk back through the rotation in order. The history keeps
  20 tracks, enough to go back through a session without holding every source
  of a long one. Repeats of a track loop are not remembered, so going back
  leaves the loop for the song before it. Failed tracks are left out, as are
  tracks withdrawn or swapped by their requester, since they were not wanted.
  It does not restart the current song: `previous` always means the song
  before.

## Player card

- **Seeking replays the entry in place.** Unlike a loop or `previous`, a seek
  does not requeue: the playback loop plays the same entry again from the
  position, so the track starts once for the observer and the card, and goes
  back to the queue or the history once, when it ends. A
  pending seek is cleared by anything that drops the track (skip, stop,
  `previous`, a queue edit), so the last action wins. Seeking a paused track
  resumes it rather than leaving a new playback paused at the position.
- **One live card per guild.** It is posted when a song starts, in the
  channel of the latest `play`, and the previous one is deleted, so the channel
  does not fill with stale controls. The first song's card is the `play` reply
  itself. Queued songs get a compact reply with Undo but no playback controls.
  The Previous button is disabled until a song has played before the current
  one.
- **The ended card restarts, never adds.** Play again and Keep the vibe work
  only while nothing plays and no request is on its way, so a late press
  cannot add a whole session to one that is running; `/play` adds songs. Only
  the latest ended card offers them. Play again queues each song once, at most
  a full queue, so it always fits. Keep the vibe is autoplay seeded with the
  last song rather than a new mode, so it costs one radio request and then
  behaves like autoplay turned on by the member.
- **Edits are coalesced.** Changes within 1 s become one edit, with one
  request in flight per card, which stays far below Discord's rate limits
  during bursts such as several queued songs or repeated button presses.
- **No progress edits.** The card shows `Ends <t:…:R>`, which Discord clients
  count down themselves, or the position while paused. `nowplaying` adds a
  progress bar as of when it was sent. Editing a bar every few seconds would
  spend the rate limit and still lag. The one timed edit is at a chapter
  boundary, at most once per chapter, which are at least 10 s apart.
- **Chapters from the description.** The chapters are the timestamps the
  video's description lists, under YouTube's own rules (from 0:00, at least
  three, each at least 10 s long). The lookup already returns the
  description, while YouTube's chapter data comes with the `next` request that
  Saturn skips to save up to a second per song. Chapters YouTube generates
  itself are not in the description, so those videos show none.
- **Similar songs on request.** ✨ Similar asks YouTube Music once, when a
  member presses it, never ahead of time or per song. It counts against the
  play rate limit, as it sends a request to YouTube. The list is private, so
  each member gets their own and picking from it queues the song as theirs.
  Songs already playing or queued are left out.
- **Autoplay picks ahead, once per song.** The pick is chosen and looked up as
  the current song enters its last 15 s, so it is preloaded like any next song
  and starts without a gap; after a skip the bot waits a second or two for it
  instead. One pick per song bounds YouTube requests to one radio and one
  lookup per song played, and a failure ends playback instead of retrying in
  a loop. It never picks a live stream, which would never end, nor a song from
  the last 20, so a radio cannot bounce between two songs. Turning it on
  counts against the play rate limit, so toggling it cannot flood YouTube.
- **Members come before autoplay.** Any song a member queues takes the pick
  out of the queue, instead of playing after it, and autoplay picks again
  after the member's songs. The pick is queued as a request of the member who
  turned autoplay on, so the card can credit them; it has no Undo, like a
  playlist's songs. Autoplay is off when a session starts and is not
  remembered, since Saturn keeps no state between sessions.
- **Button presses answer with the card.** A press on the live card updates it
  in the interaction response, so the member sees the change at once and no
  separate reply is sent; only failures reply, privately. Presses on older
  messages still work, with a private confirmation.
- **Failures are said on the card.** A song that cannot be played is named,
  with why, on the next card or the ended one, instead of in a message of its
  own, so a playlist with dead videos does not flood the channel; songs that
  fail in a row are counted. A request that fails before it is queued is
  answered with the reason. A video YouTube will not play (private, removed,
  age-restricted, region-blocked, …) is the member's to replace, so it is
  logged as a rejected request or a warning, and only a failed stream is an
  error.
- **Nobody is pinged.** The client sends every message with
  `allowedMentions: { parse: [] }`, so a title with `@everyone` or a role
  mention in a public reply pings nobody; mentions only name members. Titles
  and artists are escaped as markdown.
- **The card is optional.** Failing to post or edit it is logged once and
  playback goes on. It never retries in a loop.
- **The voice channel status needs Manage Channels too.** Saturn leaves the
  channel before playback ends, and clearing a channel's status from outside
  it needs Manage Channels. With Set Voice Channel Status alone, the last song
  would stay shown after Saturn left, so the status is set only where both are
  granted. Shown as the song's title alone, since YouTube titles usually name
  the artist and the channel list cuts long statuses short.

## Requests

- **IDs, not positions.** Undo and the picker name a request by an ID the
  player gives each `play`, since positions shift as songs play, move or go.
  The ID stays with the song while it is queued, playing or looped back, so
  the reply keeps working until the song is gone for good.
- **Only the requester.** The reply is public, so anyone can press its
  components; the player refuses anyone but the member who made the request,
  and only listeners, as for every control.
- **No extra YouTube requests.** The picker offers the other results of the
  search that found the song (up to four), and the start estimate adds up
  durations already known. The picked video is looked up like any `play`, and
  counts against the same rate limit.
- **A wrong song is not looped back.** Undo of a playing song and a swap skip
  it without the loop putting it back, since the member said it was not wanted.
- **No Undo for a playlist.** One button for up to 100 songs would either undo
  them all, including songs already played or edited since, or only the first,
  which is not what its label says. Each song still has its own request ID, and
  `remove`, `skipto` and `clear` work on them.
- **Queue pages turn in place.** Page buttons update the reply instead of
  sending a new one, and render the queue as it is at the press, so a page
  never shows songs that have gone. Anyone can turn them, as anyone can read
  the queue.
- **Completions as the member types, bounded.** `/play` and `/playnext`
  complete the query with YouTube's search box suggestions, the requests a
  browser sends on each key, without the account cookie. The text as typed is
  always the first choice, so sending it unchanged stays one key away. A
  completion cache (1,000 texts for 10 minutes) and a per-member limit of 20
  requests in 10 s keep a member typing fast, or many members, from sending a
  request per key, and a 2 s deadline answers within Discord's 3 s. When the
  limit or the deadline is hit, the member gets no completions rather than an
  error, and the command works as before.
- **The estimate is rough and fixed.** It is rounded to minutes and not
  updated, and it is left out when it cannot hold: behind a live stream, while
  paused, or while the current song loops.

## Resource management

- **Players exist only while needed.** The registry drops a player once it
  has no playback and no pending requests. An idle guild holds no memory,
  connection or process.
- **Empty channels are left.** The player stops 30 s after its channel has
  no listeners, unless someone joins again. Other bots are not listeners.
  Members discord.js has no details for count as listeners, so the bot never
  leaves people behind because of a cache gap; at worst it stays too long. The
  timer lives in the player and is cancelled with its session, so it cannot
  act on a later one.
- **Bounded queues.** A guild holds at most 100 queued songs, counting
  requests still resolving. Further `play` requests are refused before any
  YouTube lookup. A playlist fills the room left and says how many of its
  songs fit; it lists at most 100 videos.
- **Per-user request limit.** A user may send 5 `play` requests in any 10 s,
  counting swaps and ✨ Similar lists, with a playlist counting once, across guilds, so one user cannot flood
  YouTube with lookups and get the bot's IP address rate-limited for every
  guild. Refused requests do not count, and limits for inactive users are
  forgotten. The limit lives in memory, so each instance and restart counts
  from zero.
- **One owner per resource.** The audio session owns the voice connection. A
  track's abort signal owns its FFmpeg process (spawned with that signal and
  killed with `SIGKILL`) and destroys the source stream. Every exit path
  (finished, failed, skipped, stopped, shut down) goes through the same
  cleanup.
- **Voice recovery.** After close code 4014 (kicked, moved or channel deleted)
  only a channel move brings the connection back, so Discord must start
  reconnecting it within 5 s. Any other disconnect, such as the gateway being
  briefly unavailable, is retried with `rejoin()` after 2, 4, 6, 8 and 10 s. A
  reconnecting connection must become ready within 15 s. Otherwise the session
  is destroyed and the player stops. Joining a channel times out after 15 s.
- **Shutdown order:** players first, while the gateway is still up so voice
  disconnects are delivered, then the gateway, then the metrics server. Each
  step is limited to 5 s, and a failing step does not skip the next ones. The
  log flush that follows has the same limit, so the process exits even when
  stdout is stuck, and a fatal error never leaves it running offline.

## Observability

- **Logs are JSON on stdout** in every environment. Rotation and shipping are
  the platform's job. Credential-like keys are redacted, and the token is
  never logged. Discord request errors keep their method, status and URL, but
  the interaction or webhook token in the URL is redacted, since it lets
  anyone edit the bot's replies for 15 minutes, and the request body, which
  repeats the message sent, is dropped.
- **The metrics server cannot take the bot down.** A request target that is
  not a URL gets 400, an unexpected error 500, and server errors are logged.
  It accepts 32 connections at once and drops clients that do not send their
  headers within 5 s or the whole request within 10 s, so a slow or abusive
  client cannot use up the file descriptors the Discord connections need.
- **Metric names and help texts match Go**, so existing dashboards keep working.
  Command counters start at zero for every command, so `rate()` and absence
  alerts work from the first scrape. The active-player gauge is read from the
  registry at scrape time, so it cannot drift.
- **Measured at the edges.** Playback, YouTube, voice and gateway metrics are
  taken where Saturn meets each outside system, not inside the playback
  logic: the player's observer events, a wrapper around the YouTube client,
  and the voice adapters. Labels have fixed, small value sets (operations,
  outcomes, failure and end reasons), never guild, user or video IDs, so the
  series count does not grow with usage. Event loop lag, CPU, memory and GC
  come from the default Node.js collectors.
- **Alerts say whose problem it is.** The dashboard and alert rules keep
  YouTube refusing Saturn (renew the cookie), YouTube or the stream failing
  (update ytdl-core or check the host) and videos YouTube refuses (the
  member's to replace) apart, and only the first two alert. Alerts on a
  share need a minimum count, so a quiet server's single failure stays quiet.
- **Health is the gateway.** `/healthz` reports whether the gateway connection
  is ready, since nothing works without it. It does not check YouTube or
  voice: an outage there is not fixed by restarting, and the metrics show it.
  The process already exits when discord.js gives up on the gateway, so the
  health check is for visibility and orchestrators that act on it. Docker
  alone only marks the container unhealthy.

## Configuration

Environment variables only, read and validated once at startup. Errors name
the invalid variables without echoing their values. The token is a
non-enumerable property, so logging or serializing the config cannot reveal it.

The YouTube cookie is the exception: the variable names a file. Netscape
exports span many lines, and the environment shows in `docker inspect`. The
file is read once at startup and checked without network access for the
`SAPISID` or `__Secure-3PAPISID` cookie that ytdl signs requests with. Errors
name the variable, never the path or content, and ytdl redacts the cookie from
its own errors. Replacing an expired cookie takes a restart.

## Container image

`node:26.15.0-trixie-slim` with Debian's `ffmpeg` package. The image is about 1 GB,
and FFmpeg with its libraries accounts for roughly 420 MB of it. A static
FFmpeg build or a distroless base would be smaller, but would replace
security updates from the distribution with manual tracking. Revisit if image
size becomes a problem.

## Testing

- **Fakes over mocks.** Ports have hand-written fakes (`test/fixtures`) that
  record calls and let tests settle promises explicitly to reproduce races.
- **FFmpeg integration tests use fake FFmpeg scripts** (pass-through, failing,
  stalled, missing libopus), so the default test run needs no FFmpeg. A
  separate `ffmpeg` project runs against a real FFmpeg build.
- **Real Discord and YouTube are not exercised automatically.** They require
  credentials and an allowed network; see [migration](migration.md).
