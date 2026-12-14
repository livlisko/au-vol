import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
const context = vm.createContext({ console, Date, JSON, Set, Array, Object, String, Number, Error, Math, isFinite });
vm.runInContext(readFileSync(new URL('../apps-script/Core.js', import.meta.url), 'utf8'), context);
const Core = context.AuVolCore;
const clone = value => JSON.parse(JSON.stringify(value));
const base = (fields = {}) => ({ id: randomUUID(), word: 'la pêche', translation: 'peach', category: 'Everyday life', example: 'Je mange une pêche.', literal: '', register: 'neutral', show: '', added: '', lookups: 1, study: 'New', lastStudied: '', heard: '', status: 'ok', updated: '2026-12-10T12:00:00.000Z', ...fields });
const translated = (fields = {}) => ({ word: 'le machin', translation: 'thing', literal: '', register: 'familier', category: 'Everyday life', example: 'Passe-moi ce machin.', confidence: 'high', alternatives: [], ...fields });
function fixture(initial = [base()]) {
  let lock = false, tick = 0;
  const entries = clone(initial), receipts = new Map(), cache = new Map(), writes = [];
  const state = { calls: 0, failAfterWrite: false, journal: null, unavailable: false, translation: () => translated() };
  const sheet = {
    read: () => entries.map((e, index) => ({ ...e, _index: index })),
    assignId: (entry, id) => { assert.equal(lock, true); entries[entry._index].id = id; writes.push({ type: 'assignId' }); },
    patch: (id, fields) => { const row = entries.find(e => e.id === id); if (row) Object.assign(row, clone(fields)); writes.push({ type: 'patch', id, fields: clone(fields) }); },
    append: entry => { if (!entries.find(e => e.id === entry.id)) entries.push(clone(entry)); writes.push({ type: 'append' }); },
    remove: id => { const i = entries.findIndex(e => e.id === id); if (i >= 0) entries.splice(i, 1); writes.push({ type: 'delete' }); }
  };
  function recover() {
    assert.equal(lock, true);
    if (!state.journal) return;
    const plan = state.journal;
    for (const change of plan.changes) {
      if (change.type === 'patch') sheet.patch(change.id, change.fields);
      if (change.type === 'append') sheet.append(change.entry);
      if (change.type === 'delete') sheet.remove(change.id);
      if (change.type === 'receipt') { receipts.set(change.key, clone(change.receipt)); cache.delete(change.key); }
      if (state.failAfterWrite) { state.failAfterWrite = false; throw new Error('Simulated interruption'); }
    }
    receipts.set(plan.key, clone(plan.receipt));
    state.journal = null;
  }
  const env = {
    withLock: fn => { if (state.unavailable) throw Core.fault('busy', 'Busy'); assert.equal(lock, false); lock = true; try { return fn(); } finally { lock = false; } },
    recover, sheet, uuid: randomUUID, now: () => new Date(Date.UTC(2026, 11, 10, 12, 0, tick++)).toISOString(),
    cache: { get: key => cache.get(key), put: (key, value, ttl) => { assert.equal(ttl, 21600); cache.set(key, clone(value)); }, remove: key => cache.delete(key) },
    receipts: { get: key => receipts.get(key), redirect: (key, target) => receipts.set(key, { target, duplicateOf: target }) },
    commit: (key, changes, receipt) => { assert.equal(lock, true); state.journal = clone({ key, changes, receipt }); recover(); },
    translate: (request, categories) => { assert.equal(lock, false, 'Network translation must occur outside the lock'); state.calls++; return state.translation(request, categories); }
  };
  return { core: Core.create(env), entries, cache, receipts, writes, state, env };
}
const capture = (fields = {}) => ({ action: 'capture', id: randomUUID(), heard: 'machin', ...fields });
const mutation = (action, id, fields = {}) => ({ action, id, opId: randomUUID(), ...fields });

