import test from 'node:test';
import assert from 'node:assert/strict';
import { findMentions } from '../src/mentions.ts';

const people = [
  { id: 'ann', name: 'Ann' },
  { id: 'annlee', name: 'Ann Lee' },
  { id: 'bogdan', name: 'Bogdan Popa' },
  { id: 'sam1', name: 'Sam One' },
  { id: 'sam2', name: 'Sam Two' },
  { id: 'bot', name: 'web-dev' },
  { id: 'mail', name: 'jo@example.com' },
  { id: 'ro', name: 'Ștefan (QA)' },
];
const found = (md: string) => findMentions(md, people).sort();

test('full names, any case, next to punctuation', () => {
  assert.deepEqual(found('Hi @Ann, and @WEB-DEV.'), ['ann', 'bot']);
  assert.deepEqual(found('(@Ann Lee) please'), ['annlee']);
  assert.deepEqual(found('**@Ann Lee** and @Ann'), ['ann', 'annlee']);
  assert.deepEqual(found('@jo@example.com and @ștefan (qa)'), ['mail', 'ro']);
});

test('a first name works when only one member has it', () => {
  assert.deepEqual(found('@bogdan?'), ['bogdan']);
  assert.deepEqual(found('@Sam?'), []);
  assert.deepEqual(found('@Sam Two?'), ['sam2']);
});

test('not addresses, longer words, code or quotes', () => {
  assert.deepEqual(found('me@ann.dev @Anna @ann-marie x/@ann Ann'), []);
  assert.deepEqual(found('`@Ann` and\n```\n@Bogdan\n```\n> @web-dev said'), []);
  assert.deepEqual(found('```\n@Bogdan never closed'), []);
  assert.deepEqual(found('```\ncode\n```\n@Bogdan after it'), ['bogdan']);
});
