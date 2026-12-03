# Pinboard

A desktop whiteboard where photos hang as polaroids that swing as you move them. Draw, add notes and pin up photos, then export the whole board to a single HTML file that anyone can open in a browser, with no install.

![A coast trip board with four pinned polaroids, sticky notes, arrows and the minimap](docs/screenshot.jpg)

**[Download for Windows](https://github.com/A-Toj/pinboard/releases/latest/download/Pinboard-Setup.exe)** (64-bit installer) or **[try the demo board](https://tanrojbilling.com/demos/pinboard.html)** in your browser.

The installer is signed by Tanroj Billing. While a new release is still building up downloads, Windows SmartScreen may still warn you: check that the publisher is Tanroj Billing, then choose **More info** and **Run anyway**.

## Features

- **Photo library:** press `I` to choose your own photo or one of eight built-in landscapes. The library is drawn by code, so it adds almost nothing to the app's size.
- **Polaroids that move:** drop, paste or pick an image and it hangs from a pin. Drag it and it swings, lift it and it casts a deeper shadow, throw it and it slides.
- **Flip photos over:** select a photo and press `F` (or Flip) to turn it over, then double-click the back to write on it. Links written there can be clicked, in the app and in shared boards, where clicking a photo flips it.
- **Tape titles:** strips of washi tape (`G`) to label a group of photos.
- **Drawing tools:** marker, eraser, rectangles, ellipses, arrows, text and sticky notes, with undo and redo.
- **Strategy-game camera:** edge scrolling, WASD and arrow keys, a camera lock that follows the selected item (`Y`), hold `Space` to center on it, and zoom toward the cursor.
- **Minimap:** click or drag it to jump anywhere on the board. `M` hides it.
- **Sharing:** export to one self-contained HTML file (pan, zoom, minimap and swinging photos included), or to PDF and PNG.
- **Files:** boards save as `.board` files, with a warning before closing unsaved work.

## How it works

- A custom canvas engine (`src/engine.js`) with no runtime libraries. Photos are pendulums on spring-driven pins, simulated at a fixed 240 Hz step, and the loop sleeps when nothing moves.
- The same engine is inlined into exported HTML files, so viewers see the same motion as the app.
- In a stress test with 150 photos and 1,000 pen strokes, it ran at about 70 frames per second.

## Security

- The Electron renderer runs sandboxed with context isolation and no Node.js access. A small preload bridge exposes only the file actions the app needs.
- A strict Content Security Policy in the app and in every exported file.
- Board files from other people are validated before they open: unknown fields are dropped, numbers are clamped, and only PNG, JPEG and WebP images are accepted.
- Saves go to a temporary file first, so a crash can't corrupt an existing board.

## Run it

Needs [Node.js](https://nodejs.org).

```
npm install
npm start
```

| Command | What it does |
|---|---|
| `npm test` | Drives the real app with simulated input: drawing, notes, swinging, undo, save and reopen, all three exports, the camera, the minimap and a performance stress test |
| `npm run dist` | Builds the Windows installer into `dist/` |

Pushing a tag like `v0.2.0` builds the installer on GitHub and publishes it as a release.

## Keys

| Key | Action |
|---|---|
| `V` `H` `P` `E` | Select, pan, marker, eraser |
| `R` `O` `L` `T` `N` | Rectangle, ellipse, arrow, text, sticky note |
| `I` | Hang a photo |
| `F` | Flip the selected photo |
| `G` | Tape title |
| `WASD` / arrows | Move the camera |
| `Y` | Camera lock |
| `Space` (hold) | Center on the selected item |
| `M` | Show or hide the minimap |
| `0` | Fit the board |
| `Ctrl+S` / `Ctrl+O` / `Ctrl+E` | Save, open, export for sharing |
