# Development

## Prerequisites

- Node.js 26 (`engines` is enforced through `.npmrc`; CI and the image use
  26.15.1) and npm.
- FFmpeg with the `libopus` encoder, to run the bot and the `test:ffmpeg`
  suite. Check with `ffmpeg -hide_banner -encoders | grep libopus`.
  Debian/Ubuntu: `sudo apt install ffmpeg`; macOS: `brew install ffmpeg`.
- A Discord application and bot token for a test server. Never develop
  against the production bot token.
- Docker, optionally, to build and run the production image.

## Setup

```bash
npm ci
cp .env.example .env   # then set BOT_TOKEN
npm run dev
```

`npm run dev` and `npm start` load `.env` when it exists, through Node's
`--env-file-if-exists`. Variables already set in the environment take
precedence. The variables are described in
[operations](operations.md#environment-variables).
`APP_ENVIRONMENT=development` enables debug logs.

## Commands

| Command                    | Purpose                                                                           |
| -------------------------- | --------------------------------------------------------------------------------- |
| `npm run dev`              | Run `src/main.ts` directly (type stripping), restart on change, pretty-print logs |
| `npm run build`            | Clean `dist/` and compile with `tsconfig.build.json`                              |
| `npm start`                | Run the compiled `dist/main.js`                                                   |
| `npm run typecheck`        | Type-check sources, tests and config files                                        |
| `npm run lint`             | ESLint with type-aware rules; warnings fail                                       |
| `npm run lint:fix`         | Apply ESLint fixes, including import, key and member order                        |
| `npm run format`           | Format with Prettier                                                              |
| `npm run format:check`     | Verify formatting                                                                 |
| `npm test`                 | Unit and integration tests                                                        |
| `npm run test:unit`        | Unit tests only                                                                   |
| `npm run test:integration` | Integration tests only                                                            |
| `npm run test:ffmpeg`      | Tests against a real FFmpeg build (`FFMPEG_PATH`, or `ffmpeg` on the `PATH`)      |

Run a single file or test with Vitest directly, for example
`npx vitest run test/unit/domain/music/TrackQueue.test.ts -t "positions"`.

## Tests

```text
test/
├── unit/          Domain, application and adapter logic, all I/O faked
├── integration/   Adapters with real streams, child processes and sockets
├── ffmpeg/        Real FFmpeg: encoding, demuxing, failures, cancellation
└── fixtures/      Fakes for the ports, interactions, YouTube data, fake FFmpeg scripts
```

- In every suite, a test file mirrors the path of the module it covers:
  `src/infrastructure/audio/ffmpeg.ts` is tested in
  `test/unit/infrastructure/audio/ffmpeg.test.ts`,
  `test/integration/infrastructure/audio/ffmpeg.test.ts` and
  `test/ffmpeg/infrastructure/audio/ffmpeg.test.ts`. A module with too many
  tests for one file gets a folder of that name instead, one file per
  concern: `InteractionHandler.ts` is tested in
  `test/integration/infrastructure/discord/interactions/InteractionHandler/`.
- Fakes implement the ports (`FakeResolver`, `FakeVoiceConnector`,
  `FakeAudioSession`, `RecordingLogger`, `RecordingObserver`). Set
  `manual = true` to settle calls yourself and reproduce interleavings.
  `flush()` lets pending continuations run, and `flushTimers()` the
  zero-delay timers scheduled so far.
- `commandWorld()` (`fixtures/commands.ts`) and `handlerWorld()`
  (`fixtures/handlerWorld.ts`) wire a real `PlaybackService` and player card
  to those fakes. The first adds the command handlers, the second the whole
  `InteractionHandler`.
- `test/fixtures/ffmpeg/*.sh` are executable POSIX shell stand-ins for FFmpeg,
  passed as `ffmpegPath`, so process handling is tested without FFmpeg
  installed. They are shell scripts because they start in about a millisecond,
  while a Node.js stand-in could take most of a second under load and run into
  the tests' start deadlines.
- Tests must not reach external services: no Internet access and no real
  Discord application. Local sockets and child processes are fine.

## Continuous integration

`.github/workflows/ci.yml` runs on pushes to `master`, on pull requests, and on
demand:

- **Checks:** `npm ci`, type check, lint, format check, unit, integration and
  FFmpeg tests, then the build.
- **Docker image:** build the image, then verify it runs as non-root, has
  `libopus`, contains no `.env` file and no development-only packages, exits
  with 1 without configuration, and fails startup without leaking the token
  when Discord is unreachable.

Make both jobs required status checks on `master` in the repository settings
so a failing pipeline blocks merging.

When bumping Node.js, change `NODE_VERSION` in the workflow and `NODE_IMAGE`
in the `Dockerfile` together.

## Adding a command

1. **Define it.** Add the name to `CommandName` and a `define(...)` entry to
   `COMMAND_DEFINITIONS` in `commands/commandDefinitions.ts`. `/help` lists
   commands in that order. Options are declared there with discord.js
   builders; mark one `setAutocomplete(true)` to suggest values as members
   type.
2. **Handle it.** Add the handler to its group in `commands/`
   (`playCommands`, `controlCommands`, `queueCommands` or `infoCommands`).
   `createCommandHandlers` joins the groups into a map typed by
   `CommandName`, so a missing one fails the typecheck. Set `defer: true`
   when the work can take longer than Discord's 3 s deadline (any YouTube
   lookup): the handler then answers by editing the deferred reply, or with
   a private follow-up in its place for a private reply, and the guild's
   deferred commands run in arrival order. An `autocomplete` handler must
   answer within the same 3 s, since autocomplete cannot be deferred; one
   that throws is logged and answered with no choices.
