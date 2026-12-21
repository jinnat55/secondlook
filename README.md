# SecondLook

**Evidence cards for the volunteer who answers a wildlife rescue line.**
A check can ask you to verify. It can never tell you to ignore a caller.

**Try it in 30 seconds, no sign-in:** open https://jinnat55.github.io/secondlook/ and press "Watch a 30-second case", or "Try the practice case yourself".

![First screen](docs/00-first-screen.jpg)

*Screenshots 01, 03 and 04 show real GBIF answers fetched on 15 Dec 2026 and replayed, because the build machine cannot reach GBIF. The photos are labelled practice composites.*

![Evidence card](docs/01-evidence-card.jpg)

| Caller's phone | Somewhere else |
|---|---|
| ![Caller phone](docs/02-caller-phone.jpg) | ![Different place](docs/04-different-place.png) |

## Problem

Rescue lines receive sighting photos by message, and some of those photos are now made or edited
with AI. Two documented examples:

- Friends of Snakes Society (India) has written about AI-generated snake pictures sent to its helpline:
  https://friendsofsnakes.org.in/ai-generated-snake-images-helpline/
- In Singapore a man added a crocodile to his own reservoir photo with an AI tool; agencies searched
  for the animal, and he was jailed for five weeks:
  https://www.yahoo.com/news/us/articles/man-jailed-five-weeks-sharing-193500901.html

