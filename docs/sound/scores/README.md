# Scores for the sound renders

Two MIDI files that `scripts/waveguide-render.ts` renders, so the renders in the torus-tone video and
in the team's listening tests can be made again from a clone (Mike, team chat 9 and 20 of 2026-12-11).
Both were prepared by the team for an internal game project and are copied here unchanged.

| file | work | source | licence | SHA-256 |
|---|---|---|---|---|
| `bach_wtk1_prelude1.mid` | J. S. Bach, *Das Wohltemperierte Clavier* I, Prelude 1 in C major, BWV 846; 549 notes, 140 s | compiled with LilyPond from the Mutopia Project edition [Mutopia-2011/09/12-5](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=5) (entered by Shay Rojansky, edited by Han-Wen Nienhuys and Tobias Erbsland), repeats unfolded, tempo quarter = 60 as in the edition | Public Domain: the edition's own header says `copyright = "Public Domain"` | `c65e25fee31921f4cf371ef4e4e1458fedc8a776805fc925815ee88ecb6142fd` |
| `bach_air_bwv1068_strings_own.mid` | J. S. Bach, Air from Orchestral Suite No. 3, BWV 1068, for four string parts (Violin I, Violin II, Viola, Continuo); 973 notes, 180 s | the team's own transcription, typed bar by bar from the *Bach-Gesellschaft Ausgabe* Band 31.1 (Leipzig: Breitkopf & Härtel, 1885), pp. 54–55, a scan at the Internet Archive ([bach-gesellschaft-ausgabe](https://archive.org/details/bach-gesellschaft-ausgabe)); optical music recognition was used only as a reference; AABB unfolded to 36 bars, tempo quarter = 48 (the edition gives none) | the score is Public Domain (Public Domain Mark 1.0); the transcription is distributed with this repository | `fb8cb60c60b530ebed479adcc9fd775e04ffe7b5f149d242e94dfb1348befd36` |

## Commands

The Prelude on the clavichord voice, excited by the 256×256 gas, first 13 seconds, as in the torus-tone
video (`scripts/torus-tone-video.ts`):

```
node scripts/waveguide-render.ts docs/sound/scores/bach_wtk1_prelude1.mid --out prelude-clavichord-gas256.wav --string clavichord --gas-size 256 --secs 13
```

The Air with Violin I on the bore with a reed and the other parts on the Karplus-Strong string:

```
node scripts/waveguide-render.ts docs/sound/scores/bach_air_bwv1068_strings_own.mid --out bach-air-reed-melody.wav --reed-tracks 1
```

At commit `984e820` this command gives the file the team listened to as `bach-air-reed-melody-v3-smith-bore.wav`
(SHA-256 `245c153c…`, checked by rendering it again). From `e620ed4` on, the Karplus-Strong string is
tuned with a fractional delay, so the same command gives a different file (`e36c8b5d…` at `47aea95`):
the reed is unchanged and the string parts are in tune.

The WAVs are written outside the repository. Every render is the same file on every run with the same
code and the same Node; a different Node may differ in the last bits of `Math.sin` and the other
library functions.
