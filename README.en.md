# Personal Workbench

[中文](README.md) | [English](README.en.md)

A small desktop workbench app: manage this week's tasks, log your work, check the weather, and keep your everyday apps and links at hand. All data stays on your machine — no account, no telemetry.

> Download: v0.1.1 installers for macOS, Windows, and Linux are available on [GitHub Releases](https://github.com/nexs-wang/Personal_Open-Source_Workbench/releases/tag/v0.1.1). Download the installer for your platform from that release.

## Installation

### macOS

1. Download the macOS package: if it is a `.dmg`, double-click it directly; if it is a `.zip`, unzip it first, then double-click the `.dmg` inside. Drag the app into Applications. Do not run an app directly from the unzipped files.
2. The app is only ad-hoc signed, not signed or notarized by Apple, so Gatekeeper blocks the first launch. Use any one of these once:
   - Right-click (or Control-click) the app in Finder → Open → Open again in the dialog.
   - If there is no Open option or it is still blocked (common on macOS 15 and later): try opening it once, then go to System Settings → Privacy & Security, find the blocked-app notice for this app near the bottom, click "Open Anyway", confirm with your password, then click Open.
   - Or, after dragging it into Applications, remove the quarantine flag in Terminal, then open it normally:
     ```bash
     xattr -dr com.apple.quarantine "/Applications/Personal Workbench.app"
     ```

### Windows

Download the NSIS installer `.exe` and run it. If SmartScreen warns about the unsigned app, choose "More info" → "Run anyway".

### Linux

Download the `.deb` package and install it:

```bash
sudo apt install ./personal-workbench_0.1.1_amd64.deb
```

> Windows and Linux builds pass CI but have not been verified on real devices yet. Issues are welcome.

## User Guide

### Home cards

- The home screen is a three-column card layout: profile, quick actions, this week's tasks, calendar, recent apps, date & weather, shortcuts, and more.
- Drag cards to reorder them across columns; the layout is saved automatically.
- The 🎨 button on each card adjusts its transparency (higher value = more transparent; text stays readable), or follow the global setting.
- "＋ Create card" at the bottom of the left column adds custom cards: app groups, web links (multiple named links per card), folders, sticky notes, countdowns, clocks, weather, text snippets, and mini to-dos.

### This week's tasks

- "This Week's Tasks" shows tasks from Monday to Sunday, split into pending / done and sorted by date.
- Quick-add defaults the date to today. Move a task to next week and it disappears from this week's list, then reappears next Monday.
- Click the round checkbox to complete a task directly — no hours to fill in.
- Tasks can optionally link to a URL, a local folder, or a sticky-note card. Links are never required and can be added, changed, or removed later.
- The tasks page supports search, editing, and deletion.

### Weather & multiple cities

- In Settings, search for a city name and pick it to add — no coordinates to type. Add as many cities as you like.
- The weather card shows every city's current temperature plus today's and tomorrow's highs and lows, scrolling inside the card when there are many.
- Press refresh to update (manual refresh; cached data is shown otherwise).

### Background & transparency

- Use "🖼 Change background" at the bottom-right of the home screen, or Settings, to set a background image. It is centered and fills the window; remove it to restore the default.
- Settings has a global transparency slider with a live preview.

### Shortcuts

- Add frequently used apps to the Shortcuts card and open them with one click. Many apps arrange into a grid that scrolls inside the card.
- "Recently used" shows the apps you opened lately.

### Export work records

- Quick action "Export work records": pick a date range (today / this week / this month / custom) and a status filter to generate a summary.
- Copy it as Markdown or export it to a file.

### Settings

- Settings manages weather cities, background image, and global transparency, and shows the database path.
- The interface language can be switched between Chinese and English in Settings (Chinese by default); only interface text changes — your tasks, notes, and other data are never translated. The app is named Personal Workbench; the data directory is unchanged, so upgrading keeps your data.

## Data storage

Everything is stored locally in a SQLite database, `workbench.db` (Settings shows the full path; on macOS it lives in `~/Library/Application Support/com.nexs-wang.personal-workbench/`). To back up, copy that file. Uninstalling the app does not delete your data.

## Local development

The app icons (the PNGs under `src-tauri/icons/`) are committed to the repository, so a clean clone builds and runs directly — no icon-generation step needed. With Rust and the Tauri CLI installed:

```bash
git clone https://github.com/nexs-wang/Personal_Open-Source_Workbench.git
cd Personal_Open-Source_Workbench
cargo install tauri-cli --version "^2" --locked   # first time only
cargo tauri dev
```

To change the icon design, run `python3 scripts/make_icons.py` and commit the regenerated PNGs.

## License

MIT, see [LICENSE](LICENSE).
