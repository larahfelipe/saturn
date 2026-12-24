# Architecture

Saturn is a single Node.js process: a Discord gateway client, one playback
engine per guild, and an HTTP endpoint for Prometheus. The code follows a
ports-and-adapters layout so the playback engine runs and is tested without
Discord, YouTube or FFmpeg.

## Layers

```text
src/
├── domain/music/        Track, TrackQueue, PlaybackState transitions, domain errors
├── application/
│   ├── music/           GuildPlayer and its parts, PlayerRegistry, PlaybackService
│   ├── ports/           TrackResolver, TrackSuggester, LinkFinder, Voice (VoiceConnector, AudioSession), PlaybackObserver, Logger
│   └── errors.ts        Errors the application reports to adapters
├── infrastructure/
│   ├── youtube/         YouTubeTrackResolver (TrackResolver and TrackSuggester over @distube/ytdl-core),
│   │                    description chapters, cookie sign-in, request metrics
│   ├── audio/           VoiceConnectionManager, DiscordAudioSession, FFmpeg encoding, VoiceMetrics
│   ├── discord/         DiscordClient; interactions/ (InteractionHandler and one file per flow),
│   │                    presenters/ (player card, voice status, welcome), commands/,
│   │                    controls/, views/ (cards, pickers, fallback embeds), copy/ (what Saturn says),
│   │                    customIds/, format/
│   ├── logging/         pino logger factory
│   └── metrics/         Metrics (Prometheus registry), MetricsServer (HTTP, /metrics and /healthz)
├── config/              Environment loading and validation
├── lifecycle/           GracefulShutdown
├── shared/              SaturnError, the root of every error class
└── main.ts              Composition root
```

| Layer          | Responsibility                                                                                                    | May import                                        |
| -------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Domain         | Pure rules: track validity, FIFO positions, the playback state machine. No I/O, no timers.                        | `shared`                                          |
| Application    | Playback use cases and per-guild coordination. Talks to the outside world only through the interfaces in `ports`. | `domain`, `shared`                                |
| Infrastructure | Adapters implementing the ports, plus Discord, logging and metrics concerns. No playback rules.                   | `application`, `domain`, `config`, `shared`, libs |
| Config         | Turns environment variables into a validated, frozen `Config`.                                                    | `shared`                                          |
| Lifecycle      | Ordered, time-boxed shutdown driven by process signals.                                                           | `application/ports`, `shared`                     |
| `main.ts`      | Builds every object, wires them together and starts the process. The only module that knows all others.           | everything                                        |

ESLint enforces the "May import" column. On top of it, the domain imports no
packages at all, and the application imports them only as types, such as
`Readable` from `node:stream` in its ports.

Dependencies are passed through constructors; there is no container and no
module-level mutable state. The ports are where the tests substitute fakes.

## Main components

