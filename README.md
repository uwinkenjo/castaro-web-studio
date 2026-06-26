# Castaro Web Studio — User Guide

**Create your fully AI-generated radio station — or run your station manually like a real broadcast console.**

Castaro Web Studio is a professional browser-based radio mixer and automation suite. Load music and jingles with drag & drop, go live on the microphone, design hour-by-hour **Broadcast Clocks**, let AI write and voice your news, and hit **Play** to run your program automatically — synchronized to real time, with smooth crossfades and top-of-hour transitions.

No install on your DJ laptop beyond a web browser and a local server (XAMPP). Everything you see in the UI is documented below: every button, field, checkbox, and workflow.

> **Technical documentation** (developers, API, database): see `DOCUMENTATION.md`.

---

## Table of contents

1. Getting started  
2. Main mixer (studio desk)  
3. Live Settings (media library)  
4. Audio Settings overlay  
5. Control buttons & overlays  
6. Automation Setup (Broadcast Clock)  
7. AI Content & example prompts  
8. Keyboard shortcuts  
9. Tips & troubleshooting  
10. License

---

## 1. Getting started

### What you need

- A modern browser (Chrome, Edge, Firefox)
- **XAMPP** (or Apache + PHP + MySQL)
- MySQL server
- Optional: copy `resources/db-config.example.php` to `resources/db-config.php`
- MP3 files in `audio/Music/`, `audio/Jingles/`, etc.
- Optional: API keys for OpenAI, DeepSeek, ElevenLabs

### First launch checklist

1. Open Castaro Web Studio in your browser.
2. Complete the setup wizard if no DB config exists.
3. Load a track into CD 1 and press Play.
4. Open Automation Setup → General Settings → enter API keys.
5. Create a Broadcast Clock and activate it.

### Two ways to broadcast

| Mode | Best for |
|------|----------|
| Manual | Live shows, testing |
| Automated | Music rotation, news blocks |

You can combine both.

---

## 2. Main mixer (studio desk)

### Header

| Element | Description |
|---------|-------------|
| Logo | Branding |
| On Air | Live indicator |
| Clock | Server-synced studio time |

### Output Level meters

Green = normal  
Yellow = hot  
Red = near clipping

### Control buttons

| Button | Icon | Action |
|--------|------|--------|
| Musicscan | 🎵 | Audio Scan |
| Playlist | 📋 | Placeholder |
| Broadcast Clock | 🕐 | Automation Setup |

### Current Broadcast Clock bar

- Shows active clock  
- Checkbox: Create AI Content  
- ▶ Play / ■ Stop  
- Delete LastPlayed

### Channel strips

Channels 0–6: audio players  
Channel 7: microphone

Elements:

- Fader  
- Status box  
- Time display  
- Play/Micro button  
- Cue knob (0–6)  
- Microphone input selector (7)

---

## 3. Live Settings (media library)

Folders:

| Button | Folder | Contents |
|--------|--------|----------|
| Music | audio/Music | Rotation tracks |
| Jingles | audio/Jingles | IDs, stingers |
| Files | audio/files | Uploaded files |
| Mods | audio/Mods | Moderation |
| News | audio/News | News |
| AdHoc | audio/AdHoc | Spontaneous clips |
| Beds | audio/Beds | Background beds |
| Clock | — | Broadcast Clocks |

Search + Reset included.

Drag files to channels, double-click for Audio Settings.

---

## 4. Audio Settings overlay

Fields:

- Music Type  
- Music Category  
- Music Speed  
- Jingles Type  
- Jingles Speed  
- Fade (fast, slow, SlowFadeOut, abrupt)  
- Test fade  
- Save / Close

Bulk testing supported.

---

## 5. Control buttons & overlays

### Audio Scan

- Not scanned  
- Deleted  
- Start Scan  
- Stop Scan  

### Delete missing audio

Yes / No / Close

---

## 6. Automation Setup (Broadcast Clock)

Tabs:

- Overview  
- Broadcast Clocks  
- Clock Details  
- General Settings  

### 6.1 Overview

Shows current clock and configuration areas.

### 6.2 General Settings

Includes:

- Station Name  
- Crossfade settings  
- Lockout settings  
- Full power mode  
- Music logging  
- Microphone options  
- AI settings (ChatGPT, DeepSeek, ElevenLabs)

### 6.3 Broadcast Clocks

Left: list of clocks  
Right: editor

Fields:

- Name  
- Hour  
- Date  
- Type  
- Standard  
- Jingle between music  
- Start at TOTP  
- Save / Copy / Export / Delete

### 6.4 Clock Details

Left: items list  
Right: item editor

Main Element types:

- Music  
- Jingle  
- File  
- Content  
- AI Content  
- Combination Element

### 6.5 Combination Element editor

Supports:

- Music  
- Jingle  
- File  
- Pause  
- Music Beds  
- Crossfades  
- Overlaps  

---

## 7. AI Content & example prompts

Workflow:

1. Add AI Content item  
2. Scrape URLs  
3. Write prompt  
4. Send prompt  
5. Create audio  

### Newsblock JSON format

Supports:

- Introduction  
- Headline1–4  
- News1–5  
- Weather  
- Traffic  

### Example prompts included.

---

## 8. Keyboard shortcuts

| Key | Action |
|-----|--------|
| F1–F7 | Play/pause channels |
| F8 | Microphone |
| Shift+F1–F7 | Reset track |

---

## 9. Tips & troubleshooting

- Check mute settings  
- Reload page if channels freeze  
- Ensure file is loaded before play  

---

## 10. License

Castaro Web Studio
Copyright (C) 2026 Udo Winkenjohann

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.

See LICENCE.md for more details.