3. **Keep rules out of the Discord layer.** Playback changes go through
   `PlaybackService`, which checks the member's voice channel and the
   request rate, and `GuildPlayer`, which serializes them per guild. A
   refusal the member can act on is a `UserInputError` subclass with an
   entry in `copy/errorMessages.ts`; anything else gets the generic reply
   and is logged. What Saturn says lives in `copy/`, next to that table.
4. **Add a card button, if it has one,** as a `Control` kind in `controls/`,
   handled by `runControl` and described by `controlMessage` in `copy/`, so
   the command and the button share one path and the same note on the card.
5. **Test and document it.** `CommandRegistry.test.ts` pins the definitions,
   `createCommandHandlers.test.ts` the handler against a real
   `PlaybackService` with fake ports, and the `InteractionHandler`
   integration tests, one file per kind of interaction, how it is
   acknowledged. Add a row to the README's command table.

A command in a message's Apps menu is a `MessageCommandName` with an entry
in `MESSAGE_COMMAND_DEFINITIONS`, handled in `createMessageCommandHandlers`.
Its handler gets the message's text, with its embeds, cards and any message it
forwards, instead of options.

Definitions are synchronized with Discord at every start, so a new or
changed command appears once the bot restarts.

## Adding metrics

Define what the module reports as an interface in that module (as
`CommandMetrics`, `VoiceMetrics` and `YouTubeMetrics` are), take it as an
optional dependency, and implement it in `Metrics`. Give labels a small,
fixed set of values; never use guild, user or video IDs. List the metric in
[operations](operations.md#metrics). If it is worth watching, add it to the
dashboard or the alert rules in `docs/monitoring` and run the rule tests (see
[monitoring](operations.md#monitoring)).

## Conventions

- **Layering:** domain imports nothing but `shared`; application talks to the
  outside only through `application/ports`; adapters live in `infrastructure`.
  New external systems get a port first. ESLint enforces the boundaries. See
  [architecture](architecture.md).
- **TypeScript:** relative imports with the `.ts` extension; `import type`
  statements for types, not inline `type` specifiers; no enums, namespaces or
  parameter properties (`erasableSyntaxOnly`); `#private` members, not the
  `private` keyword; `readonly` by default; discriminated unions for state; no
  `any`, and no non-null assertions where a check fits.
- **Naming:** a file built around a class or type is named after it in
  PascalCase (`GuildPlayer.ts`); a module of functions or values is camelCase
  (`ffmpeg.ts`, `createYouTubeClient.ts`). Module-level constants, other than
  functions, are UPPER_SNAKE_CASE, types PascalCase, everything else
  camelCase. Options objects are `XOptions`. Named exports only: no default
  exports and no barrel files.
- **Ordering:** imports, object keys, interface and union members, class
  members and module-level declarations are sorted by
  `eslint-plugin-perfectionist`. Let `npm run lint:fix` order them rather than
  doing it by hand.
- **Lint exceptions:** an `eslint-disable` comment names the rule and gives a
  reason after `--`. Unused ones fail the lint.
- **Errors:** throw a `SaturnError` subclass that says what failed. Errors
  users can act on extend `UserInputError`; failures of YouTube, Discord voice
  or FFmpeg extend `ExternalServiceError`. Map new ones in
  `copy/errorMessages.ts`.
  Keep the original error as `cause`.
- **Async work:** accept an `AbortSignal` for anything cancellable, and release
  resources on every path: success, failure and abort.
- **Logging:** context object first, message second, errors under `err`:
  `logger.warn({ err, guildId }, 'voice connection lost')`. Never log tokens
  or configuration values.
- **Comments:** only to explain an algorithm the code cannot make obvious,
  such as the playback state machine or the per-guild ordering of commands.
  Names, types and tests document everything else.
- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/),
  small and focused, with checks passing.
