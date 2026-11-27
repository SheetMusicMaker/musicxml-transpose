// MusicXML transposition that rewrites the score itself.
//
// Every <pitch> moves by a real interval (diatonic steps + semitones, so C up a
// major sixth is A and never B double flat), <key> moves with it, and
// accidentals are rebuilt against the new key. The result is a regular
// MusicXML document with a proper key signature, ready to be rendered,
// played, printed or saved.
//
// Works on the XML text with regex token scans: no DOM and no dependencies, so
// it runs in the browser, in edge/serverless workers and in Node alike.

export interface Interval {
  /** staff steps, positive = up (a major sixth up is 5) */
  diatonic: number;
  /** semitones, positive = up (a major sixth up is 9) */
  chromatic: number;
}

/** What a part is written for: written pitch = concert pitch + this interval. */
export type Pitching = 'concert' | 'bb' | 'eb' | 'f';

export const WRITTEN_OFFSET: Record<Pitching, Interval> = {
  concert: { diatonic: 0, chromatic: 0 },
  // B-flat instruments (trumpet, clarinet, soprano sax; tenor sax an octave
  // further): written a major second above concert pitch
  bb: { diatonic: 1, chromatic: 2 },
  // E-flat instruments (alto sax; baritone sax an octave further): a major sixth
  eb: { diatonic: 5, chromatic: 9 },
  // horn in F: a perfect fifth
  f: { diatonic: 4, chromatic: 7 },
};

/** The interval that turns a part written for `from` into one for `to`. */
export function intervalBetween(from: Pitching, to: Pitching): Interval {
  return {
    diatonic: WRITTEN_OFFSET[to].diatonic - WRITTEN_OFFSET[from].diatonic,
    chromatic: WRITTEN_OFFSET[to].chromatic - WRITTEN_OFFSET[from].chromatic,
  };
}

const STEPS = 'CDEFGAB';
const STEP_SEMI = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = 'FCGDAEB';
const FLAT_ORDER = 'BEADGCF';
const mod = (n: number, m: number) => ((n % m) + m) % m;

export interface SpelledPitch {
  step: string;
  alter: number;
  octave: number;
}

export function pitchToMidi(p: SpelledPitch): number {
  return (p.octave + 1) * 12 + STEP_SEMI[STEPS.indexOf(p.step)] + p.alter;
}

/** What the key signature does to a staff step (F in D major is +1). */
export function keyAlter(step: string, fifths: number): number {
  if (fifths > 0) return SHARP_ORDER.indexOf(step) < fifths ? 1 : 0;
  if (fifths < 0) return FLAT_ORDER.indexOf(step) < -fifths ? -1 : 0;
  return 0;
}

/** Tonic of the major (or relative minor) key with this many fifths. */
export function keyTonic(
  fifths: number,
  mode: 'major' | 'minor' = 'major'
): { step: string; alter: number } {
  // walking fifths from C: each fifth is 4 staff steps up
  const f = mode === 'minor' ? fifths + 3 : fifths;
  const step = STEPS[mod(f * 4, 7)];
  // F C G D A E B are the natural tonics (f = -1..5); every 7 fifths beyond
  // adds a sharp (or flat)
  const alter = Math.floor((f + 1) / 7);
  return { step, alter };
}

/** Move one spelled pitch by an interval, keeping the interval's spelling. */
export function transposePitch(p: SpelledPitch, iv: Interval): SpelledPitch {
  const si = STEPS.indexOf(p.step);
  const d = p.octave * 7 + si + iv.diatonic;
  const octave = Math.floor(d / 7);
  const nsi = mod(d, 7);
  const midi = pitchToMidi(p) + iv.chromatic;
  const alter = midi - ((octave + 1) * 12 + STEP_SEMI[nsi]);
  return { step: STEPS[nsi], alter, octave };
}

