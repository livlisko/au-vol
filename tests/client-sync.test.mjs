import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../js/store-v2.js';
import { SyncEngine } from '../js/sync-v2.js';

const response = body => ({ ok: true, json: async () => body });
const entry = (id, fields = {}) => ({ id, word: 'la pêche', translation: 'fishing', status: 'ok', study: 'New', lookups: 1, ...fields });

async function fixture(handler, initial = {}) {
  let time = Date.parse('2026-12-10T12:00:00Z');
  let serial = 0;
  const requests = [];
  const results = [];
  const store = new MemoryStore({ settings: { key: 'test-only-token' }, ...initial });
  const engine = new SyncEngine({ store, endpoint: 'https://example.test/exec', autoFlush: false,
    now: () => time, makeId: () => `id-${++serial}`, onResult: item => results.push(item),
    fetch: async (url, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
      assert.equal(options.headers['Content-Type'], 'text/plain;charset=utf-8');
      return response(await handler(body, requests.length));
    },
  });
  await engine.init();
  return { engine, store, requests, results, advance: ms => { time += ms; } };
}

test('capture is durable locally before network and every operation sends in sequence', async () => {
  const f = await fixture(body => ({ ok: true, entry: entry(body.id, body.action === 'update' ? body.fields : {}) }));
  const capture = await f.engine.enqueue('capture', { heard: 'peche', show: 'Lupin' });
  await f.engine.enqueue('update', { id: capture.payload.id, fields: { translation: 'a peach' } });
  assert.equal(f.requests.length, 0);
  assert.equal((await f.store.read()).outbox.length, 2);
  assert.equal(f.engine.state.entries[0].translation, 'a peach');
  await Promise.all([f.engine.flush(), f.engine.flush()]);
  assert.deepEqual(f.requests.map(x => x.action), ['capture', 'update']);
  assert.equal(f.engine.state.outbox.length, 0);
  assert.equal(f.engine.state.entries[0].translation, 'a peach');
  assert.notEqual(f.requests[0].opId, f.requests[1].opId);
});

test('failed first operation blocks later sends and retains the same idempotency IDs across backoff', async () => {
  const f = await fixture(() => { throw new TypeError('Network unavailable'); });
  const first = await f.engine.enqueue('capture', { heard: 'bonjour' });
  await f.engine.enqueue('capture', { heard: 'salut' });
  const delays = [2000, 5000, 15000, 60000];
  for (let i = 0; i < 5; i++) {
    await f.engine.flush();
    assert.equal(f.requests.length, i + 1);
    assert.equal(f.requests.at(-1).id, first.payload.id);
    assert.equal(f.requests.at(-1).opId, first.opId);
    await f.engine.flush();
    assert.equal(f.requests.length, i + 1);
    if (i < 4) f.advance(delays[i]);
  }
  assert.equal(f.engine.state.outbox[0].nextAttempt, null);
  assert.equal(f.engine.state.outbox.length, 2);
  await f.engine.retry();
  assert.equal(f.requests.length, 6);
});

test('busy uses backoff; unauthorized exposes setup; bad_request is visible and retained', async () => {
  for (const code of ['busy', 'unauthorized', 'bad_request']) {
    const f = await fixture(() => ({ ok: false, error: { code, message: `Example ${code}` } }));
    await f.engine.enqueue('capture', { heard: 'peche' });
    await f.engine.flush();
    assert.equal(f.engine.state.outbox.length, 1);
    assert.equal(f.engine.status().lastError.code, code);
    assert.equal(f.engine.status().needsKey, code === 'unauthorized');
    assert.equal(f.engine.state.outbox[0].blocked, code === 'bad_request');
    if (code === 'busy') assert.equal(f.engine.state.outbox[0].attempts, 1);
  }
});

test('saved pending translation is acknowledged without dropping its word', async () => {
  const f = await fixture(body => ({ ok: false, error: { code: 'translation_failed', message: 'Saved for retry' }, entry: entry(body.id, { word: body.heard, status: 'pending' }) }));
  await f.engine.enqueue('capture', { heard: 'peche' });
  await f.engine.flush();
  assert.equal(f.engine.state.outbox.length, 0);
  assert.equal(f.engine.state.entries[0].word, 'peche');
  assert.equal(f.engine.state.entries[0].status, 'pending');
  assert.equal(f.results.length, 1);
});

