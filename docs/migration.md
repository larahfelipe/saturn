# Go → TypeScript migration record

Behavioral contract of the Go implementation on `stale-go` (`d837df6`), the
parity matrix, and the acceptance status of the TypeScript reimplementation on
`develop`. The Go sources are no longer on this branch; compare against
`stale-go`. Remove this file once parity is validated against a real Discord
application.

## Reference behavior (Go, `stale-go`)

### Commands

All commands are global slash commands, registered one by one at startup
(`ApplicationCommandCreate`; stale commands are never removed).

| Command                       | Behavior                                                                                            | Responses                                                   |
| ----------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `play url:<string, required>` | Validates the URL synchronously, defers, then resolves, enqueues and starts playback in a goroutine | See [play flow](#play-flow)                                 |
| `pause`                       | Sends `PAUSE` if the player is not idle                                                             | `Playback paused ⏸️` / `There is no song playing right now` |
| `unpause`                     | Sends `UNPAUSE` if the player is not idle                                                           | `Playback resumed ▶️` / idle text                           |
| `skip`                        | Sends `SKIP` if the player is not idle                                                              | `Song skipped ⏭️` / idle text                               |
| `stop`                        | Resets the player (disconnect, clear queue) if not idle                                             | `Playback stopped 🛑` / idle text                           |
| `help`                        | Lists active commands, `` `/name` - description ``, map order (random)                              | Standard embed, `Available slash commands:` header          |
| `ping`                        | —                                                                                                   | `Pong! 🏓`                                                  |
| `health`                      | Gateway heartbeat latency                                                                           | Standard embed, `Heartbeat latency: <n>ms`                  |

Control responses are plain, public text. Pausing an already paused player and
resuming a playing one both report success.

### Play flow

1. Missing `url` → error embed `Missing song url option`.
2. Not `https`, or host not in `youtube.com`, `www.youtube.com`,
   `m.youtube.com`, `youtu.be` → error embed
   `Invalid YouTube URL. Please provide a valid YouTube link`.
3. Defer the reply (deferred channel message).
4. Metadata failure → `Something went wrong while searching your song. Please, try again later`.
5. No format with audio → `No suitable audio track was found for this video`.
6. Stream failure → `Something went wrong while retrieving your song. Please, try again later`.
7. Enqueue; position = waiting songs + 1, read separately from the insert.
8. Join the requester's voice channel if not connected. Failure, including the
   requester not being in a voice channel →
   `Something went wrong while trying to join the party. Please, try again later`.
9. Edit the deferred reply with the track embed and the four control buttons:
   `Queued` if the player was already active, otherwise `Now playing`.

### Embeds

| Embed       | Author                                        | Description                                     | Footer                   | Color     | Timestamp |
| ----------- | --------------------------------------------- | ----------------------------------------------- | ------------------------ | --------- | --------- |
| Standard    | bot username + avatar                         | content                                         | `From space`             | `#6E76E5` | yes       |
| Error       | `❌ Oops, a wild error appeared! 😱` + avatar | content                                         | `Please try again later` | `#FB3640` | yes       |
| Queued      | `Queued`                                      | `Added to the queue by <@user> at position <n>` | `Duration: <d>`          | `#FFB319` | yes       |
| Now playing | `Now playing` + cd.gif icon                   | `Requested by <@user> Enjoy!`                   | `Duration: <d>`          | `#1ED760` | no        |

Track embeds carry the title, the video URL and the first thumbnail.

### Buttons

Custom ID `<action>_<guildId>`, actions `pause`, `unpause`, `skip`, `stop`
(labels Pause, Resume, Skip, Stop). The reply is ephemeral and uses the command
texts; failure, including an unknown action, replies
`Command could not be completed (player might be idle)`. An ID without `_` is
never acknowledged. The guild comes from the custom ID, not the interaction.

### Playback lifecycle

- One `Queue` per guild, created on first access, never removed. Each owns a
  goroutine that loops forever.
- Signals: `PLAY` pops the next song and streams it; on completion `PLAY` again;
  an empty queue resets the player (voice disconnect, idle).
- `SKIP` ends the current stream and plays the next song, or resets if none.
- A stream error resets the player, which also clears the queue.
- Audio: the full YouTube stream is resolved before enqueueing, then encoded by
  FFmpeg (dca, Opus). Bitrate = voice channel kbps when ≤ 128, else 128 when the
  source is ≥ 128 kbps, else the dca default (64).

### Platform

- Config: `.env` loaded if present. `BOT_TOKEN` required; `BOT_ACTIVITY_STATUS`
  optional custom status; `APP_ENVIRONMENT=development` selects the verbose
  console logger, anything else JSON logs to stdout and `.logs/app.log`.
- Gateway intents: `Guilds`, `GuildVoiceStates`.
- Metrics on `:8080/metrics`: `saturn_commands_processed_total{command}`
  (incremented before running a known, active command; buttons not counted) and
  `saturn_active_players` (incremented when an idle player starts, decremented
  on reset), plus Go runtime and process metrics.
- Shutdown on SIGINT/SIGTERM: close the gateway, then reset players, then sync
  logs. The metrics server is never closed.
- Docker: multi-stage, Debian slim runtime with FFmpeg, non-root user, port 8080.

### Known defects (not reproduced)

| Defect                                                                                         | Resolution in TypeScript                                          |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Queue position read separately from the insert                                                 | `TrackQueue.enqueue` returns the position atomically              |
| Song stays queued after a voice join failure                                                   | Join before enqueueing; a failed join enqueues nothing            |
| `Thumbnails[0]` and `Member.User` dereferenced unchecked (panic on empty thumbnails or DM use) | Optional artwork; commands are guild-only                         |
| Stream resolved at request time; queued URLs can expire                                        | Streams are opened shortly before a track starts                  |
| Player goroutines and registry entries never terminate                                         | Players are disposed when idle and on shutdown                    |
| Stop/skip race with in-flight resolution and stream completion                                 | Per-guild serialized operations, `AbortSignal`, generation checks |
| Stream error clears the whole queue                                                            | Failed track is skipped; the queue advances                       |
| Voice disconnected after the gateway is closed; metrics server left open                       | Ordered shutdown                                                  |
| Control buttons trust the guild in the custom ID                                               | Custom ID guild must match the interaction guild                  |
| Stale global commands never removed                                                            | Commands synchronized with a bulk overwrite                       |

## Behavior changes

Intentional differences from `stale-go`; see [decisions](decisions.md).

- Durations render as `m:ss` / `h:mm:ss` instead of Go's `3m33s`.
- Logs go to stdout only; the `.logs/app.log` file sink is dropped.
- `help` groups the commands by what they are for (start music, control
  playback, queue, Saturn) and says how to start. Go listed them in random
  order.
- An unrecognized `APP_ENVIRONMENT` value is rejected at startup.
- The Opus bitrate is the channel bitrate clamped to 8–128 kbit/s. Go fell back to
  64 kbit/s on channels above 128 kbit/s when the source was below 128 kbit/s.
- `play` defers before validating the URL, so an invalid URL replaces the
  deferred reply with a private one instead of replying directly. A member in
  no voice channel is refused before the deferral.
- A member in no voice channel gets
  `Join a voice channel first, then try again`, and a voice connection that
  fails `I could not join your voice channel. Please try again later`. Go
  answered both with `Something went wrong while trying to join the party`.
- Replies that show songs, the queue, help or health are cards in the player
  card's style. Go sent embeds with a `From space` footer. A plain embed is
  left only for when Discord rejects the player card.
- Errors are plain text instead of the red error embed. Errors, idle and
  empty-queue replies, and controls that change nothing are shown only to the
  member who used the command. Go sent all of them publicly.
- Pausing a paused song and resuming a playing one say so privately, from
  commands and buttons. Go reported success for both.
- Concurrent `play` requests of a guild are enqueued in the order they
  arrived. Go enqueued each one when its lookup finished.
- A YouTube lookup is abandoned after 20 s with the search failure reply. Go's
  lookups had no deadline.
- `play` and `playnext` take a `query` option instead of `url`: a YouTube
  link, as before, or search terms, which play the first video found. A search
  that finds nothing replies
  `No YouTube video matches your search. Try other words, or paste a link`.
  Go accepted links only.
- The next song's stream and FFmpeg start 15 s before the current song ends,
  so it plays without waiting for YouTube. Go opened it when the song started.
- YouTube lookups can use a signed-in session from `YOUTUBE_COOKIE_FILE`, for
  hosts YouTube answers with `BOT_CHECK`. Go always looked videos up signed out.
- When the queue runs out while another `play` request is still being looked
  up, the bot stays in the channel for it. Go left and joined again.
- Stream failures surface when a track starts, not at request time: they are
  logged and the queue advances, so the `…while retrieving your song…` reply is
  gone.
- New replies: `Playback was stopped before your song could be added` (stop
  during resolution), `Saturn is shutting down. Please try again later`, and
  `Something went wrong. Please try again later` for unexpected errors.
- `play` refuses stage channels, the AFK channel, full channels and channels
  where the bot lacks Connect or Speak before joining, each with its own reply.
  Go joined them anyway: a timeout, or silence after `Now playing`.
- A guild's queue holds at most 100 songs; beyond that `play` replies
  `The queue is full (100 songs). Remove a song, or wait for one to finish`.
  Go's queue was unbounded.
- While the bot is in a voice channel, `play`, the control commands and the
  buttons work only for members in that channel; others get `You need to be
in my voice channel to do that`. Go accepted them from anyone.
- A user may send 5 `play` requests in any 10 s, counting swaps and ✨ Similar
  lists; beyond that `play` replies
  `You are adding songs too quickly. Please try again in N seconds`. Go had
  no limit.
- Each song gets one live player card with its artwork, artist, countdown,
  chapter, queue and eight buttons (previous, pause or resume, skip, stop,
  loop, shuffle, queue, similar),
  edited in place and turned into a session recap when playback ends. Go
  replied to every `play` with an embed and four buttons. Queued songs get a
  reply without playback buttons, and old `pause_`, `unpause_`, `skip_` and
  `stop_` buttons keep working.
- A queued song's reply says roughly when it starts and has Undo for the member
  who added it. A search's reply lists its other results, so that member can
  swap in another video. Go had neither.
- The card's ✨ Similar button privately offers songs from YouTube Music's
  radio to queue, and `queue` has page buttons. Go had neither.
- Every button interaction is acknowledged. Malformed IDs, unsupported actions
  and IDs naming another guild reply privately
  `This control is out of date. Use the latest player card or a slash command`.
- New commands: `playnext`, `resume` (the same as `unpause`), `previous`,
  `skipto`, `seek`, `nowplaying`, `queue`, `remove`, `move`, `shuffle`,
  `clear` and `loop`. Go only had the eight
  commands above.
- `remove`, `skipto` and `move` suggest the queued songs while a member types,
  and also take a position or part of a title.
- `health` reports, besides the heartbeat latency, when the bot started, how
  many servers it plays in, whether YouTube sign-in and Opus passthrough are
  on, and whether it can show the song in the member's voice channel status.
  Go reported the latency alone.
- When it joins a server, the bot posts how to start in the system channel, if
  it may post there. Go posted nothing.
- The bot shows the playing song as its voice channel's status where it has
  the permissions for it. Go set no status.
- The bot leaves its voice channel 30 s after the last listener leaves, and
  playback stops. Go stayed until the queue ran out.
- `saturn_commands_processed_total` exports every command at zero from startup,
  and `saturn_active_players` is read from the player registry at scrape time.
  Go runtime metrics are replaced by Node.js runtime and process metrics.
- `APP_ENVIRONMENT=development` lowers the log level to `debug`; output is JSON
  in both environments, pretty-printed by `npm run dev`.
- Startup fails with exit code 1 when FFmpeg is missing or lacks libopus,
  before connecting to Discord.
- Shutdown exits with 0 after a clean SIGINT/SIGTERM shutdown and 1 when a step
  fails or times out, on startup failure, or on an uncaught error. A second
  signal forces an immediate exit.
- The Docker image is based on Debian 13 instead of 12, so it ships FFmpeg 7.1
  instead of 5.1, and runs as `node` (uid 1000) from `/app`.
- A GitHub Actions workflow runs the checks, the real-FFmpeg tests and a Docker
  image smoke test; `stale-go` has no CI.

## Edge cases

| Case                                      | Expected behavior                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------ |
| Empty queue on skip                       | Current track stops; player goes idle and disconnects                    |
| Missing / invalid URL, unsupported host   | User-input error reply, nothing enqueued                                 |
| Unavailable, private or bot-checked video | Resolution error reply, nothing enqueued; the bot does not join for it   |
| No audio formats                          | `No suitable audio track…` reply                                         |
| Missing thumbnail                         | Embed without thumbnail                                                  |
| Stream failure mid-queue                  | Error logged, next track starts                                          |
| Voice connection failure / disconnect     | Join error reply; on disconnect, up to five rejoins, then playback stops |
| Concurrent `play` requests                | Looked up in parallel, enqueued in arrival order; unique positions       |
| Request flood                             | Per-user limit and a 100-song queue limit, refused before any lookup     |
| Rapid pause/unpause, concurrent controls  | Applied in order; final state matches last operation                     |
| Pause or resume between two tracks        | Refused with the idle reply                                              |
| Control from outside the bot's channel    | Refused; only listeners control playback                                 |
| Stop during resolution                    | Resolution and join aborted; no track starts afterwards                  |
| Skip while the track is ending            | Exactly one advancement                                                  |
| Queue position outside the queue          | Refused with the queue size, or `The queue is empty`; nothing changes    |
| Last listener leaves the voice channel    | Playback stops after 30 s unless someone joins again                     |
| Interaction timeout                       | `play` defers before any I/O                                             |
| Termination during playback               | Streams aborted, FFmpeg killed, voice disconnected, then gateway closed  |

## Parity matrix

Status: ✅ implemented and tested · 🟡 implemented, pending real Discord validation.

| Feature                     | Status |
| --------------------------- | ------ |
| play                        | 🟡     |
| pause                       | 🟡     |
| unpause                     | 🟡     |
| skip                        | 🟡     |
| stop                        | 🟡     |
| help                        | 🟡     |
| ping                        | 🟡     |
| health                      | 🟡     |
| Playback buttons            | 🟡     |
| Per-guild queues            | ✅     |
| Per-guild player isolation  | ✅     |
| YouTube metadata resolution | 🟡     |
| YouTube audio streaming     | 🟡     |
| FFmpeg integration          | 🟡     |
| Voice channel management    | 🟡     |
| Prometheus metrics          | ✅     |
| Structured logging          | ✅     |
| Graceful shutdown           | 🟡     |
| Docker deployment           | 🟡     |

## YouTube extraction proof of concept

`@distube/ytdl-core` 5.2.1 on Node.js 26.13.1, 2026-11-14, from an Oracle Cloud
host:

- `watch?v=dQw4w9WgXcQ`: metadata in ~1.1 s, audio formats 139/140 (AAC) and
  249/250/251 (Opus), 512 KiB streamed; aborting the signal destroyed the stream.
- `watch?v=aaaaaaaaaaa`: `YtdlError` `NOT_FOUND`.
- Further requests from the same host failed with `BOT_CHECK` ("Sign in to
  confirm you're not a bot"), a datacenter IP restriction rather than a library
  fault. Real playback must be validated from a residential or allowed network,
  or with [YouTube sign-in](operations.md#youtube-sign-in).
