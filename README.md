# CharisFolks Podcast Polish

Clean up podcast audio (noise, long pauses, -16 LUFS loudness) and make vertical highlight reels, on a phone, tablet or computer. Everything runs on the device; no audio is uploaded.

**Open the app:** https://victorojo24.github.io/podcast-polish/

## Install it
- iPhone / iPad (Safari): open the link, tap Share, then **Add to Home Screen**.
- Android (Chrome): open the link, tap the menu, then **Install app**.
- Computer (Chrome / Edge): click the install icon in the address bar.

Polishing works offline after the first visit. Tap **Get reels ready for offline use** once (about 140 MB) to make reels offline too.

## Size limits (about)
| Device | WAV | MP3 / M4A |
|---|---|---|
| Computer | 3 hours | 2 hours |
| Tablet | 2 hours | 75 minutes |
| Phone | 1 hour | 40 minutes |

## Rebuild
Source is in `source/`. From that folder: `python3 build.py && python3 build_pwa.py`, then copy `pwa/` (plus `asr/`, `spk/`, `lame.min.js` from this repo) to the repo root.

Speech model: sherpa-onnx (Apache-2.0). Voice model: 3D-Speaker CAM++ via onnxruntime-web (MIT). MP3: lamejs (LGPL).