test('duplicate replaces temporary row, remaps later edits and does not undo an existing word', async () => {
  const f = await fixture(body => body.action === 'capture'
    ? { ok: true, duplicateOf: 'existing', entry: entry('existing', { lookups: 2 }) }
    : { ok: true, entry: entry(body.id, body.fields || {}) }, { entries: [entry('existing')] });
  const capture = await f.engine.enqueue('capture', { heard: 'peche' });
  await f.engine.enqueue('update', { id: capture.payload.id, fields: { show: 'Lupin' } });
  await f.engine.enqueue('delete', { id: capture.payload.id, undoCapture: true });
  await f.engine.flush();
  assert.deepEqual(f.requests.map(x => x.action), ['capture', 'update']);
  assert.equal(f.requests[1].id, 'existing');
  assert.deepEqual(f.engine.state.entries.map(x => x.id), ['existing']);
  assert.equal(f.engine.state.entries[0].show, 'Lupin');
  const skipped = await f.engine.enqueue('delete', { id: capture.payload.id, undoCapture: true });
  assert.equal(skipped.skipped, true);
  assert.equal(f.engine.state.entries.length, 1);
});

test('acknowledging a capture retains an edit made while its network call is in flight', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const f = await fixture(async body => {
    if (body.action === 'capture') { await gate; return { ok: true, entry: entry(body.id) }; }
    return { ok: false, error: { code: 'busy', message: 'Later' } };
  });
  const capture = await f.engine.enqueue('capture', { heard: 'peche' });
  const flushing = f.engine.flush();
  await new Promise(resolve => setImmediate(resolve));
  await f.engine.enqueue('update', { id: capture.payload.id, fields: { translation: 'a peach' } });
  release();
  await flushing;
  assert.equal(f.engine.state.entries[0].translation, 'a peach');
  assert.equal(f.engine.state.outbox.length, 1);
  assert.equal(f.engine.state.outbox[0].action, 'update');
});

test('refresh merges current pending edits and deletes against a compact server list', async () => {
  const f = await fixture(body => body.action === 'list'
    ? { ok: true, fields: ['id', 'word', 'translation'], rows: [['a', 'server a', 'server'], ['b', 'server b', 'server'], ['c', 'deleted', 'server']], categories: ['Body'], recentShows: ['Lupin'] }
    : { ok: false, error: { code: 'bad_request', message: 'Needs correction' } },
  { entries: [entry('a'), entry('b'), entry('c')], settings: { key: 'test-only-token' } });
  await f.engine.enqueue('update', { id: 'a', fields: { word: 'edited locally' } });
  await f.engine.enqueue('delete', { id: 'c' });
  await f.engine.refresh();
  assert.equal(f.engine.state.entries.find(x => x.id === 'a').word, 'edited locally');
  assert.equal(f.engine.state.entries.find(x => x.id === 'b').word, 'server b');
  assert.equal(f.engine.state.entries.some(x => x.id === 'c'), false);
  assert.equal(f.engine.state.settings.lastError.code, 'bad_request');
  assert.deepEqual(f.engine.state.settings.categories, ['Body']);
});

test('deleted prior capture acknowledgement cannot resurrect a removed word', async () => {
  const f = await fixture(body => ({ ok: true, deleted: true, id: body.id }));
  await f.engine.enqueue('capture', { heard: 'peche' });
  await f.engine.flush();
  assert.equal(f.engine.state.entries.length, 0);
  assert.equal(f.engine.state.outbox.length, 0);
});

test('repair retains bad-request operation ID and continues ordered sync', async () => {
  const f = await fixture(body => body.heard.length > 2000
    ? { ok: false, error: { code: 'bad_request', message: 'Too long' } }
    : { ok: true, entry: entry(body.id) });
  const op = await f.engine.enqueue('capture', { heard: 'x'.repeat(2001) });
  await f.engine.flush();
  await f.engine.repairOperation(op.opId, { heard: 'peche' });
  await f.engine.flush();
  assert.equal(f.requests[1].opId, op.opId);
  assert.equal(f.engine.state.outbox.length, 0);
});

