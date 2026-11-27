# musicxml-transpose

Transpose MusicXML scores the way a musician would write them out: real intervals, a proper key signature, and accidentals rebuilt against the new key.

Many transposers only shift the notes on screen, so the result keeps the old key signature (or none) and an accidental lands in front of every altered note. This library rewrites the score itself:

- every `<pitch>` moves by a spelled interval, so C up a major sixth is A, never B double flat
- `<key>` moves with it, and when the literal interval would need more than six sharps or flats the enharmonic key is used (B major up a major sixth becomes A-flat major, not G-sharp major)
- `<accidental>` marks are rebuilt for the new key, including naturals after an altered note in the same bar
- the output is a regular MusicXML document you can render, play, print or save

No dependencies and no DOM. It works on the XML text, so it runs in the browser, in edge or serverless workers, and in Node.

## Try it online

This library powers the transposition tools on [NotaGen](https://notagen.ai). Upload a MusicXML file and see the result in the browser:

- [Music transposer](https://notagen.ai/music-transposer): any interval, any key
- Instrument parts: [alto sax](https://notagen.ai/transpose-for-alto-sax) (E-flat), [trumpet](https://notagen.ai/transpose-for-trumpet) and [clarinet](https://notagen.ai/transpose-for-clarinet) (B-flat), [French horn](https://notagen.ai/transpose-for-french-horn) (F)

## Install

The npm package is not published yet. For now, install from GitHub:

```sh
npm install github:SheetMusicMaker/musicxml-transpose
```

Or copy `src/index.ts` into your project. It is a single file.

## Quick start

```ts
import { intervalBetween, transposeMusicXml } from 'musicxml-transpose';

// A concert-pitch score, written out for alto saxophone (E-flat instrument)
const { xml, fifths } = transposeMusicXml(concertXml, {
  interval: intervalBetween('concert', 'eb'),
});

console.log(fifths); // C major in, 3 (A major) out
```

### Transpose by semitones

```ts
import { inspectScore, intervalForSemitones, transposeMusicXml } from 'musicxml-transpose';

const { fifths } = inspectScore(xml);
const up2 = transposeMusicXml(xml, { interval: intervalForSemitones(2, fifths) });
```

`intervalForSemitones` picks the spelling that lands in the key with the fewest accidentals.

### Instrument parts

`intervalBetween(from, to)` works with four pitch families:

| Value | Instruments | Written vs concert |
|---|---|---|
| `'concert'` | piano, flute, violin, voice... | as sounding |
| `'bb'` | trumpet, clarinet, soprano sax (tenor sax an octave lower) | major second up |
| `'eb'` | alto sax (baritone sax an octave lower) | major sixth up |
| `'f'` | horn in F | perfect fifth up |

So a trumpet part can be rewritten for alto sax with `intervalBetween('bb', 'eb')`.

To have players and notation apps sound the real pitch, add a `<transpose>` element, a part name and a General MIDI sound:

```ts
transposeMusicXml(xml, {
  interval: intervalBetween('concert', 'eb'),
  sounding: intervalBetween('eb', 'concert'), // how written relates to sounding
  partName: 'Alto Saxophone',
  midiProgram: 65, // 0-based General MIDI program
  trebleClef: true,
});
```

### Pick one line from a bigger score

Single-note instruments play one line. `inspectScore` lists the parts and staves, and `selectLine` cuts the score down:

```ts
import { inspectScore, selectLine } from 'musicxml-transpose';

const info = inspectScore(pianoScoreXml);
// info.parts[i] -> { name, staves, notes, chords, clefs, ... }

// right hand of the piano part, top note of every chord only
const melody = selectLine(pianoScoreXml, { part: 0, staff: 1, topNote: true });
```

Notes of a dropped staff become `<forward>`, so the timing of what stays is unchanged.

### Fit an instrument's range

```ts
import { ALTO_SAX_RANGE, fitOctave, intervalBetween, transposeMusicXml, writtenPitches } from 'musicxml-transpose';

const iv = intervalBetween('concert', 'eb');
const { octaves, below, above } = fitOctave(writtenPitches(xml), iv.chromatic, ALTO_SAX_RANGE);
const out = transposeMusicXml(xml, { interval: iv, octaves });
// below / above = notes still out of range after the best octave shift
```

Built-in written ranges: `ALTO_SAX_RANGE`, `TRUMPET_RANGE`, `CLARINET_RANGE`, `HORN_RANGE`. A range is just `{ low, high }` in MIDI note numbers, so you can pass your own.

### Files without a key signature

MIDI-derived MusicXML often has no `<key>` and spells every black key as a sharp. Guess the key first, then respell:

```ts
import { guessFifths, normalizeKey, writtenPitches } from 'musicxml-transpose';

const fixed = normalizeKey(xml, guessFifths(writtenPitches(xml)));
```

## API

| Function | Returns |
|---|---|
| `transposeMusicXml(xml, options)` | `{ xml, fifths, interval }` |
| `intervalBetween(from, to)` | `Interval` between two pitch families |
| `intervalForSemitones(semitones, sourceFifths)` | `Interval` with the simplest key |
| `inspectScore(xml)` | `{ fifths, mode, hasKey, parts }` |
| `selectLine(xml, { part, staff?, topNote? })` | MusicXML string |
| `writtenPitches(xml)` | MIDI numbers of every pitched note |
| `fitOctave(midis, chromatic, range)` | `{ octaves, below, above }` |
| `outOfRange(midis, semitones, range)` | `{ below, above }` |
| `guessFifths(midis)` | likely key signature (-7..7) |
| `normalizeKey(xml, fifths)` | MusicXML with that key and matching spellings |
| `keyTonic(fifths, mode?)` | `{ step, alter }` of the tonic |
| `transposePitch(pitch, interval)` | spelled pitch moved by the interval |
| `spellForKey(midi, fifths)` | the spelling of a MIDI note in a key |

An `Interval` is `{ diatonic, chromatic }`: staff steps and semitones, positive is up. A major sixth up is `{ diatonic: 5, chromatic: 9 }`.

Written for `score-partwise` documents, the layout MuseScore, Finale, Sibelius, Dorico and most converters export. Drum notes (`<unpitched>`) have no pitch and are not changed. `inspectScore` marks drum and tablature parts with `unpitched: true` so you can skip them.

## Development

```sh
npm test        # Node 22.6+, runs the TypeScript tests directly
npm run build   # compiles to dist/
```

## License

MIT