/**
 * Spell a MIDI pitch for a key: the key's own note when it is in the scale, a
 * natural when there is one, otherwise a sharp in sharp keys and a flat in
 * flat keys. Used for sources with arbitrary spelling (MIDI files) and to
 * remove triple accidentals.
 */
export function spellForKey(midi: number, fifths: number): SpelledPitch {
  const whole = Math.round(midi);
  const micro = midi - whole;
  const pc = mod(whole, 12);
  const candidates: SpelledPitch[] = [];
  for (let si = 0; si < 7; si++) {
    for (const alter of [0, 1, -1]) {
      if (mod(STEP_SEMI[si] + alter, 12) !== pc) continue;
      const octave = Math.floor((whole - STEP_SEMI[si] - alter) / 12) - 1;
      candidates.push({ step: STEPS[si], alter, octave });
    }
  }
  const pick =
    candidates.find((c) => keyAlter(c.step, fifths) === c.alter) ??
    candidates.find((c) => c.alter === 0) ??
    candidates.find((c) => c.alter === (fifths >= 0 ? 1 : -1)) ??
    candidates[0];
  return { ...pick, alter: pick.alter + micro };
}

// ---------------------------------------------------------------- reading

const PITCH_RE =
  /<pitch>\s*<step>([A-G])<\/step>\s*(?:<alter>(-?[\d.]+)<\/alter>\s*)?<octave>(-?\d+)<\/octave>\s*<\/pitch>/;
const PITCH_RE_G = new RegExp(PITCH_RE.source, 'g');
// `<part` followed by whitespace or `>`: never <part-list> / <part-name>.
const PART_RE = /<part(\s[^>]*)?>([\s\S]*?)<\/part>/g;
const NOTE_RE = /<note\b[^>]*>[\s\S]*?<\/note>/g;

function readPitch(noteBody: string): SpelledPitch | null {
  const m = PITCH_RE.exec(noteBody);
  if (!m) return null;
  return { step: m[1], alter: Number(m[2] ?? 0), octave: Number(m[3]) };
}

const pitchXml = (p: SpelledPitch) =>
  `<pitch><step>${p.step}</step>` +
  (p.alter ? `<alter>${p.alter}</alter>` : '') +
  `<octave>${p.octave}</octave></pitch>`;

export interface PartInfo {
  index: number;
  id: string;
  name: string;
  /** number of staves (a piano part has 2) */
  staves: number;
  /** pitched notes per staff (index 0 = staff 1) */
  notes: number[];
  /** some notes on that staff sound together (chords) */
  chords: boolean[];
  /** clef sign per staff: 'G', 'F', 'C' */
  clefs: string[];
  /** tablature or drum part: nothing to transpose */
  unpitched: boolean;
}

export interface ScoreInfo {
  /** first key signature, 0 when the file has none */
  fifths: number;
  mode: 'major' | 'minor';
  hasKey: boolean;
  parts: PartInfo[];
}