test('store transaction failure leaves both cache and outbox untouched', async () => {
  const store = new MemoryStore();
  await assert.rejects(store.mutate(state => { state.entries.push(entry('one')); throw new Error('No space'); }));
  assert.deepEqual(await store.read(), { entries: [], outbox: [], settings: {} });
});

test('a pending-sweep alias returned on edit remaps later operations and protects Undo', async () => {
  const f = await fixture(body => ({ ok: true, duplicateOf: 'keeper', entry: entry('keeper', { show: 'Lupin', ...(body.fields || {}) }) }), { entries: [entry('pending', { status: 'pending' }), entry('keeper')] });
  await f.engine.enqueue('update', { id: 'pending', fields: { show: 'Lupin' } });
  await f.engine.enqueue('study', { id: 'pending', result: 'known' });
  await f.engine.enqueue('delete', { id: 'pending', undoCapture: true });
  await f.engine.flush();
  assert.deepEqual(f.requests.map(x => [x.action, x.id]), [['update', 'pending'], ['study', 'keeper']]);
  assert.deepEqual(f.engine.state.entries.map(x => x.id), ['keeper']);
  assert.equal(f.engine.state.outbox.length, 0);
});

test('Undo sends its intent so the server can protect a word merged by a pending sweep', async () => {
  const f = await fixture(body => {
    assert.equal(body.undoCapture, true);
    return { ok: true, duplicateOf: 'keeper', entry: entry('keeper') };
  }, { entries: [entry('pending', { status: 'pending' }), entry('keeper')] });
  await f.engine.enqueue('delete', { id: 'pending', undoCapture: true });
  await f.engine.flush();
  assert.deepEqual(f.engine.state.entries.map(x => x.id), ['keeper']);
  assert.equal(f.engine.state.outbox.length, 0);
});

test('an explicit redirected deletion removes both the old pending row and cached survivor', async () => {
  const f = await fixture(() => ({ ok: true, id: 'keeper', deleted: true }), { entries: [entry('pending', { status: 'pending' }), entry('keeper')] });
  await f.engine.enqueue('delete', { id: 'pending' });
  await f.engine.flush();
  assert.equal(f.engine.state.entries.length, 0);
  assert.equal(f.engine.state.outbox.length, 0);
});

test('a stale list cannot undo captures, edits or deletions acknowledged while it was in flight', async () => {
  let release;
  let started;
  const gate = new Promise(resolve => { release = resolve; });
  const begun = new Promise(resolve => { started = resolve; });
  const f = await fixture(async body => {
    if (body.action === 'list') { started(); await gate; return { ok: true, entries: [entry('edit', { translation: 'old' }), entry('delete')] }; }
    if (body.action === 'delete') return { ok: true, deleted: true, id: body.id };
    return { ok: true, entry: entry(body.id, body.fields || { word: body.heard }) };
  }, { entries: [entry('edit', { translation: 'old' }), entry('delete')] });
  const refresh = f.engine.refresh();
  await begun;
  await f.engine.enqueue('update', { id: 'edit', fields: { translation: 'new' } });
  await f.engine.enqueue('delete', { id: 'delete' });
  const capture = await f.engine.enqueue('capture', { heard: 'nouveau' });
  await f.engine.flush();
  release(); await refresh;
  assert.equal(f.engine.state.entries.find(x => x.id === 'edit').translation, 'new');
  assert.equal(f.engine.state.entries.some(x => x.id === 'delete'), false);
  assert.equal(f.engine.state.entries.find(x => x.id === capture.payload.id).word, 'nouveau');
  assert.equal(f.engine.state.outbox.length, 0);
});

test('repair updates a provisional capture immediately and replays its later edits', async () => {
  const f = await fixture(() => ({ ok: false, error: { code: 'bad_request', message: 'Too long' } }));
  const capture = await f.engine.enqueue('capture', { heard: 'x'.repeat(2001), line: 'old line', show: 'Old show' });
  await f.engine.enqueue('update', { id: capture.payload.id, fields: { translation: 'my meaning', show: 'Later show' } });
  await f.engine.flush();
  await f.engine.repairOperation(capture.opId, { heard: 'pêche', line: 'Une belle pêche.', show: 'Corrected show' });
  const cached = f.engine.state.entries[0];
  assert.equal(cached.word, 'pêche');
  assert.equal(cached.heard, 'pêche');
  assert.equal(cached.example, 'Une belle pêche.');
  assert.equal(cached.translation, 'my meaning');
  assert.equal(cached.show, 'Later show');
  assert.equal(f.engine.state.outbox[0].payload.show, 'Corrected show');
});

