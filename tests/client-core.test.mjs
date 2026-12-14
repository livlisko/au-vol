import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizedKey, searchEntries, formulaEscape, retryDelay, mergeEntries, filterEntries, decodeRows, orderedOperations, shouldSubmitCapture, hasDistinctExample } from '../js/core-v2.js';

test('word keys normalize typography and one article while keeping accents significant', () => {
  assert.equal(normalizedKey('  «  LA   pêche  » '), 'pêche');
  assert.equal(normalizedKey('« “la pêche” »'), 'pêche');
  assert.equal(normalizedKey('L’éléphant'), 'éléphant');
  assert.equal(normalizedKey('un   été'), 'été');
  assert.equal(normalizedKey('le la pêche'), 'la pêche');
  assert.equal(normalizedKey('la pe\u0302che'), 'pêche');
  assert.notEqual(normalizedKey('pêche'), normalizedKey('peche'));
  assert.equal(normalizedKey('lesquels'), 'lesquels');
});

test('search covers word, translation, example, show and ignores accents', () => {
  const entries = [
    { id: '1', word: 'la pêche', translation: 'fishing', example: 'On y va.', show: 'Lupin' },
    { id: '2', word: 'partir', translation: 'to leave', example: 'C’était drôle.', show: 'Dix pour cent' },
  ];
  for (const query of ['peche', 'FISHING', 'lupin']) assert.deepEqual(searchEntries(entries, query).map(x => x.id), ['1']);
  for (const query of ['etait', 'Dix pour']) assert.deepEqual(searchEntries(entries, query).map(x => x.id), ['2']);
  assert.equal(searchEntries(entries, 'absent').length, 0);
});

test('formula escape handles only leading spreadsheet formula characters', () => {
  for (const value of ['=SUM(A1)', '+bonjour', '-ça', '@test']) assert.equal(formulaEscape(value), `'${value}`);
  for (const value of ['le mot', ' =SUM(A1)', "'déjà", '', 12, null]) assert.equal(formulaEscape(value), value);
});

test('backoff is 2, 5, 15, 60 seconds then next open', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(retryDelay), [2000, 5000, 15000, 60000, null, null]);
});

test('server refresh replaces idle rows and preserves all unsent changes and deletes', () => {
  const server = [{ id: 'a', word: 'server a' }, { id: 'b', word: 'server b' }, { id: 'c', word: 'delete me' }];
  const cached = [{ id: 'a', word: 'local a' }, { id: 'b', word: 'old b' }, { id: 'd', word: 'offline', heard: 'offline' }];
  const operations = [
    { opId: '1', sequence: 1, action: 'update', payload: { id: 'a', fields: { word: 'local a' } } },
    { opId: '2', sequence: 2, action: 'delete', payload: { id: 'c' } },
    { opId: '3', sequence: 3, action: 'capture', payload: { id: 'd', heard: 'offline' } },
  ];
  const result = new Map(mergeEntries(server, cached, operations).map(x => [x.id, x]));
  assert.equal(result.get('a').word, 'local a');
  assert.equal(result.get('b').word, 'server b');
  assert.equal(result.has('c'), false);
  assert.equal(result.get('d').word, 'offline');
});

test('sort places undated originals after new captures and filters study states', () => {
  const entries = [{ id: 'a', word: 'a', added: '', study: 'New' }, { id: 'b', word: 'b', added: '2026-12-01T10:00:00Z', study: 'Known' }, { id: 'c', word: 'c', added: '2026-12-02T10:00:00Z', study: 'Learning' }];
  assert.deepEqual(filterEntries(entries).map(x => x.id), ['c', 'b', 'a']);
  assert.deepEqual(filterEntries(entries, { study: ['New', 'Learning'] }).map(x => x.id), ['c', 'a']);
});

test('compact rows follow returned field names rather than positional assumptions', () => {
  assert.deepEqual(decodeRows({ fields: ['word', 'id'], rows: [['la pêche', 'one']] }), [{ word: 'la pêche', id: 'one' }]);
  assert.deepEqual(orderedOperations([{ sequence: 3 }, { sequence: 1 }, { sequence: 2 }]).map(x => x.sequence), [1, 2, 3]);
});

test('newest sorting keeps every dated row before blanks, including dates before 1970', () => {
  const rows = [
    { id: 'blank', word: 'a', added: '' },
    { id: 'invalid', word: 'b', added: 'not a date' },
    { id: 'old', word: 'z', added: '1960-01-01T00:00:00Z' },
    { id: 'epoch', word: 'c', added: '1970-01-01T00:00:00Z' },
  ];
  assert.deepEqual(filterEntries(rows).map(row => row.id), ['epoch', 'old', 'blank', 'invalid']);
});

test('capture keyboard keeps multiline editing and composition separate from submit', () => {
  assert.equal(shouldSubmitCapture({ key: 'Enter' }), true);
  for (const event of [
    { key: 'Enter', shiftKey: true }, { key: 'Enter', isComposing: true },
    { key: 'Enter', keyCode: 229 }, { key: 'Enter', repeat: true }, { key: 'a' },
  ]) assert.equal(shouldSubmitCapture(event), false);
  assert.equal(shouldSubmitCapture({ key: 'Enter' }, true), false);
});

test('sentence examples repeated in older rows are suppressed without hiding distinct context', () => {
  assert.equal(hasDistinctExample({ word: 'On se retrouve après le dîner.', example: '  On se retrouve\naprès le dîner. ' }), false);
  assert.equal(hasDistinctExample({ word: 'Ça ira.', example: 'C\u0327a ira.' }), false);
  assert.equal(hasDistinctExample({ word: 'On se retrouve après le dîner.', example: 'On se retrouve après le dîner, devant la gare.' }), true);
  assert.equal(hasDistinctExample({ word: 'la gare', example: '' }), false);
});
