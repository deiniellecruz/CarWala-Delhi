import type { VoiceProfile } from '../audio/VoiceSynth';
import { LINES, SCRIPTED, type BarkEvent, type Calm, type Level, type Pair } from './barkLines';
import { VOICE_CLIPS } from './voiceClips';

export type { BarkEvent };

/**
 * NPC shouts in Hinglish (the lines are in barkLines.ts), shown as subtitles and voiced per character: each
 * kind of speaker (auto wala, bus conductor, aunty, kid…) has its own pitch,
 * pace and gravel. Every line, and every woman's form of a line, is
 * pre-recorded from its Devanagari in two Indian Hindi voices (Piper's Pratham
 * and Priyamvada, scripts/voices/build-voices.py; six characters in the HD
 * pack) and played from where the speaker stands (scripts/voice-check.ts says which
 * are not recorded yet: they are picked last). If a clip won't load, it is
 * spoken by Google's web text-to-speech in Hindi (Devanagari text, so it is
 * pronounced as Hindi), pitched per character. When that is off or
 * unreachable, an installed Indian browser voice (hi-IN or en-IN) is used;
 * with none, the line stays a subtitle only. Never a non-Indian voice: an
 * American voice or a formant synth reading Hinglish sounds wrong. Street
 * language has three levels: clean, Dilli (rude) and full gaali (strong
 * abuse, 18+).
 */

/**
 * How talkative the city is: a voice now and then, not a radio play. A line is of one of four kinds: `hit`, the
 * player has just done something to somebody; `near`, he nearly did, or is in the way; `row`, a fight or a
 * fright close by; `talk`, people with each other. Each kind says how much silence it wants first (s), how much
 * of the budget must be left, from how far off it is heard (m), how loud it is, and how far the engine and the
 * street drop meanwhile (1: not at all). Measured in the game 8 m off: 0.4 is as loud as the car driving along,
 * 0.18 less than the street with the engine idling.
 */
type Kind = 'hit' | 'near' | 'row' | 'talk';
const KINDS: Record<Kind, { gap: [number, number]; need: number; range: number; loud: number; duck: number }> = {
  hit: { gap: [0.3, 1], need: 0, range: 45, loud: 0.6, duck: 0.55 },
  near: { gap: [11, 20], need: 1, range: 30, loud: 0.4, duck: 0.7 },
  row: { gap: [3, 6], need: 1, range: 35, loud: 0.35, duck: 0.8 },
  talk: { gap: [16, 28], need: 2, range: 12, loud: 0.18, duck: 1 },
};
/** The budget: one more line every REFILL seconds, and SAVED of them at most (a crash after a quiet drive gets its shouting), down to one owed after a hit. */
const REFILL = 28, SAVED = 3;
/** Voices at once: one, or two when something has just been hit. */
const VOICES = 1, COMMOTION = 2;
/** A line heard in this session comes again only once all the others for its event have been heard, and after this long (s). */
const REPEAT = 900;
/** For this long after a shot (s) only hits and rows are spoken about, this loud. */
const GUNS = 2.5, UNDER_FIRE = 0.5;
/** How loud a scene's own lines are (Kidnap.ts), said in the car. */
const SCENE = 0.25;

const KIND: Record<BarkEvent, Kind> = {
  hit: 'hit', pedHit: 'hit', cowHit: 'hit', dogHit: 'hit', thelaHit: 'hit', chaatHit: 'hit', smash: 'hit',
  nearMiss: 'near', honkedAt: 'near', blocking: 'near', pedDodge: 'near', wrongWay: 'near', fast: 'near', splashed: 'near',
  fightShout: 'row', fightCrowd: 'row', fightScatter: 'row', crowd: 'row', help: 'row',
  greet: 'talk', bargain: 'talk', sell: 'talk', chai: 'talk', hail: 'talk', thanks: 'talk', admire: 'talk', ask: 'talk',
};
const CALM = new Set<string>(['greet', 'bargain', 'sell', 'chai', 'hail', 'crowd', 'help', 'thanks', 'admire', 'ask', 'splashed'] satisfies Calm[]);