test('normalization preserves accents, canonicalizes Unicode, strips one article and surrounding quotes', () => {
  const cases = [ [' «  La   PÊCHE  » ', 'pêche'], ['L’abeille', 'abeille'], ["un l'ami", "l'ami"], ['les chiens', 'chiens'], ['pe\u0302che', 'pêche'], ['"Une pomme"', 'pomme'] ];
  for (const [input, expected] of cases) assert.equal(Core.normalizeWord(input), expected);
  assert.notEqual(Core.normalizeWord('pêche'), Core.normalizeWord('peche'));
});
test('formula escaping leaves ordinary text and numbers intact', () => {
  for (const s of ['=IMPORTXML("x")', '+SUM(A1)', '-1', '@example']) assert.equal(Core.escapeFormula(s), "'" + s);
  for (const s of [42, 'bonjour', "l'ami", '', "'=already"]) assert.equal(Core.escapeFormula(s), s);
});
test('capture appends all metadata, keeps exact heard input and translates outside lock', () => {
  const f = fixture(), request = capture({ heard: ' machin ', line: 'passe moi le machin', show: 'Lupin' });
  f.state.translation = (input, categories) => { assert.equal(input.line, request.line); assert.ok(categories.includes('Everyday life')); return translated({ example: 'Passe-moi le machin.' }); };
  const response = f.core.dispatch(request);
  assert.equal(response.ok, true); assert.equal(f.entries.length, 2);
  assert.equal(response.entry.id, request.id); assert.equal(response.entry.heard, ' machin ');
  assert.equal(response.entry.show, 'Lupin'); assert.equal(response.entry.lookups, 1);
  assert.equal(response.entry.study, 'New'); assert.equal(response.entry.status, 'ok'); assert.ok(response.entry.added);
});
test('capture cache and durable receipts prevent double increments after cache expiry', () => {
  const f = fixture(), target = f.entries[0].id, request = capture({ heard: 'peche', show: 'Dix pour cent' });
  f.state.translation = () => translated({ word: 'pêche' });
  const first = f.core.dispatch(request);
  assert.equal(first.duplicateOf, target); assert.equal(f.entries.length, 1); assert.equal(f.entries[0].lookups, 2);
  assert.deepEqual(clone(f.core.dispatch(request)), clone(first)); f.cache.clear();
  assert.equal(f.core.dispatch(request).duplicateOf, target); assert.equal(f.entries[0].lookups, 2); assert.equal(f.state.calls, 1);
  assert.equal(f.entries[0].show, 'Dix pour cent');
});
test('allowDuplicate creates a separate row while an existing capture ID never does', () => {
  const f = fixture(); f.state.translation = () => translated({ word: 'la pêche' });
  const request = capture({ allowDuplicate: true });
  const first = f.core.dispatch(request); assert.equal(first.duplicateOf, undefined); assert.equal(f.entries.length, 2);
  f.cache.clear(); f.receipts.clear(); f.core.dispatch(request); assert.equal(f.entries.length, 2); assert.equal(f.state.calls, 1);
});
test('failed translation preserves input, context and show in a pending row', () => {
  const f = fixture(); f.state.translation = () => { throw new Error('HTTP 500'); };
  const request = capture({ heard: '=heard', line: 'the line', show: 'Lupin' });
  const response = f.core.dispatch(request);
  assert.equal(response.ok, false); assert.equal(response.error.code, 'translation_failed');
  assert.equal(response.entry.word, '=heard'); assert.equal(response.entry.heard, '=heard'); assert.equal(response.entry.example, 'the line'); assert.equal(response.entry.status, 'pending');
  f.cache.clear(); f.core.dispatch(request); assert.equal(f.entries.length, 2); assert.equal(f.state.calls, 1);
});
test('invalid model category saves pending and never invents category', () => {
  const f = fixture(); f.state.translation = () => translated({ category: 'Invented category' });
  const response = f.core.dispatch(capture()); assert.equal(response.error.code, 'translation_failed'); assert.equal(response.entry.category, '');
});
test('uncertain translation alternatives survive cache expiry', () => {
  const f = fixture(); f.state.translation = () => translated({ confidence: 'low', alternatives: [{ word: 'la machine', translation: 'machine' }] });
  const request = capture(), first = f.core.dispatch(request); f.cache.clear();
  assert.deepEqual(f.core.dispatch(request).alternatives, first.alternatives);
});
test('crash after dedupe write replays fixed patch and never double-counts', () => {
  const f = fixture(); f.state.translation = () => translated({ word: 'la pêche' }); f.state.failAfterWrite = true;
  const request = capture(); assert.throws(() => f.core.dispatch(request), /interruption/); assert.equal(f.entries[0].lookups, 2);
  const recovered = f.core.dispatch(request); assert.equal(recovered.ok, true); assert.equal(f.entries[0].lookups, 2); assert.equal(f.state.calls, 1);
});
test('crash after append is recovered without a second row', () => {
  const f = fixture(); f.state.failAfterWrite = true; const request = capture();
  assert.throws(() => f.core.dispatch(request), /interruption/); assert.equal(f.entries.length, 2);
  f.core.dispatch(request); assert.equal(f.entries.length, 2);
});
test('invalid captures fail before translation or mutation', () => {
  const f = fixture();
  for (const fields of [{ heard: '' }, { heard: ' '.repeat(5) }, { heard: 'a'.repeat(2001) }, { line: 'a'.repeat(2001) }, { show: 'a'.repeat(81) }, { id: 'not-a-uuid' }, { allowDuplicate: 'yes' }]) assert.throws(() => f.core.dispatch(capture(fields)), e => e.code === 'bad_request');
  assert.equal(f.state.calls, 0); assert.equal(f.writes.length, 0);
});
test('update only permitted fields, respects sorting, and introduces a new allowed category', () => {
  const f = fixture([base(), base({ word: 'le chien' })]), target = f.entries[0].id;
  f.entries.reverse(); const request = mutation('update', target, { fields: { translation: 'fishing', category: 'My category', show: 'Bref' } });
  const result = f.core.dispatch(request); assert.equal(result.entry.translation, 'fishing');
  assert.equal(f.entries.find(e => e.id === target).translation, 'fishing'); assert.equal(f.entries[0].word, 'le chien');
  assert.ok(f.core.dispatch({ action: 'list' }).categories.includes('My category'));
  assert.throws(() => f.core.dispatch(mutation('update', target, { fields: { lookups: 99 } })), e => e.code === 'bad_request');
  assert.throws(() => f.core.dispatch(mutation('update', target, { fields: { register: 'invented' } })), e => e.code === 'bad_request');
});
test('study and update retries are idempotent after cache expiry', () => {
  const f = fixture(), target = f.entries[0].id, request = mutation('study', target, { result: 'known' });
  const response = f.core.dispatch(request), date = response.entry.lastStudied;
  assert.equal(response.entry.study, 'Known'); f.cache.clear(); f.core.dispatch(request); assert.equal(f.entries[0].lastStudied, date);
  f.core.dispatch(mutation('study', target, { result: 'learning' })); assert.equal(f.entries[0].study, 'Learning');
});
test('delete is idempotent, missing ID succeeds, and old capture cannot resurrect a deleted word', () => {
  const f = fixture(), request = capture(), response = f.core.dispatch(request), remove = mutation('delete', response.entry.id);
  assert.equal(f.core.dispatch(remove).ok, true); assert.equal(f.core.dispatch(remove).ok, true);
  assert.equal(f.core.dispatch(mutation('delete', randomUUID())).ok, true); f.cache.clear();
  const replay = f.core.dispatch(request); assert.equal(replay.deleted, true); assert.equal(f.entries.length, 1);
});
test('manual rows receive IDs under lock and missing defaults remain usable', () => {
  const f = fixture([{ word: 'bonjour', translation: '', category: 'Custom' }]);
  const response = f.core.dispatch({ action: 'list' }), idIndex = response.fields.indexOf('id');
  assert.match(response.rows[0][idIndex], /^[a-f0-9-]{36}$/); assert.equal(f.entries[0].id, response.rows[0][idIndex]);
  assert.equal(response.rows[0][response.fields.indexOf('study')], 'New'); assert.equal(f.writes[0].type, 'assignId');
});
test('retranslate updates the same ID, returns alternatives, and retains original heard-as on success', () => {
  const f = fixture([base({ heard: 'peche' })]), target = f.entries[0].id;
  f.state.translation = () => translated({ word: 'pêcher', confidence: 'medium', alternatives: [{ word: 'pécher', translation: 'sin' }] });
  const request = mutation('retranslate', target, { heard: 'pêcher' }), response = f.core.dispatch(request);
  assert.equal(response.entry.id, target); assert.equal(response.entry.word, 'pêcher'); assert.equal(response.entry.heard, 'peche'); assert.equal(response.alternatives.length, 1);
  f.cache.clear(); f.core.dispatch(request); assert.equal(f.state.calls, 1); assert.equal(f.entries.length, 1);
});
test('a concurrent edit wins over a retranslation response', () => {
  const f = fixture(), target = f.entries[0].id;
  f.state.translation = () => { f.entries[0].word = 'manually edited'; f.entries[0].updated = '2026-12-11T12:00:00.000Z'; return translated(); };
  const result = f.core.dispatch(mutation('retranslate', target, { heard: 'machin' })); assert.equal(result.entry.word, 'manually edited');
});
test('pending sweep translates at most20, fills saved context, and merges duplicate once', () => {
  const existing = base(), pending = Array.from({ length: 25 }, (_, n) => base({ id: randomUUID(), status: 'pending', translation: '', heard: 'peche ' + n, word: 'peche ' + n, example: 'Je mange une peche', show: 'Lupin' }));
  const f = fixture([existing, ...pending]);
  f.state.translation = input => { assert.equal(input.line, 'Je mange une peche'); return translated({ word: 'la pêche' }); };
  const result = f.core.sweep(); assert.equal(result.checked, 20); assert.equal(result.completed, 20); assert.equal(f.entries.length, 6); assert.equal(f.entries[0].lookups, 21);
  f.core.sweep(); assert.equal(f.entries.length, 1); assert.equal(f.entries[0].lookups, 26); f.core.sweep(); assert.equal(f.entries[0].lookups, 26);
});
test('pending sweep preserves concurrent manual edits', () => {
  const f = fixture([base(), base({ status: 'pending', translation: '', word: 'machin', heard: 'machin' })]);
  f.state.translation = () => { f.entries[1].word = 'human edit'; return translated(); };
  assert.equal(f.core.sweep().completed, 0); assert.equal(f.entries[1].word, 'human edit');
});
test('busy has no translation or writes', () => {
  const f = fixture(); f.state.unavailable = true;
  assert.throws(() => f.core.dispatch(capture()), e => e.code === 'busy'); assert.equal(f.state.calls, 0); assert.equal(f.writes.length, 0);
});