test('repair of an earlier edit preserves later optimistic edits and its untouched fields', async () => {
  const f = await fixture(() => ({ ok: false, error: { code: 'bad_request', message: 'Fix this' } }), { entries: [entry('word')] });
  const first = await f.engine.enqueue('update', { id: 'word', fields: { translation: 'first', example: 'keep this' } });
  await f.engine.enqueue('update', { id: 'word', fields: { translation: 'later' } });
  await f.engine.flush();
  await f.engine.repairOperation(first.opId, { fields: { translation: 'corrected first' } });
  assert.equal(f.engine.state.entries[0].translation, 'later');
  assert.equal(f.engine.state.entries[0].example, 'keep this');
  assert.deepEqual(f.engine.state.outbox[0].payload.fields, { translation: 'corrected first', example: 'keep this' });
});

test('a possibly applied network failure cannot be edited using its existing operation ID', async () => {
  const f = await fixture(() => { throw new Error('Network unavailable'); });
  const op = await f.engine.enqueue('capture', { heard: 'peche' });
  await f.engine.flush();
  await assert.rejects(f.engine.repairOperation(op.opId, { heard: 'different' }), /may already be syncing/);
  assert.equal(f.engine.state.outbox[0].payload.heard, 'peche');
});

test('save as new atomically preserves a deleted word and remaps later changes to its fresh ID', async () => {
  const f = await fixture(body => {
    if (body.id === 'old') return { ok: false, error: { code: 'bad_request', message: 'This word no longer exists.' } };
    return { ok: true, entry: entry(body.id, body.action === 'update' ? body.fields : body.action === 'study' ? { study: body.result === 'known' ? 'Known' : 'Learning' } : { word: 'model word', translation: 'model meaning' }) };
  }, { entries: [entry('old', { word: 'la pêche', translation: 'my meaning', literal: 'my literal', example: 'Mon exemple.', category: 'Body', register: 'familier', show: 'Lupin' })] });
  const first = await f.engine.enqueue('update', { id: 'old', fields: { translation: 'edited meaning' } });
  await f.engine.enqueue('study', { id: 'old', result: 'known' });
  await f.engine.flush();
  const recovered = await f.engine.saveAsNew(first.opId);
  assert.notEqual(recovered.id, 'old');
  assert.equal(recovered.operation.opId, first.opId);
  assert.equal(recovered.operation.action, 'capture');
  assert.equal(recovered.operation.payload.allowDuplicate, true);
  const pending = f.engine.state.outbox;
  assert.deepEqual(pending.map(op => op.action), ['capture', 'update', 'study']);
  assert.equal(pending.every(op => op.payload.id === recovered.id), true);
  assert.equal(pending[0].recovery.originalOperation.payload.id, 'old');
  assert.equal(pending[0].recovery.entry.translation, 'edited meaning');
  assert.equal(f.engine.state.entries[0].id, recovered.id);
  assert.equal(f.engine.state.entries[0].translation, 'edited meaning');
  assert.equal(f.engine.state.entries[0].study, 'Known');
  await f.engine.flush();
  const restoreRequest = f.requests.find(request => request.action === 'update' && request.id === recovered.id);
  assert.deepEqual(restoreRequest.fields, { word: 'la pêche', translation: 'edited meaning', literal: 'my literal', example: 'Mon exemple.', category: 'Body', register: 'familier', show: 'Lupin' });
  assert.equal(f.engine.state.outbox.length, 0);
  assert.equal(f.engine.state.entries.length, 1);
});

