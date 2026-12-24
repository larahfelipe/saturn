# Operations

## Discord application

- Invite the bot with the `bot` and `applications.commands` scopes and the
  **View Channels**, **Send Messages**, **Connect** and **Speak** permissions.
  Send Messages is for the player card, posted in the channel where `play` was
  used; without it, songs still play.
- Optional: **Set Voice Channel Status** and **Manage Channels** let Saturn show
  the playing song as the voice channel's status. It needs both: it clears the
  status after leaving the channel, and Discord asks for Manage Channels then.
  Grant them on the music channels alone, as a channel override, to keep
  Manage Channels away from the rest of the server. Without either one, the
  status is left alone and `voice channel status not permitted` is logged once
  per channel.
- Gateway intents: `Guilds` and `GuildVoiceStates`. Neither is privileged, so
  nothing needs enabling in the Developer Portal.
- Slash commands and the **Play in Saturn** message command are global and
  synchronized on every start with a bulk overwrite. Commands registered for
  the same application by anything else are removed.
- Run one instance per bot token. A second process with the same token
  receives the same interactions, and the two race to answer them. This also
  applies to the Go and TypeScript implementations.

## Docker deployment

```bash
docker build -t saturn .
docker run -d --name saturn \
  --restart unless-stopped \
  --stop-timeout 20 \
  --env-file .env \
  -p 127.0.0.1:8080:8080 \
  saturn
```

- Configuration comes only from the environment. The build context is an
  allow-list (`.dockerignore`), so `.env` files never enter the image.
- Docker's `--env-file` takes values literally: write
  `BOT_ACTIVITY_STATUS=Hello, earth!`, without quotes.
- Publish port 8080 only to where Prometheus scrapes from. The endpoint has no
  authentication.
- `--stop-timeout 20` leaves room for the shutdown steps and the log flush
  (up to 5 s each) before Docker sends `SIGKILL`. The default is 10 s.
- The process exits on fatal errors, and the restart policy brings it back.
- The image's `HEALTHCHECK` asks `GET /healthz` every 30 s, after a 60 s
  start period, and `docker ps` shows the container `unhealthy` after three
  failures in a row. It fails while the Discord gateway is not connected.
  Docker does not restart an unhealthy container by itself; an orchestrator
  or an autoheal tool can.

The image runs `node dist/main.js` as the unprivileged `node` user from
`/app`. It contains production dependencies only and FFmpeg from Debian.

## Environment variables

| Variable              | Required | Default      | Description                                                                                       |
| --------------------- | -------- | ------------ | ------------------------------------------------------------------------------------------------- |
| `BOT_TOKEN`           | yes      |              | Discord bot token. Never logged.                                                                  |
| `BOT_ACTIVITY_STATUS` | no       | none         | Custom status text shown on the bot's profile.                                                    |
| `APP_ENVIRONMENT`     | no       | `production` | `production` (info logs) or `development` (debug logs).                                           |
| `FFMPEG_PATH`         | no       | `ffmpeg`     | FFmpeg binary, resolved through `PATH` when not a path.                                           |
| `OPUS_PASSTHROUGH`    | no       | `true`       | `true` copies YouTube's Opus audio as it is; `false` encodes every song at the channel's bitrate. |
| `YOUTUBE_COOKIE_FILE` | no       | none         | File with a signed-in YouTube session's cookie. See [YouTube sign-in](#youtube-sign-in).          |

Values are trimmed, and blank values count as unset. Invalid configuration
stops the process with exit code 1 and an `invalid configuration` log naming
each offending variable, never its value. The metrics port is fixed at 8080.

## Runtime requirements

- Node.js 26 (included in the image).
- FFmpeg with the `libopus` encoder. Startup checks both and exits with code 1
  if either is missing. The image ships Debian 13's FFmpeg 7.1, the version
  the `test:ffmpeg` suite is verified against.