test('pending merge aliases resolve offline edits, study and retranslation', () => {
  const keeper = base(), pending = base({ status: 'pending', translation: '', word: 'peche', heard: 'peche' });
  const f = fixture([keeper, pending]);
  f.state.translation = () => translated({ word: 'la pêche' });
  f.core.sweep();
  const edited = f.core.dispatch(mutation('update', pending.id, { fields: { show: 'Bref' } }));
  assert.equal(edited.entry.id, keeper.id); assert.equal(edited.entry.show, 'Bref');
  const studied = f.core.dispatch(mutation('study', pending.id, { result: 'known' }));
  assert.equal(studied.entry.id, keeper.id); assert.equal(studied.entry.study, 'Known');
  const retranslated = f.core.dispatch(mutation('retranslate', pending.id, { heard: 'pêche' }));
  assert.equal(retranslated.entry.id, keeper.id); assert.equal(f.entries.length, 1);
});
test('undo of merged pending capture preserves survivor, explicit deletion removes survivor', () => {
  const keeper = base(), pending = base({ status: 'pending', translation: '', word: 'peche', heard: 'peche' });
  const f = fixture([keeper, pending]); f.state.translation = () => translated({ word: 'la pêche' }); f.core.sweep();
  const undone = f.core.dispatch(mutation('delete', pending.id, { undoCapture: true }));
  assert.equal(undone.undoSkipped, true); assert.equal(undone.entry.id, keeper.id); assert.equal(f.entries.length, 1);
  f.core.dispatch(mutation('delete', pending.id)); assert.equal(f.entries.length, 0);
});
test('pending merge crash recovers survivor count, alias and deletion together', () => {
  const keeper = base(), pending = base({ status: 'pending', translation: '', word: 'peche', heard: 'peche' });
  const f = fixture([keeper, pending]); f.state.translation = () => translated({ word: 'la pêche' }); f.state.failAfterWrite = true;
  assert.throws(() => f.core.sweep(), /interruption/); assert.equal(f.entries[0].lookups, 2);
  const studied = f.core.dispatch(mutation('study', pending.id, { result: 'known' }));
  assert.equal(studied.entry.id, keeper.id); assert.equal(f.entries.length, 1); assert.equal(f.entries[0].lookups, 2);
});