test('missing-row study recovery retains study intent and all data when the replacement is offline', async () => {
  const f = await fixture(body => {
    if (body.id === 'old') return { ok: false, error: { code: 'bad_request', message: 'This word no longer exists.' } };
    throw new Error('Offline');
  }, { entries: [entry('old', { word: 'le mot', translation: 'the word' })] });
  const op = await f.engine.enqueue('study', { id: 'old', result: 'learning' });
  await f.engine.flush();
  const saved = await f.engine.saveAsNew(op.opId);
  await f.engine.flush();
  const persisted = await f.store.read();
  assert.equal(persisted.outbox[0].opId, op.opId);
  assert.equal(persisted.outbox[0].recovery.originalOperation.action, 'study');
  assert.equal(persisted.outbox[0].recovery.originalOperation.payload.result, 'learning');
  assert.equal(persisted.entries[0].id, saved.id);
  assert.equal(persisted.entries[0].word, 'le mot');
  assert.equal(persisted.entries[0].translation, 'the word');
  assert.equal(persisted.entries[0].study, 'Learning');
  assert.equal(persisted.outbox.at(-1).payload.result, 'learning');
});

test('save as new refuses unrelated validation errors and leaves the rejected input intact', async () => {
  const f = await fixture(() => ({ ok: false, error: { code: 'bad_request', message: 'Choose a valid register.' } }), { entries: [entry('word')] });
  const op = await f.engine.enqueue('update', { id: 'word', fields: { register: 'custom' } });
  await f.engine.flush();
  await assert.rejects(f.engine.saveAsNew(op.opId), /deleted word/);
  assert.equal(f.engine.state.outbox[0].payload.fields.register, 'custom');
  assert.equal(f.engine.state.entries[0].id, 'word');
});

test('refresh keeps locally selected shows absent from the server recent list', async () => {
  const f = await fixture(() => ({ ok: true, entries: [], recentShows: ['Lupin', 'Dix pour cent'] }), {
    settings: { key: 'test-only-token', recentShows: ['Uncaptured show', 'Lupin'] },
  });
  await f.engine.refresh();
  assert.deepEqual(f.engine.state.settings.recentShows, ['Lupin', 'Dix pour cent', 'Uncaptured show']);
});

test('retranslation recovery keeps its fresh meaning instead of restoring the rejected guess', async () => {
  let savedEntry;
  const f = await fixture(body => {
    if (body.id === 'old') return { ok: false, error: { code: 'bad_request', message: 'This word no longer exists.' } };
    if (body.action === 'capture') {
      assert.equal(body.heard, 'la tâche');
      assert.equal(body.line, '');
      assert.equal(body.show, 'Lupin');
      savedEntry = entry(body.id, { word: 'la tâche', translation: 'the task', literal: '', example: 'Finis cette tâche.', category: 'Everyday life', register: 'neutral', show: body.show });
    } else savedEntry = { ...savedEntry, ...body.fields };
    return { ok: true, entry: { ...savedEntry } };
  }, { entries: [entry('old', { word: 'la tache', translation: 'the stain', literal: 'old literal', example: 'Une tache rouge.', category: 'At home', register: 'familier', show: 'Lupin' })] });
  const op = await f.engine.enqueue('retranslate', { id: 'old', heard: 'la tâche' });
  await f.engine.flush();
  await f.engine.saveAsNew(op.opId);
  assert.deepEqual(f.engine.state.outbox[1].payload.fields, { show: 'Lupin' });
  await f.engine.flush();
  const result = f.engine.state.entries[0];
  assert.equal(result.word, 'la tâche');
  assert.equal(result.translation, 'the task');
  assert.equal(result.literal, '');
  assert.equal(result.example, 'Finis cette tâche.');
  assert.equal(result.category, 'Everyday life');
  assert.equal(result.register, 'neutral');
});

test('retranslation recovery uses the requested alternative then applies later explicit manual edits', async () => {
  let savedEntry;
  const f = await fixture(body => {
    if (body.id === 'old') return { ok: false, error: { code: 'bad_request', message: 'This word no longer exists.' } };
    if (body.action === 'capture') {
      assert.equal(body.heard, 'la tâche');
      savedEntry = entry(body.id, { word: 'la tâche', translation: 'the task' });
    } else savedEntry = { ...savedEntry, ...body.fields };
    return { ok: true, entry: { ...savedEntry } };
  }, { entries: [entry('old', { word: 'la tache', translation: 'the stain' })] });
  const op = await f.engine.enqueue('retranslate', { id: 'old', heard: 'la tâche' });
  await f.engine.enqueue('update', { id: 'old', fields: { word: 'une tâche', translation: 'a task' } });
  await f.engine.flush();
  await f.engine.saveAsNew(op.opId);
  await f.engine.flush();
  assert.equal(f.engine.state.entries[0].word, 'une tâche');
  assert.equal(f.engine.state.entries[0].translation, 'a task');
});

