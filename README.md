**Create your manual, automated or even fully AI generated radio station**

Castaro Web Studio is designed to deal with all aspects of a radio station:

- You can run a manual studio in a web browser. Just import audio manually, drag it in a fader and press „Play“ (or F1 to F8). 
- You can drag faders with the mouse or also on touch screens.
- If you want it more automated, create a broadcast clock that plays music randomly from the library, including jingles. 
- Scan the music to have the best possible fade to the next item, or set the fade types manually. 
- You can set different types of content in the broadcast clock at any minute, e. g. a file or a music title that is in rotation.
T- he Combination Element in a broadcast clock allows you to build complex chains (like news headlines on music beds with stinger). Choose your audio from the „files“ folder.
- All Audio can be AI generated: Scrape the content source (like an internal website or file that has all current content in it), then send it to ChatGPT or DeepSeek via API to have it prepared for voice creation, then send it to ElevenLabs to create your soundfiles, that can then be used in Combination Elements etc.

The A vendors above have been chosen as examples. You can, of course, extend the application to your needs.

With all of this, you can create a professional sounding radio station. If you want it even more professional, use the Castaro Radio Sound Extension that lets your station sound just like a classical FM radio station, while it’s extremely easy to use. Then stream everything to an audio server like Icecast.

The software has been „vibe-coded“ using different AI models. The following documentation has also been created by the model. Refer to INSTRUCTIONS.MD for a little manual, not created by AI ;-)


# Castaro Web Studio — User Guide

**Create your fully AI-generated radio station — or run your station manually like a real broadcast console.**

Castaro Web Studio is a professional browser-based radio mixer and automation suite. Load music and jingles with drag & drop, go live on the microphone, design hour-by-hour **Broadcast Clocks**, let AI write and voice your news, and hit **Play** to run your program automatically — synchronized to real time, with smooth crossfades and top-of-hour transitions.

No install on your DJ laptop beyond a web browser and a local server (XAMPP). Everything you see in the UI is documented below: every button, field, checkbox, and workflow.

> **Technical documentation** (developers, API, database): see [DOCUMENTATION.md](DOCUMENTATION.md).

---

## Table of contents