test('manual translation and example edits made during API calls win without an Updated timestamp change', () => {
  for (const action of ['retranslate', 'sweep']) {
    for (const field of ['translation', 'literal', 'register', 'category', 'example']) {
      const target = base({ status: action === 'sweep' ? 'pending' : 'ok', translation: action === 'sweep' ? '' : 'peach' });
      const f = fixture([target]);
      f.state.translation = () => { f.entries[0][field] = 'manual value'; return translated(); };
      if (action === 'sweep') assert.equal(f.core.sweep().completed, 0);
      else f.core.dispatch(mutation('retranslate', target.id, { heard: 'machin' }));
      assert.equal(f.entries[0][field], 'manual value', action + ' preserves ' + field);
    }
  }
});

test('a deliberately separate meaning remains separate after API failure and pending sweep', () => {
  const f = fixture(); f.state.translation = () => { throw new Error('Daily limit'); };
  const request = capture({ heard: 'peche', allowDuplicate: true });
  const result = f.core.dispatch(request); assert.equal(result.entry.status, 'pending'); assert.equal(f.entries.length, 2);
  f.state.translation = () => translated({ word: 'la pêche', translation: 'fishing' });
  f.core.sweep(); assert.equal(f.entries.length, 2); assert.equal(f.entries[0].lookups, 1);
  assert.equal(f.entries.find(e => e.id === request.id).status, 'ok');
  assert.equal(f.entries.find(e => e.id === request.id).translation, 'fishing');
});

