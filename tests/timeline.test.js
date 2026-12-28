import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parse, advance, duration, locate, rewind, direction, suggestPauses, toggleCue, addPause, arrange,
} from '../timeline.js';

const texts = tl => tl.tokens.map(t => t.text);

test('markers become cues and rests, and the words stay intact', () => {
  const tl = parse('Look at the ^camera? | Let it ~settle.');
  assert.deepEqual(texts(tl), ['Look', 'at', 'the', 'camera?', 'Ⅱ', 'Let', 'it', 'settle.']);
  assert.equal(tl.tokens[3].cue, 'lift');
  assert.equal(tl.tokens[7].cue, 'lower');
  assert.equal(tl.words, 7);
  assert.equal(tl.total, 9);
  assert.deepEqual(texts(parse('one|two')), ['one', 'Ⅱ', 'two']);
});

test('at 160 WPM a beat lasts 375 ms and a rest 750 ms', () => {
  assert.equal(duration(1, 160), 375);
  const tl = parse('one | two');
  let pos = advance(0, 375, 160, tl.total);
  assert.equal(tl.tokens[locate(tl, pos)].rest, true);
  pos = advance(pos, 749, 160, tl.total);
  assert.equal(tl.tokens[locate(tl, pos)].rest, true);
  pos = advance(pos, 1, 160, tl.total);
  assert.equal(tl.tokens[locate(tl, pos)].text, 'two');
});

test('a speed change keeps the fractional position', () => {
  const tl = parse('one two three four');
  let pos = advance(0, 187.5, 160, tl.total);
  assert.equal(pos, 0.5);
  pos = advance(pos, 115, 260, tl.total);
  assert.equal(locate(tl, pos), 0);
  pos = advance(pos, 1, 260, tl.total);
  assert.equal(locate(tl, pos), 1);
});

test('position stops at the end of the script', () => {
  const tl = parse('one two');
  assert.equal(locate(tl, advance(0, 60000, 160, tl.total)), tl.tokens.length);
});

test('rewind goes to the sentence start, then to the previous sentence', () => {
  const tl = parse('One two three four. | Five six seven eight.');
  assert.equal(rewind(tl, 9.5), 6);
  assert.equal(rewind(tl, 6.5), 0);
  assert.equal(rewind(tl, 0.5), 0);
  assert.equal(rewind(tl, tl.total), 6);
});

test('French spaced punctuation does not cost a beat', () => {
  const tl = parse('Quoi ? Il a dit : « ^bonjour » !');
  assert.deepEqual(texts(tl), ['Quoi\u00a0?', 'Il', 'a', 'dit\u00a0:', '«\u00a0bonjour\u00a0»\u00a0!']);
  assert.equal(tl.tokens[4].cue, 'lift');
  assert.equal(tl.tokens[1].sentence, 1);
});

test('a title is not the end of a sentence', () => {
  assert.equal(parse('Voici M. Dupont. Bonjour').tokens.at(-1).sentence, 1);
});

test('Arabic keeps its text, its sentences and its direction', () => {
  const tl = parse('هل تنظر إلى ^الكاميرا؟ نعم، iPhone 15.');
  assert.equal(tl.tokens[3].text, 'الكاميرا؟');
  assert.equal(tl.tokens[4].sentence, 1);
  assert.equal(direction('«هل» yes'), 'rtl');
  assert.equal(direction('123 Bonjour هل'), 'ltr');
});

test('presets only change rests between sentences', () => {
  const beats = p => parse('A b. | C, | d. E', p).tokens.map(t => t.beats);
  assert.deepEqual(beats('natural'), [1, 1, 2, 1, 2, 1, 1]);
  assert.deepEqual(beats('punchy'), [1, 1, 1, 1, 2, 1, 1]);
  assert.deepEqual(beats('calm'), [1, 1, 3, 1, 2, 1, 1, 1]);
});

test('empty and marker-only scripts are harmless', () => {
  for (const s of ['', '  \n ', '^ ~', '|']) assert.equal(parse(s).words, 0);
  assert.equal(rewind(parse(''), 0), 0);
});

test('suggested pauses follow punctuation once, and skip titles', () => {
  assert.equal(suggestPauses('Quoi ? Oui. | M. X dit : « Non. » Fin.'), 'Quoi ? | Oui. | M. X dit : | « Non. » | Fin.');
  const once = suggestPauses('Hi. "You" there. Ok');
  assert.equal(once, 'Hi. | "You" there. | Ok');
  assert.equal(suggestPauses(once), once);
});

test('cue buttons mark, switch and unmark the word at the caret', () => {
  const lifted = toggleCue('say hello now', 6, '^');
  assert.equal(lifted.text, 'say ^hello now');
  assert.equal(toggleCue(lifted.text, 6, '~').text, 'say ~hello now');
  assert.equal(toggleCue(lifted.text, 6, '^').text, 'say hello now');
  assert.equal(toggleCue('a  b', 2, '^'), null);
  assert.equal(addPause('say hello now', 6).text, 'say hello | now');
});

test('ribbon drops distant words before shrinking, and long words fit', () => {
  const roomy = arrange({ current: 100, previous: 60, upcoming: [60, 40, 30], width: 600 });
  assert.equal(roomy.scale, 1);
  assert.equal(roomy.next.length, 3);
  const tight = arrange({ current: 100, previous: 60, upcoming: [60, 90, 80], width: 360 });
  assert.equal(tight.scale, 1);
  assert.equal(tight.next.length, 1);
  const crowded = arrange({ current: 200, upcoming: [100], width: 360 });
  assert.ok(crowded.scale < 1);
  assert.equal(crowded.next.length, 1);
  const huge = arrange({ current: 900, previous: 50, upcoming: [50], width: 360 });
  assert.ok(900 * huge.scale <= 360);
  assert.equal(huge.previous, null);
});
