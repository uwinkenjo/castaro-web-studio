# Castaro Web Studio — Project Documentation

Complete technical documentation for the browser-based Castaro Web Studio application (Apache + PHP + MySQL web stack).

---

## Table of Contents

1. [Overview](#1-overview)
2. [Requirements and Installation](#2-requirements-and-installation)
3. [Architecture](#3-architecture)
4. [Project Structure](#4-project-structure)
5. [Database Schema](#5-database-schema)
6. [Frontend Application](#6-frontend-application)
7. [Broadcast Clock System](#7-broadcast-clock-system)
8. [Automation Playback Engine](#8-automation-playback-engine)
9. [Music Scan and Fade Analysis](#9-music-scan-and-fade-analysis)
10. [AI Content and Text-to-Speech](#10-ai-content-and-text-to-speech)
11. [Logging](#11-logging)
12. [PHP API Reference](#12-php-api-reference)
13. [Configuration Reference](#13-configuration-reference)
14. [External Integrations](#14-external-integrations)
15. [MixerAPI and External Control](#15-mixerapi-and-external-control)
16. [Resources Folder](#16-resources-folder)
17. [Development Notes](#17-development-notes)

---

## 1. Overview

**Castaro Web Studio** is a web application for operating a virtual radio studio. It combines:

- A **7-channel audio mixer** plus a **microphone channel**, with faders, cue controls, level meters, and drag-and-drop loading from a media library.
- **Live Settings** for browsing MP3 libraries (Music, Jingles, Mods, News, AdHoc, Files).
- **Automated fade analysis** (Music Scan) that stores loudness curves and fade types in MySQL.
- A **Broadcast Clock** editor for designing hourly program schedules (minute-based items).
- **Automated playback** synchronized to wall-clock time, including crossfades, prefetch, optional jingles between music tracks, top-of-hour (TOTP) handoffs, combination sequences, and background AI content generation.

There is no frontend framework. The UI is defined in `index.html`, styled in `styles.css`, and driven by a single large JavaScript file `script.js` (~15,000 lines). The backend consists of PHP JSON endpoints and MySQL.

---

## 2. Requirements and Installation

### Server requirements

| Component | Version / notes |
|-----------|-----------------|
| Web server | Apache (XAMPP recommended) |
| PHP | 7.4+ with PDO MySQL, cURL, JSON |
| MySQL | 5.7+ / MariaDB |
| Browser | Modern browser with Web Audio API and HTML5 audio |

### Database setup

1. Create a MySQL server account with permission to create databases (or create `webstudio` manually).
2. On first launch, use the **setup wizard** in the browser, **or** copy `resources/db-config.example.php` to `resources/db-config.php` and adjust credentials:

```php
return [
    'host' => 'localhost',
    'database' => 'webstudio',
    'user' => 'root',
    'password' => '',
    'charset' => 'utf8mb4'
];
```

(`db-config.php` is listed in `.gitignore` and must not be committed.)

3. Tables are **created automatically** on first API access via `db.php` migration helpers (`ensureMusicTable`, `ensureJinglesTable`, `ensureBroadcastClockTables`), or import `backup/webstudio_schema.sql` for a empty schema snapshot.

### Audio library setup

Create and populate these directories under `audio/`:

| Folder | Purpose |
|--------|---------|
| `audio/Music/` | Music rotation |
| `audio/Jingles/` | Jingles |
| `audio/Mods/` | Moderation / spoken content |
| `audio/News/` | News segments |
| `audio/AdHoc/` | Ad-hoc content |
| `audio/Beds/` | Background beds for combination elements |
| `audio/files/` | Uploaded files, TTS output, clock “File” elements (supports subfolders) |
| `audio/files/archive/` | Previous versions archived before ElevenLabs overwrites |

MP3 is the primary format. Uploads via the UI also accept WAV, M4A, AAC, OGG, FLAC (stored under `audio/files/`).

### Running the application

1. Place the project in your web server document root (e.g. XAMPP `htdocs/` or `/var/www/html/`).
2. Start Apache and MySQL.
3. Open `http://localhost/` (or the configured virtual host).
4. On first use, open **Broadcast Clock → General Settings** and configure API keys if AI/TTS features are needed.

---

## 3. Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Browser (index.html)                      │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐ │
│  │ Mixer UI     │  │ Live Settings│  │ Broadcast Clock UI   │ │
│  │ (7+1 ch.)    │  │ + Overlays   │  │ Editor + Automation  │ │
│  └──────┬───────┘  └──────┬───────┘  └──────────┬───────────┘ │
│         │                 │                      │             │
│         └─────────────────┴──────────────────────┘             │
│                           │ script.js                          │
│         Web Audio API │ HTML5 Audio │ fetch() JSON APIs          │
└───────────────────────────┼─────────────────────────────────────┘
                            │
┌───────────────────────────┼─────────────────────────────────────┐
│                     PHP endpoints (*.php)                        │
│         db.php │ list-audio.php │ broadcast-clock-*.php │ ...    │
└───────────────────────────┼─────────────────────────────────────┘
                            │
┌───────────────────────────┼─────────────────────────────────────┐
│                     MySQL (webstudio)                            │
│   music │ jingles │ broadcast_clocks │ settings │ ...          │
└─────────────────────────────────────────────────────────────────┘
                            │
              External APIs (optional): OpenAI, DeepSeek, ElevenLabs
```

### Key design decisions

- **Single-page application** without a build step; cache-busting via query strings on `script.js` and `styles.css`.
- **Server time sync** via `current-time.php` so automation aligns with the studio clock.
- **Channel pooling** for automation: music uses channels 0–1, content 2–3 (overflow 6), jingles 4–5. Channel 7 is microphone-only.
- **Prefetch model**: the next scheduled item is loaded ~31 seconds before the current track ends, then started with a crossfade based on the stored `fade` type.

---

## 4. Project Structure

```
htdocs/
├── index.html              Main UI
├── script.js               All client logic
├── styles.css              Styles
├── db.php                  PDO + schema migrations
├── DOCUMENTATION.md        This file
│
├── *.php                   JSON API endpoints (see §12)
│
├── audio/                  Media library (runtime, not always in VCS)
│   ├── Music/
│   ├── Jingles/
│   ├── Mods/ News/ AdHoc/ Beds/
│   └── files/
│       └── archive/
│
├── logs/                   Runtime log files
│   ├── YYYY-MM-DD_music.log
│   ├── ai-content.log
│   └── content-element.log
│
├── resources/
│   ├── db-config.example.php   Template for database credentials
│   ├── db-config.php           Local credentials (gitignored)
│   ├── favicon.svg
│   ├── Prompt-*.txt        LLM prompt templates (German broadcast content)
│   └── *.txt               Internal specs (German)
│
└── backup/                 SQL schema snapshot (no live data)
    └── webstudio_schema.sql
```

---

## 5. Database Schema

Schema is managed in `db.php`. Tables are created or altered idempotently at runtime.

### `settings`

Key-value store for global configuration.

| Column | Type | Description |
|--------|------|-------------|
| `setting_key` | VARCHAR(100) PK | Setting identifier |
| `setting_value` | VARCHAR(255) | String value (`"0"` / `"1"` for booleans) |
| `updated_at` | TIMESTAMP | Last update |

### `broadcast_options`

Dropdown / lookup values grouped by `group_name`.

| Column | Description |
|--------|-------------|
| `group_name` | e.g. `music_category`, `clock_element`, `clock_hour` |
| `value` | Option label |
| `is_default` | Default flag |
| `sort_order` | Display order |

Seeded groups (in `broadcast-clock-data.php`): `music_speed`, `music_type`, `music_category`, `jingles_speed`, `jingles_type`, `clock_element`, `clock_hour` (00–23), `clock_type`.

### `broadcast_clocks`

One row per program clock (hourly schedule template).

| Column | Description |
|--------|-------------|
| `name` | Display name |
| `hour` | Two-digit hour (00–23) |
| `type` | e.g. Standard, Individual |
| `date` | NULL = undated slot; otherwise date-specific override |
| `is_standard` | Fallback clock when no date match |
| `jingle_between_music` | Auto-insert jingle before consecutive music |
| `start_at_totp` | Top-of-hour crossfade behavior |
| `create_ai_content_before_minutes` | Optional AI prep lead time |
| `locked_from_playing_minutes` | Legacy clock-level music lock |
| `locked_from_rotation_minutes` | Rotation lock |
| `jingles_locked_from_playing_seconds` | Per-clock jingle replay lock |

### `broadcast_clock_items`

Scheduled elements within a clock.

| Column | Description |
|--------|-------------|
| `clock_id` | FK → `broadcast_clocks` |
| `minute` | 0–59 |
| `item_name` | Label |
| `element_type` | Music, Jingle, Content, AI Content, File, Combination Element, Pause, … |
| `file_path` | Relative path for File elements |
| `music_speed`, `music_type`, `music_category` | Music selection filters |
| `jingles_speed`, `jingles_type` | Jingle filters |
| `ai_prompt`, `ai_prompt_result`, `ai_prompt_provider` | LLM fields (`chatgpt` / `deepseek`) |
| `content_script`, `output_filename`, `voice_id`, `tts_speed` | TTS pipeline |
| `ai_scrape_url_1..3`, `ai_scrape_text_1..3` | URL scrape inputs |
| `content_prev_*`, `content_current_*`, `content_next_*` | Multi-part content sequencing |
| `combination_config` | JSON for combination sub-items |
| `create_ai_content_automatically` | Run AI pipeline during automation |
| `sort_order` | Order within the same minute |

### `music` and `jingles`

Parallel tables created by `ensureAudioTable()`.

| Column | Description |
|--------|-------------|
| `file_name` | UNIQUE basename without `.mp3` |
| `db_10` … `db_0` | DECIMAL(6,2) — dB samples from scan (11 points) |
| `fade` | `fast`, `slow`, `slowfadeout`, or `abrupt` |
| `spectral_flux_result`, `transient_result`, … | Per-detector fade hints |
| `scanned_at` | Timestamp |
| `last_played` | Updated on automation play |
| **music only:** `music_speed`, `music_type`, `music_category` | Metadata |
| **jingles only:** `jingles_speed`, `jingles_type` | Metadata |

---

## 6. Frontend Application

### 6.1 Mixer channels

| Index | UI label | Automation pool | Notes |
|-------|----------|-----------------|-------|
| 0 | CD 1 | music | Alternates with channel 1 |
| 1 | CD 2 | music | |
| 2 | Tape1 | content | Spoken / file content |
| 3 | Tape2 | content | |
| 4 | Jingle 1 | jingle | |
| 5 | Jingle 2 | jingle | |
| 6 | Jingle 3 | content overflow | Used when 2–3 are busy |
| 7 | Mic Cue | — | Microphone; not in automation pools |

Each audio channel (0–6) supports:

- Play / stop button
- Fader (0–100%) and cue knob
- Status box (empty / loaded / playing)
- Drag-and-drop from Live Settings
- Right-click context menu → **Reset** (returns fader and playhead)
- Web Audio metering (20 LEDs: green / yellow / red ranges)

**Microphone (channel 7):** activated via the **Micro** button; input device selectable. Windows users should disable “Listen to this device” to avoid headphone loopback.

### 6.2 Live Settings

Folder tabs load MP3 lists via `list-audio.php`:

- **Music, Jingles, Mods, News, AdHoc** — flat folder listing
- **Files** — recursive listing under `audio/files/`
- **Clock** — switches to broadcast clock list mode

Features: search filter, drag to mixer channels, upload to `Files`, delete missing DB entries, per-track **Audio Settings** overlay.

### 6.3 Audio Settings overlay

Per-track configuration for Music and Jingles:

- Fade type: `fast`, `slow`, `slowfadeout`, `abrupt`
- Speed, type, category metadata (stored via `audio-item-settings.php`)
- **Test fade** — simulates last 5 / 10 / 13 seconds crossfading into a random jingle on real mixer channels
- **Bulk fade testing** — queue of unscanned or manually flagged tracks with “Save & Continue Bulk Testing”

### 6.4 Music Scan overlay

- Shows scanned vs. total counts (`get-scan-stats.php`)
- **Start Scan** analyzes unscanned files (`get-not-scanned.php`) in the browser
- Results saved via `save-fade-file.php`
- Orphan DB rows cleaned via `cleanup-fade-files.php`

### 6.5 Broadcast Clock overlay

Tabs:

| Tab | Purpose |
|-----|---------|
| Overview | Quick links |
| Broadcast Clocks | List, create, import, export, copy clocks |
| Clock Details | Edit selected clock and its minute items |
| General Settings | Global automation / API settings |

Mixer bar (always visible):

- Current broadcast clock name
- **Create AI Content** checkbox (synced with General Settings)
- **Play** / **Stop** automation
- **Delete LastPlayed** — clears all `last_played` timestamps

### 6.6 Client state objects

**`channels[]`** — per-fader runtime state: `audio`, `fileName`, `gainNode`, `mediaKind`, `fadeSetting`, etc.

**`broadcastPlayer`** — automation runtime:

| Field | Role |
|-------|------|
| `running`, `paused` | Playback state |
| `clockId` | Active clock |
| `queue` | Pending scheduled items |
| `activeEntry` | Currently on air |
| `preloadedEntry` | Next item loaded, waiting for transition |
| `bufferedEntry` | Additional prefetch buffer |
| `overlappingEntry` | Outgoing track during overlap |
| `backgroundBedEntry` | Combination music bed |
| `processedScheduleKeys` | Prevents double-enqueue per minute |
| `totpHandoff` | Top-of-hour crossfade state |
| `combinationTest` | Editor test mode for combinations |
| `lastChannels` | Alternation memory per pool |

**`bcState`** — editor data: `optionsByGroup`, `settings`, `clocks`, `items`, `beds`.

---

## 7. Broadcast Clock System

### Clock types

- **Standard clock** — fallback when no date-specific clock matches (`is_standard = 1`; only one allowed).
- **Individual clock** — bound to a specific `date` + `hour`, or undated `hour` only.

Resolution at runtime: `resolveBroadcastClockForDate(now)` picks the best match for the current date/time.

### Element types

| Type | Behavior |
|------|----------|
| **Music** | Random or named track filtered by category, type, speed; respects lockout |
| **Jingle** | Random or named jingle |
| **Content** | Plays from Mods/News/AdHoc folder |
| **AI Content** | LLM-generated script + ElevenLabs TTS to `audio/files/` |
| **File** | Plays a specific file under `audio/files/` |
| **Combination Element** | Sequence of sub-items (music bed, running bed, nested types) |
| **Pause** | Timed silence |

### Combination elements

`combination_config` JSON defines an ordered list of sub-items with:

- Individual fade settings
- **Music bed** — background track with ducking
- **Running bed** — bed continues under foreground items
- Test mode: **Combination Test** in the editor runs the sequence without full clock automation

### Clock-level flags

- **Jingle between 2 Music Elements** — inserts a random jingle when two Music items follow each other.
- **Start at TOTP** — enables top-of-hour crossfade (see §8.3).

---

## 8. Automation Playback Engine

### Starting playback

`startBroadcastClockPlayback()`:

1. Locks UI (`bc-playback-locked` on `document.body`)
2. Resolves clock for current time
3. Starts a **250 ms** interval calling `tickBroadcastClockPlayback()`

### Main tick loop

Each tick:

1. **Time jump detection** — large clock skew triggers TOTP restart or resync.
2. **Enqueue** items whose `minute` matches current minute (`enqueueScheduledClockItems`).
3. **Empty minute fallback** — random music via `createDefaultMusicSpec()`.
4. **Start or continue** `activeEntry` on its channel (`startChannelPlayback`).
5. **Prefetch** when ≤ 31 s remain (`ensurePreloadedEntry`).
6. **Transition** when fade lead time reached (`transitionToPreparedBroadcastEntry`):
   - Fade out current (and optional bed) via `MixerAPI.fadeOut`
   - Start preloaded entry
   - Unload previous channel after fade delay
7. **Combination / bed** sub-flows handled by dedicated handlers.

### Channel allocation

```javascript
getBroadcastClockPool('music')   → [0, 1]
getBroadcastClockPool('content')   → [2, 3]
getBroadcastClockPool('jingle')   → [4, 5]
getBroadcastClockOverflowPool('content') → [6]
```

`getNextBroadcastClockChannel()` alternates within the pool and skips reserved channels.

### Fade types and transitions

Stored in `music.fade` / `jingles.fade` from Music Scan:

| Fade | Transition behavior |
|------|---------------------|
| `fast` | ~3 s fade-out; natural overlap for jingles |
| `slow` | ~5 s fade-out |
| `slowfadeout` | Extended gradual tail |
| `abrupt` | Hard cut with short unload delay |

Crossfade gap after fast endings is configurable (`crossfade_after_fast_ending_seconds`).

### Lockout rules

- **Music**: per-category minutes in `music_locked_from_playing_by_category` (JSON in settings).
- **Jingles**: global `jingles_locked_from_playing_minutes`.
- Selection SQL in `broadcast-clock-media.php` excludes recently played tracks.

### Music logging

When **Enable Music Logging** is on (`music_logging_enabled = 1`), each automated first start of a Music track writes one line to `logs/YYYY-MM-DD_music.log` via `log-music-playback.php`:

```
2026-06-03 20:45:37 Song Title Without Extension
```

Not logged: manual play, fade preview, bulk testing, combination editor tests, resume after pause.

### 8.3 Top of hour (TOTP)

For clocks with **Start at TOTP**:

| Setting | Default | Meaning |
|---------|---------|---------|
| `broadcast_clock_start_before_totp_seconds` | 3 | Arm handoff before hour |
| `totp_fade_length_seconds` | 10 | Outgoing fade duration |
| `totp_new_clock_start_after_fade_start_seconds` | 4 | Incoming clock starts after fade begins |

Outgoing and incoming clocks overlap; `broadcastPlayer.totpHandoff` coordinates deferred gain ramps and channel retention.

### Full power mode

When **Full power when playing in automatic mode** is enabled, automation sets faders and cues to maximum and scales the sum meter so peaks sit near the red LED threshold.

---

## 9. Music Scan and Fade Analysis

### Process

1. Client loads each unscanned MP3 muted via Web Audio.
2. `analyzeAudioFile()` collects level samples and runs heuristics (spectral flux, transients, silence, etc.).
3. Determines recommended `fade` type and indicator columns.
4. POST to `save-fade-file.php` with `fileName`, `db0`–`db10`, `fade`, indicators, `selection` (`Music` or `Jingles`).

### Bulk fade testing

Filters tracks where manual verification is pending (`spectral_flux_result === '-'`). Operators step through the queue using fade preview without leaving the overlay open.

---

## 10. AI Content and Text-to-Speech

### Pipeline (automation)

When **Create AI Content** is enabled globally and per-item **Create AI Content automatically** is checked:

1. Optional URL scrape → `broadcast-clock-scrape-urls.php`
2. LLM prompt → `broadcast-clock-ai-prompt.php` (ChatGPT or DeepSeek)
3. TTS → `broadcast-clock-elevenlabs-audio.php` → `audio/files/{filename}.mp3`
4. File plays as Content/File element in the queue

Prompt templates live in `resources/Prompt-*.txt` (German broadcast copy).

### ElevenLabs archiving

Before overwriting an existing MP3, the server moves the old file to:

```
audio/files/archive/YYYY-MM-DD_HH-mm_originalfilename.mp3
```

using the original file’s creation timestamp.

### Automation logging

Background steps log to:

- `logs/ai-content.log` — AI Content items
- `logs/content-element.log` — Content elements

Via `broadcast-automation-log.php`.

---

## 11. Logging

| File | Writer | Format |
|------|--------|--------|
| `logs/YYYY-MM-DD_music.log` | `log-music-playback.php` | `YYYY-MM-DD HH:MM:SS track_name` |
| `logs/ai-content.log` | `broadcast-automation-log.php` | `[timestamp] [LEVEL] message` |
| `logs/content-element.log` | same (channel = `content-element`) | same |

The `logs/` directory is created automatically. Music logging requires **Enable Music Logging** in General Settings.

---

## 12. PHP API Reference

All endpoints return JSON unless noted. Base URL: `/` relative to web root.

### Data and configuration

| Endpoint | Method | Description |
|----------|--------|-------------|
| `broadcast-clock-data.php` | GET | Options, settings, all clocks; items if `?clock_id=N` |
| `broadcast-clock-settings.php` | POST | Save settings; body `{ action: "save", ... }` |
| `broadcast-clock-option.php` | POST | Manage dropdown options; `action`: add/remove/update/setDefault |
| `current-time.php` | GET | `{ timestamp_ms, iso }` server time |

### Broadcast clocks and items

| Endpoint | Method | Description |
|----------|--------|-------------|
| `broadcast-clock-clock.php` | POST | Clock CRUD: `save`, `copy`, `import`, `delete` |
| `broadcast-clock-items.php` | POST | Replace all items: `{ action: "save", clock_id, items[] }` |
| `broadcast-clock-media.php` | GET | Pick track: `selection`, `mode` (random/named), filters, lockout |
| `broadcast-clock-files.php` | GET | Recursive MP3 list under `audio/files/` |

### Audio library and scan

| Endpoint | Method | Description |
|----------|--------|-------------|
| `list-audio.php` | GET | `?folder=Music` (Music/Jingles/Mods/News/AdHoc/Beds/Files) |
| `audio-item-settings.php` | GET/POST | Read/write per-file metadata and fade |
| `save-fade-file.php` | POST | Store scan results |
| `get-scan-stats.php` | GET | Counts scanned vs. total |
| `get-not-scanned.php` | GET | Files without DB row |
| `cleanup-fade-files.php` | POST | Remove orphan DB rows |
| `audio-fade-bulk-status.php` | GET | Bulk test metadata |
| `audio-last-played.php` | POST | `mark` or `clear_all` for last_played |
| `upload-live-file.php` | POST multipart | Upload to `audio/files/` |
| `delete-live-file.php` | POST | Delete under `audio/files/` |

### AI and TTS

| Endpoint | Method | Description |
|----------|--------|-------------|
| `broadcast-clock-ai-prompt.php` | POST | `{ prompt, provider }` → LLM text |
| `broadcast-clock-elevenlabs-audio.php` | POST | TTS synthesis |
| `broadcast-clock-scrape-urls.php` | POST | Fetch URLs as plain text |
| `broadcast-clock-models.php` | GET | ChatGPT model list |

### Logging

| Endpoint | Method | Description |
|----------|--------|-------------|
| `log-music-playback.php` | POST | `{ fileName }` — gated by setting |
| `broadcast-automation-log.php` | POST | `{ channel, level, message }` |

### Internal

| File | Role |
|------|------|
| `db.php` | PDO connection and migrations (not HTTP) |

---

## 13. Configuration Reference

### General Settings (`settings` table)

| Key | Default | Description |
|-----|---------|-------------|
| `crossfade_after_fast_ending_seconds` | 1.5 | Gap after fast-ending overlap |
| `broadcast_clock_start_before_totp_seconds` | 3 | TOTP arm lead time |
| `totp_fade_length_seconds` | 10 | Outgoing TOTP fade length |
| `totp_new_clock_start_after_fade_start_seconds` | 4 | Incoming start offset |
| `music_locked_from_playing_by_category` | `{}` | JSON: category → lock minutes |
| `jingles_locked_from_playing_minutes` | 0 | Global jingle lockout |
| `chatgpt_model` | gpt-5-mini | OpenAI model |
| `chatgpt_key` | | OpenAI API key |
| `deepseek_model` | deepseek-chat | DeepSeek model |
| `deepseek_key` | | DeepSeek API key |
| `elevenlabs_key` | | ElevenLabs API key |
| `full_power_when_automatic_broadcast` | 0 | Full fader level in automation |
| `music_logging_enabled` | 0 | Write daily music logs |
| `create_ai_content_enabled` | 0 | Background AI during automation |

---

## 14. External Integrations

| Service | Used for | Configuration |
|---------|----------|---------------|
| **OpenAI** | AI prompts (Responses API + web search), model list | `chatgpt_key`, `chatgpt_model` |
| **DeepSeek** | Alternative LLM provider | `deepseek_key`, `deepseek_model` |
| **ElevenLabs** | Text-to-speech (`eleven_multilingual_v2`) | `elevenlabs_key` |

All outbound calls use PHP cURL. No Composer or npm dependencies.

---

## 15. MixerAPI and External Control

`window.MixerAPI` is exposed globally at the end of `script.js`:

| Method | Description |
|--------|-------------|
| `fadeOut(channelIndex, speed, durationOverrideMs?, onComplete?)` | Fade fader to 0% |
| `fadeIn(channelIndex, targetPercentage?, speed?)` | Fade to target % |
| `stopFade(channelIndex)` | Cancel animation |
| `setFader(channelIndex, percentage)` | Immediate position |
| `fadeOutAll(speed?)` | All channels to 0% |
| `getMasterMixStream()` | `MediaStream` of master bus |
| `getAudioContext()` | Shared `AudioContext` |
| `info()` | Print help to console |

**PostMessage bridge** — external pages can send:

```javascript
window.postMessage({ type: 'fadeOut', channelIndex: 0, speed: 'slow' }, '*');
```

Supported types: `fadeOut`, `fadeIn`, `stopFade`, `setFader`, `fadeOutAll`.

---

## 16. Resources Folder

| File | Language | Purpose |
|------|----------|---------|
| `db-config.example.php` | — | Template; copy to `db-config.php` locally |
| `db-config.php` | — | Local database credentials (not in git) |
| `favicon.svg` | — | Site icon |
| `Prompt-LocalNews.txt` | German | LLM prompt template |
| `Prompt-WorldNews.txt` | German | LLM prompt template |
| `Prompt-PromiNews.txt` | German | LLM prompt template |
| `Prompt-Sources.txt` | German | Source hints for prompts |
| `Prompt-ElevenLabs-IDs.txt` | — | Voice ID reference |
| `Abspielen von Programmuhren.txt` | German | Automation rules spec |
| `KombiElement-Beschreibung.txt` | German | Combination element spec |
| `UI-Beschreibung.txt` | German | UI specification |
| `mixer-beschreibung.txt` | German | Mixer specification |

Prompt and spec files are **intentionally German** for German-language broadcast output. Application UI and code strings are English.

---

## 17. Development Notes

### Cache busting

Update version query strings in `index.html` when deploying:

```html
<link rel="stylesheet" href="styles.css?v=bc12">
<script src="script.js?v=bc194"></script>
```

### Schema changes

Add migration blocks to `ensureBroadcastClockTables()` or `ensureAudioTable()` in `db.php`. Existing installations pick up new columns on next request.

### Debugging automation

- Browser console: `[BC Combination]`, fade preview logs
- `logs/ai-content.log` — AI pipeline steps
- Combination **Test** button in clock editor runs an isolated sequence

### Security considerations

- API keys are stored in plain text in MySQL — restrict database and filesystem access.
- `postMessage` handler accepts all origins by default; tighten the origin check for production.
- File delete/upload endpoints validate paths stay under `audio/files/`.
- Run behind HTTPS in production; microphone access requires secure context (or localhost).

### Known limitations

- **Playlist** button is not implemented.
- Single monolithic `script.js` — no module bundler.
- `settings.setting_value` is VARCHAR(255); very long JSON may need schema extension.

---

## 18. License

**Castaro Web Studio** is free and open-source software.

Copyright © 2026 Udo Winkenjohann

You may redistribute and/or modify this program under the terms of the **GNU General Public License version 3** (or, at your option, any later version). See [LICENSE](LICENSE) in the project root for the full license text.

Source files in this repository include a GPL-3.0 license header. This program is distributed without warranty; see the license for details.

---

*Documentation generated for the Castaro Web Studio codebase. For schema snapshots see `backup/webstudio_schema.sql`.*
