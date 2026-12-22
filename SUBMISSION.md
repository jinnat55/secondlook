# SecondLook: Devpost text

**Tagline:** Evidence cards for wildlife rescue volunteers, so an AI-made photo gets a second look and a real caller is never ignored.

## The problem
Volunteers on wildlife rescue lines decide from a photo and a phone call whether to send a team, and
some photos are now made or edited with AI. Friends of Snakes Society has written about AI snake
pictures sent to its helpline. In Singapore, agencies searched for a crocodile that a man had added to
his own reservoir photo. "Is this fake?" is the wrong question to bet a rescue on, because detectors
can miss AI images in the wild (one benchmark of ten detectors on made-up news-event images found that for 37% of the AI images at least three quarters of the detectors said "real").

## What it does
SecondLook collects evidence the volunteer can see: does the caller's live photo show the same place,
was the picture sent before, what does the file say about its origin, and are there records of the
species nearby. It also shows the animal's spot in the caller's live photo side by side, and, if the caller
can safely step aside and send a second set, a depth hint that separates a real place from a flat picture
(a hint only; it never changes the priority). It ends in a priority, never a verdict, and it has no "ignore" level. Dispatch for a
person at risk is never held back by a check.

## Limits, up front
SecondLook gives evidence, not a verdict. It cannot tell whether an animal was pasted into the caller's own real
photo. A photo of a screen can pass the place check unless an optional second set, taken after a step aside,
shows a flat picture. A real caller who moves a lot is flagged "different" about one time in four (102 of 400 wide pairs). The card
says each of these on screen.

## How AI is used, responsibly
- BioCLIP-2 runs in the browser and suggests the species. It is a suggestion; the volunteer's choice counts.
- XFeat (a small learned keypoint network) and MAGSAC geometry show, line by line, which details two photos share. ORB is the fallback.
- No score of "fake" or "real" is shown. Missing information is shown as unknown.
- Photos are not stored on any server and there is no API key.

## Try it
https://jinnat55.github.io/secondlook/ : press "Watch a 30-second case" or "Try the practice case yourself". No sign-in.

## Measured
- - Species, first guess: 73.9% on 330 close-up photos removed from the model's training data.
- Two different rooms (400 pairs) were never called the same place. A genuine caller who moves a lot between photos is still flagged about one time in four (102 of 400 wide pairs; ORB alone: 135).
- An animal pasted into the caller's own photo, or a photo of a screen, passes the place check.

## Challenges
The first species model was right only about one time in four, so it was replaced. The place check
first flagged half of the genuine callers who had moved a lot; tuning on the room results brought that
to a third. With ORB, a stronger geometry step and double the keypoints did not fix it (151, 145, 137 and 123 flagged
against 135). A learned matcher did: XFeat cut it to 102, converted to ONNX and ported to JavaScript so it still runs offline in the browser. An independent code review found that a failed connection could have sent a caller's
photos to a stranger; that was fixed.

## What is next
A trial with a rescue organisation, a stronger learned image matcher for wide viewpoint changes, and
a shared report history for teams.

## Built with
JavaScript, Vite, OpenCV.js, ONNX Runtime Web, XFeat, BioCLIP-2, PeerJS (WebRTC), C2PA, GBIF, Playwright.
Built with AI coding assistants (Claude).

## About the demo video
The depth hint is not shown in the video; the practice frames were taken from one spot. The sighting photo is a practice composite, labelled as such. The GBIF counts are real responses that
were fetched once and replayed during recording. The narration is a synthetic voice (Kokoro TTS).
The wait for the model is shortened where the video says so.