/** Each line in Devanagari, for the voices that read it out (women's forms are added as they come up). */
export const HINDI: Record<string, string> = Object.fromEntries([...Object.values(LINES).flatMap((t) => Object.values(t).flat()), ...SCRIPTED]);

/** Interjections that can open a line, and tags that can close one (Roman, Devanagari). */
const OPEN: Record<Level, Pair[]> = {
  clean: [['Arre', 'अरे'], ['Oye', 'ओए'], ['Arre yaar', 'अरे यार'], ['Haaye', 'हाय'], ['Hey Bhagwan', 'हे भगवान'], ['Uff', 'उफ़'], ['O bhaisaab', 'ओ भाईसाब'], ['Hello', 'हेलो']],
  dilli: [['Abe', 'अबे'], ['Abe oye', 'अबे ओए'], ['Oye hero', 'ओए हीरो'], ['Abe sun', 'अबे सुन']],
  gaali: [['Abe bhenchod', 'अबे बहनचोद'], ['Teri maa ki', 'तेरी माँ की'], ['Abe chutiye', 'अबे चूतिये'], ['Abe lavde', 'अबे लौड़े'], ['Abe bhosdike', 'अबे भोसड़ीके'], ['Behen ke laude', 'बहन के लौड़े']],
};
const TAG: Record<Level, Pair[]> = {
  clean: [['Samjhe?', 'समझे?'], ['Hadd hai!', 'हद है!'], ['Kamaal hai!', 'कमाल है!'], ['Roz ka drama hai!', 'रोज़ का ड्रामा है!'], ['Dilli hai bhai, Dilli!', 'दिल्ली है भाई, दिल्ली!']],
  dilli: [['Pagal kahin ka!', 'पागल कहीं का!'], ['Chal nikal!', 'चल निकल!'], ['Bada aaya!', 'बड़ा आया!']],
  gaali: [['Bhosdike!', 'भोसड़ीके!'], ['Saala harami!', 'साला हरामी!'], ['Chutiya saala!', 'चूतिया साला!'], ['Kutte kamine!', 'कुत्ते कमीने!'], ['Bhenchod!', 'बहनचोद!']],
};

interface Character {
  name: string;
  voice: VoiceProfile;
}

const m = (f0: number, rate: number, rough: number): VoiceProfile => ({ f0, formant: 1, rate, rough, gender: 'm' });
const fem = (f0: number, rate: number, rough = 0.05): VoiceProfile => ({ f0, formant: 1.17, rate, rough, gender: 'f' });

/** Verb endings that change when a woman speaks: "main dekhta hoon" becomes "main dekhti hoon". */
const FEM_SPEAKER: [RegExp, string][] = [
  [/\b(\w+)ta (hoon|hu)\b/g, '$1ti $2'],
  [/\braha (hoon|hu)\b/g, 'rahi $1'],
  [/\bdunga\b/g, 'dungi'],
  [/\bjaaunga\b/g, 'jaaungi'],
  [/ता हूँ/g, 'ती हूँ'],
  [/रहा हूँ/g, 'रही हूँ'],
  [/दूँगा/g, 'दूँगी'],
  [/जाऊँगा/g, 'जाऊँगी'],
];
/** And when she's shouting at another woman (the women's street fights). */
const FEM_LISTENER: [RegExp, string][] = [
  [/\bjaanta nahi\b/g, 'jaanti nahi'],
  [/\bdikhata hai\b/g, 'dikhati hai'],
  [/\bseedha ho jaayega\b/g, 'seedhi ho jaayegi'],
  [/\bhero\b/g, 'heroine'],
  [/\bBada aaya\b/g, 'Badi aayi'],
  [/\bkahin ka\b/g, 'kahin ki'],
  [/\bKutte kamine\b/g, 'Kutiya kamini'],
  [/जानता नहीं/g, 'जानती नहीं'],
  [/दिखाता है/g, 'दिखाती है'],
  [/सीधा हो जाएगा/g, 'सीधी हो जाएगी'],
  [/हीरो/g, 'हीरोइन'],
  [/बड़ा आया/g, 'बड़ी आई'],
  [/कहीं का/g, 'कहीं की'],
  [/कुत्ते कमीने/g, 'कुतिया कमीनी'],
];
/** A line (Roman and Devanagari) as a woman says it, optionally to another woman. */
export function feminine(line: string, hindi: string, toHer: boolean): [string, string] {
  const rules = toHer ? [...FEM_SPEAKER, ...FEM_LISTENER] : FEM_SPEAKER;
  for (const [re, to] of rules) {
    line = line.replace(re, to);
    hindi = hindi.replace(re, to);
  }
  return [line, hindi];
}