/** What is in the score: its key and its parts / staves. */
export function inspectScore(xml: string): ScoreInfo {
  const names = new Map<string, string>();
  const listRe =
    /<score-part\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/score-part>/g;
  let m: RegExpExecArray | null;
  while ((m = listRe.exec(xml)))
    names.set(
      m[1],
      /<part-name[^>]*>([^<]*)<\/part-name>/.exec(m[2])?.[1]?.trim() ?? ''
    );

  const parts: PartInfo[] = [];
  const partRe = new RegExp(PART_RE.source, 'g');
  while ((m = partRe.exec(xml))) {
    const id = /\bid="([^"]+)"/.exec(m[1] ?? '')?.[1] ?? `P${parts.length + 1}`;
    const body = m[2];
    const staves = Number(/<staves>(\d+)<\/staves>/.exec(body)?.[1] ?? 1);
    const notes = Array.from({ length: staves }, () => 0);
    const chords = Array.from({ length: staves }, () => false);
    const clefs = Array.from({ length: staves }, () => 'G');
    const clefRe = /<clef\b([^>]*)>([\s\S]*?)<\/clef>/g;
    const seen = new Set<number>();
    let c: RegExpExecArray | null;
    while ((c = clefRe.exec(body))) {
      const n = Number(/number="(\d+)"/.exec(c[1])?.[1] ?? 1);
      if (seen.has(n) || n > staves) continue;
      seen.add(n);
      clefs[n - 1] = /<sign>([^<]+)<\/sign>/.exec(c[2])?.[1] ?? 'G';
    }
    let pitched = 0;
    for (const note of body.match(NOTE_RE) ?? []) {
      if (!PITCH_RE.test(note)) continue;
      pitched++;
      const staff = Math.min(
        staves,
        Number(/<staff>(\d+)<\/staff>/.exec(note)?.[1] ?? 1)
      );
      notes[staff - 1]++;
      if (/<chord\s*\/>/.test(note)) chords[staff - 1] = true;
    }
    parts.push({
      index: parts.length,
      id,
      name: names.get(id) ?? '',
      staves,
      notes,
      chords,
      clefs,
      unpitched: pitched === 0 || clefs.every((s) => s === 'TAB'),
    });
  }
  const fifths = /<fifths>(-?\d+)<\/fifths>/.exec(xml)?.[1];
  return {
    fifths: fifths === undefined ? 0 : Number(fifths),
    mode: /<mode>\s*minor\s*<\/mode>/.test(xml) ? 'minor' : 'major',
    hasKey: fifths !== undefined,
    parts,
  };
}

/** Every pitched note of the document as a MIDI number (written pitch). */
export function writtenPitches(xml: string): number[] {
  const out: number[] = [];
  for (const note of xml.match(NOTE_RE) ?? []) {
    const p = readPitch(note);
    if (p) out.push(pitchToMidi(p));
  }
  return out;
}

/**
 * The key signature the notes most likely belong to, for sources that carry
 * none (a MIDI file, some scans): the major scale that holds the most notes,
 * the one with fewer accidentals on a tie.
 */
export function guessFifths(midis: number[]): number {
  const hist = Array.from({ length: 12 }, () => 0);
  for (const n of midis) hist[mod(Math.round(n), 12)]++;
  let best = 0;
  let bestScore = -1;
  for (const f of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
    const tonic = mod(f * 7, 12);
    const score = STEP_SEMI.reduce(
      (s, semi) => s + hist[mod(tonic + semi, 12)],
      0
    );
    if (score > bestScore) {
      best = f;
      bestScore = score;
    }
  }
  return best;
}

// -------------------------------------------------------------- rewriting

const ACCIDENTAL_NAME: Record<string, string> = {
  '2': 'double-sharp',
  '1': 'sharp',
  '0': 'natural',
  '-1': 'flat',
  '-2': 'flat-flat',
};

/**
 * Walk every part in document order and rewrite pitches, keeping the
 * printed accidentals honest: a bar starts from the key signature and an
 * accidental is printed when a note departs from what the bar so far implies.
 */
