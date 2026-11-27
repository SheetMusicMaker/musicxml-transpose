import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ALTO_SAX_RANGE,
  fitOctave,
  guessFifths,
  inspectScore,
  intervalBetween,
  intervalForSemitones,
  keyTonic,
  normalizeKey,
  selectLine,
  transposeMusicXml,
  writtenPitches,
} from '../src/index.ts';

const eq = (name: string, got: unknown, want: unknown) =>
  test(name, () => assert.deepEqual(got, want));

const note = (step: string, octave: number, alter = 0, extra = '') =>
  `<note>${extra}<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>`;
const score = (fifths: number | null, measures: string[], clef = '<clef><sign>G</sign><line>2</line></clef>') =>
  `<score-partwise><part-list><score-part id="P1"><part-name>Piano</part-name><midi-instrument id="P1-I1"><midi-program>1</midi-program></midi-instrument></score-part></part-list><part id="P1">` +
  measures
    .map(
      (m, i) =>
        `<measure number="${i + 1}">${i === 0 ? `<attributes><divisions>1</divisions>${fifths === null ? '' : `<key><fifths>${fifths}</fifths></key>`}<time><beats>4</beats><beat-type>4</beat-type></time>${clef}</attributes>` : ''}${m}</measure>`
    )
    .join('') +
  `</part></score-partwise>`;
const spelled = (xml: string) =>
  [...xml.matchAll(/<step>([A-G])<\/step>(?:<alter>(-?\d+)<\/alter>)?<octave>(\d)<\/octave>/g)].map(
    (m) => m[1] + (m[2] === '1' ? '#' : m[2] === '-1' ? 'b' : m[2] === '2' ? 'x' : m[2] === '-2' ? 'bb' : '') + m[3]
  );

const toAlto = intervalBetween('concert', 'eb');
eq('concert -> alto is a major sixth up', toAlto, { diatonic: 5, chromatic: 9 });
eq('Bb part -> alto is a perfect fifth up', intervalBetween('bb', 'eb'), { diatonic: 4, chromatic: 7 });
eq('horn in F -> alto is a major second up', intervalBetween('f', 'eb'), { diatonic: 1, chromatic: 2 });
eq('alto -> concert is a major sixth down', intervalBetween('eb', 'concert'), { diatonic: -5, chromatic: -9 });

const cMajor = score(0, [note('C', 4) + note('D', 4) + note('E', 4) + note('F', 4), note('G', 4) + note('A', 4) + note('B', 4) + note('C', 5)]);
const a = transposeMusicXml(cMajor, { interval: toAlto });
eq('C major -> A major (3 sharps)', a.fifths, 3);
eq('C major scale -> A major scale', spelled(a.xml), ['A4', 'B4', 'C#5', 'D5', 'E5', 'F#5', 'G#5', 'A5']);
eq('no accidentals printed for notes of the key', /<accidental>/.test(a.xml), false);

const f = transposeMusicXml(score(-1, [note('F', 4) + note('B', 4, -1) + note('B', 4) + note('B', 4, -1)]), { interval: toAlto });
eq('F major -> D major', f.fifths, 2);
eq('Bb, B natural, Bb -> G, G#, G', spelled(f.xml), ['D5', 'G5', 'G#5', 'G5']);
eq('accidentals: sharp then natural', [...f.xml.matchAll(/<accidental>([^<]+)</g)].map((m) => m[1]), ['sharp', 'natural']);

const b = transposeMusicXml(score(5, [note('B', 3) + note('C', 4, 1) + note('D', 4, 1) + note('E', 4)]), { interval: toAlto });
eq('B major -> A-flat major, not G-sharp major', b.fifths, -4);
eq('B major notes -> A-flat major notes', spelled(b.xml), ['Ab4', 'Bb4', 'C5', 'Db5']);

const bb = transposeMusicXml(score(2, [note('D', 4) + note('F', 4, 1) + note('A', 4) + note('C', 5, 1)]), { interval: intervalBetween('bb', 'eb') });
eq('trumpet part in D -> alto in A', bb.fifths, 3);
eq('trumpet notes a fifth up', spelled(bb.xml), ['A4', 'C#5', 'E5', 'G#5']);

const down = transposeMusicXml(cMajor, { interval: toAlto, octaves: -1 });
eq('octave -1 = a minor third down', spelled(down.xml).slice(0, 3), ['A3', 'B3', 'C#4']);
eq('applied interval reports the octave', down.interval, { diatonic: -2, chromatic: -3 });