/** Who shouts, by NPC kind; several kinds pick one of a few characters. */
const CHARACTERS: Record<string, Character[]> = {
  car: [{ name: 'Driver', voice: m(108, 1.0, 0.15) }, { name: 'Madam ji', voice: fem(205, 1.05) }],
  taxi: [{ name: 'Taxi driver', voice: m(115, 1.1, 0.25) }],
  hatch: [{ name: 'Driver', voice: m(118, 1.05, 0.1) }, { name: 'Madam ji', voice: fem(215, 1.1) }],
  omni: [{ name: 'Goonda', voice: m(104, 1.15, 0.4) }],
  seth: [{ name: 'Builder ji', voice: m(118, 1.12, 0.2) }],
  suv: [{ name: 'Bhaiya ji', voice: m(96, 0.95, 0.3) }],
  mpv: [{ name: 'Cab driver', voice: m(112, 1.05, 0.2) }, { name: 'Family uncle', voice: m(100, 0.95, 0.25) }],
  van: [{ name: 'Van wala', voice: m(124, 1.15, 0.3) }, { name: 'School van uncle', voice: m(102, 1.0, 0.25) }],
  auto: [{ name: 'Auto wala', voice: m(124, 1.25, 0.3) }],
  erick: [{ name: 'E-rickshaw wala', voice: m(118, 1.15, 0.2) }],
  bus: [{ name: 'Bus conductor', voice: m(96, 1.15, 0.45) }],
  tempo: [{ name: 'Tempo wala', voice: m(100, 1.05, 0.5) }],
  bike: [{ name: 'Bike wala', voice: m(132, 1.2, 0.1) }],
  cyclerick: [{ name: 'Rickshaw wala chacha', voice: m(112, 0.92, 0.35) }],
  thela: [{ name: 'Thelawala', voice: m(110, 1.15, 0.35) }],
  brawler: [{ name: 'Bhaiya ji', voice: m(100, 1.15, 0.4) }, { name: 'Ladka', voice: m(126, 1.2, 0.2) }, { name: 'Uncle ji', voice: m(94, 1.05, 0.45) }],
  // Women in a street fight: lower and rougher than the street's Aunty and Didi, shouting.
  brawlerF: [{ name: 'Aunty ji', voice: fem(196, 1.15, 0.22) }, { name: 'Didi', voice: fem(214, 1.2, 0.15) }, { name: 'Bhabhi ji', voice: fem(205, 1.12, 0.18) }],
  // The same women squaring up to a man (or ranting at the player): only her own verbs change.
  brawlerFM: [{ name: 'Aunty ji', voice: fem(196, 1.15, 0.22) }, { name: 'Didi', voice: fem(214, 1.2, 0.15) }, { name: 'Bhabhi ji', voice: fem(205, 1.12, 0.18) }],
  ped: [
    { name: 'Aunty', voice: fem(212, 1.12, 0.08) },
    { name: 'Uncle ji', voice: m(98, 0.95, 0.3) },
    { name: 'Chhotu', voice: { f0: 295, formant: 1.3, rate: 1.25, rough: 0, gender: 'f' } },
    { name: 'College wala', voice: m(128, 1.15, 0.05) },
    { name: 'Didi', voice: fem(228, 1.1) },
  ],
  lady: [{ name: 'Aunty', voice: fem(212, 1.05, 0.06) }, { name: 'Didi', voice: fem(228, 1.05) }],
  gent: [{ name: 'Uncle ji', voice: m(98, 0.95, 0.25) }, { name: 'Bhaiya', voice: m(120, 1.05, 0.1) }],
  cow: [{ name: 'Passer-by', voice: m(120, 1.05, 0.1) }, { name: 'Aunty', voice: fem(215, 1.1) }],
  dog: [{ name: 'Passer-by', voice: m(126, 1.1, 0.1) }, { name: 'Aunty', voice: fem(220, 1.12) }],
  chaat: [{ name: 'Golgappewala', voice: m(116, 1.2, 0.3) }],
};

