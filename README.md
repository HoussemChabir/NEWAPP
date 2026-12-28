# Cue

A teleprompter that lives in the browser. Write a script, read it just under the selfie lens, record, review, share.
English and French interface. Installs to the home screen and opens offline.

Nothing is uploaded. Scripts and takes stay on the device that made them.

## Run it on this computer

```
npm start
```

Open http://localhost:5190. The camera works there because browsers treat `localhost` as secure.
There is nothing to build: the files in this folder are the app.

## Put it on phones

Phones only open the camera on an `https` address, so the folder has to be hosted. With GitHub Pages:

1. Create an empty public repository.
2. Push this folder to its `main` branch.
3. In the repository, open Settings, Pages, and choose "Deploy from a branch", `main`, `/ (root)`.
4. Open the address it shows in Chrome (Android) or Safari (iPhone), then "Add to Home Screen".

Links opened inside Instagram, WhatsApp and similar apps often block the camera. Open the address in the real browser.

## Script marks

| Mark | Meaning |
| --- | --- |
| `^word` | lift your tone |
| `~word` | lower your tone |
| `\|` | rest for two beats |

One word is one beat. At 160 words per minute a beat lasts 375 ms.
Natural follows the script exactly, Calm adds one beat at each sentence end, Punchy halves the pauses placed between sentences.

## Tests

```
npm test          reading engine, instant
npm install
npm run e2e       the whole app in Chrome with a simulated camera, about two minutes, needs FFmpeg
```

## Files

| File | Role |
| --- | --- |
| `timeline.js` | Reading engine: script to beats, position, rewind, ribbon layout. No browser code. |
| `app.js` | Screens, ribbon, camera, recording |
| `store.js` | Takes in IndexedDB, written while recording |
| `i18n.js` | English and French text |
| `sw.js` | Offline copy. Online, the newest version always wins. |

## Known limits

- **Not yet tried on a real phone.** Portrait size, sound sync, microphone quality, the share sheet and phone calls during a take need a check on Android and iPhone.
- Recording stops, and is saved, when Cue leaves the screen. Browsers do not allow recording in the background.
- After a crash or killed tab, the last second or two is lost. iPhones before iOS 18.4 write MP4 differently, so recovery may not work there.
- iPhones can erase the data of sites left unused for a week. Installing Cue to the home screen avoids that. Export the takes that matter.
- Laptop webcams record wide, although the preview shows a vertical crop.
- Firefox records WebM instead of MP4.
- Playing or sharing a take loads all of it in memory: plan on short videos, about 60 MB per minute.
- The pace shown is the target. Cue does not measure how fast you speak.

Typeface: Atkinson Hyperlegible Next, SIL Open Font License, see `fonts/LICENSE.txt`.