test('manual completion of a pending word survives app edits and direct Sheet edits', () => {
  for (const source of ['app', 'sheet']) {
    const pending = base({ status: 'pending', translation: '', heard: 'peche', word: 'peche' });
    const f = fixture([pending]);
    if (source === 'app') f.core.dispatch(mutation('update', pending.id, { fields: { word: 'le pêcheur', translation: 'fisherman' } }));
    else { f.entries[0].word = 'le pêcheur'; f.entries[0].translation = 'fisherman'; }
    f.core.sweep(); assert.equal(f.state.calls, 0); assert.equal(f.entries[0].word, 'le pêcheur'); assert.equal(f.entries[0].translation, 'fisherman'); assert.equal(f.entries[0].status, 'ok');
  }
});
test('pending word-only correction is translated using current Word while original Heard as stays unchanged', () => {
  const pending = base({ status: 'pending', translation: '', heard: 'peche', word: 'peche' });
  const f = fixture([pending]); f.core.dispatch(mutation('update', pending.id, { fields: { word: 'le pêcheur' } }));
  f.state.translation = request => { assert.equal(request.heard, 'le pêcheur'); return translated({ word: 'le pêcheur', translation: 'fisherman' }); };
  f.core.sweep(); assert.equal(f.entries[0].translation, 'fisherman'); assert.equal(f.entries[0].heard, 'peche');
});
test('cached replies use current server state and cannot resurrect a deleted or merged row', () => {
  const keeper = base(), pending = base({ status: 'pending', translation: '', word: 'peche', heard: 'peche' });
  const f = fixture([keeper, pending]), edit = mutation('update', pending.id, { fields: { show: 'Bref' } });
  f.core.dispatch(edit); f.state.translation = () => translated({ word: 'la pêche' }); f.core.sweep();
  const replay = f.core.dispatch(edit); assert.equal(replay.entry.id, keeper.id); assert.equal(replay.duplicateOf, keeper.id);
  f.core.dispatch(mutation('delete', keeper.id)); assert.equal(f.core.dispatch(edit).deleted, true);
});