/** Known male Indian voices (Edge, Windows, macOS); Chrome's Google हिन्दी is female. */
const isMale = (v: SpeechSynthesisVoice) => /\bmale\b|madhur|hemant|prabhat|ravi|rishi/i.test(v.name) && !/female/i.test(v.name);

export class Barks {
  /** clean: polite only; dilli: adds rude street lines; gaali: adds strong abuse (18+). */
  level: Level = 'dilli';
  subtitles = true;
  volume = 0.8;
  /**
   * Pre-recorded Indian Hindi voices (Piper: Pratham, male; Priyamvada, female),
   * played from where the speaker stands (set by the game once audio has started).
   * `loud`: see KINDS. Resolves to the clip length, or 0 if it couldn't play.
   */
  clipPlayer: ((url: string, rate: number, x?: number, z?: number, loud?: number) => Promise<number>) | null = null;
  /** 0..1 loudness at (x, z) for browser speech, which can't be positioned. */
  loudness: (x: number, z: number) => number = () => 1;
  /** Dip the car's own noise and the street's to `to` of what they are while a line plays. */
  duck: (seconds: number, to: number) => void = () => {};
  /** Browser speech failed (no audio engine behind the voices): subtitles only from now on. */
  private speechBroken = false;
  /** Google's free web text-to-speech (Hindi). Turned off after repeated load failures (offline, blocked). */
  online = true;
  private onlineFails = 0;
  private clip: HTMLAudioElement | null = null;
  /** Held so the browser doesn't garbage-collect the utterance mid-line (Chrome drops it otherwise). */
  utterance: SpeechSynthesisUtterance | null = null;
  private el: HTMLDivElement;
  private now = 0;
  /** Where the player is. */
  private me = { x: 0, z: 0 };
  private budget = SAVED;
  /** When each voice now speaking will be done; the last to finish; how long a silence is wanted this time (0..1 of its kind's). */
  private ends: number[] = [];
  private quietFrom = -100;
  private patience = 0.5;
  /** When each line of this session was last heard. */
  private heard = new Map<string, number>();
  private shotAt = -100;
  private rounds = 0;
  private hideTimer = 0;
  private voices: SpeechSynthesisVoice[] = [];

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'subtitle';
    document.body.append(this.el);
    const pick = () => {
      const vs = speechSynthesis?.getVoices?.() ?? [];
      // Indian voices only (hi-IN, en-IN): Hinglish read by an American voice sounds wrong. eSpeak
      // (Linux speech-dispatcher) lists a "Hindi" too, but it is a robot reading letters.
      this.voices = vs.filter((v) => /^(hi|en)[-_]IN$/i.test(v.lang) && !/espeak/i.test(v.name));
    };
    if ('speechSynthesis' in window) {
      pick();
      speechSynthesis.addEventListener?.('voiceschanged', pick);
    }
  }

  /** Whether lines are read by the browser's speech engine (an Indian voice is installed). */
  get usesBrowserSpeech() {
    return this.voices.length > 0 && !this.speechBroken;
  }

  private browserVoice(gender: 'm' | 'f') {
    const hi = this.voices.filter((v) => /^hi/i.test(v.lang));
    const pool = hi.length ? hi : this.voices;
    return pool.find((v) => isMale(v) === (gender === 'm')) ?? pool[0];
  }

  /** Whether another line may be said now (see KINDS). */
  private may(kind: Kind, urgent: boolean) {
    const k = KINDS[urgent ? 'hit' : kind], loud = urgent || kind === 'hit';
    if (this.budget < k.need || (this.now - this.shotAt < GUNS && (kind === 'near' || kind === 'talk'))) return false;
    if (this.ends.length) return loud && this.ends.length < COMMOTION;
    return this.now - this.quietFrom >= k.gap[0] + (k.gap[1] - k.gap[0]) * this.patience;
  }

  /** Somebody speaks for about `seconds`; returns what to call when it turns out to be a different time. */
  private speaks(seconds: number) {
    let end = this.now + seconds;
    this.ends.push(end);
    this.quietFrom = Math.max(this.quietFrom, end);
    this.budget = Math.max(-1, this.budget - 1);
    this.patience = Math.random();
    return (s: number) => {
      const i = this.ends.indexOf(end);
      if (i < 0) return;
      this.ends[i] = end = this.now + s;
      this.quietFrom = Math.max(...this.ends);
    };
  }

  /** Somebody with lines of his own (race rivals) wants to speak: false while others do; otherwise it counts as one of the city's lines. */
  take(seconds: number) {
    if (this.ends.length >= VOICES) return false;
    this.speaks(seconds);
    return true;
  }

  /**
   * A line for the event: one not heard in this session, if possible from the level asked for (and rather one
   * with a recording); then the one heard longest ago; none if that was only just now.
   */
  private pick(ev: BarkEvent, first: Level) {
    const levels: Level[] = this.level === 'gaali' ? ['gaali', 'dilli', 'clean'] : this.level === 'dilli' ? ['dilli', 'clean'] : ['clean'];
    let old: string | null = null;
    for (const l of [first, ...levels.filter((q) => q !== first)]) {
      const pool = LINES[l][ev] ?? [], fresh = pool.filter(([r]) => !this.heard.has(r)), voiced = fresh.filter(([r]) => VOICE_CLIPS[r]);
      const from = voiced.length ? voiced : fresh;
      if (from.length) return from[Math.floor(Math.random() * from.length)][0];
      for (const [r] of pool) if (old === null || this.heard.get(r)! < this.heard.get(old)!) old = r;
    }
    return old !== null && this.now - this.heard.get(old)! >= REPEAT ? old : null;
  }

  /** Has somebody shout a line for an event at (x, z), if the city hasn't been talking too much. `urgent`: as if he had been hit. */
  say(ev: BarkEvent, speaker: string, urgent = false, x?: number, z?: number) {
    const kind = KIND[ev], k = KINDS[kind];
    if (!this.may(kind, urgent)) return;
    if (x !== undefined && z !== undefined && Math.hypot(x - this.me.x, z - this.me.z) > k.range) return;
    const rude = this.level !== 'clean' && LINES.dilli[ev], strong = this.level === 'gaali' && LINES.gaali[ev], r = Math.random();
    // Gaali mode: mostly strong abuse; Dilli mode: mostly rude; always some clean lines.
    const base = this.pick(ev, strong && r < 0.6 ? 'gaali' : rude && r < (strong ? 0.82 : 0.6) ? 'dilli' : 'clean');
    if (!base) return;
    this.heard.set(base, this.now);
    const loud = k.loud * (this.now - this.shotAt < GUNS ? UNDER_FIRE : 1);
    // Sometimes an interjection in front or a tag after, from the same register (or milder).
    let line = base, hindi = HINDI[base] ?? base;
    const reg = (this.level === 'gaali' && Math.random() < 0.5 ? 'gaali' : this.level !== 'clean' && Math.random() < 0.6 ? 'dilli' : 'clean') as Level;
    const roll = CALM.has(ev) ? 0.5 : Math.random();
    const startsWithCall = /^(Arre|Oye|Abe|Haaye|Hey|Uff|Teri|Behen|Hat ja)/i.test(base);
    if (roll < 0.28 && !startsWithCall) {
      const [o, oh] = OPEN[reg][Math.floor(Math.random() * OPEN[reg].length)];
      line = `${o}, ${base.charAt(0).toLowerCase()}${base.slice(1)}`;
      hindi = `${oh}, ${hindi}`;
    } else if (roll > 0.78) {
      const [t, th] = TAG[reg][Math.floor(Math.random() * TAG[reg].length)];
      line = `${base} ${t}`;
      hindi = `${hindi} ${th}`;
    }
    // Recorded lines keep their recorded voice: no opener or tag that the clip doesn't have.
    if (VOICE_CLIPS[base] && this.clipPlayer) {
      line = base;
      hindi = HINDI[base] ?? base;
    }
    const cast = CHARACTERS[speaker] ?? CHARACTERS.ped;
    const who = cast[Math.floor(Math.random() * cast.length)];
    // A woman speaking (and, in a women's fight, to another woman): Hindi verbs say so. Those
    // forms are recorded too, in the female voices (scripts/voices/lines.py makes the same change).
    if (who.voice.gender === 'f') [line, hindi] = feminine(line, hindi, speaker === 'brawlerF');
    HINDI[line] = hindi;
    const timed = this.speaks(0.5 + line.length * 0.05);
    if (this.subtitles) {
      this.el.innerHTML = `<b>${who.name}:</b> ${line}`;
      this.el.classList.add('show');
      this.hideTimer = 2.8;
    }
    if (this.volume <= 0) return;
    const id = VOICE_CLIPS[line];
    if (id && this.clipPlayer) {
      void this.speakClip(id, line, who, x, z, loud, k.duck, timed);
      return;
    }
    if (!id && CALM.has(ev)) return;
    if (this.online && this.speakOnline(line, who, x, z, loud, k.duck)) return;
    this.speakLocal(line, who, x, z, loud, k.duck);
  }

  /** Says one particular line, whoever else is talking (a scene's: Kidnap.ts). */
  line(line: string, speaker: string) {
    const who = (CHARACTERS[speaker] ?? CHARACTERS.ped)[0];
    const timed = this.speaks(0.5 + line.length * 0.05);
    if (this.subtitles) {
      this.el.innerHTML = `<b>${who.name}:</b> ${line}`;
      this.el.classList.add('show');
      this.hideTimer = 3.2;
    }
    if (this.volume <= 0) return;
    const id = VOICE_CLIPS[line];
    if (id && this.clipPlayer) void this.speakClip(id, line, who, undefined, undefined, SCENE, KINDS.hit.duck, timed);
    else if (!this.online || !this.speakOnline(line, who)) this.speakLocal(line, who);
  }

  /** The recorded clip in the speaker's voice; falls back to online/Indian browser speech if it won't load. */
  private async speakClip(id: string, line: string, who: Character, x: number | undefined, z: number | undefined, loud: number, duck: number, timed: (s: number) => void) {
    const v = who.voice;
    // One recording per gender; the character's own pitch and pace come from the playback rate,
    // kept within about ±2.5 semitones so the words stay natural.
    const rate = Math.max(0.87, Math.min(1.18, (v.f0 / (v.gender === 'm' ? 112 : 215)) ** 0.5 * (0.97 + v.rate * 0.03)));
    const len = await this.clipPlayer!(`${import.meta.env.BASE_URL}voices/${v.gender}/${id}.mp3`, rate, x, z, loud);
    if (len > 0) {
      timed(len);
      if (duck < 1) this.duck(len + 0.2, duck);
      this.hideTimer = Math.max(this.hideTimer, len + 0.6);
      return;
    }
    if (this.online && this.speakOnline(line, who, x, z, loud, duck)) return;
    this.speakLocal(line, who, x, z, loud, duck);
  }

  /**
   * Plays the line from Google's web TTS (the voice behind Translate's speaker
   * button) in an audio element. Its responses can't be read cross-origin, so
   * it can't be panned; the character comes from playback rate with pitch
   * correction off (deeper and slower for men, higher for kids) and loudness
   * from distance. Falls back to an Indian browser voice if the clip can't load.
   */
  private speakOnline(line: string, who: Character, x?: number, z?: number, loud = 1, duck = KINDS.hit.duck) {
    const text = HINDI[line] ?? line;
    const a = new Audio();
    a.preload = 'auto';
    const v = who.voice;
    // The Google Hindi voice is female (~215 Hz). Men drop ~3–4 semitones, women and kids rise with f0.
    // Kept within about ±3 semitones: bigger shifts smear the consonants and the line stops being clear.
    const rate = v.gender === 'm' ? 0.88 * (v.f0 / 110) ** 0.3 : (v.f0 / 215) ** 0.4;
    const el = a as HTMLAudioElement & { mozPreservesPitch?: boolean };
    el.preservesPitch = false;
    el.mozPreservesPitch = false;
    const pitch = Math.max(0.84, Math.min(1.2, rate * (0.96 + v.rate * 0.04)));
    // Shouts carry: anyone close enough to be heard is heard clearly (an <audio> element can't go above 1).
    a.volume = Math.min(1, this.volume * loud * (x === undefined || z === undefined ? 1 : Math.max(0.7, Math.min(1, this.loudness(x, z) * 1.6))));
    let failed = false;
    const fail = () => {
      if (failed) return;
      failed = true;
      if (++this.onlineFails >= 3) this.online = false;
      this.speakLocal(line, who, x, z, loud, duck);
    };
    a.onerror = fail;
    a.onplaying = () => {
      this.onlineFails = 0;
      const len = (isFinite(a.duration) ? a.duration : 1.5) / a.playbackRate;
      if (duck < 1) this.duck(len + 0.2, duck);
      this.hideTimer = Math.max(this.hideTimer, len + 0.6);
    };
    a.src = `https://translate.google.com/translate_tts?ie=UTF-8&tl=hi&client=tw-ob&q=${encodeURIComponent(text)}`;
    // Loading a source resets playbackRate to the default, so set both after src.
    a.defaultPlaybackRate = a.playbackRate = pitch;
    this.clip?.pause();
    this.clip = a;
    a.play().catch((e: DOMException) => {
      // Autoplay refusal (no gesture yet) isn't a network failure: just skip this line.
      if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') fail();
    });
    return true;
  }

  /** An installed Indian browser voice (hi-IN or en-IN) reads the line; with none, it stays a subtitle. */
  private speakLocal(line: string, who: Character, x?: number, z?: number, loud = 1, duck = KINDS.hit.duck) {
    if (!this.usesBrowserSpeech) return;
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    speechSynthesis.resume();
    const v = this.browserVoice(who.voice.gender);
    // A Hindi voice gets the Devanagari (read as Hindi); an Indian English one the Roman Hinglish.
    const u = new SpeechSynthesisUtterance(/^hi/i.test(v.lang) ? HINDI[line] ?? line : line);
    this.utterance = u;
    u.voice = v;
    u.lang = v.lang;
    u.rate = Math.min(1.6, 1.05 * who.voice.rate);
    // Browser voices have one timbre: pitch carries the character (low uncle, high kid).
    const base = who.voice.gender === 'm' ? (isMale(v) ? 1 : 0.62) : 1.05;
    u.pitch = Math.max(0.1, Math.min(2, base * (who.voice.f0 / (who.voice.gender === 'm' ? 110 : 215)) ** 0.8));
    u.volume = Math.min(1, this.volume * loud * (x === undefined || z === undefined ? 1 : Math.max(0.7, Math.min(1, this.loudness(x, z) * 1.6))));
    // Some systems list voices but have no engine behind them (Linux without
    // speech-dispatcher): no 'start' within a second means subtitles only from then on.
    let started = false;
    const broken = () => {
      if (started || this.speechBroken) return;
      this.speechBroken = true;
      speechSynthesis.cancel();
    };
    u.onstart = () => {
      started = true;
      if (duck < 1) this.duck(line.length * 0.07 + 0.5, duck);
    };
    u.onerror = (e) => {
      if (e.error !== 'interrupted' && e.error !== 'canceled') broken();
    };
    setTimeout(broken, 1200);
    speechSynthesis.speak(u);
  }

  /** The player is at (x, z); `rounds`: shots fired so far, by anybody. */
  update(dt: number, x: number, z: number, rounds = 0) {
    this.now += dt;
    this.me.x = x;
    this.me.z = z;
    if (rounds !== this.rounds) {
      this.rounds = rounds;
      this.shotAt = this.now;
    }
    this.budget = Math.min(SAVED, this.budget + dt / REFILL);
    for (let i = this.ends.length - 1; i >= 0; i--) if (this.ends[i] <= this.now) this.ends.splice(i, 1);
    if (this.hideTimer > 0 && (this.hideTimer -= dt) <= 0) this.el.classList.remove('show');
  }
}