1. [Getting started](#1-getting-started)
2. [Main mixer (studio desk)](#2-main-mixer-studio-desk)
3. [Live Settings (media library)](#3-live-settings-media-library)
4. [Audio Settings overlay](#4-audio-settings-overlay)
5. [Control buttons & overlays](#5-control-buttons--overlays)
6. [Automation Setup (Broadcast Clock)](#6-automation-setup-broadcast-clock)
7. [AI Content & example prompts](#7-ai-content--example-prompts)
8. [Keyboard shortcuts](#8-keyboard-shortcuts)
9. [Tips & troubleshooting](#9-tips--troubleshooting)
10. [License](#10-license)

---

## 1. Getting started

### What you need

- A modern browser (Chrome, Edge, Firefox) with audio enabled
- **XAMPP** (or Apache + PHP + MySQL) with the project in your web root, e.g. `http://localhost/`
- MySQL server (database may be created automatically on first launch)
- Optional: copy `resources/db-config.example.php` to `resources/db-config.php` for manual setup instead of the wizard
- MP3 files in `audio/Music/`, `audio/Jingles/`, etc.
- Optional: **OpenAI**, **DeepSeek**, and **ElevenLabs** API keys for AI content and text-to-speech

### First launch checklist

1. Open **Castaro Web Studio** in your browser.
2. If no database configuration exists yet, complete the **setup wizard** (MySQL host, database name, user, password). The app creates the database and tables, then opens the mixer.
3. Click a **Music** or **Jingles** folder in Live Settings and drag a track onto **CD 1** (or any channel). Click **Play**.
3. Open **Automation Setup** (🕐 button under Output Level) → **General Settings** → enter API keys if you use AI/TTS → **Save**.
4. Create a **Broadcast Clock**, add items minute by minute, select it as **Current Broadcast Clock**, and press **▶** on the clock bar to run automation.

### Two ways to broadcast

| Mode | Best for |
|------|----------|
| **Manual** | Live shows, testing, voice breaks — you load and play channels yourself |
| **Automated** | Music rotation, news blocks, jingles — the Broadcast Clock drives playback by wall-clock time |

You can combine both: run automation and override with manual faders anytime (when automation is not locking the UI).

---

## 2. Main mixer (studio desk)

### Header

| Element | Description |
|---------|-------------|
| **Logo** | Castaro Web Studio branding |
| **On Air** | Visual “live” indicator (studio status display) |
| **Clock** | Studio time, synchronized with the server — automation uses this clock |

### Output Level meters

Two vertical LED meters (left/right) show the **master output level** of the mixed program.

- **Green** — normal level  
- **Yellow** — approaching full scale  
- **Red** — hot / near clipping  

These reflect the combined signal sent to your speakers (local monitor) and to the program mix stream (for external tools such as the Radiosound plugin).

### Control buttons (below meters)

| Button | Icon | Action |
|--------|------|--------|
| **Musicscan** | 🎵 | Opens **Audio Scan** — analyzes music/jingles for fade curves |
| **Playlist** | 📋 | *Not implemented yet* — placeholder for a future playlist feature |
| **Broadcast Clock** | 🕐 | Opens **Automation Setup** (full-screen overlay) |

### Current Broadcast Clock bar

| Element | Description |
|---------|-------------|
| **Current Broadcast Clock:** | Name of the active program clock (or `-` if none) |
| **Create AI Content** (checkbox) | When enabled, automation can generate AI scripts and TTS audio in the background for upcoming clock items (requires API keys in General Settings) |
| Error text (if shown) | Explains why AI content generation failed; may disable the checkbox automatically |
| **▶ Play** | Starts or resumes automated playback of the current Broadcast Clock |
| **■ Stop** | Stops automated Broadcast Clock playback |
| **Delete 'LastPlayed'** | Clears all `last_played` timestamps in the music/jingle database (rotation “memory”) |

**Tip:** You can drag a **Broadcast Clock** from the Live Settings **Clock** list onto this bar to select it quickly.

### Channel strips (CD 1 – Microphone)

Each channel has the same building blocks unless noted.

#### Fader

- Vertical **fader** — drag up/down to set output level (0–100%).
- Default position on load: **70%** (automation may use 100% if “Full power when playing in automatic mode” is enabled).
- **Drag & drop:** Drop any audio file from Live Settings onto the channel, fader, or fader track to load it.

#### Status box

Shows the loaded filename or state:

- **Empty** — nothing loaded  
- **Loaded** — file ready, paused  
- **Playing** — currently playing  

#### Time display

- **Top line** — elapsed time  
- **Bottom line** — remaining time  

#### Channel labels

| Channel | Label | Typical use |
|---------|-------|-------------|
| 0 | **CD 1** | Music (automation pool) |
| 1 | **CD 2** | Music (automation pool) |
| 2 | **Tape1** | Content / longer elements |
| 3 | **Tape2** | Content / longer elements |
| 4 | **Jingle 1** | Jingles |
| 5 | **Jingle 2** | Jingles |
| 6 | **Jingle 3** | Overflow / extra jingle |
| 7 | **Microphone** | Live mic (see below) |

#### Play button

- Channels **0–6:** **Play** — toggles play/pause for the loaded file.
- Channel **7:** **Micro** — toggles microphone on/off (not file playback).

#### Cue knob (channels 0–6 only)

- **Cue** slider (0–100%) — trims channel gain before the fader curve (default **70%**).
- Final level = fader × cue.

#### Microphone channel (7) only

| Element | Description |
|---------|-------------|
| **Status box** | Shows *Microphone is off* (blue) or *Microphone is on* when live |
| **Input** (dropdown) | Select audio input device; empty = browser default |
| **Micro** button | Open/close microphone |
| **Fader** | Controls mic level in the mix |

**Feedback tip:** In **General Settings**, enable **Microphone mix-minus on local monitor** when using external program output (Radiosound). Use **Mute browser local monitor** if you only listen via Radiosound, not PC speakers.

---

## 3. Live Settings (media library)

The right-hand panel lists audio you can load onto channels.

### Folder buttons

| Button | Folder | Contents |
|--------|--------|----------|
| **Music** | `audio/Music/` | Rotation tracks (double-click opens **Audio Settings**) |
| **Jingles** | `audio/Jingles/` | Short IDs, stingers (double-click → **Audio Settings**) |
| **Files** | `audio/files/` | Uploaded files, TTS output, clock “File” elements |
| **Mods** | `audio/Mods/` | Moderation audio |
| **News** | `audio/News/` | News segments |
| **AdHoc** | `audio/AdHoc/` | Ad-hoc clips |
| **Beds** | `audio/Beds/` | Background beds for combination sequences |
| **Clock** | — | Lists **Broadcast Clocks** for drag-to-bar; double-click opens clock in Automation Setup |

### Search

| Element | Description |
|---------|-------------|
| **Search…** | Filters the current list by filename |
| **Reset** | Clears search and shows all items again |

### Working with files

- **Drag** a list item onto a mixer channel (not microphone) to load it.
- **Double-click** Music/Jingles → **Audio Settings** (fade, category, speed, etc.).
- **Right-click** Music/Jingles/Files (managed folders) → **Delete file** (removes file and database entry).
- **Drop external files** onto the file list (Music, Jingles, Files) to upload, or onto a channel to upload-and-load (Files folder).

---

## 4. Audio Settings overlay

Open by **double-clicking** a track in **Music** or **Jingles**.

| Field | Description |
|-------|-------------|
| **Title** | Shows *Audio Settings* and the filename |
| **× / Close** | Closes without saving (Cancel) |
| **Music Type** | Dropdown of custom types + **Standard** checkbox — when Standard is checked, type is “Standard”; otherwise the dropdown value is used |
| **Music Category** | Category for rotation rules and lockout (automation) |
| **Music Speed** | Speed bucket for random pick (e.g. fast/slow rotation groups) |
| **Jingles Type** | Same pattern as Music Type (dropdown + **Standard** checkbox) |
| **Jingles Speed** | Speed bucket for jingle picks |
| **Fade** | How automation ends this track: `fast`, `slow`, `SlowFadeOut`, or `abrupt` — used for crossfades and scan |
| **Test fade** | Preview how the track ends into a random jingle |
| **Last 13 / 10 / 5 seconds** | Runs fade preview for that many seconds before track end |
| Preview status line | Shows progress/result of fade test |
| **Save** | Saves settings to database |
| **Close** | Closes overlay |

### Bulk fade testing (bottom section)

| Element | Description |
|---------|-------------|
| **Save & Continue Bulk Testing** | Saves current file and jumps to next track matching the filter |
| Bulk status line | Progress through bulk test |
| **Fast / Slow / SlowFadeOut / Abrupt** (radios) | Filter which fade type to test in bulk mode |

---

## 5. Control buttons & overlays

### Audio Scan (Musicscan)

| Element | Description |
|---------|-------------|
| **× Close** | Closes overlay (only if scan not running) |
| **Not scanned** | Count of files not yet analyzed |
| **Deleted** | Count of DB entries for missing files |
| Progress bar | Shown during scan |
| **Selection: Music / Jingles** | Which library to scan |
| **Start Scan** | Begins fade analysis for unscanned files |
| **Stop scan** | Stops running scan |

Scan writes fade type and level data used by automation crossfades.

### Delete missing Audio from database?

Appears when scan finds DB entries whose MP3 files no longer exist on disk.

| Button | Action |
|--------|--------|
| **Yes** | Removes orphaned database rows |
| **No** | Keeps DB rows |
| **× Close** | Dismisses dialog |

---

## 6. Automation Setup (Broadcast Clock)

Open via **🕐** or **Broadcast Clock** in Live Settings → **Clock**.

Top tabs:

| Tab | Purpose |
|-----|---------|
| **Overview** | Shortcuts to all configuration areas |
| **Broadcast Clocks** | Create/edit/delete program clocks |
| **Clock Details** | Minute-by-minute items for selected clock |
| **General Settings** | Global automation & API settings |

Close the overlay with **×** (top right).

---

### 6.1 Overview tab

#### Current Clock (hero card)

Placeholder preview of which clock applies to the current weekday/hour (automatic assignment is extended over time). Shows weekday, hour, and state label.

#### Configuration Areas (link cards)

| Link | Opens |
|------|--------|
| **General Settings** | Runtime defaults tab |
| **Broadcast Clocks** | Clock list & editor |
| **Single Broadcast Clock Configuration** | Clock Details (items) |
| **Music Speed** | List editor for speed keys |
| **Music Type** | List editor for music types |
| **Music Category** | List editor for categories |
| **Jingles Speed** | List editor for jingle speeds |
| **Jingles Type** | List editor for jingle types |

---

### 6.2 General Settings tab

| Field | Description |
|-------|-------------|
| **Station Name** | Shown on `/nowplaying` when no music title is active |
| **Crossfade after fast ending (seconds)** | Extra overlap after a “fast” ending (0–60 s) |
| **Broadcast Clock Start before TOTP (seconds)** | How early before the hour the next clock arms (0–600 s) |
| **Length of TOTP Fade (seconds)** | Top-of-hour crossfade duration (1–120 s) |
| **Start at x Seconds after TOTP Fade Start** | When the new hour’s clock fades in during TOTP (0–120 s, ≤ fade length) |
| *Note under TOTP fields* | Explains overlap between outgoing fade and incoming clock |
| **Music Category** (lockout) | Pick category to edit |
| **Locked after play (minutes)** | Minutes before same category can play again (per category; save all at once) |
| **Jingles locked from Playing (minutes)** | Global jingle repeat lockout (0–1440 min) |
| **Full power when playing in automatic mode** | Faders at 100% during automation (no headroom trim) |
| **Enable Music Logging** | Writes played music to daily log files in `logs/` |
| **Microphone mix-minus on local monitor** | Mic heard on program stream, not on local browser speakers (recommended with Radiosound) |
| **Mute browser local monitor** | No sound in browser — monitor only via external output / Radiosound |
| **Microphone echo cancellation** | Browser AEC on mic input (may reduce feedback; can affect voice quality) |
| **Create AI Content** | Master switch for automatic AI/TTS generation during automation |
| **ChatGPT Model** | Model for OpenAI prompts |
| **ChatGPT Key** | OpenAI API key |
| **DeepSeek Model** | Model for DeepSeek prompts |
| **DeepSeek API Key** | DeepSeek API key |
| **ElevenLabs Key** | ElevenLabs TTS API key |
| **Save** | Persists all General Settings |

---

### 6.3 Broadcast Clocks tab

#### Left: Available Program Clocks

List of all clocks with name and metadata badge (**Standard** or **Clock**).

| Row action | Description |
|------------|-------------|
| **Click row** | Selects clock for Clock Details editing |
| **Double-click row** | Loads clock into right-hand editor |
| **Edit** | Load clock into editor form |
| **Copy** | Opens **Copy Clock** dialog |
| **Modify** | Jumps to **Clock Details** for this clock |
| **Delete** | Removes clock (with confirmation flow) |

Header buttons:

| Button | Description |
|--------|-------------|
| **New** | Clears form for a new clock |
| **Import** | Opens file picker (`.json`) then **Import Clock** dialog |

#### Right: Selected Clock — Create or edit a clock

| Field | Description |
|-------|-------------|
| **Name** | Clock display name |
| **Hour** | Hour (0–23) this clock applies to |
| **Date** | Optional specific date (otherwise template by hour) |
| **Type** | Clock type from configured list |
| **Standard** | Only one clock site-wide can be Standard; checking clears Standard on others |
| **Jingle between 2 Music Elements** | Inserts automatic jingle between consecutive music items |
| **Start at TOTP** | This clock participates in top-of-hour handoff |
| **Save** | Creates or updates clock |
| **Copy** | Opens copy dialog with prefilled data |
| **Export** | Downloads clock as JSON |
| **Delete** | Deletes displayed clock |

---

### 6.4 Clock Details tab

#### Left: Clock Items

- **Chip row** — switch between clocks without leaving the tab  
- **List** — all items: minute, name, element type  
- **Click** — select item  
- **Double-click / Edit** — open in editor  
- **Delete** — remove item (saves immediately)  

#### Right: Create or edit an item

| Field | Description |
|-------|-------------|
| **New Item** | Clears form for a new minute entry |
| **Minute** | 0–59 — when this item starts within the hour |
| **Name** | Internal label for the item |
| **Main Element** | Type of content (see table below) |
| **Save** | Saves item into the clock |
| **Test** | *Visible only for Combination Element* — plays the combination sequence once ( toggles to **Stop Test** ) |
| **Edit** | Reloads selected list item into form |
| **Copy** | Copy item to another clock |
| **Delete** | Removes current item from list |

#### Main Element types

| Main Element | Fields shown |
|--------------|--------------|
| **Music** | Speed, Music Type, Music Category |
| **Jingle** | Speed |
| **File** | MP3 File path + **Select File** / **Clear** |
| **Content** | Host script, Voice-ID, Speech tempo, Filename, TTS buttons |
| **AI Content** | URLs, scraped text, Prompt, Prompt Result, Voice-ID, Speech tempo, Filename, AI buttons |
| **Combination Element** | Embedded combination editor (see §6.5) |

---

#### File element — MP3 File

| Button | Description |
|--------|-------------|
| **Select File** | Opens **Available Audio Files** browser (`audio/files/`) |
| **Clear** | Removes selected path |

#### Content element fields

| Field | Description |
|-------|-------------|
| **Host Script** | Text read by ElevenLabs TTS |
| **Voice-ID** | ElevenLabs voice ID |
| **Speech tempo** | 0.7 / 0.8 / 1.0 / 1.1 / 1.2 |
| **Filename** | Output MP3 basename (saved under `audio/files/`) |
| **Create AI Content automatically** | Checkbox (when global AI enabled) — auto-generate before play |
| **Create Audio** | Renders TTS to MP3 |
| **Listen** | Preview rendered file on a free channel |

#### AI Content element fields

| Field | Description |
|-------|-------------|
| **AI provider** | **ChatGPT** or **DeepSeek** |
| **URL 1 / 2 / 3** | Pages to scrape for source text |
| **Scraped plain text 1 / 2 / 3** | Filled by scrape; editable |
| **Prompt** | Instructions sent to the LLM |
| **Prompt Result** | LLM output (plain text or JSON for Newsblock — see §7) |
| **Voice-ID** | ElevenLabs voice for TTS |
| **Speech tempo** | TTS speed radios |
| **Filename** | Base name for output MP3(s) |
| **Create AI Content automatically** | Auto-run AI pipeline before scheduled play |
| **Scrape Websites** | Fetches text from URL fields into scrape text areas |
| **Send Prompt** | Sends prompt + scraped text to selected AI provider |
| **Create Audio** | TTS from Prompt Result (or multi-file Newsblock — see §7) |
| **Listen** | Preview result |

---

### 6.5 Combination Element editor

Shown when **Main Element** = **Combination Element**. Runs sub-items **in order** — ideal for bed → voice → stinger sequences.

#### Left: Items list

| Button | Description |
|--------|-------------|
| **New Item** | Adds a new sub-step |
| List rows | Sub-item names — double-click or **Edit** to open |

#### Right: Sub-item form

| Field | Description |
|-------|-------------|
| **Name** | Label for this step |
| **Type** | **Jingle**, **Music**, **File**, or **Pause** (not nested Combination) |
| **Music Type / Category** | When Type = Music |
| **MP3 File** | When Type = File — **Select File** / **Clear** |
| **Pause (seconds)** | When Type = Pause — silent gap length |
| **Fade out 2 next** | **None / Fast / Slow** — crossfade to *next sub-item* (or next clock item if last) |
| **This is a Music Bed** | This step is a bed under the next step |
| → **Start next item at second** | Second mark in bed when next sub-item starts |
| → **Reduce current bed to max. - x dB** | Duck bed level |
| → **Start fade y seconds before next item** | Bed fade lead-in before next step |
| **A Music Bed is running with this item** | Previous bed still playing under this step |
| → **Start next item x seconds before this item ends** | Overlap timing |
| → **Crossfade to next item** | **None / Fast / Slow** |
| **Save** | Saves sub-item |
| **Edit** | Reload selected sub-item |
| **Delete** | Removes sub-item |

Combination-level **Test** on the main item toolbar plays the full sequence once.

---

### 6.6 Sub-overlays (from Automation Setup)

#### Manage Configuration (Music Speed, Types, etc.)

| Element | Description |
|---------|-------------|
| **× Close** | Closes list editor |
| Left list | Existing values — click to edit |
| **Value** | Text for new/edited entry |
| **Add** | Adds value to list |
| **Save** | Saves edited value |
| **Delete** | Removes selected value |

#### Select MP3 File / Available Audio Files

| Element | Description |
|---------|-------------|
| **Search in audio/files...** | Filter file list |
| **Reset** | Clear search |
| File list | Click a file to select it for the active File field |
| **× Close** | Cancel selection |

#### Copy Clock Item

| Field | Description |
|-------|-------------|
| **Target broadcast clock** | Destination clock |
| **OK** | Copies item |
| **Cancel** | Closes |

#### Import Broadcast Clock

| Field | Description |
|-------|-------------|
| **Name / Hour / Date / Type** | Metadata for imported JSON |
| **Save** | Imports clock |
| **Cancel** | Aborts |

#### Copy Broadcast Clock

| Field | Description |
|-------|-------------|
| **Name / Hour / Date** | New clock metadata |
| **OK** | Creates copy |
| **Cancel** | Aborts |

---

## 7. AI Content & example prompts

### Workflow

1. Add an **AI Content** item (or **Content** for manual script only).
2. Enter **URL 1–3** → **Scrape Websites**.
3. Write a **Prompt** (or use an example below) → **Send Prompt**.
4. Review **Prompt Result** → **Create Audio** (requires **ElevenLabs Key**).
5. Enable **Create AI Content** on the mixer or in General Settings for hands-off operation before airtime.

### Newsblock — multiple MP3 files from one JSON

If **Prompt Result** is valid JSON with `"Format": "Newsblock"`, **Create Audio** generates **one MP3 per field** (except `Format`):

- Files are named: `{Filename}-{FieldName}.mp3`  
- Example: Filename `MorningNews` → `MorningNews-Introduction.mp3`, `MorningNews-Headline1.mp3`, …  
- Saved under `audio/files/`

**Required JSON fields:**

| Field | Content |
|-------|---------|
| `Format` | Must be exactly `"Newsblock"` |
| `Introduction` | Spoken intro (e.g. presenter line + “The headlines:”) |
| `Headline1` … `Headline4` | Headline lines (Headline4 = weather headline) |
| `News1` … `News5` | Full stories matching headlines 1–5 |
| `Weather` | Full weather report text |
| `Traffic` | Traffic report text |

Empty fields are skipped. Non-text JSON values are ignored.

**Example JSON shape (illustrative):**

```json
{
  "Format": "Newsblock",
  "Introduction": "I'm Alex Morgan. The headlines:",
  "Headline1": "City council approves new transit line.",
  "Headline2": "Local team reaches the national semifinal.",
  "Headline3": "Tech firm announces 200 new jobs in the region.",
  "Headline4": "Today's forecast: changeable with showers and 12 degrees.",
  "News1": "The city council voted last night to fund the new east-side transit link. Work could start as early as autumn.",
  "News2": "After a dramatic penalty shootout, the club moves one step closer to the title.",
  "News3": "The manufacturer says hiring will begin next month at the expanded plant.",
  "News4": "Forecasters expect breaks of sun between bands of rain through the afternoon.",
  "News5": "Police report a safe weekend on the roads after a visibility campaign.",
  "Weather": "Today's weather stays changeable with scattered showers and highs around 12 degrees Celsius.",
  "Traffic": "On the A7 northbound, expect delays near exit 12 due to roadworks until 3 p.m."
}
```

---

### Example prompt: Newsblock (English)

Use this in **Prompt** for an **AI Content** item. Paste scraped news into **Scraped plain text 1–3** from your sources (URL 1 = general news, URL 2 = weather, URL 3 = traffic).

```
You are a professional radio news presenter for a young audience aged 16 to 35.

TASK:
Create a complete news opener including short bulletin stories for a radio show.

SOURCES:
IMPORTANT:
- Use only the text provided above under "Scraped plain text 1", "Source 2", and "Source 3".


HEADLINE REQUIREMENTS:
- Pick the 5 most important and relevant stories from Source 1.
- Write 3 headlines for the first stories — each headline short, modern, and radio-ready.
- Each headline: maximum one sentence.
- Tone: dynamic, clear, young, journalistic.
- No clickbait.
- No bullet points or numbering.

WEATHER:
After the headlines, Headline 4 from Source 2 must begin with:
"Today's local weather: "
Then include:
- current conditions
- current temperature in degrees Celsius
- phrasing suitable for spoken radio

EXAMPLE:
"Today's local weather: changeable with scattered showers and 12 degrees."

TRAFFIC:
Extract all traffic alerts from Source 3 and present them as a traffic report.

FORMAT:
Do not output plain prose only — output a JSON object with these fields:
Format (static value, always "Newsblock")
Introduction (static line: "I'm Bernhard Maria Meier. The headlines:")
Headline1
Headline2
Headline3
Headline4 (weather headline)
News1
News2
News3
News4
News5
Weather
Traffic


STORY REQUIREMENTS:
- Order must match the headlines exactly.
- Each story must:
  - Repeat the headline idea in slightly different words so listeners keep context.
  - Use at most 5 short sentences.
  - Be easy to understand when spoken.
  - Be radio-ready and active voice.
  - Avoid complicated subordinate clauses.
- If needed: at most 1 extra sentence of background.
- No presenter chat.
- No greeting.
- No sign-off.
- No source citations.
- No URLs.
- No phrases like "according to media reports".
- No emojis.
- No Markdown.
- No hyphens.
- Exactly one story per News block.
- Do not put weather details inside News1–News5 — weather belongs only in Weather and Headline4.
- Field "Weather" contains the full weather report.
- Field "Traffic" contains all traffic items as one continuous spoken text.

IMPORTANT:
- Output only broadcast-ready spoken text inside the JSON values.
- No explanations.
- No metadata outside the JSON.
- No comments.
- No text outside the JSON object.
- Output must be ready for text-to-speech.
```

---

### Example prompt: simple hosted headline (single MP3)

For **Content** or AI with plain-text **Prompt Result** (one file):

```
Write a 20-second radio promo for a morning show called "Sunrise FM".
Tone: upbeat, friendly, no clichés.
Include the show name once and mention "news, music, and local stories".
Output plain spoken text only — no quotes, no stage directions, no emojis.
```

Set **Filename** to e.g. `SunrisePromo` → creates `SunrisePromo.mp3`.

---

### Example prompt: world news summary (plain text)

```
Summarize the three most important international stories from Scraped plain text 1
for listeners aged 20–40. Maximum 120 words total.
Short sentences. Active voice. No greeting or goodbye.
Output plain text only (not JSON).
```

---

## 8. Keyboard shortcuts

| Key | Action |
|-----|--------|
| **F1** | Play/pause **CD 1** |
| **F2** | Play/pause **CD 2** |
| **F3** | Play/pause **Tape1** |
| **F4** | Play/pause **Tape2** |
| **F5** | Play/pause **Jingle 1** |
| **F6** | Play/pause **Jingle 2** |
| **F7** | Play/pause **Jingle 3** |
| **F8** | Toggle **Microphone** |
| **Shift+F1 … Shift+F7** | Reset corresponding channel to **start of track** |

---

## 9. Tips & troubleshooting

### No sound in the browser?

- Check **General Settings → Mute browser local monitor** — must be **off** if you listen via PC speakers.
- With **Radiosound**, use the program mix stream; browser volume may not matter.
- Click **Play** once after loading — browsers require a user gesture for audio.
- Reload the page (Ctrl+F5) if channels stop responding after long sessions.

### Jingle or track won’t start?

- Wait until the status box shows **loaded** (file metadata ready).
- Try **Play** again; switch folder and reload if needed.
- After many folder switches, a hard reload clears stuck state.

### Automation not starting?

- Confirm a **Current Broadcast Clock** is shown on the mixer bar.
- Press **▶** on the clock bar; check server clock matches real time.
- Ensure items exist for the current **minute** in the active clock.
- **Music/Jingle** items need matching files in the library with correct category/speed/type.

### AI / TTS errors?

- Verify API keys in **General Settings** and click **Save**.
- **Scrape Websites** must run before prompts that need source text.
- **Create Audio** needs **Voice-ID** and **Filename** for AI Content / Content items.
- Newsblock JSON must include `"Format": "Newsblock"` exactly.

### Now playing / station name

- **Station Name** in General Settings appears on the now-playing page when idle.
- Music titles update when CD 1/2 play during automation or manual CD use.

### Where files live

| Path | Purpose |
|------|---------|
| `audio/Music/` | Music library |
| `audio/Jingles/` | Jingles |
| `audio/files/` | Uploads, TTS, File elements |
| `audio/Beds/` | Combination beds |
| `logs/` | Music and AI logs (if enabled) |

---

## Quick reference: manual vs automated

```
Manual show          →  Drag tracks → Play → Move faders → Micro on/off
AI news station      →  AI Content items + Create AI Content + ElevenLabs
Full automation      →  Build Broadcast Clock → Select clock → ▶ Play
Top of hour          →  Enable "Start at TOTP" on clocks + TOTP settings
```

**Castaro Web Studio** — your browser is the studio. Your clock is the program director. You stay on air.

For API integration (Radiosound, external control), see **MixerAPI** in [DOCUMENTATION.md](DOCUMENTATION.md) (`MixerAPI.info()` in the browser console).

---

## 10. License

**Castaro Web Studio** is free and open-source software.

Copyright © 2026 Udo Winkenjohann

You may redistribute and/or modify this program under the terms of the **GNU General Public License version 3** (or, at your option, any later version published by the Free Software Foundation). See the [LICENSE](LICENSE) file in the project root for the full license text.

This program is distributed in the hope that it will be useful, but **without any warranty**; without even the implied warranty of **merchantability** or **fitness for a particular purpose**. See the GNU General Public License for more details.
#   c a s t a r o - w e b - s t u d i o  
 