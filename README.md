<p align="center">
  <a href="https://github.com/larahfelipe/saturn">
    <img src=".github/logo.png" alt="Saturn Logo">
  </a>
</p>

<p align="center">
  <a href="https://nodejs.org/">
    <img src="https://img.shields.io/static/v1?label=runtime&message=Node.js%2026&color=5965E0&labelColor=121214" alt="Node.js 26">
  </a>
  <a href="https://www.typescriptlang.org/">
    <img src="https://img.shields.io/static/v1?label=built%20with&message=TypeScript&color=5965E0&labelColor=121214" alt="TypeScript">
  </a>
  <a href="https://discord.js.org/">
    <img src="https://img.shields.io/static/v1?label=built%20with&message=discord.js&color=5965E0&labelColor=121214" alt="discord.js">
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/static/v1?label=license&message=GPL-3.0&color=5965E0&labelColor=121214" alt="License">
  </a>
</p>

---

## Table of Contents

- [About](#about)
- [Features](#features)
- [Commands](#commands)
- [Prerequisites](#prerequisites)
- [Configuration](#configuration)
- [Installation](#installation)
  - [Docker Setup (Recommended)](#docker-setup-recommended)
  - [Manual Setup](#manual-setup)
- [YouTube Sign-in (Optional)](#youtube-sign-in-optional)
- [Documentation](#documentation)
- [License](#license)

---

## About

**Saturn** is a self-hosted Discord music bot built with TypeScript, Node.js and
`discord.js`. It is designed for private or community use only.

> ⚠️ **Notice:** Listing this bot publicly on services like top.gg or discordbotlist.com is prohibited.

---

## Features

- **Multi-Guild Isolation**: Each server has its own queue, playback state and voice connection.
- **YouTube Playback**: YouTube's Opus audio is streamed to Discord as it is, without a second lossy encoding; other formats are encoded at the voice channel's bitrate.
- **Search or Link**: Paste a YouTube link, or type what to look for and the first video found plays. Searches are completed with YouTube's suggestions as you type.
- **Playlists**: A YouTube playlist link queues its videos, up to the queue limit, in one go. Each video is looked up only shortly before it plays.
- **Seamless Transitions**: The next song is loaded before the current one ends, so it starts without a pause.
- **Live Player Card**: One card per server shows the song's artwork, artist, a live countdown, what plays next and who changed what.
  When a song cannot be played, the next card says which one was skipped and why, e.g. private, removed or blocked in the bot's region.
  In a long video whose description lists chapters, it also shows the chapter playing.
  Its buttons go back a song, pause, skip, stop, loop, shuffle, turn autoplay on or off and show the queue, updating the card in place. When playback ends, it sums up the session and offers 🔄 Play again, which queues the session's songs again, and 📻 Keep the vibe, which plays a song like the last one with autoplay on.
- **Song in the Channel Status**: The voice channel's status shows the song playing, or that it is paused, so the server sees it in the channel list. Needs the optional permissions in [operations](docs/operations.md#discord-application).
- **Similar Songs**: The card's ✨ Similar button privately lists five songs from YouTube Music's radio for the current song; picking one queues it.
- **Autoplay**: Once the queue runs out, keep playing songs like the last one from YouTube Music's radio, picked and loaded before the current song ends. Any song a member queues comes first.
- **Wrong Song? Pick Another**: A search's reply lists the other videos it found. The member who asked can swap one in, in the song's place in the queue, or at once if it is playing.
- **Queued Replies**: A queued song's reply says roughly when it starts and has an Undo button for the member who added it.
- **Play From a Message**: Right-click a message with a YouTube link, then pick **Apps → Play in Saturn** to queue it, no typing needed. It finds the link in the message, its embeds or cards, or a message it forwards.
- **Welcome Message**: When Saturn joins a server, it posts how to start in the server's system channel, if it may post there.
- **Playback Controls**: Slash commands for everything the card's buttons do, and more.
- **Queue Management**: Page through the queue with buttons, see the current song's progress, and reorder, shuffle or trim the queue, picking songs by name as you type.
- **Seeking**: Jump to a time in the current song, or to one of its chapters, offered as you type.
- **Looping**: Repeat the current song or the whole queue.
- **Leaves Empty Channels**: Playback stops 30 seconds after the last listener leaves the voice channel.
- **Observability**: Prometheus metrics on `:8080/metrics` (commands, playback, failures, YouTube, voice and gateway), a `/healthz` check used by the image's `HEALTHCHECK`, a Grafana dashboard and alert rules, and structured JSON logs.
- **Graceful Shutdown**: Voice connections, streams and FFmpeg processes are released on `SIGTERM`/`SIGINT`.
- **Hardened Container**: Multi-stage Docker build running as a non-root user with production dependencies only.

---

## Commands

Commands are registered as native Discord slash commands and work in servers only.
While the bot is in a voice channel, only members in that channel can add songs, control playback or change the queue.
Anyone can view the queue and the current song.
Errors, and replies that change nothing, are shown only to the member who used the command.

| Command      | Arguments                    | Description                                                  |
| :----------- | :--------------------------- | :----------------------------------------------------------- |
| `play`       | `query:<link-or-search>`     | Play a YouTube video or playlist, or queue it                |
| `playnext`   | `query:<link-or-search>`     | Queue a YouTube video or playlist ahead of the others        |
| `pause`      | None                         | Pause playback                                               |
| `resume`     | None                         | Resume playback                                              |
| `unpause`    | None                         | Same as `resume`                                             |
| `previous`   | None                         | Play the previous song again, then the current one           |
| `skip`       | None                         | Skip the current track                                       |
| `skipto`     | `position:<song-or-n>`       | Skip to a queued track, dropping the ones before it          |
| `seek`       | `position:<time-or-chapter>` | Jump to a time (`1:23`, `83`) or chapter of the current song |
| `stop`       | None                         | Stop playback and clear the queue                            |
| `nowplaying` | None                         | Show the player card with the song's progress                |
| `queue`      | `page:<n>` (optional)        | Show the queue, 10 tracks per page                           |
| `remove`     | `position:<song-or-n>`       | Remove a track from the queue                                |
| `move`       | `from:<song-or-n>` `to:<n>`  | Move a track to another queue position                       |
| `shuffle`    | None                         | Shuffle the queue                                            |
| `loop`       | `mode:<off/track/queue>`     | Repeat the current song or the whole queue                   |
| `autoplay`   | `mode:<on/off>`              | Keep playing songs like the last one once the queue ends     |
| `clear`      | None                         | Clear the queue, keeping the current track                   |
| `help`       | None                         | List the commands by what they are for, and how to start     |
| `ping`       | None                         | Check bot responsiveness                                     |
| `health`     | None                         | Show how Saturn is running                                   |

On desktop, right-click a message (on mobile, long-press it) and pick **Apps → Play in Saturn** to queue the first YouTube video or playlist link in it, as `play` would.

---

## Prerequisites

- A Discord application and bot token from the [Discord Developer Portal](https://discord.com/developers/applications).
  Invite the bot with the `bot` and `applications.commands` scopes and the View Channels, Send Messages, Connect and Speak permissions.
  No privileged gateway intents are needed.
- **Docker** (recommended), or **Node.js 26** and **FFmpeg** with the `libopus` encoder.

---

## Configuration

Copy `.env.example` to `.env` and set the values:

```env
BOT_TOKEN=your-discord-bot-token
BOT_ACTIVITY_STATUS=Hello, earth!
APP_ENVIRONMENT=production
```

Only `BOT_TOKEN` is required. See [operations](docs/operations.md#environment-variables) for every variable,
and [YouTube Sign-in](#youtube-sign-in-optional) if YouTube refuses your server with `BOT_CHECK`.

---

## Installation

Clone the repository and enter the directory before choosing an installation option:

```bash
git clone https://github.com/larahfelipe/saturn.git && cd saturn
```

### Docker Setup (Recommended)

1. Build the image:

   ```bash
   docker build -t saturn .
   ```

2. Run the container, passing the environment variables:

   ```bash
   docker run -d --name saturn --restart unless-stopped --stop-timeout 20 --env-file .env saturn
   ```

   Add `-p 127.0.0.1:8080:8080` to expose the metrics endpoint.

### Manual Setup

1. Install FFmpeg:
   - **Debian/Ubuntu**:
     ```bash
     sudo apt update && sudo apt install -y ffmpeg
     ```
   - **macOS**:
     ```bash
     brew install ffmpeg
     ```

2. Install dependencies, build and start:
   ```bash
   npm ci
   npm run build
   npm start
   ```

---

## YouTube Sign-in (Optional)

YouTube asks some servers to sign in, datacenter IP addresses especially. The bot then replies that something went wrong
while searching the song, and the `command failed` log shows `BOT_CHECK`. Saturn can look up videos with a signed-in
session instead:

1. Sign in to YouTube in a private browser window with a throwaway Google account, since YouTube may suspend accounts it
   sees used by bots. Age-verify the account if the bot should play age-restricted videos.
2. Export the window's cookies to `youtube-cookies.txt` in the Netscape format, with a browser extension such as
   Get cookies.txt LOCALLY, allowed to run in private windows.
3. Close the private window **without signing out**. Signing out ends the session the cookie belongs to.
4. Point `YOUTUBE_COOKIE_FILE` at the file:
   - **Docker**: mount the file read-only. The container runs as uid 1000, which must be able to read it:

     ```bash
     chmod 600 youtube-cookies.txt && sudo chown 1000 youtube-cookies.txt
     docker run -d --name saturn --restart unless-stopped --stop-timeout 20 --env-file .env \
       --env YOUTUBE_COOKIE_FILE=/run/secrets/youtube-cookies \
       --volume "$PWD/youtube-cookies.txt:/run/secrets/youtube-cookies:ro" \
       saturn
     ```

   - **Manual setup**: add the file's absolute path to `.env`:

     ```env
     YOUTUBE_COOKIE_FILE=/path/to/youtube-cookies.txt
     ```

On startup, the log shows `youtube cookie loaded`. When the session expires, lookups fail with `AUTH_FAILED` in the
`command failed` log: export a fresh cookie, replace the file and restart the bot.

> ⚠️ **Notice:** The cookie grants access to the Google account. Never commit it (`.gitignore` covers `*cookie*.txt`)
> and never put its content in the environment.

See [YouTube sign-in](docs/operations.md#youtube-sign-in) for the other accepted cookie format and more details.

---

## Documentation

- [Architecture](docs/architecture.md): layers, components and data flows.
- [Decisions](docs/decisions.md): design decisions and trade-offs.
- [Development](docs/development.md): local setup, commands, tests and conventions.
- [Operations](docs/operations.md): deployment, logging, metrics, monitoring, shutdown and troubleshooting.
- [Migration](docs/migration.md): Go → TypeScript migration record and parity status.

---

## License

Saturn is licensed under the GPL-3.0 License. See the `LICENSE` file for details.