const tagged = transposeMusicXml(cMajor, { interval: toAlto, sounding: { diatonic: -5, chromatic: -9 }, partName: 'アルトサックス', midiProgram: 65, trebleClef: true });
eq('transpose tag written', /<clef><sign>G<\/sign><line>2<\/line><\/clef><transpose><diatonic>-5<\/diatonic><chromatic>-9<\/chromatic><\/transpose><\/attributes>/.test(tagged.xml), true);
eq('part renamed, source instrument replaced by the sax program', /<part-name>アルトサックス<\/part-name><score-instrument id="P1-I1">.*<midi-program>66<\/midi-program><\/midi-instrument><\/score-part>/.test(tagged.xml) && !/<midi-program>1</.test(tagged.xml), true);

const bass = transposeMusicXml(score(0, [note('C', 3)], '<clef><sign>F</sign><line>4</line></clef>'), { interval: toAlto, octaves: 1, trebleClef: true });
eq('bass clef source comes out in treble clef', /<sign>F<\/sign>/.test(bass.xml), false);

// piano score: two staves, chords
const piano =
  `<score-partwise><part-list><score-part id="P1"><part-name>Voice</part-name></score-part><score-part id="P2"><part-name>Piano</part-name></score-part></part-list>` +
  `<part id="P1"><measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key><clef><sign>G</sign><line>2</line></clef></attributes>${note('E', 5)}${note('D', 5)}</measure></part>` +
  `<part id="P2"><measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>` +
  `<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type><staff>1</staff></note>` +
  `<note><chord/><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type><staff>1</staff></note>` +
  `<note><chord/><pitch><step>G</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type><staff>1</staff></note>` +
  `<note><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type><staff>1</staff></note>` +
  `<backup><duration>2</duration></backup>` +
  `<note><pitch><step>C</step><octave>2</octave></pitch><duration>2</duration><voice>2</voice><type>half</type><staff>2</staff></note>` +
  `</measure></part></score-partwise>`;
const info = inspectScore(piano);
eq('inspect: two parts, piano has 2 staves with chords on staff 1', info.parts.map((p) => [p.name, p.staves, p.notes, p.chords, p.clefs]), [
  ['Voice', 1, [2], [false], ['G']],
  ['Piano', 2, [4, 1], [true, false], ['G', 'F']],
]);
const rh = selectLine(piano, { part: 1, staff: 1, topNote: true });
eq('right hand, top notes only', spelled(rh), ['G4', 'A4']);
eq('left hand became a forward, staves dropped', [/<forward><duration>2<\/duration><\/forward>/.test(rh), /<staves>/.test(rh), /<sign>F<\/sign>/.test(rh), (rh.match(/<score-part /g) || []).length], [true, false, false, 1]);
eq('top note lost its chord tag', /<chord\/>/.test(rh), false);
eq('voice part alone', spelled(selectLine(piano, { part: 0 })), ['E5', 'D5']);

// range
eq('fit: middle C scale sits in range a sixth up', fitOctave(writtenPitches(cMajor), 9, ALTO_SAX_RANGE), { octaves: 0, below: 0, above: 0 });
eq('fit: a high flute line drops until every note fits', fitOctave([84, 88, 91, 96], 9, ALTO_SAX_RANGE), { octaves: -2, below: 0, above: 0 });
eq('fit: a cello line goes up', fitOctave([36, 43, 48, 52], 9, ALTO_SAX_RANGE), { octaves: 2, below: 0, above: 0 });

// key-less source
eq('guess: notes of F major', guessFifths([65, 67, 69, 70, 72, 74, 76, 77]), -1);
const midiLike = score(null, [note('A', 4, 1) + note('F', 4) + note('D', 4, 1)]);
const norm = normalizeKey(midiLike, -2);
eq('MIDI-style sharps respelled for B-flat major', [spelled(norm), /<key><fifths>-2<\/fifths><\/key>/.test(norm)], [['Bb4', 'F4', 'Eb4'], true]);
eq('then up a sixth lands in G major', [transposeMusicXml(norm, { interval: toAlto }).fifths, spelled(transposeMusicXml(norm, { interval: toAlto }).xml)], [1, ['G5', 'D5', 'C5']]);

eq('+2 semitones from C is D major', intervalForSemitones(2, 0), { diatonic: 1, chromatic: 2 });
eq('+6 semitones from C is six flats or six sharps', Math.abs(7 * 6 - 12 * intervalForSemitones(6, 0).diatonic), 6);
eq('+1 semitone from C is D-flat major', intervalForSemitones(1, 0), { diatonic: 1, chromatic: 1 });
eq('key names', [keyTonic(3), keyTonic(-4), keyTonic(0, 'minor'), keyTonic(6), keyTonic(-3, 'minor')], [
  { step: 'A', alter: 0 }, { step: 'A', alter: -1 }, { step: 'A', alter: 0 }, { step: 'F', alter: 1 }, { step: 'C', alter: 0 },
]);