- Outbound network: HTTPS and WSS to Discord, UDP to Discord voice servers,
  HTTPS to YouTube. YouTube may refuse datacenter IP addresses with
  `BOT_CHECK`; run from a network YouTube accepts, or
  [sign in](#youtube-sign-in).
- One FFmpeg child process and up to 1 MiB of buffered source audio per
  guild that is playing.

## YouTube sign-in

YouTube asks some visitors to sign in, datacenter IP addresses especially, and
lookups then fail with `BOT_CHECK`. With `YOUTUBE_COOKIE_FILE` set, lookups use
a signed-in session instead. It is off by default.

1. Use a throwaway Google account: YouTube may suspend accounts it sees used
   by bots. Age-verify it if the bot should play age-restricted videos.
2. Sign in to YouTube in a private browser window and save its cookies to a
   file, in either format:
   - A Netscape `cookies.txt` export, from a browser extension such as
     Get cookies.txt LOCALLY, allowed to run in private windows. Only
     `youtube.com` cookies are used.
   - The `cookie` request header of a `youtube.com/youtubei/` request, copied
     from the Network tab of the browser's developer tools. A leading `Cookie:`
     is ignored.
3. Close the private window without signing out. Signing out ends the session
   the cookie belongs to.

Mount the file read-only and point the variable at it:

```bash
chmod 600 youtube-cookies.txt && sudo chown 1000 youtube-cookies.txt
docker run -d --name saturn \
  --restart unless-stopped \
  --stop-timeout 20 \
  --env-file .env \
  --env YOUTUBE_COOKIE_FILE=/run/secrets/youtube-cookies \
  --volume "$PWD/youtube-cookies.txt:/run/secrets/youtube-cookies:ro" \
  -p 127.0.0.1:8080:8080 \
  saturn
```

- The container runs as `node` (uid 1000), which must be able to read the
  file. Otherwise startup fails with `could not be read (EACCES)`.
- The file is read once at startup and checked without contacting YouTube. A
  file that cannot be read, is empty, or has no `SAPISID` or
  `__Secure-3PAPISID` cookie stops the process with `invalid configuration`.
  A usable file logs `youtube cookie loaded`.
- YouTube can expire the session or end it, for example after a password
  change. Lookups then fail with `AUTH_FAILED` in `command failed`: export a
  fresh cookie, replace the file and restart.
- The cookie grants access to the account. Keep it out of the repository
  (`.gitignore` covers `*cookie*.txt`) and out of the environment, where
  `docker inspect` shows it. It is never logged.

## Logging

One JSON object per line on stdout, written by pino:

```json
{
  "level": 30,
  "time": 1794676107097,
  "pid": 1,
  "hostname": "…",
  "port": 8080,
  "msg": "metrics endpoint listening"
}
```

- `level`: 20 debug, 30 info, 40 warn, 50 error. Production logs from info,
  development from debug (`playback state changed`, `shutdown step completed`).
- Context fields include `guildId`, `channelId`, `command`, `trackId` and
  `err` (`type`, `message`, `stack`, and the `cause` chain in the message).
- Keys named `token`, `botToken`, `authorization` or `cookie`, at the top
  level or one object deep, are replaced with `[Redacted]`.
- Discord request errors in `err` keep `method`, `status` and `url`, with the
  interaction or webhook token in the URL replaced with `[Redacted]`. Their
  `requestBody` is dropped.
- `npm run dev` pretty-prints the logs. For production, collect stdout with the
  container runtime.

Messages worth alerting or searching on:

| Message                                             | Level        | Meaning                                                            |
| --------------------------------------------------- | ------------ | ------------------------------------------------------------------ |
| `invalid configuration`                             | error        | Startup stopped; the error names the variables                     |
| `startup failed`                                    | error        | FFmpeg check, metrics port or Discord login failed; exiting with 1 |
| `youtube cookie loaded`                             | info         | Lookups use the session from `YOUTUBE_COOKIE_FILE`                 |
| `discord ready`, `commands synchronized`            | info         | Connected and serving                                              |
| `discord gateway reconnecting` / `resumed`          | warn / info  | Gateway connection dropped / recovered                             |
| `discord gateway closed permanently`                | error        | Discord refused the session (e.g. token reset); exiting with 1     |
| `command rejected`                                  | info         | Bad link, unavailable video, wrong voice channel, rate limited…    |
| `rejected request change`                           | warn         | An Undo or picker ID or value that is malformed or not offered     |
| `rejected suggestion`                               | warn         | A similar songs pick from another server or not offered            |
| `suggestions failed`                                | warn         | YouTube Music's radio failed; the member got a private reply       |
| `search completion failed`                          | warn         | YouTube's search completions failed; the member saw no completions |
| `autocomplete failed`                               | error        | Unexpected error while completing an option; no choices were sent  |
| `failed to respond to autocomplete`                 | warn         | Discord refused the choices, e.g. after its 3 s deadline           |
| `command failed`                                    | warn         | YouTube or voice failure reported to the user                      |
| `command failed`, `interaction failed`              | error        | Unexpected error; the user got a generic reply                     |
| `failed to delete the public reply`                 | warn         | A private reply after deferring was shown to everyone instead      |
| `track playback failed`                             | warn / error | Skipped a song; `failure` says why, `error` for stream or FFmpeg   |
| `track resolved`                                    | info         | YouTube lookup finished after `lookupMs`                           |
| `playlist resolved`                                 | info         | Playlist listed after `lookupMs`, with `tracks` and `truncated`    |
| `autoplay picked`                                   | info         | Autoplay queued `trackId` after `seedId` in `lookupMs`             |
| `autoplay found nothing`                            | info         | The radio had no new song; playback ends after this one            |
| `autoplay failed`                                   | warn         | The radio or the pick's lookup failed; playback ends after it      |
| `voice channel joined`                              | info         | Voice became ready after `joinMs`                                  |
| `audio started`                                     | info         | First audio of a track played `startMs` after `play`; `preloaded`  |
| `track preload failed`                              | warn         | The next track's early stream failed; it is opened again on start  |
| `player card unavailable`                           | warn         | Posting or editing the card failed; playback goes on without one   |
| `player card reply failed`                          | warn         | Discord rejected the card as a reply; a plain reply was sent       |
| `old player card not deleted`                       | debug        | The previous card could not be deleted, e.g. already deleted       |
| `voice channel status not permitted`                | info         | Once per channel: the status permissions are missing there         |
| `no channel for the welcome message`                | info         | Joined a server without a system channel the bot may post in       |
| `failed to post the welcome message`                | warn         | Discord refused the post in the new server's system channel        |
| `voice channel status update failed`                | warn         | Discord rejected the status change; playback goes on               |
| `playback observer failed`                          | error        | The card, status or metrics threw on a playback event              |
| `voice connection rejoining`                        | warn         | Voice disconnected; retrying (`attempt` 1–5)                       |
| `voice connection lost`                             | warn         | Voice did not recover; the guild's playback stopped                |
| `metrics collection failed` / `request failed`      | error        | A scrape or health check got a 500; the endpoint keeps serving     |
| `metrics endpoint failed`                           | error        | The metrics server hit an error, e.g. out of file descriptors      |
| `shutting down`, `shutdown complete`                | info         | Shutdown reason and exit code                                      |
| `shutdown step failed` / `timed out`, `forced exit` | error / warn | Shutdown did not complete cleanly                                  |

## Metrics

`GET /metrics` (or `HEAD`) on port 8080, all interfaces, in the Prometheus text
format. `GET /healthz` answers `200 OK` while the Discord gateway is
connected and `503` otherwise. Other paths return 404, other methods 405, and
request targets that are not URLs 400. It accepts 32 connections at once;
headers must arrive within 5 s and the whole request within 10 s.

| Metric                                               | Type      | Description                                                                                                               |
| ---------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------- |
| `saturn_commands_processed_total{command}`           | counter   | Commands received, per command; the message command as `Play in Saturn`. Starts at 0 for each. Buttons not counted.       |
| `saturn_active_players`                              | gauge     | Guilds holding playback resources (connecting, playing, paused or waiting).                                               |
| `saturn_tracks_started_total`                        | counter   | Tracks that started playing, including repeats and autoplay picks.                                                        |
| `saturn_track_failures_total{failure}`               | counter   | Tracks skipped because they could not be played: `playback`, `lookup`, `no-audio`, or why YouTube refused (`private`, …). |
| `saturn_playback_sessions_ended_total{reason}`       | counter   | Sessions ended: `finished`, `stopped`, `channel-empty` or `connection-lost`.                                              |
| `saturn_youtube_requests_total{operation,outcome}`   | counter   | Requests to YouTube. `operation`: `info`, `playlist`, `related`, `search`, `suggestions`. `outcome`: see below.           |
| `saturn_youtube_request_duration_seconds{operation}` | histogram | How long requests to YouTube took, whatever their outcome.                                                                |
| `saturn_voice_joins_total{outcome}`                  | counter   | Voice channel joins that became `ready` or `failed`. Cancelled joins are not counted.                                     |
| `saturn_voice_join_duration_seconds`                 | histogram | How long ready joins took.                                                                                                |
| `saturn_voice_rejoins_total`                         | counter   | Rejoin attempts after a voice disconnect.                                                                                 |
| `saturn_audio_start_duration_seconds{preloaded}`     | histogram | From asking a track to play to its first audio. `preloaded="true"` when it was already streaming.                         |
| `saturn_discord_guilds`                              | gauge     | Guilds the bot is in.                                                                                                     |
| `saturn_discord_gateway_latency_seconds`             | gauge     | Last gateway heartbeat round trip. `NaN` before the first one.                                                            |
| `saturn_discord_gateway_reconnects_total`            | counter   | Gateway reconnects. discord.js resumes most of them on its own.                                                           |
| `process_*`, `nodejs_*`                              | various   | Node.js runtime and process metrics, including `nodejs_eventloop_lag_seconds` and GC.                                     |

YouTube outcomes are `ok`, `timeout`, `cancelled` (the member's request was
withdrawn or the player stopped), ytdl-core's error code in lower case
(`bot_check`, `rate_limited`, `private`, …) or `error`. A rise in
`bot_check` or `rate_limited` means YouTube is refusing Saturn; see
[YouTube sign-in](#youtube-sign-in).

Useful queries:

```promql
# Share of tracks that could not be played, over the last hour
sum(increase(saturn_track_failures_total[1h])) / sum(increase(saturn_tracks_started_total[1h]))

# 95th percentile time from request to first audio, cold starts only
histogram_quantile(0.95, sum by (le) (rate(saturn_audio_start_duration_seconds_bucket{preloaded="false"}[15m])))

# YouTube requests that did not succeed, by outcome
sum by (outcome) (rate(saturn_youtube_requests_total{outcome!="ok"}[15m]))
```

```yaml
scrape_configs:
  - job_name: saturn
    static_configs:
      - targets: ['saturn:8080']
```

## Monitoring

[`docs/monitoring`](monitoring) holds a Grafana dashboard and Prometheus alert
rules built on these metrics.

**Dashboard.** In Grafana, go to Dashboards → New → Import, upload
`grafana-dashboard.json` and pick the Prometheus data source. The `job` and
`instance` variables at the top choose which Saturn to show. It has a status
row (up, servers, playing now, gateway latency, songs played and failed), then
playback, YouTube, Discord and voice, commands, and process panels. Songs that
could not play are split into the stream or FFmpeg, failed lookups, and videos
YouTube refused, which are the member's to replace. It was checked on
Grafana 12.3.

**Alerts.** Copy `alerts.yml` next to `prometheus.yml` and load it:

```yaml
rule_files:
  - alerts.yml
```

`SaturnDown` and `SaturnEventLoopLagging` match `job="saturn"`, the scrape
job above; change it there if yours differs. Alerts on a share of requests
or songs need a minimum number of them, so one failure on a quiet server does
not fire. Route them in Alertmanager by `severity`.

| Alert                        | Severity | Fires when                                                                   | Action                                                                   |
| ---------------------------- | -------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `SaturnDown`                 | critical | Prometheus cannot scrape Saturn for 5 minutes                                | Check whether the container exited or is restarting.                     |
| `SaturnGatewayLatencyHigh`   | warning  | Heartbeats take over 500 ms for 10 minutes                                   | Check the host's network.                                                |
| `SaturnGatewayReconnecting`  | warning  | More than 3 gateway reconnects in 15 minutes                                 | Check the host's network and Discord's status page.                      |
| `SaturnYouTubeRefusing`      | warning  | 3 or more bot checks, rate limits or signed-out answers in 15 minutes        | Renew the [cookie](#youtube-sign-in), or check the host's IP reputation. |
| `SaturnYouTubeFailing`       | warning  | Over 25% of at least 5 YouTube requests fail in 15 minutes                   | `player_solve_failed` or `no_format` means ytdl-core needs an update.    |
| `SaturnTracksFailing`        | warning  | Over 20% of at least 5 songs fail in 30 minutes, not counting refused videos | The `track playback failed` logs name the cause.                         |
| `SaturnVoiceJoinsFailing`    | warning  | 3 or more voice joins fail in 15 minutes                                     | Check that the host allows outbound UDP to Discord.                      |
| `SaturnVoiceConnectionsLost` | warning  | 2 or more sessions end because voice did not recover, in 30 minutes          | Check the host's network.                                                |
| `SaturnEventLoopLagging`     | warning  | The slowest 1% of event loop turns take over 100 ms for 5 minutes            | Check the host's CPU; audio may stutter.                                 |

`alerts.test.yml` tests every rule with promtool. After changing the rules,
run the tests from the repository root:

```sh
docker run --rm -v "$PWD/docs/monitoring:/m:ro" -w /m --entrypoint promtool \
  prom/prometheus:v3.8.1 test rules alerts.test.yml
```

## Graceful shutdown

On `SIGTERM` or `SIGINT`:

1. **players**: reject new requests, abort streams, kill FFmpeg, leave voice
   channels.
2. **voice channel statuses**: clear the song status Saturn shows in voice
   channels.
3. **discord gateway**: close the gateway connection.
4. **metrics server**: stop listening and drop open connections.
5. Flush logs and exit.

Each step, and the log flush, has 5 s. A failed or timed-out step is logged,
and the remaining steps still run. Queues are not persisted: playing and
queued tracks are dropped.

Exit codes:

- **0**: clean shutdown after a signal.
- **1**: invalid configuration, startup failure, a gateway close Discord does
  not allow reconnecting from, a failed or timed-out shutdown step, an
  uncaught exception or unhandled rejection, or a second signal during
  shutdown (forced exit).

Node runs as PID 1 in the container and handles signals itself, so no init
process is needed.

## Troubleshooting

| Symptom                                                       | Likely cause and action                                                                                                                                                                                                                          |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Exits with `invalid configuration`                            | `BOT_TOKEN` missing, `APP_ENVIRONMENT` not `development`/`production`, or the `YOUTUBE_COOKIE_FILE` file unreadable, empty or signed out. The log names the variable.                                                                            |
| `startup failed` with `FfmpegUnavailableError`                | FFmpeg not found or built without libopus. Install it or set `FFMPEG_PATH`.                                                                                                                                                                      |
| `startup failed` with `TokenInvalid` or HTTP 401              | Wrong or reset token. Copy a fresh one from the Developer Portal.                                                                                                                                                                                |
| `startup failed` with `EAI_AGAIN`, `ENOTFOUND` or `ETIMEDOUT` | No DNS or outbound access to Discord.                                                                                                                                                                                                            |
| `startup failed` with `EADDRINUSE`                            | Port 8080 is taken.                                                                                                                                                                                                                              |
| `docker ps` shows `unhealthy`                                 | The gateway has not been connected for three checks in a row. Look for `discord gateway reconnecting` without `resumed`, and check the host's network. While starting, it can take up to the 60 s start period.                                  |
| Commands missing in Discord                                   | Bot invited without `applications.commands`, or synchronization failed (see `startup failed`). Reload the Discord client to refresh its command list.                                                                                            |
| `Something went wrong while searching for your song`          | YouTube refused or did not answer. `command failed` shows the code, e.g. `BOT_CHECK` ([sign in](#youtube-sign-in)), `AUTH_FAILED` (export a fresh cookie), or `timed out` after 20 s.                                                            |
| `I cannot play that video: …`                                 | YouTube will not play that video to the bot: the reply says why (private, removed, age-restricted, members-only, Premium, not started, blocked in its region).                                                                                   |
| `No YouTube video matches your search`                        | The search found no video that can play now. Try other words, or paste the video's link.                                                                                                                                                         |
| `Join a voice channel first`                                  | The member is in no voice channel. Only they see this reply.                                                                                                                                                                                     |
| `That message has no YouTube video or playlist link`          | **Play in Saturn** found no link it can queue in the message, its embeds or cards, or a message it forwards. Links need `https://`; YouTube Music, channel and mix links are not queued.                                                         |
| `Music is already playing. Use /play to add a song`           | A member pressed Play again or Keep the vibe on the ended card while music played or another request was on its way. Use `/play` to add to it.                                                                                                   |
| `YouTube Music has no new songs like the last one right now`  | Keep the vibe found no song in the last song's radio that the session did not play. Use Play again or `/play`.                                                                                                                                   |
| `I could not join your voice channel`                         | Voice did not become ready within 15 s, or the channel went away. `command failed` names the cause. Check that the host allows outbound UDP to Discord.                                                                                          |
| `I need permission to connect and speak…`                     | Grant the bot View Channels, Connect and Speak in that channel. Stage, AFK and full channels have their own replies.                                                                                                                             |
| `You need to be in my voice channel…`                         | The member is not in the bot's voice channel. Only listeners control playback; disconnect the bot through Discord to stop it from elsewhere.                                                                                                     |
| Tracks skip right after starting                              | The next card says which song was skipped and why. `track playback failed`: `failure` names the cause; for `playback`, the message has FFmpeg's last error line or the stream error. `Audio stream did not start`: no audio arrived within 20 s. |
| Bot leaves voice unexpectedly                                 | `leaving empty voice channel`: no listeners for 30 s. `voice connection lost`: kicked, channel deleted, five rejoin attempts over 30 s failed, or a reconnect did not become ready within 15 s.                                                  |
| No player card after the first song                           | `player card unavailable`: grant the bot View Channels and Send Messages in the channel where `play` is used. The card returns once `play` is used in another channel or playback starts again.                                                  |
| `/health` says `not measured yet`                             | No heartbeat acknowledged yet after connecting. Retry after a minute.                                                                                                                                                                            |
| No song in the voice channel status                           | `/health`, used from that channel, says whether Saturn may show it there. Grant Set Voice Channel Status and Manage Channels on that channel; see [Discord application](#discord-application).                                                   |
| Discord shows "The application did not respond"               | Another instance uses the same token, or the process is overloaded or stopped. Check for `failed to respond to interaction`.                                                                                                                     |
