# Gong Timer

A small countdown timer for party games. Press **Start**: a gong sounds and the countdown begins. When it reaches zero the gong sounds again. Press **Restart** for the next round.

**Live:** https://balazs14-hun.github.io/gong-timer/

## Features

- One countdown, 1 minute by default, adjustable in minutes and seconds (5 s to 60 min), with quick 30s / 1m / 2m / 3m chips.
- Six gong sounds (Deep Gong, Shaolin Gong, Temple Bell, Temple Bell ×8, Singing Bowl, Chime), all synthesized with the Web Audio API. No audio files.
- The end gong is scheduled on the audio clock, so it rings on time even if the tab is in the background.
- Keeps the screen awake during a round where the browser supports the Wake Lock API.
- Separate start and end sounds, each with its own preview.
- Remembers your sounds and duration in `localStorage`.
- Space starts, stops and restarts on desktop.

No sound on iPhone? Check the ring/silent switch.

## Run locally

Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server
```

then open http://localhost:8000.

## Files

| File | Purpose |
|---|---|
| `index.html` | Markup |
| `style.css` | Styles |
| `app.js` | Timer state machine, audio scheduling, UI, persistence |
| `sounds.js` | Gong synthesis, one function per sound |

## Deploy

GitHub Pages: **Settings → Pages → Build and deployment**, Source **Deploy from a branch**, branch **`main`**, folder **`/ (root)`**. No build step.