The same pattern shows up outside snake helplines. Los Angeles County Animal Care warns about fake
AI images of shelter animals that waste limited resources
(https://animalcare.lacounty.gov/news/when-compassion-is-manipulated-the-growing-problem-of-fake-ai-images-of-shelter-animals/),
and Bitdefender reports lost-pet scammers who send AI-made "proof" photos of injured pets, and advises
asking a finder for real-time proof (https://www.bitdefender.com/en-au/blog/hotforsecurity/missing-pet-ai-scam).
SecondLook's live photo of the spot is that kind of real-time proof.

Detectors alone are not enough to decide this. The WildAIGC-Bench paper (arXiv 2610.28087) tests ten
detectors on AI images of made-up news events, not on wildlife. It reports that for 37% of those images at
least three quarters of the detectors say "real". The setting differs from a rescue line, but it shows the
same weakness. So SecondLook does
not score "fake or real". It collects evidence the volunteer can see and check.

## What it does

| Check | How | What it cannot show |
|---|---|---|
| Same place, now | The caller takes live photos from a safe spot; ORB keypoints + RANSAC homography compare the fixed background | That the animal was there |
| Depth hint (inside "Same place"), optional | After the caller takes a second set one step to the side, do the two sets fit one flat surface? A room with depth does not; a photo of a screen does | Anything alone: a caller who did not move looks flat too, and the numbers below come from simulated flat pictures |
| The animal's spot | You mark the animal; the match shows the same spot in the live photo, side by side | Whether the animal was ever there. It may have moved on |
| Sent before? | 64-bit picture hash against the last 40 reports on this computer, background matching against the last 12 | Pictures never sent to this computer |
| File origin | AI markers in the file, EXIF, C2PA Content Credentials, optional manual SynthID result | Anything, when a messaging app stripped the data |
| Species and place | BioCLIP-2 suggestion in the browser and GBIF occurrence counts; the volunteer decides | Escaped pets, patchy records |

The card ends in a priority, never a verdict: *Respond now*, *Respond, and verify on the way*,
*Routine response* or *Verify by phone first*. An unknown animal is treated as dangerous.

## How it is built

```
caller's phone (capture.html)          volunteer's computer (index.html)
  3 live photos, time, location  --->  checks -> evidence card -> priority
        WebRTC (PeerJS), or a          |
        .secondlook file               +- Web Worker: OpenCV.js scene match, BioCLIP-2 (ONNX Runtime Web)
                                       +- C2PA / EXIF / byte scan, picture hash (local)
                                       +- GBIF occurrence API (species name and coordinates only)
```

There is no application server and no API key. Photos are processed in the browser. The connection
is set up through the public PeerJS broker. The photos travel between the two devices over an encrypted
WebRTC channel; where no direct route exists, PeerJS may relay it through its TURN servers.
(`?broker=host:port` selects a local broker for testing only.) GBIF receives the species name and the reported coordinates.

Code map: `src/core` pure logic, `src/vision` scene matching and model worker, `src/net` phone link,
`src/ui` interface, `scripts` model export and evaluation, `tests` unit and browser tests.

## Run it

```bash
npm ci
npm run dev                 # open the printed address
npm test                    # unit tests
npm run build && npm run preview
```

Browser test (needs Chromium and ffmpeg): in two other terminals run `npm run preview` and
`npx peerjs --port 9000 --host 127.0.0.1`, then `node tests/e2e/run.mjs`.

Press **Load practice case** to try it without a second device. The practice photo is a composite
(see `public/CREDITS.txt`). The first use downloads the picture model (about 310 MB), then keeps it
in the browser cache. The card works before the model arrives.

A live caller link needs the app to be served over HTTPS, because phones only open the camera there.

## Measured

Scripts are in `scripts/`, raw results in `eval/`. No model was trained for this project.

**Same place, real rooms** (Microsoft 7-Scenes, 400 pairs per row)

| Pair | same place | unknown | different |
|---|---|---|---|
| Same room, 5-30 cm and 5-20° apart | 359 | 39 | 2 |
| Same room, 30-80 cm and 20-45° apart | 118 | 147 | **135** |
| Two different rooms | 0 | 1 | 399 |

**Same place, HPatches sequences** (mostly flat scenes)

| Pair | same place | unknown | different |
|---|---|---|---|
| Same scene, lighting changed (171) | 154 | 12 | 5 |
| Same scene, viewpoint changed (177) | 164 | 9 | 4 |
| Different scenes (348) | **1** | 0 | 347 |

The "no shared details" limit (8 matches) was changed after seeing the room results, so read these
numbers as development results, not as an independent test.

**What did not help** (same 400 wide pairs, 7-Scenes). OpenCV.js ships ORB only, so a stronger geometry
step was tried instead: MAGSAC at 3, 4 and 6 px called 151, 145 and 137 pairs "different" (RANSAC at 4 px:
135). Raising the keypoints from 1,500 to 3,000 gave 123, at about 1.5 times the time. No variant called two
different rooms "same place". The shipped setting is unchanged. A learned matcher is the open route.

**Flat picture or real place** (`scripts/eval_planar.mjs`, `scripts/eval_depth_rule.mjs`). Real: the 7-Scenes
pairs above that the matcher calls "same". Flat: a frame warped by a random camera turn, with noise, blur and
an exposure change. This is a simulation, not photographs of screens. Limits were picked from round numbers
before looking at the split by room.

| Pair of photos | fit to one flat surface ≥ 90% ("flat") | fit < 80% ("depth") |
|---|---|---|
| Real room, 5-30 cm apart (359 pairs) | 2.8% | 87% |
| Real room, 30-80 cm apart (118 pairs) | 0% | 97% |
| Simulated flat picture, turned up to 8° (400) | 89% | 0.7% |
| Simulated flat picture, turned up to 20° (400) | 78% | 5% |

The shipped rule compares the three photos of the first set with the three of the second set, one pair
each: "depth" needs the middle pair to be below 80%, and "flat" needs every pair at or above 90%. Without a
second set the card says that depth was not tested, and never calls a single set flat. On 134 simulated flat triples the rule said "depth" for 1.5% (hand-held, up to
6°) and 3.7% (turned up to 15°), and "flat" for 88% and 74%. Real screens add glare, moiré and lens distortion that
this does not model. The hint changes no status and no priority; it is one line on the card.

**Species suggestion** (BioCLIP-2, 8-bit; 330 photos of 11 species that were removed from its
training data, 125 candidate species): first guess right 73.9%, right in the top three 90.6%.
When it says "suggests" (94% of photos) the first guess is right 77.3% of the time. These were photos
where the animal is large; in a wide shot, click the animal to give the model a close-up.

## Known limits

- **An animal pasted into the caller's own real photo passes the place check.** The animal's spot shows the
  volunteer whether anything is there now, but an animal that has "moved on" looks the same as one that never was.
  If the tool used adds no watermark or metadata, nothing here will catch it.
- **A genuine caller who moves a lot between the two photos can be flagged**: about one in three in
  the wider room test. The card asks for a retake from the same spot, and a flag never stops a rescue.
- **A photo of a screen that shows the report picture passes the place check.** The depth hint flags most
  simulated flat pictures (74-88%) once the caller has sent the optional second set after a step to the
  side, but it has not been tried on real screens, and a caller who did not move also looks flat. Without the
  second set nothing separates a screen from a real place.
- A virtual camera or a spoofed phone location can defeat the live check.
- Blank walls and water give too few details; the result is then "unknown".
- Reuse history lives in one browser on one computer.
- Not tried with a rescue organisation yet. That is the next step.

## Licences

Code: MIT. BioCLIP-2 (Imageomics): MIT. OpenCV: Apache-2.0. ONNX Runtime: MIT. Practice photos:
see `public/CREDITS.txt`. 7-Scenes is used only for evaluation under its own research licence and is
not included.