const passage = 'Quand les lumières du théâtre se sont éteintes, nous avons attendu quelques instants.\nPuis quelqu’un a ouvert la porte du fond et nous a fait signe de sortir tranquillement. '.repeat(5).trim();

test('a multiline passage remains exact through offline storage, retry and acknowledgement', async () => {
  let attempt = 0;
  const meaning = 'When the theatre lights went out, we waited a few moments.\nThen someone opened the back door and signalled for us to leave calmly. '.repeat(5).trim();
  const f = await fixture(body => {
    if (++attempt === 1) throw new Error('Offline');
    return { ok: true, entry: entry(body.id, { word: body.heard, heard: body.heard, translation: meaning, example: '', show: body.show }) };
  });
  assert.ok(passage.length > 200 && passage.length < 2000);
  const op = await f.engine.enqueue('capture', { heard: passage, line: 'Le personnage raconte la soirée.', show: 'La dernière représentation' });
  const persisted = await f.store.read();
  assert.equal(persisted.entries[0].heard, passage);
  assert.equal(persisted.outbox[0].payload.heard, passage);
  await f.engine.flush();
  f.advance(2000);
  await f.engine.flush();
  assert.deepEqual(f.requests.map(request => request.heard), [passage, passage]);
  assert.equal(f.requests[0].opId, op.opId);
  assert.equal(f.requests[1].opId, op.opId);
  assert.equal(f.engine.state.entries[0].word, passage);
  assert.equal(f.engine.state.entries[0].translation, meaning);
  assert.equal(f.engine.state.outbox.length, 0);
});

test('a rejected oversize capture can be repaired with a whole passage and context', async () => {
  const f = await fixture(body => body.heard.length > 2000
    ? { ok: false, error: { code: 'bad_request', message: 'Keep the text within 2000 characters.' } }
    : { ok: true, entry: entry(body.id, { word: body.heard, heard: body.heard, example: body.line }) });
  const op = await f.engine.enqueue('capture', { heard: 'x'.repeat(2001) });
  await f.engine.flush();
  await f.engine.repairOperation(op.opId, { heard: passage, line: passage });
  const persisted = await f.store.read();
  assert.equal(persisted.entries[0].word, passage);
  assert.equal(persisted.outbox[0].payload.line, passage);
  await f.engine.flush();
  assert.equal(f.requests.at(-1).opId, op.opId);
  assert.equal(f.requests.at(-1).heard, passage);
  assert.equal(f.requests.at(-1).line, passage);
  assert.equal(f.engine.state.outbox.length, 0);
});

test('deleted passage recovery preserves long French, context and translation without truncation', async () => {
  const meaning = 'The complete meaning of this scene remains available for later study. '.repeat(40).trim();
  const context = 'Une conversation dans le hall du théâtre. '.repeat(30).trim();
  const f = await fixture(body => {
    if (body.id === 'old-passage') return { ok: false, error: { code: 'bad_request', message: 'This word no longer exists.' } };
    return { ok: true, entry: entry(body.id, body.action === 'update' ? body.fields : { word: body.heard, heard: body.heard, example: body.line }) };
  }, { entries: [entry('old-passage', { word: passage, translation: meaning, example: context, show: 'La dernière représentation' })] });
  const op = await f.engine.enqueue('update', { id: 'old-passage', fields: { translation: meaning + '\nA final clarification.' } });
  await f.engine.flush();
  const saved = await f.engine.saveAsNew(op.opId);
  assert.notEqual(saved.id, 'old-passage');
  assert.equal(saved.operation.payload.heard, passage);
  assert.equal(saved.operation.payload.line, context);
  assert.equal(f.engine.state.outbox[1].payload.fields.translation, meaning + '\nA final clarification.');
  await f.engine.flush();
  assert.equal(f.engine.state.entries[0].word, passage);
  assert.equal(f.engine.state.entries[0].example, context);
  assert.equal(f.engine.state.entries[0].translation, meaning + '\nA final clarification.');
});