function rewriteNotes(
  xml: string,
  fifthsAt: (sourceFifths: number) => number,
  map: (p: SpelledPitch, newFifths: number) => SpelledPitch
): string {
  return xml.replace(
    new RegExp(PART_RE.source, 'g'),
    (whole, attrs = '', body: string) => {
      let fifths = fifthsAt(0);
      let state = new Map<string, number>();
      const tokenRe =
        /<measure\b[^>]*>|<fifths>(-?\d+)<\/fifths>|<note\b[^>]*>[\s\S]*?<\/note>/g;
      const out = body.replace(tokenRe, (tok: string, f?: string) => {
        if (tok.startsWith('<measure')) {
          state = new Map();
          return tok;
        }
        if (f !== undefined) {
          fifths = fifthsAt(Number(f));
          state = new Map();
          return `<fifths>${fifths}</fifths>`;
        }
        const p = readPitch(tok);
        if (!p) return tok;
        const np = map(p, fifths);
        let note = tok
          .replace(PITCH_RE, pitchXml(np))
          .replace(/\s*<accidental\b[^>]*>[^<]*<\/accidental>/g, '');
        const staff = /<staff>(\d+)<\/staff>/.exec(note)?.[1] ?? '1';
        const key = `${staff}|${np.step}${np.octave}`;
        const expected = state.get(key) ?? keyAlter(np.step, fifths);
        state.set(key, np.alter);
        const tiedIn = /<tie\b[^>]*type="stop"/.test(note);
        const name = ACCIDENTAL_NAME[String(np.alter)];
        if (np.alter !== expected && !tiedIn && name) {
          note = note.replace(
            /(<type\b[^>]*>[^<]*<\/type>(?:\s*<dot\b[^>]*\/>)*)/,
            `$1<accidental>${name}</accidental>`
          );
        }
        return note;
      });
      return `<part${attrs}>${out}</part>`;
    }
  );
}

/** Give a key-less source a key signature and spell its notes for it. */
export function normalizeKey(xml: string, fifths: number): string {
  let out = xml;
  if (!/<fifths>/.test(out)) {
    // first <attributes> of each part: <divisions> first, then <key>
    out = out.replace(new RegExp(PART_RE.source, 'g'), (whole) =>
      whole.replace(
        /<attributes>(\s*<divisions>[^<]*<\/divisions>)?/,
        (_m, div = '') => `<attributes>${div}<key><fifths>0</fifths></key>`
      )
    );
  }
  return rewriteNotes(
    out,
    () => fifths,
    (p) => spellForKey(pitchToMidi(p), fifths)
  );
}

export interface TransposeOptions {
  interval: Interval;
  /** whole octaves on top of the interval (range fitting) */
  octaves?: number;
  /** draw the result in treble clef whatever the source clef was */
  trebleClef?: boolean;
  /**
   * How the result is written relative to what sounds (<transpose>): the
   * player then sounds the real pitch. null = concert pitch, no tag.
   */
  sounding?: Interval | null;
  /** part name written into the result ("Alto Saxophone") */
  partName?: string;
  /** General MIDI program (0-based) the result plays with; needs partName */
  midiProgram?: number;
}

export interface TransposeResult {
  xml: string;
  /** key signature of the result (first one) */
  fifths: number;
  /** the interval actually applied (enharmonic choice and octaves included) */
  interval: Interval;
}

/**
 * Transpose a whole MusicXML document. When the literal interval would land
 * in a key with more than six sharps or flats, the enharmonic twin is used
 * (concert B major to alto sax is A-flat major, not G-sharp major).
 */