test('queued study of a manually deleted row succeeds as an idempotent tombstone', () => {
  const f = fixture(), deletedID = f.entries[0].id, request = mutation('study', deletedID, { result: 'known' });
  f.entries.splice(0, 1);
  const response = f.core.dispatch(request); assert.equal(response.ok, true); assert.equal(response.deleted, true); assert.equal(response.id, deletedID);
  f.cache.clear(); const replay = f.core.dispatch(request); assert.equal(replay.ok, true); assert.equal(replay.deleted, true); assert.equal(f.writes.length, 0);
  assert.throws(() => f.core.dispatch(mutation('update', deletedID, { fields: { word: 'new value' } })), error => error.code === 'bad_request');
});

// Invented language samples only. Never copy a user's captured text into source or fixtures.
const passage = "J'aurais dû fermer la fenêtre. Maintenant, le tapis est mouillé.";
const passageEnglish = 'I should have closed the window. Now the rug is wet.';
const passageTranslation = fields => translated({ word: passage, translation: passageEnglish, example: '', register: 'neutral', ...fields });

test('whole-passage capture preserves every clause, dedupes only the passage, and removes a repeated example', () => {
  const lemma = base({ word: 'devoir', translation: 'must / have to' }), f = fixture([lemma]);
  f.state.translation = request => { assert.equal(request.heard, passage); assert.equal(request.line, undefined); return passageTranslation({ example: passage }); };
  const first = f.core.dispatch(capture({ heard: passage }));
  assert.equal(first.entry.word, passage); assert.equal(first.entry.translation, passageEnglish);
  assert.equal(first.entry.heard, passage); assert.equal(first.entry.example, ''); assert.equal(first.duplicateOf, undefined);
  assert.equal(f.entries.find(e => e.id === lemma.id).lookups, 1); assert.equal(f.entries.length, 2);
  const repeated = f.core.dispatch(capture({ heard: passage }));
  assert.equal(repeated.duplicateOf, first.entry.id); assert.equal(repeated.entry.lookups, 2);
  assert.equal(f.entries.find(e => e.id === lemma.id).lookups, 1); assert.equal(f.entries.length, 2);
});
test('obvious phrase-to-headword collapse is saved pending before it can dedupe into an existing word', () => {
  const word = base({ word: 'la plage', translation: 'beach' }), f = fixture([word]);
  const heard = 'Je vais à la plage demain.';
  f.state.translation = () => translated({ word: 'la plage', translation: 'beach' });
  const request = capture({ heard }), result = f.core.dispatch(request);
  assert.equal(result.error.code, 'translation_failed'); assert.equal(result.entry.status, 'pending');
  assert.equal(result.entry.word, heard); assert.equal(result.entry.heard, heard); assert.equal(f.entries[0].lookups, 1);
  assert.equal(result.duplicateOf, undefined); assert.equal(f.entries.length, 2);
  f.core.sweep(); assert.equal(f.entries[0].lookups, 1); assert.equal(f.entries[1].status, 'pending');
  f.state.translation = () => translated({ word: heard, translation: 'I am going to the beach tomorrow.', example: '' });
  f.core.sweep(); assert.equal(f.entries[1].status, 'ok'); assert.equal(f.entries[1].word, heard); assert.equal(f.entries[0].lookups, 1);
});
test('retranslate repairs a whole-input row without changing its ID or keeping a redundant context example', () => {
  const originalHeard = passage.replace('fenêtre', 'fenetre');
  const wrong = base({ word: 'devoir', translation: 'must', heard: originalHeard, example: passage });
  const f = fixture([wrong]);
  f.state.translation = request => { assert.equal(request.heard, originalHeard); assert.equal(request.line, ''); return passageTranslation({ example: passage }); };
  const response = f.core.dispatch(mutation('retranslate', wrong.id, { heard: originalHeard }));
  assert.equal(response.entry.id, wrong.id); assert.equal(response.entry.word, passage); assert.equal(response.entry.translation, passageEnglish);
  assert.equal(response.entry.heard, originalHeard); assert.equal(response.entry.example, ''); assert.equal(f.entries.length, 1);
});
test('retranslate rejects collapsed output, retains the complete target, and sweep can later finish it', () => {
  const f = fixture([base({ heard: passage, word: passage, translation: '', status: 'pending', example: '' })]);
  const id = f.entries[0].id; f.state.translation = () => translated({ word: 'devoir', translation: 'must' });
  const result = f.core.dispatch(mutation('retranslate', id, { heard: passage }));
  assert.equal(result.error.code, 'translation_failed'); assert.equal(result.entry.word, passage); assert.equal(result.entry.status, 'pending');
  f.state.translation = () => passageTranslation(); f.core.sweep();
  assert.equal(f.entries[0].word, passage); assert.equal(f.entries[0].translation, passageEnglish); assert.equal(f.entries[0].status, 'ok');
});
test('a distinct context line remains context for the entire target on capture, retranslate and pending sweep', () => {
  const line = 'La pluie a commencé pendant notre absence.', f = fixture();
  f.state.translation = request => { assert.equal(request.heard, passage); assert.equal(request.line, line); throw new Error('Temporary failure'); };
  const first = f.core.dispatch(capture({ heard: passage, line })); assert.equal(first.entry.example, line);
  f.state.translation = request => { assert.equal(request.heard, passage); assert.equal(request.line, line); return passageTranslation({ example: line }); };
  f.core.sweep(); assert.equal(f.entries.find(e => e.id === first.entry.id).example, line);
  const again = f.core.dispatch(mutation('retranslate', first.entry.id, { heard: passage }));
  assert.equal(again.entry.word, passage); assert.equal(again.entry.example, line);
});
test('isolated words keep dictionary behavior and short phonetic phrases can expand naturally', () => {
  const f = fixture();
  f.state.translation = () => translated({ word: 'devoir', translation: 'must / have to', example: passage });
  const word = f.core.dispatch(capture({ heard: 'dû', line: passage }));
  assert.equal(word.entry.word, 'devoir'); assert.equal(word.entry.example, passage); assert.equal(word.entry.status, 'ok');
  f.state.translation = () => translated({ word: 'Qu’est-ce que tu fais là ?', translation: 'What are you doing there?', example: '' });
  const phrase = f.core.dispatch(capture({ heard: 'kesk tu fé là' }));
  assert.equal(phrase.entry.word, 'Qu’est-ce que tu fais là ?'); assert.equal(phrase.entry.status, 'ok');
  f.state.translation = () => translated({ word: 'tu devrais', translation: 'you should', example: 'Tu devrais venir avec nous.' });
  assert.equal(f.core.dispatch(capture({ heard: 'tu devrais' })).entry.word, 'tu devrais');
});
test('full alternatives survive the old word-length cutoff while extracted headwords are rejected', () => {
  const f = fixture(), wholeAlternative = passage + ' ' + 'Nous repartirons après le repas. '.repeat(10);
  f.state.translation = () => passageTranslation({ confidence: 'medium', alternatives: [
    { word: wholeAlternative, translation: passageEnglish.repeat(10) }, { word: 'devoir', translation: 'must' }
  ] });
  const result = f.core.dispatch(capture({ heard: passage }));
  assert.equal(result.alternatives.length, 1); assert.equal(result.alternatives[0].word, wholeAlternative);
  f.state.translation = request => translated({ word: request.heard, translation: 'Complete alternative meaning.', example: '' });
  assert.equal(f.core.dispatch(mutation('retranslate', result.entry.id, { heard: wholeAlternative })).entry.word, wholeAlternative);
});
test('capture accepts exact2000 input/context and80 show limits, while output fields accept their full limits', () => {
  const f = fixture(), heard = 'x'.repeat(2000), line = 'y'.repeat(2000), show = 's'.repeat(80);
  f.state.translation = request => { assert.equal(request.heard, heard); assert.equal(request.line, line); return translated({ word: heard, translation: 't'.repeat(4000), literal: 'l'.repeat(4000), example: line }); };
  const result = f.core.dispatch(capture({ heard, line, show }));
  assert.equal(result.ok, true); assert.equal(result.entry.word.length, 2000); assert.equal(result.entry.translation.length, 4000);
  assert.equal(result.entry.literal.length, 4000); assert.equal(result.entry.example.length, 2000); assert.equal(result.entry.show.length, 80);
  assert.equal(f.core.dispatch({ action: 'ping' }).version, '1.1.0');
});
test('manual edits accept exact new limits and reject every over-limit field without writes', () => {
  const f = fixture(), id = f.entries[0].id;
  const fields = { word: 'w'.repeat(2000), translation: 't'.repeat(4000), literal: 'l'.repeat(4000), example: 'e'.repeat(2000), category: 'c'.repeat(200), show: 's'.repeat(80), register: 'neutral' };
  const result = f.core.dispatch(mutation('update', id, { fields }));
  for (const [field, value] of Object.entries(fields)) assert.equal(result.entry[field], value);
  const before = f.writes.length;
  for (const [field, length] of Object.entries({ word: 2001, translation: 4001, literal: 4001, example: 2001, category: 201, show: 81 })) {
    assert.throws(() => f.core.dispatch(mutation('update', id, { fields: { [field]: 'x'.repeat(length) } })), error => error.code === 'bad_request');
  }
  assert.throws(() => f.core.dispatch(mutation('retranslate', id, { heard: 'x'.repeat(2001) })), error => error.code === 'bad_request');
  assert.equal(f.writes.length, before);
});
test('oversized model fields save pending instead of truncating, and alternatives use2000/4000 limits', () => {
  for (const [field, length] of Object.entries({ word: 2001, translation: 4001, literal: 4001, example: 2001, category: 201 })) {
    const f = fixture(); f.state.translation = () => translated({ [field]: 'x'.repeat(length) });
    const result = f.core.dispatch(capture()); assert.equal(result.entry.status, 'pending'); assert.equal(result.entry.heard, 'machin');
  }
  const f = fixture(); f.state.translation = () => translated({ confidence: 'low', alternatives: [
    { word: 'a'.repeat(2000), translation: 'b'.repeat(4000) },
    { word: 'a'.repeat(2001), translation: 'b' },
    { word: 'a', translation: 'b'.repeat(4001) }
  ] });
  const result = f.core.dispatch(capture()); assert.equal(result.alternatives.length, 1);
  assert.equal(result.alternatives[0].word.length, 2000); assert.equal(result.alternatives[0].translation.length, 4000);
});

test('retranslate drops copied context differing only by terminal punctuation while preserving inner punctuation', () => {
  const heard = passage.slice(0, -1);
  const wrong = base({ word: 'devoir', translation: 'must', heard, example: passage });
  const f = fixture([wrong]);
  f.state.translation = request => { assert.equal(request.heard, heard); assert.equal(request.line, ''); return passageTranslation({ example: heard }); };
  const response = f.core.dispatch(mutation('retranslate', wrong.id, { heard }));
  assert.equal(response.entry.word, passage); assert.equal(response.entry.example, '');
  const innerDifference = passage.replace('. Maintenant', ', maintenant');
  f.entries[0].example = innerDifference;
  f.state.translation = request => { assert.equal(request.line, innerDifference); return passageTranslation({ example: innerDifference }); };
  const distinct = f.core.dispatch(mutation('retranslate', wrong.id, { heard }));
  assert.equal(distinct.entry.example, innerDifference);
});
