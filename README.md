# CharisFolks Podcast Polish

Clean up podcast audio (noise, long pauses, -16 LUFS loudness) make vertical highlight reels, and turn a whole recording into an illustrated video with the Bible passages on screen, on a phone, tablet or computer. Everything runs on the device; no audio is uploaded.

**Open the app:** https://victorojo24.github.io/podcast-polish/

## Install it
- iPhone / iPad (Safari): open the link, tap Share, then **Add to Home Screen**.
- Android (Chrome): open the link, tap the menu, then **Install app**.
- Computer (Chrome / Edge): click the install icon in the address bar.

Polishing works offline after the first visit. Tap **Get reels and videos ready for offline use** once (about 150 MB) to make reels and videos offline too.

## Full illustrated video
Open **Full illustrated video** under any file and press the plan button. The app writes down the words, finds each Bible passage that is named, read or quoted, and shows it word by word as it is said, with pictures, key points and captions in between. Check the passages and the plan, then create a wide (16:9) or tall (9:16) MP4. In this team version the app chooses the pictures by itself; the Claude version of the app plans them from the talk.

The CharisFolks Academy logo animation can play before and after the video. It is on by default for the Academy themes and off for the podcast themes. It is drawn by `source/ident.js`, sound included. All lettering in the videos is Montserrat, as on the CharisFolks brand sheet.

Bible text on screen is the King James Version or the Berean Standard Bible (both free to use), always from the files in `bible/`, never from the speech model. For another translation, paste its words into the passage.

## Size limits (about)
Long recordings are read and polished in pieces and kept in the app's storage on the device, so memory is not the limit. What limits length is free storage (about 2.4x the file's size at 16-bit, roughly 550 MB per hour on phones) and time.

| Device | WAV / MP3 / M4A | Other formats |
|---|---|---|
| Computer | 8 hours | 2 hours |
| Tablet | 6 hours | 75 minutes |
| Phone | 4 hours | 40 minutes |

Where the browser gives the app no storage, the limits are 3 h / 2 h / 1 h.

## Rebuild
Source is in `source/`. From that folder: `python3 build.py && python3 build_pwa.py`, then copy `pwa/` (plus `asr/`, `spk/`, `bible/`, `video/`, `lame.min.js` from this repo) to the repo root.

Speech model: sherpa-onnx (Apache-2.0). Voice model: 3D-Speaker CAM++ via onnxruntime-web (MIT). MP3: lamejs (LGPL). Video files: Mediabunny and its AAC encoder (MPL-2.0, see `video/LICENSE.txt`). Bible text: KJV, and the Berean Standard Bible (public domain since 30 April 2023, berean.bible).