export function transposeMusicXml(
  xml: string,
  opts: TransposeOptions
): TransposeResult {
  const source = Number(/<fifths>(-?\d+)<\/fifths>/.exec(xml)?.[1] ?? 0);
  let { diatonic, chromatic } = opts.interval;
  const delta = () => 7 * chromatic - 12 * diatonic;
  if (source + delta() > 6) diatonic += 1;
  else if (source + delta() < -6) diatonic -= 1;
  const d = delta();
  const iv: Interval = {
    diatonic: diatonic + 7 * (opts.octaves ?? 0),
    chromatic: chromatic + 12 * (opts.octaves ?? 0),
  };
  const wrap = (f: number) => (f > 7 ? f - 12 : f < -7 ? f + 12 : f);

  let out = xml;
  if (!/<fifths>/.test(out)) out = normalizeKey(out, 0);
  out = rewriteNotes(
    out,
    (f) => wrap(f + d),
    (p, newFifths) => {
      const np = transposePitch(p, iv);
      // a triple accidental is unreadable: spell it for the key instead
      return Math.abs(np.alter) > 2
        ? spellForKey(pitchToMidi(np), newFifths)
        : np;
    }
  );

  // chord symbols move with the notes (pitch class only)
  out = out.replace(/<harmony\b[\s\S]*?<\/harmony>/g, (h) =>
    h.replace(
      /<(root|bass)-step([^>]*)>([A-G])<\/\1-step>(\s*<\1-alter[^>]*>(-?[\d.]+)<\/\1-alter>)?/g,
      (
        _m,
        kind: string,
        attrs: string,
        step: string,
        _a: string,
        alter?: string
      ) => {
        const np = transposePitch(
          { step, alter: Number(alter ?? 0), octave: 4 },
          iv
        );
        const sp =
          Math.abs(np.alter) > 1
            ? spellForKey(pitchToMidi(np), wrap(source + d))
            : np;
        return (
          `<${kind}-step${attrs}>${sp.step}</${kind}-step>` +
          (sp.alter ? `<${kind}-alter>${sp.alter}</${kind}-alter>` : '')
        );
      }
    )
  );

  if (opts.trebleClef) {
    out = out.replace(
      /<clef\b([^>]*)>[\s\S]*?<\/clef>/g,
      (_m, attrs: string) => `<clef${attrs}><sign>G</sign><line>2</line></clef>`
    );
  }

  if (opts.sounding !== undefined) {
    out = out.replace(/\s*<transpose\b[^>]*>[\s\S]*?<\/transpose>/g, '');
    const s = opts.sounding;
    if (s && (s.chromatic || s.diatonic)) {
      const tag =
        `<transpose><diatonic>${s.diatonic}</diatonic>` +
        `<chromatic>${s.chromatic}</chromatic></transpose>`;
      out = out.replace(new RegExp(PART_RE.source, 'g'), (whole) =>
        // <transpose> sits after the clefs, before any directive
        whole.replace(
          /(\s*<(?:directive|measure-style)\b[\s\S]*?)?<\/attributes>/,
          (end) => tag + end
        )
      );
    }
  }

  if (opts.partName !== undefined) {
    const name = opts.partName.replace(/[<>&]/g, '');
    out = out
      .replace(/<score-part\b[^>]*>[\s\S]*?<\/score-part>/g, (sp) =>
        sp
          .replace(/\s*<part-abbreviation[^>]*>[^<]*<\/part-abbreviation>/g, '')
          .replace(/\s*<score-instrument\b[\s\S]*?<\/score-instrument>/g, '')
          .replace(/\s*<midi-device\b[^>]*(?:\/>|>[^<]*<\/midi-device>)/g, '')
          .replace(/\s*<midi-instrument\b[\s\S]*?<\/midi-instrument>/g, '')
          .replace(/<part-name[^>]*>[^<]*<\/part-name>/, () => {
            const id = `${/\bid="([^"]+)"/.exec(sp)?.[1] ?? 'P1'}-I1`;
            const sound =
              opts.midiProgram === undefined
                ? ''
                : `<score-instrument id="${id}"><instrument-name>${name}</instrument-name></score-instrument>` +
                  `<midi-instrument id="${id}"><midi-program>${opts.midiProgram + 1}</midi-program></midi-instrument>`;
            return `<part-name>${name}</part-name>${sound}`;
          })
      )
      .replace(/\s*<instrument\b[^>]*\/>/g, '');
  }

  return { xml: out, fifths: wrap(source + d), interval: iv };
}

// -------------------------------------------------------------- selecting

export interface LineSelection {
  /** index into inspectScore().parts */
  part: number;
  /** 1-based staff of that part; omit to keep every staff */
  staff?: number;
  /** keep only the top note of every chord (one note at a time) */
  topNote?: boolean;
}

/**
 * Cut the score down to the line a single-note instrument plays: one part,
 * optionally one of its staves, optionally only the top note of each chord.
 * Notes of a dropped staff become <forward> so the timing of what stays is
 * untouched.
 */
