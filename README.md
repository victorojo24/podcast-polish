# CharisFolks Podcast Polish

Clean up podcast audio (noise, long pauses, -16 LUFS loudness) and make vertical highlight reels, on a phone, tablet or computer. Everything runs on the device; no audio is uploaded.

**Open the app:** https://victorojo24.github.io/podcast-polish/

## Install it
- iPhone / iPad (Safari): open the link, tap Share, then **Add to Home Screen**.
- Android (Chrome): open the link, tap the menu, then **Install app**.
- Computer (Chrome / Edge): click the install icon in the address bar.

Polishing works offline after the first visit. Tap **Get reels ready for offline use** once (about 140 MB) to make reels offline too.

## Size limits (about)
Long recordings are read and polished in pieces and kept in the app's storage on the device, so memory is not the limit. What limits length is free storage (about 2.4x the file's size at 16-bit, roughly 550 MB per hour on phones) and time.

| Device | WAV / MP3 / M4A | Other formats |
|---|---|---|
| Computer | 8 hours | 2 hours |
| Tablet | 6 hours | 75 minutes |
| Phone | 4 hours | 40 minutes |

Where the browser gives the app no storage, the limits are 3 h / 2 h / 1 h.

## Rebuild
Source is in `source/`. From that folder: `python3 build.py && python3 build_pwa.py`, then copy `pwa/` (plus `asr/`, `spk/`, `lame.min.js` from this repo) to the repo root.

Speech model: sherpa-onnx (Apache-2.0). Voice model: 3D-Speaker CAM++ via onnxruntime-web (MIT). MP3: lamejs (LGPL).