- **`GuildPlayer`** owns one guild's queue, playback state, voice session and
  in-flight work. See [concurrency](decisions.md#concurrency-per-guild-serialization-and-epochs).
  It tells its `PlaybackObserver`s (the player card, the voice channel status
  and the metrics) when a track starts or could not be played, when what the
  player shows changes, and when playback ends and why.
  It keeps the order of requests, the voice session and the playback loop, and
  leaves the rest to its parts: **`Autoplay`** picks songs, **`Preloader`** opens
  the next one early, **`AudioSourceLoader`** looks up a playlist's videos,
  **`PlayHistory`** remembers what played, and **`PlaybackAnnouncer`** tells the
  observers.
- **`PlayerRegistry`** creates a player on first use, drops it once it is idle,
  counts active players for the metrics gauge, and disposes all of them on
  shutdown.
- **`PlaybackService`** is the use-case API the Discord layer calls: `play`,
  `pause`, `resume`, `skip`, `previous`, `stop`, `loop`, the queue edits (`remove`,
  `move`, `shuffle`, `clear`, `skipTo`), the request changes (`withdraw`,
  `swap`) and the ended card's restarts (`replay`, `startRadio`), addressed by guild ID, with the
  member's voice channel. Members outside the bot's voice channel are refused. `nowPlaying`
  and `upcoming` read the queue for anyone, `suggest` asks a `TrackSuggester`
  for songs like the current one, and `updateListeners` receives listener
  counts.
- **`SearchCompletions`** completes the query of `/play` and `/playnext` as
  a member types it. See [search completions](#search-completions).
- **`YouTubeTrackResolver`** reads a YouTube link, or searches YouTube for any
  other query and takes the first video that is not an upcoming premiere,
  keeping the other playable results as alternatives. It
  fetches metadata, picks an audio
  format and returns a `Track` plus an `AudioSource` whose stream is opened
  only shortly before the track starts. It throws for an invalid URL before any request,
  so the player refuses it without joining. A track's chapters are the ones
  its description lists. Its client answers YouTube's `next` request (related
  videos, likes, chapters) locally, since Saturn reads none of it; that saves
  up to a second per lookup. As the `TrackSuggester`, it asks YouTube Music for
  the song's radio, a request to another endpoint that this leaves alone. As
  the `QueryCompleter`, it asks YouTube's search box for completions. As the
  `LinkFinder`, it picks the first video or playlist link it can queue out of
  a message's text, without a request.
- **`VoiceConnectionManager`** joins a voice channel and, once the connection
  is ready, returns a `DiscordAudioSession`.
- **`DiscordAudioSession`** plays one track at a time: source stream → FFmpeg →
  Ogg/Opus → `@discordjs/voice` audio player. FFmpeg copies Opus sources and
  encodes the rest, and cuts the audio before a start position. It can hold
  one more track preloaded, already streaming, for the next `play`. It owns the
  voice connection and recovers it from transient disconnects.
- **`InteractionHandler`** routes slash commands, the **Play in Saturn**
  message command, slash command autocomplete, playback
  buttons, queue page buttons and the pickers (Undo and the result picker of a
  request, the similar songs picker) to one flow each in `interactions/`.
  The flows acknowledge each interaction exactly once, map errors to replies
  and count commands. `GuildTurns` runs the deferred commands of a guild in
  arrival order.
- **`PlayerCardPresenter`** is a `PlaybackObserver`. It keeps one live player
  card per guild (rendered by `playerCard`) and posts, edits, replaces and
  ends it. See [player card](#player-card).
- **`VoiceStatusPresenter`** is a `PlaybackObserver`. It shows the playing
  song as the status of the bot's voice channel and clears it when playback
  ends. See [voice channel status](#voice-channel-status).
- **`CommandRegistry`** pairs the command definitions (data sent to Discord)
  with their handlers (execution), slash commands and message commands apart,
  and synchronizes all of them at once.
- **`DiscordClient`** wraps the discord.js `Client`: login, command
  synchronization, presence, voice channel lookup and status, listener counts,
  gateway state, shutdown.
- **`Metrics` / `MetricsServer`** hold the Prometheus registry and serve it on
  `GET /metrics`, with `GET /healthz` for container health checks. See
  [metrics](#metrics).
- **`GracefulShutdown`** runs the shutdown steps once, in order, each with a
  time limit, then flushes logs, with the same limit, and exits even if a step
  or the flush fails.

## Data flows

### `play`

```text
Discord ─interaction→ DiscordClient ─→ InteractionHandler
  refuse privately, without deferring, if the member is in no voice channel
  defer reply (before any I/O, inside Discord's 3 s window)
  ── wait for earlier play interactions of the guild (arrival order) ──
  → play handler → PlaybackService.play(guild, query, user, voice channel)
    refuse if the user is in no voice channel or over the request limit
    → PlayerRegistry.acquire(guild) → GuildPlayer.play
      refuse if the bot is in (or reserved) another voice channel or the queue is full
      reserve the requester's voice channel when the bot is in none
      1. TrackResolver.resolve(query)        search (unless a link) + metadata + lazy
                                             AudioSource, starts at once; an invalid
                                             link or blank query is refused here; a
                                             playlist link lists its videos instead
      ── wait for earlier requests of the guild (arrival order) ──
      2. wait for the lookup                 a failed lookup never joins
      3. VoiceConnector.connect(channel)     when not connected yet; later requests
                                             share the join, and its failure
      4. refuse if the bot is in another voice channel by now
      5. TrackQueue.enqueue → position       a playlist: as many of its videos as the
                                             queue has room for
      6. start the playback loop if nothing is playing
      once the last request failed, leave the channel or free the reservation
  ← the player card when the song started, and for a search a private picker of
    its other results; or an "Added to the queue" card with its position, when
    the song starts, the picker and Undo. For a playlist: the player card and a
    "Playlist added to the queue" follow-up, or that card alone with where its
    first song is and when it starts
  ← on failure, the deferred reply is deleted and the error sent as a private
    follow-up; if Discord refuses the deletion, the error edits it instead
```

### Playlists

A `youtube.com/playlist?list=…` link lists the playlist's videos in one request
(`getPlaylist`, at most as many as the queue holds, without premieres that have
not started). Each video is queued as the playlist describes it, with its title,
channel, duration and artwork and its own request ID, but without an audio
source or chapters. `AudioSourceLoader` looks it up through the video path
(`TrackResolver.resolve` with its watch link) when it is preloaded or its turn
comes, whichever is first, and looks up the first video while it joins the voice
channel. The entry then holds the full track, and the card is refreshed, for
the chapters. A video whose lookup fails is skipped like a failed stream; one
that failed for a preload is looked up once more when its turn comes. A lookup
in progress is shared by the preload and the playback, and cancelled when
playback stops.

Only playlist pages are playlists. A watch link with `&list=` plays its video,
and mixes (`RD…`), Watch later and Liked videos are refused as invalid links:
YouTube generates them per account or session. A playlist takes as many places
as the queue has left, keeping one for each request still resolving, and at
least one. Its reply has no Undo or picker; `remove`, `skipto` and `clear` apply
to its songs as to any other.

### Playback loop

`GuildPlayer` dequeues the next track and calls `AudioSession.play(source,
signal)`. `DiscordAudioSession` opens the source stream, spawns FFmpeg, and
wraps FFmpeg's Ogg/Opus output in an audio resource. When the resource ends or
fails, the loop advances. A track that fails, in its lookup or its stream, is
skipped and never looped back; the player logs `track playback failed` with
the `failure` (`private`, `region-blocked`, …, `lookup`, `no-audio` or
`playback`) and reports it with `trackFailed`, so the next card, or the ended
one, says which song was skipped and why.

Once the current track is within 15 s of its end, the player's `Preloader` calls
`AudioSession.preload` with the head of the queue, and again with the new head
after any queue edit. The session opens that pipeline right away and, when
`play` asks for the same source, plays it without buffering; any other `play`,
a newer preload or the preload's signal (the epoch, or the player switching
to another track) releases it.

When the queue
is empty, the player releases the session (FFmpeg gone, voice left), goes idle,
and the registry drops it. If a `play` request is still in flight at that
moment, the player keeps the session and waits for it instead, so the bot does
not leave and rejoin the channel; it leaves once no request remains.

### Autoplay

```text
/autoplay mode:on, or 📻 on the card → PlaybackService.autoplay
       for a listener, while a song plays; turning it on counts as a play
       request → GuildPlayer.setAutoplay(on, member)

nothing would play next (queue empty, no loop) and
  the current song is within 15 s of its end, or the queue ran out
  (a skip, a live stream, a failed song) or the last request in flight failed
       → TrackSuggester.suggest(song)      YouTube Music's radio for the song
         first suggestion that is no live stream, has not played in the last
         20 songs and is not playing or queued
       → TrackResolver.resolve(its link)   as the member who turned autoplay on
       ── in turn with the guild's play requests ──
       → queued, if autoplay is still on, nothing is queued, and the song it
         was picked after still plays or the player waits after it
       → preloaded, or played at once when the player waits
```

The search counts as a request in flight, so a player whose queue ran out
waits in the channel for it, and leaves if it finds nothing. Autoplay picks
once per song: a failed search, a pick that cannot be looked up or fails to
play, or a pick a member removes is not replaced, and playback ends after the
song. A song a member queues, at the end or next, takes the pick out of the
queue, and autoplay picks again after the member's songs. Autoplay stays on
until a member turns it off or playback ends. The card shows the pick as
`Picked by autoplay, turned on by <member>`, and `📻 Autoplay on` under what
plays next.

### Controls

Slash commands and buttons call `PlaybackService.pause/resume/skip/previous/stop`
(and `loop`, `autoplay`, `shuffle`, `seek`) with
the member's voice channel; members outside the bot's channel are refused.
These are synchronous state changes, so they never wait behind a slow `play`.
`skip` aborts the current track's signal. `stop` aborts the player's epoch,
which also cancels in-flight resolution and connection attempts. Button custom
IDs are `player:<action>:<guildId>`, and the handler acts only when the guild
matches the interaction's. The `pause_`, `unpause_`, `skip_` and `stop_<guildId>`
IDs of replies sent before the player card still work. Each kind of custom ID
is written and read in one module under `discord/customIds/`, so a panel and
the handler cannot disagree on its format.

`queue` shows 10 songs per page. When there are more, its reply has
Previous page and Next page buttons, `queue:<page>:<guildId>`, which anyone
can press: the reply is updated in place with that page of the queue as it is
then, and becomes `The queue is empty` once playback ended.

The queue edits work the same way. Positions count from 1 for the next track,
as `queue` shows them; a position outside the queue is refused and nothing
changes. `skipto` drops the tracks ahead of the chosen one, then skips the
current track. `playnext` is `play` with the track enqueued at the front.

The player remembers the last 20 tracks that played. `previous` puts the
current track back at the front of the queue, the last remembered one in front
of it, and skips the current one without looping it back, so the remembered
track plays and then the interrupted one again. In a queue loop, the
remembered track is already at the end of the queue, so it moves from there
instead of being copied. A track that failed, was withdrawn or swapped, or
plays again at once (a track loop, or the only song of a queue loop) is not
remembered, and the history is cleared when the player leaves the channel.

`seek` plays the current track again from a position, as the same play of it:
the player aborts the track's signal, and once its playback has stopped, plays
the same source from the position instead of moving on. YouTube then sends the
part of the file holding the position, and FFmpeg drops the audio before it
(see [decisions](decisions.md)). The observer hears no new start, only a change, and the track goes back to
the queue or the history once, when it ends. A seek resumes a paused track,
since a new playback starts unpaused. A skip, stop, `previous` or queue edit
that drops the track while it is stopping wins over the seek. A live stream,
or a position at or past the end, is refused. The command reads `1:02:03`,
`1:23` or `83`, or else takes the first chapter whose title contains the text,
and suggests the current track's chapters as the member types.

`loop` sets the player's loop mode while a track plays. When a track ends, the
playback loop puts it back before dequeuing the next one: at the front in
`track` mode, unless it was skipped, and at the end in `queue` mode, skipped
or not. A failed track is never put back, a stop puts nothing back, and the
mode returns to `off` when the player leaves the channel. The preload follows
the mode, so a looped song is preloaded like any next song.

### Requests

Each `play` gets a request ID, a random UUID, that stays with its queue entry
while it is queued or playing, looped back or not. The queued reply carries an
Undo button, `request:undo:<guildId>:<requestId>`, and for a search a select
menu, `request:swap:<guildId>:<requestId>`, offering the other results the
search already fetched. When the song started at once, the picker comes in a
private follow-up after the card.

```text
Undo   → PlaybackService.withdraw   remove the request from the queue, or skip
                                    it while it plays; the loop does not put it
                                    back. The reply becomes a confirmation.
pick   → defer the update
       → PlaybackService.swap       look the picked video up (counts as a play
                                    request), then replace the request in its
                                    place in the queue, or play the video at
                                    once instead of it, which is not put back
       ← the reply, for the new video; the picker offers the replaced one back
```

Only the member who made the request can change it, and only from the bot's
voice channel. A request that finished, was removed or was stopped replies
`That song is no longer in the queue`, as does a swap whose request goes while
the video is looked up. The handler acts only on a value the message's own
select menu offered and on IDs naming the interaction's guild.

The queued reply says when the song starts: what remains of the current song
plus the songs ahead of it. It is left out behind a live stream, while paused
and while the current song loops.

### Similar songs

```text
✨ Similar on a card → defer a private reply
       → PlaybackService.suggest    for a listener, while a song plays (counts
                                    as a play request): the song's YouTube
                                    Music radio, without songs playing or
                                    queued, the first five
       ← a picker, similar:<guildId>
pick   → defer the update
       → PlaybackService.play       in turn with the guild's other requests,
                                    as the member's own request
       ← the reply says where the song went; the picker keeps the others
```

The radio is one request to YouTube Music, sent without the cookie, made only
when a member presses the button. A failure replies `Something went wrong
while looking for similar songs`, and an empty radio
`YouTube Music has no new songs like this one right now`. As with requests,
the handler acts only on a value the picker offered and on IDs naming the
interaction's guild.

### Search completions

```text
typing a /play or /playnext query → autocomplete interaction
       → play handler autocomplete
         → SearchCompletions.complete(text, member)
             blank text → none
             cached text (any case and spacing, 10 min) → the cached answer
             member over 20 requests in 10 s → none
             → QueryCompleter.complete    YouTube's search box completions,
                                          none for a link; 2 s deadline
       ← up to 25 choices: the text as typed, then the completions
```

The member can still send any text: completions only suggest. Members typing
the same text share one request, and a failed request is logged once
(`search completion failed`) and not cached. Discord drops answers after 3 s,
so the handler answers with no choices rather than late.

### Player card

```text
GuildPlayer ─trackStarted→ PlayerCardPresenter   mark the card to be posted, in ~1 s
  the play reply claims it first (first song):   the reply is sent as the card
  otherwise: post it in the channel of the guild's latest play, delete the old one
GuildPlayer ─playbackChanged→                    edit the card, in ~1 s
GuildPlayer ─trackFailed→                        note the skipped song on the next card
button on the live card
  pause, resume, loop, shuffle → the interaction updates the card in place
  skip, previous, stop         → acknowledged; the next card or the end follows
  queue                        → the queue, privately
  similar                      → similar songs, privately
button on an older message     → applied, confirmed privately
GuildPlayer ─playbackEnded→                      edit the card into the session recap,
                                                 with Play again and Keep the vibe
button on the ended card
  replay, radio                → a public reply that becomes the new card
```

Changes within the delay become one edit, and a card has at most one request
to Discord in flight; an edit identical to what is shown is skipped. Replies
that take the card's place (`play`, `nowplaying`, a button press) cancel the
pending edit, since they carry the same content. Controls run inside
`PlayerCardPresenter.attribute`, so the card says who paused, skipped, looped,
shuffled or stopped, and only when the change happened. The countdown is a
Discord timestamp that each client counts down, so the card is not edited
while a song plays, except when a chapter starts: each render times one edit
for the start of the next chapter, which a pause, the end of playback or the
next render cancels.

If the bot cannot post in the channel, it logs `player card unavailable` once
and plays on without a card until `play` is used in another channel or
playback starts again. If
Discord rejects the card as a reply, a plain embed is sent instead and the
card is posted separately.

### Ended card

```text
🔄 Play again    → defer a public reply
       → PlaybackService.replay       from a voice channel (counts as a play
                                      request), while the player is idle
         → GuildPlayer.replay         queue the session's songs as the member's,
                                      each looked up as its turn comes
       ← the reply becomes the new card
📻 Keep the vibe → defer a public reply
       → PlaybackService.startRadio   same conditions
         → GuildPlayer.startRadio     the last song's YouTube Music radio: the
                                      first song not live and not played, with
                                      autoplay on for the member
       ← the reply becomes the new card
```

The presenter remembers what each session played: every song that started and
did not fail, once, in the order it first played, up to a full queue, and the
last one. Only the guild's latest ended card offers it, and the buttons are
taken off once a new session starts, so a press on another message is out of
date. A press while music plays or another request is on its way gets
`Music is already playing. Use /play to add a song`, and a radio with no new
song `YouTube Music has no new songs like the last one right now`, both
privately. What played is kept in memory only, so a restart forgets it.

### Voice channel status

```text
GuildPlayer ─trackStarted→ VoiceStatusPresenter    show "🎶 <title>", in ~1 s
GuildPlayer ─playbackChanged→                      "⏸️ <title>" while paused; moved if the bot was moved
GuildPlayer ─playbackEnded→                        clear it, in ~1 s
shutdown                                           clear every status at once
```

Changes within the delay become one update, and a guild has at most one
request to Discord in flight; an unchanged status is not sent again. The
status is set only in a voice channel where the bot has Set Voice Channel
Status and Manage Channels. Playback ends after the bot has left the channel,
and Discord asks for Manage Channels to change the status of a channel the bot
is not in. Without them, it logs `voice channel status not permitted` once
per channel and sends nothing. A failed update is logged, and the next change
tries again.

### Empty channel

```text
Discord ─voice state update→ DiscordClient
  ignore it unless someone entered or left the bot's channel
  count the members in that channel, except the bot and other known bots
  → PlaybackService.updateListeners → GuildPlayer.updateListeners
    ignore counts for any other channel
    0 listeners: start a 30 s timer, unless one is running
    otherwise:   cancel the timer
  timer expires → stop, as with the stop command
```

Discord reports the bot joining or being moved like any other member, so the
count is also taken when the bot enters a channel that is already empty. The
timer is cancelled whenever the player releases its session.

### Shutdown

`SIGINT`/`SIGTERM` → `GracefulShutdown`: close the player registry (new
requests rejected, streams aborted, FFmpeg killed, voice left) → clear the
voice channel statuses → destroy the gateway client → close the metrics
server → flush logs → exit. See [operations](operations.md#graceful-shutdown).

### Metrics

Each layer reports to `Metrics` through an interface it defines, so none of
them depends on Prometheus:

- `InteractionHandler` (`CommandMetrics`) counts each recognized command
  before running it.
- `GuildPlayer` (`PlaybackObserver`, next to the player card) reports tracks
  started, tracks that could not be played and why, and sessions ended and
  why.
- `measureYouTubeClient` wraps the YouTube client in `main.ts`
  (`YouTubeMetrics`): every lookup, playlist, radio, search and completion
  request is counted by outcome and timed. Audio streams are left alone.
- `VoiceConnectionManager` and `DiscordAudioSession` (`VoiceMetrics`) time
  voice joins and the start of each track's audio, and count rejoins.
- `DiscordClient` reports gateway reconnects.

`saturn_active_players`, the guild count and the gateway latency are read at
scrape time. `GET /healthz` answers 200 while the gateway connection is ready
and 503 otherwise; the image's `HEALTHCHECK` polls it.