export function selectLine(xml: string, sel: LineSelection): string {
  const ids: string[] = [];
  xml.replace(new RegExp(PART_RE.source, 'g'), (whole, attrs = '') => {
    ids.push(/\bid="([^"]+)"/.exec(attrs)?.[1] ?? '');
    return whole;
  });
  const keepId = ids[sel.part];
  if (keepId === undefined) return xml;

  let index = -1;
  let out = xml.replace(
    new RegExp(PART_RE.source, 'g'),
    (whole, attrs = '', body: string) => {
      index++;
      if (index !== sel.part) return '';
      let b = body;
      const staves = Number(/<staves>(\d+)<\/staves>/.exec(b)?.[1] ?? 1);
      if (sel.staff && staves > 1) {
        const staff = sel.staff;
        b = b
          .replace(NOTE_RE, (note) => {
            const s = Number(/<staff>(\d+)<\/staff>/.exec(note)?.[1] ?? 1);
            if (s === staff) return note.replace(/\s*<staff>\d+<\/staff>/, '');
            if (/<chord\s*\/>/.test(note) || /<grace\b/.test(note)) return '';
            const dur = /<duration>(\d+)<\/duration>/.exec(note)?.[1];
            return dur ? `<forward><duration>${dur}</duration></forward>` : '';
          })
          .replace(/<direction\b[\s\S]*?<\/direction>/g, (dir) => {
            const s = /<staff>(\d+)<\/staff>/.exec(dir)?.[1];
            if (s && Number(s) !== staff) return '';
            return dir.replace(/\s*<staff>\d+<\/staff>/, '');
          })
          .replace(/\s*<staves>\d+<\/staves>/g, '')
          .replace(
            /<clef\b([^>]*)>([\s\S]*?)<\/clef>/g,
            (_m, a: string, inner: string) => {
              const n = Number(/number="(\d+)"/.exec(a)?.[1] ?? 1);
              return n === staff ? `<clef>${inner}</clef>` : '';
            }
          )
          .replace(/\s*<staff-details\b[\s\S]*?<\/staff-details>/g, '');
      }
      if (sel.topNote) b = topNotes(firstVoice(b));
      return `<part${attrs}>${b}</part>`;
    }
  );

  // part-list: only the kept part, no groups
  out = out.replace(
    /<part-list>([\s\S]*?)<\/part-list>/,
    (_m, list: string) => {
      const kept = (
        list.match(/<score-part\b[^>]*>[\s\S]*?<\/score-part>/g) ?? []
      ).filter((sp) =>
        new RegExp(
          `\\bid="${keepId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`
        ).test(sp)
      );
      return `<part-list>${kept.join('')}</part-list>`;
    }
  );
  return out;
}

/**
 * Keep one voice when a staff carries several (two choir voices on a staff,
 * a melody over held notes): the lowest-numbered one, which engravers use for
 * the upper line. The others become <forward> so the timing is unchanged.
 */
function firstVoice(body: string): string {
  const voiceOf = (note: string) =>
    /<voice>([^<]+)<\/voice>/.exec(note)?.[1] ?? '1';
  const voices = new Set<string>();
  for (const note of body.match(NOTE_RE) ?? [])
    if (PITCH_RE.test(note)) voices.add(voiceOf(note));
  if (voices.size <= 1) return body;
  const keep = [...voices].sort(
    (a, b) => (Number(a) || 0) - (Number(b) || 0)
  )[0];
  return body.replace(NOTE_RE, (note) => {
    if (voiceOf(note) === keep) return note;
    if (/<chord\s*\/>/.test(note) || /<grace\b/.test(note)) return '';
    const dur = /<duration>(\d+)<\/duration>/.exec(note)?.[1];
    return dur ? `<forward><duration>${dur}</duration></forward>` : '';
  });
}

