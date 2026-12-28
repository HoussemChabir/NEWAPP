// Pure reading engine: no DOM, no clock. Position is a single number, "beats elapsed",
// so speed changes keep their place and a rewind is a plain assignment.

export const REST_BEATS = 2;

const OPENERS = '«“‘"\'(\\[¿¡';
const OPEN_ONLY = /^[«“‘(\[¿¡]+$/;
// French puts a space before ? ! : ; and ». Those must not cost a beat of their own.
const CLOSE_ONLY = /^[?!:;,.…»”’"')\]؟،؛۔\-–—]+$/;
const CUE = new RegExp(`^([${OPENERS}]*)([\\^~])(.+)$`, 'u');
const SENTENCE_END = /[.!?…؟۔]["'»”’)\]\s]*$/u;
// ponytail: short title list, extend it if other abbreviations split sentences.
const TITLE = /(^|[^\p{L}])(M|MM|Mr|Mrs|Ms|Dr|Pr|St)\.$/u;

const endsSentence = text => SENTENCE_END.test(text) && !TITLE.test(text);

export function parse(source, preset = 'natural') {
  const raw = [];
  let sentence = 0, prefix = '', newLine = false, lastWord = null;

  for (const line of source.replace(/\|/g, ' | ').split('\n')) {
    for (const piece of line.split(/\s+/)) {
      if (!piece || /^[\^~]+$/.test(piece)) continue;
      if (piece === '|') { raw.push({ rest: true, text: 'Ⅱ', beats: REST_BEATS, sentence }); continue; }
      if (OPEN_ONLY.test(piece)) { prefix += piece + '\u00a0'; continue; }
      if (CLOSE_ONLY.test(piece) && lastWord) { lastWord.text += '\u00a0' + piece; continue; }

      const cue = piece.match(CUE);
      if (lastWord && (newLine || endsSentence(lastWord.text))) sentence++;
      newLine = false;
      lastWord = {
        rest: false,
        text: prefix + (cue ? cue[1] + cue[3] : piece),
        cue: cue ? (cue[2] === '^' ? 'lift' : 'lower') : null,
        beats: 1,
        sentence,
      };
      prefix = '';
      raw.push(lastWord);
    }
    newLine = true;
  }

  const tokens = [];
  raw.forEach((token, i) => {
    tokens.push(token);
    if (token.rest) return;
    const nextWord = raw.slice(i + 1, i + 8).find(t => !t.rest);
    if (!nextWord || nextWord.sentence === token.sentence) return;
    const rest = raw[i + 1].rest ? raw[i + 1] : null;
    if (preset === 'punchy' && rest) rest.beats = 1;
    if (preset === 'calm') {
      if (rest) rest.beats += 1;
      else tokens.push({ rest: true, text: 'Ⅱ', beats: 1, sentence: token.sentence });
    }
  });

  let total = 0;
  for (const token of tokens) { token.at = total; total += token.beats; }
  return { tokens, total, words: tokens.filter(t => !t.rest).length };
}

export const advance = (pos, ms, wpm, total) => Math.min(total, pos + (ms * wpm) / 60000);
export const duration = (total, wpm) => (total * 60000) / wpm;

// Index of the token being read, or tokens.length once the script is over.
export function locate({ tokens, total }, pos) {
  if (pos >= total) return tokens.length;
  let i = 0;
  while (i + 1 < tokens.length && tokens[i + 1].at <= pos) i++;
  return i;
}

// Start of the current sentence, or of the previous one when already near the start.
export function rewind(timeline, pos) {
  const { tokens } = timeline;
  if (!tokens.length) return 0;
  const { sentence } = tokens[Math.min(locate(timeline, pos), tokens.length - 1)];
  const startOf = n => tokens.find(t => !t.rest && t.sentence === n)?.at ?? 0;
  const start = startOf(sentence);
  return pos - start < 2 && sentence > 0 ? startOf(sentence - 1) : start;
}

export const direction = text =>
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(text.match(/\p{L}/u)?.[0] ?? '') ? 'rtl' : 'ltr';

// ---- Script editing helpers: they return new text, the caller keeps the old one for undo.

export function suggestPauses(source) {
  return source.replace(
    /([.!?…;:؟؛۔]+(?:["”’)\]]|[ \u00a0\u202f]*»)*)(?=\s+[^\s|»?!:;.])/gu,
    (match, _group, offset) => (TITLE.test(source.slice(0, offset) + match) ? match : match + ' |'),
  );
}

function wordAt(text, caret) {
  const inWord = c => c !== undefined && !/[\s|]/.test(c);
  let start = caret, end = caret;
  while (start > 0 && inWord(text[start - 1])) start--;
  while (inWord(text[end])) end++;
  return start === end ? null : { start, end };
}

export function toggleCue(text, caret, mark) {
  const word = wordAt(text, caret);
  if (!word) return null;
  const body = text.slice(word.start, word.end);
  const [, open, current, rest] = body.match(new RegExp(`^([${OPENERS}]*)([\\^~]?)(.*)$`, 'u'));
  const next = open + (current === mark ? '' : mark) + rest;
  return { text: text.slice(0, word.start) + next + text.slice(word.end), caret: word.start + next.length };
}

export function addPause(text, caret) {
  const at = wordAt(text, caret)?.end ?? caret;
  const after = text.slice(at);
  const insert = ' |' + (/^\s/.test(after) || !after ? '' : ' ');
  return { text: text.slice(0, at) + insert + after, caret: at + insert.length };
}

// ---- Ribbon layout: the current word is always centred on x = 0.
// Distant words go first; type shrinks only to keep one upcoming word visible.

export function arrange({ current, previous = 0, upcoming = [], width, gap = 14, minScale = 0.72 }) {
  const half = width / 2;
  let scale = 1;
  if (upcoming.length) scale = Math.max(minScale, Math.min(1, (half - gap) / (current / 2 + upcoming[0])));
  scale = Math.min(scale, width / current);

  const edge = (current * scale) / 2;
  const next = [];
  let right = edge;
  for (const w of upcoming) {
    const size = w * scale;
    if (right + gap + size > half + 0.5) break;
    next.push(right + gap + size / 2);
    right += gap + size;
  }
  const back = previous * scale;
  return { scale, next, previous: previous && edge + gap + back <= half ? -(edge + gap + back / 2) : null };
}