/** In one part body, reduce every chord to its highest note. */
function topNotes(body: string): string {
  interface Tok {
    start: number;
    end: number;
    text: string;
    chord: boolean;
    midi: number | null;
  }
  const toks: Tok[] = [];
  const re = new RegExp(NOTE_RE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const p = readPitch(m[0]);
    toks.push({
      start: m.index,
      end: m.index + m[0].length,
      text: m[0],
      chord: /<chord\s*\/>/.test(m[0]),
      midi: p ? pitchToMidi(p) : null,
    });
  }
  const replace = new Map<number, string>();
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].chord) continue;
    let j = i + 1;
    while (j < toks.length && toks[j].chord) j++;
    if (j === i + 1) continue;
    let top = i;
    for (let k = i + 1; k < j; k++)
      if ((toks[k].midi ?? -1) > (toks[top].midi ?? -1)) top = k;
    for (let k = i; k < j; k++)
      replace.set(
        k,
        k === top ? toks[k].text.replace(/\s*<chord\s*\/>/, '') : ''
      );
    i = j - 1;
  }
  if (replace.size === 0) return body;
  let out = '';
  let pos = 0;
  toks.forEach((t, k) => {
    out +=
      body.slice(pos, t.start) + (replace.has(k) ? replace.get(k) : t.text);
    pos = t.end;
  });
  return out + body.slice(pos);
}

// ------------------------------------------------------------------ range

export interface WrittenRange {
  /** lowest written note, MIDI */
  low: number;
  /** highest written note, MIDI */
  high: number;
}

/** Alto saxophone, written: low B-flat (Bb3) to high F-sharp (F#6). */
export const ALTO_SAX_RANGE: WrittenRange = { low: 58, high: 90 };

/** B-flat trumpet, written: low F-sharp below the staff (F#3) to high C (C6). */
export const TRUMPET_RANGE: WrittenRange = { low: 54, high: 84 };

/** B-flat clarinet, written: low E below the staff (E3) to C7. */
export const CLARINET_RANGE: WrittenRange = { low: 52, high: 96 };

/** Horn in F, written (treble clef): F-sharp 2 to high C (C6). */
export const HORN_RANGE: WrittenRange = { low: 42, high: 84 };

export interface RangeFit {
  /** octaves to add to the interval */
  octaves: number;
  below: number;
  above: number;
}

/** How many notes fall outside the range when shifted by `semitones`. */
export function outOfRange(
  midis: number[],
  semitones: number,
  range: WrittenRange
): { below: number; above: number } {
  let below = 0;
  let above = 0;
  for (const n of midis) {
    const w = n + semitones;
    if (w < range.low) below++;
    else if (w > range.high) above++;
  }
  return { below, above };
}

/**
 * The octave that keeps the most notes inside the instrument's range. On a
 * tie the sounding octave of the original wins, then the octave below.
 */
export function fitOctave(
  midis: number[],
  chromatic: number,
  range: WrittenRange
): RangeFit {
  let best: RangeFit | null = null;
  for (const octaves of [0, -1, 1, -2, 2]) {
    const { below, above } = outOfRange(midis, chromatic + 12 * octaves, range);
    if (!best || below + above < best.below + best.above)
      best = { octaves, below, above };
  }
  return best ?? { octaves: 0, below: 0, above: 0 };
}

/**
 * The interval for a plain "N semitones" request (the generic transposer):
 * the diatonic size that lands in the key with the fewest accidentals.
 */
export function intervalForSemitones(
  semitones: number,
  sourceFifths: number
): Interval {
  const base = Math.round((semitones * 7) / 12);
  let best: Interval = { diatonic: base, chromatic: semitones };
  let bestAbs = Infinity;
  for (const diatonic of [base, base - 1, base + 1]) {
    const f = Math.abs(sourceFifths + 7 * semitones - 12 * diatonic);
    if (f < bestAbs) {
      best = { diatonic, chromatic: semitones };
      bestAbs = f;
    }
  }
  return best;
}
