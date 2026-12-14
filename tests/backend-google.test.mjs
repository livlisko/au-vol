import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';
const files = ['Core', 'SheetAdapter', 'Runtime', 'Translation', 'Setup'];
class Range {
  constructor(sheet, row, col, height = 1, width = 1) { Object.assign(this, { sheet, row, col, height, width }); }
  getValues() { return Array.from({ length: this.height }, (_, y) => Array.from({ length: this.width }, (_, x) => this.sheet.data[this.row + y - 1]?.[this.col + x - 1] ?? '')); }
  getFormulas() { return Array.from({ length: this.height }, (_, y) => Array.from({ length: this.width }, (_, x) => this.sheet.formulas[this.row + y - 1]?.[this.col + x - 1] ?? '')); }
  getValue() { return this.getValues()[0][0]; }
  setValue(value) {
    this.sheet.book.writes.push({ sheet: this.sheet.id, row: this.row, col: this.col, value });
    this.sheet.data[this.row - 1] ||= [];
    this.sheet.data[this.row - 1][this.col - 1] = typeof value === 'string' && value.startsWith("'") ? value.slice(1) : value;
    this.sheet.formulas[this.row - 1] ||= []; this.sheet.formulas[this.row - 1][this.col - 1] = '';
    this.sheet.book.onWrite?.(this, value); return this;
  }
  setValues(values) { this.sheet.book.valueBatches.push({ sheet: this.sheet.id, row: this.row, col: this.col, height: this.height, width: this.width }); for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) new Range(this.sheet, this.row + y, this.col + x).setValue(values[y][x]); return this; }
  setFormula(value) { this.setValue(value); this.sheet.formulas[this.row - 1][this.col - 1] = value; return this; }
  setNumberFormat(format) { this.sheet.formats.set(`${this.row}:${this.col}`, format); return this; }
  clearContent() { return this.setValue(''); }
  getRow() { return this.row; }
  createTextFinder(text) {
    const range = this;
    return { matchEntireCell() { return this; }, useRegularExpression() { return this; }, findAll() { const found = []; const values = range.getValues(); values.forEach((row, y) => row.forEach((value, x) => { if (String(value) === text) found.push(new Range(range.sheet, range.row + y, range.col + x)); })); return found; } };
  }
}
let nextId = 800;
class Sheet {
  constructor(book, id, name, data) { Object.assign(this, { book, id, name, data: structuredClone(data), formulas: [], maxColumns: 26, formats: new Map(), hidden: false }); }
  getRange(...args) { return new Range(this, ...args); }
  getRangeList(addresses) {
    this.book.formatBatches.push({ sheet: this.id, addresses: addresses.slice() });
    return { setNumberFormat: format => { for (const address of addresses) { const match = /^([A-Z]+)([0-9]+)$/.exec(address); let col = 0; for (const char of match[1]) col = col * 26 + char.charCodeAt(0) - 64; this.getRange(Number(match[2]), col).setNumberFormat(format); } } };
  }
  getLastRow() { for (let i = this.data.length - 1; i >= 0; i--) if (this.data[i]?.some(value => value !== '' && value != null)) return i + 1; return 0; }
  getLastColumn() { return Math.max(0, ...this.data.map(row => { for (let i = row.length - 1; i >= 0; i--) if (row[i] !== '' && row[i] != null) return i + 1; return 0; })); }
  getMaxColumns() { return this.maxColumns; }
  getSheetId() { return this.id; }
  getName() { return this.name; }
  setName(name) { if (this.book.getSheetByName(name)) throw new Error('Name exists'); this.name = name; return this; }
  hideSheet() { this.hidden = true; return this; }
  appendRow(row) { this.data[this.getLastRow()] = row.map(v => typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v); return this; }
  deleteRow(row) { this.data.splice(row - 1, 1); this.formulas.splice(row - 1, 1); return this; }
  insertColumnsAfter(_after, count) { this.maxColumns += count; return this; }
  deleteColumns(start, count) { this.maxColumns -= count; this.data.forEach(row => row.splice(start - 1, count)); return this; }
  copyTo(book) { const result = new Sheet(book, nextId++, `Copy ${nextId}`, this.data); result.formulas = structuredClone(this.formulas); result.maxColumns = this.maxColumns; result.formats = new Map(this.formats); book.sheets.push(result); return result; }
}
function fixture({ migrated = true } = {}) {
  const props = new Map(), cache = new Map(), logs = [], requests = [], locks = [], triggers = [];
  const headers = ['Word', 'Translation', 'Example', 'Category', 'Literal', 'Register', 'Show', 'Added', 'Lookups', 'Study', 'Last studied', 'Heard as', 'Status', 'ID', 'Updated'];
  const book = { id: '1Uwq66DBWfeerlmUnZ9WYnPnYgzZvwJRv49L93DChtog', sheets: [], writes: [], valueBatches: [], formatBatches: [], opens: 0, timezone: 'America/New_York',
    getId() { return this.id; }, getSheetById(id) { return this.sheets.find(s => s.id === id); }, getSheetByName(name) { return this.sheets.find(s => s.name === name); }, getSheets() { return this.sheets.slice(); },
    insertSheet(name) { const sheet = new Sheet(this, nextId++, name, []); this.sheets.push(sheet); return sheet; }, deleteSheet(sheet) { this.sheets = this.sheets.filter(s => s !== sheet); },
    getSpreadsheetTimeZone() { return this.timezone; }, setSpreadsheetTimeZone(zone) { this.timezone = zone; }
  };
  const original = Array.from({ length: 148 }, (_, i) => [`mot ${i}`, `word ${i}`, `Un exemple ${i}.`, 'Everyday life']);
  const data = migrated ? [headers, ...original.map((r, i) => [...r, '', 'neutral', '', '', 1, 'New', '', '', 'ok', randomUUID(), new Date('2026-12-10T12:00:00Z')])] : [headers.slice(0, 4), ...original];
  const sheet = new Sheet(book, 1878315182, 'User-renamable words', data); book.sheets.push(sheet);
  const properties = { getProperty: key => props.get(key) ?? null, setProperty: (key, value) => { props.set(key, String(value)); }, deleteProperty: key => props.delete(key), getProperties: () => Object.fromEntries(props), setProperties: (values, clear) => { if (clear) props.clear(); for (const [key, value] of Object.entries(values)) props.set(key, String(value)); } };
  const cacheService = { get: key => cache.get(key) ?? null, put: (key, value) => cache.set(key, value), remove: key => cache.delete(key) };
  const state = { responseCode: 200, responseCodes: [], body: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ word: 'le machin', translation: 'thing', literal: '', register: 'familier', category: 'Everyday life', example: 'Passe-moi ce machin.', confidence: 'high', alternatives: [] }) }] }] } };
  const context = vm.createContext({ Date, JSON, Array, Object, Set, String, Number, Error, Math, isFinite,
    console: { log: value => logs.push(value) },
    SpreadsheetApp: { openById: id => { assert.equal(id, book.id); book.opens += 1; return book; }, flush() {} },
    PropertiesService: { getScriptProperties: () => properties }, CacheService: { getScriptCache: () => cacheService },
    LockService: { getScriptLock: () => ({ tryLock: wait => { assert.equal(wait, 20000); locks.push(true); return true; }, releaseLock: () => locks.pop() }) },
    Utilities: { getUuid: randomUUID, DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' }, computeDigest: (_type, str) => createHash('sha256').update(str).digest(), base64EncodeWebSafe: value => Buffer.from(value).toString('base64url'), newBlob: value => ({ getBytes: () => Buffer.from(value) }), sleep: () => {}, formatDate: () => '2026-12-10' },
    UrlFetchApp: { fetch: (url, options) => { requests.push({ url, options }); return { getResponseCode: () => state.responseCodes.length ? state.responseCodes.shift() : state.responseCode, getContentText: () => JSON.stringify(state.body) }; } },
    ContentService: { MimeType: { JSON: 'application/json' }, createTextOutput: text => ({ text, setMimeType() { return this; } }) },
    ScriptApp: { getProjectTriggers: () => triggers, deleteTrigger: t => triggers.splice(triggers.indexOf(t), 1), WeekDay: { SUNDAY: 'Sunday' }, newTrigger: handler => { const builder = { timeBased() { return this; }, everyMinutes() { return this; }, onWeekDay() { return this; }, atHour() { return this; }, inTimezone() { return this; }, create() { triggers.push({ getHandlerFunction: () => handler }); } }; return builder; } }
  });
  files.forEach(name => vm.runInContext(readFileSync(new URL(`../apps-script/${name}.js`, import.meta.url), 'utf8'), context));
  return { context, book, sheet, original, props, cache, logs, requests, state, triggers };
}

test('Google sheet adapter maps reordered columns by header and rows by ID after sorting', () => {
  const f = fixture(), c = f.context;
  const originalID = f.sheet.data[1][13];
  f.sheet.data = f.sheet.data.map(row => [row[13], ...row.slice(0, 13), ...row.slice(14), 'custom']);
  f.sheet.data[0][15] = 'User notes';
  [f.sheet.data[1], f.sheet.data[2]] = [f.sheet.data[2], f.sheet.data[1]];
  const adapter = c.auVolSheetAdapter_();
  adapter.patch(originalID, { word: '=never-a-formula', updated: '2026-12-11T01:00:00Z' });
  assert.equal(f.sheet.data[2][1], '=never-a-formula'); assert.equal(f.sheet.data[1][1], 'mot 1');
  assert.equal(f.book.writes.at(-2).value, "'=never-a-formula");
  assert.ok(f.sheet.data[2][14] instanceof Date); assert.equal(f.sheet.formats.get('3:15'), 'yyyy-mm-dd hh:mm');
  assert.equal(f.sheet.data[2][15], 'custom');
});
test('migration preserves all148 original rows and checksum, initializes only new fields and is idempotent', () => {
  const f = fixture({ migrated: false }); const before = JSON.stringify(f.sheet.data);
  const result = f.context.setupAuVol();
  assert.equal(result.ok, true); assert.equal(result.migration.rowCount, 148); assert.equal(f.sheet.getLastRow(), 149);
  assert.equal(JSON.stringify(f.sheet.data.map(row => row.slice(0, 4))), before);
  assert.equal(f.book.getSheetByName('Backup before Au vol').hidden, true);
  assert.equal(f.context.verifyOriginalRows().ok, true); assert.equal(f.triggers.length, 2);
  assert.equal(f.props.get('APP_TOKEN').length, 64); assert.equal(f.props.get('OPENAI_MODEL'), 'gpt-6-luna');
  assert.equal(f.props.get('DAILY_LIMIT'), '400');
  assert.equal(f.book.writes.filter(w => w.sheet === f.sheet.id && w.row > 1 && w.col <= 4).length, 0);
  f.context.setupAuVol(); assert.equal(f.triggers.length, 2); assert.equal(f.sheet.getLastRow(), 149);
});
test('migration verification failure restores original content without replacing tab ID', () => {
  const f = fixture({ migrated: false }), before = JSON.stringify(f.sheet.data);
  let corrupted = false;
  f.book.onWrite = (range) => { if (!corrupted && range.sheet.id === f.sheet.id && range.col === 15 && range.row === 149) { corrupted = true; f.sheet.data[1][0] = 'accidental change'; } };
  assert.throws(() => f.context.migrateAuVol(), /restored/);
  assert.equal(f.sheet.id, 1878315182); assert.equal(JSON.stringify(f.sheet.data.map(row => row.slice(0, 4))), before);
  assert.equal(f.sheet.getLastColumn(), 4); assert.equal(f.props.has('MIGRATION_DONE'), false);
  assert.ok(f.book.getSheetByName('Backup before Au vol'));
});
test('history receipt retention creates own hidden tab, follows stored ID and preserves existing same-name tab', () => {
  const f = fixture(), preexisting = f.book.insertSheet('Au vol sync history'); preexisting.data = [['Private notes']];
  f.context.auVolReceiptPut_('capture:example', { target: 'target1' });
  const historyID = Number(f.props.get('SYNC_HISTORY_SHEET_ID')), history = f.book.getSheetById(historyID);
  assert.notEqual(historyID, preexisting.id); assert.equal(history.hidden, true); assert.equal(preexisting.data[0][0], 'Private notes');
  history.name = 'Renamed by owner';
  assert.equal(f.context.auVolReceiptGet_('capture:example').target, 'target1');
  f.context.auVolReceiptPut_('capture:example', { target: 'target2' }); assert.equal(history.getLastRow(), 2);
  assert.equal(f.context.auVolReceiptGet_('capture:example').target, 'target2');
});
test('weekly backup retention deletes only IDs created by Au vol, protecting named user backups', () => {
  const f = fixture(), own = [];
  for (let i = 1; i <= 5; i++) { const tab = f.book.insertSheet(`Backup 2026-11-0${i}`); own.push({ id: tab.id, date: `2026-11-0${i}` }); }
  const user = f.book.insertSheet('Backup 2020-01-01'), migration = f.book.insertSheet('Backup before Au vol');
  f.props.set('WEEKLY_BACKUPS', JSON.stringify(own)); f.props.set('MIGRATION_DONE', JSON.stringify({ backupId: migration.id }));
  const result = f.context.weeklyBackup(); assert.equal(result.backupsKept, 4);
  assert.ok(f.book.getSheetById(user.id)); assert.ok(f.book.getSheetById(migration.id)); assert.ok(f.book.getSheetById(f.sheet.id));
  assert.equal(f.book.getSheetById(own[0].id), undefined); assert.equal(f.book.getSheetById(own[1].id), undefined);
});
test('OpenAI request uses strict schema, configurable model, no storage and exactly one429 retry', () => {
  const f = fixture(); f.props.set('OPENAI_API_KEY', 'secret-test-placeholder'); f.state.responseCodes = [429, 200];
  const result = f.context.auVolTranslate_({ heard: 'machin', line: '', show: 'Bref' }, ['Everyday life']);
  assert.equal(result.word, 'le machin'); assert.equal(f.requests.length, 2);
  const payload = JSON.parse(f.requests[0].options.payload);
  assert.equal(payload.model, 'gpt-6-luna'); assert.equal(payload.reasoning.effort, 'none'); assert.equal(payload.temperature, 0.2);
  assert.equal(payload.store, false); assert.equal(payload.text.format.strict, true); assert.deepEqual(payload.text.format.schema.properties.category.enum, ['Everyday life']);
  assert.equal(JSON.parse(f.props.get('OPENAI_USAGE')).calls, 2); assert.equal(f.logs.length, 0);
});
test('daily cost guard counts retries and prevents extra calls, leaving capture pending', () => {
  const f = fixture(); f.props.set('OPENAI_API_KEY', 'secret-test-placeholder'); f.props.set('DAILY_LIMIT', '1'); f.state.responseCodes = [500, 200];
  const request = { action: 'capture', id: randomUUID(), heard: 'machin', show: 'Bref' };
  const result = f.context.AuVolCore.create(f.context.auVolEnvironment_()).dispatch(request);
  assert.equal(result.error.code, 'translation_failed'); assert.equal(result.entry.status, 'pending'); assert.equal(f.requests.length, 1);
  assert.equal(f.sheet.getLastRow(), 150);
});
test('authenticated endpoint emits one safe log per request and never logs token or API key', () => {
  const f = fixture(), token = 'test-token-with-at-least-32-characters'; f.props.set('APP_TOKEN', token); f.props.set('OPENAI_API_KEY', 'secret-api-value');
  const ping = f.context.doPost({ postData: { contents: JSON.stringify({ action: 'ping', token }) } });
  assert.equal(JSON.parse(ping.text).rowCount, 148); assert.equal(f.logs.length, 1);
  const unauthorized = f.context.doPost({ postData: { contents: JSON.stringify({ action: token, id: 'secret-api-value', token: 'wrong' }) } });
  assert.equal(JSON.parse(unauthorized.text).error.code, 'unauthorized'); assert.equal(f.logs.length, 2);
  assert.equal(f.logs.join('').includes(token), false); assert.equal(f.logs.join('').includes('secret-api-value'), false);
  assert.equal(JSON.parse(f.context.doGet().text).error.code, 'unauthorized');
});
test('journal retries partial Google writes using a fixed target lookup count', () => {
  const f = fixture(), id = f.sheet.data[1][13]; let failed = false;
  f.book.onWrite = range => { if (!failed && range.sheet.id === f.sheet.id && range.col === 9) { failed = true; throw new Error('Interrupted'); } };
  f.context.auVolJournalWrite_({ key: 'capture:retry', changes: [{ type: 'patch', id, fields: { lookups: 2, show: 'Bref' } }], receipt: { target: id, duplicateOf: id } });
  assert.throws(() => f.context.auVolRecover_(), /Interrupted/); assert.equal(f.sheet.data[1][8], 2); assert.ok(f.props.has('J:head'));
  f.context.auVolRecover_(); assert.equal(f.sheet.data[1][8], 2); assert.equal(f.sheet.data[1][6], 'Bref'); assert.equal(f.props.has('J:head'), false);
  assert.equal(f.context.auVolReceiptGet_('capture:retry').target, id);
});

test('authenticated release verification compares original columns with the migration backup', () => {
  const f = fixture({ migrated: false });
  f.context.setupAuVol();
  const token = f.props.get('APP_TOKEN');
  const ping = () => JSON.parse(f.context.doPost({ postData: { contents: JSON.stringify({ action: 'ping', token, verifyOriginals: true }) } }).text);
  assert.equal(ping().verification.ok, true);
  assert.equal(ping().verification.rowCount, 148);
  f.sheet.data[2][1] = 'changed';
  assert.equal(ping().verification.ok, false);
});

test('UTF-8 journal chunking round-trips mixed Unicode within byte limits without blob service calls', () => {
  const f = fixture();
  f.context.Utilities.newBlob = () => { throw new Error('Chunking must not call the blob service'); };
  const samples = [
    '', 'a'.repeat(7000), 'a'.repeat(6999) + 'é', 'a'.repeat(6998) + '界',
    'a'.repeat(6997) + '𐐷', 'é界𐐷e\u0301'.repeat(2400),
    JSON.stringify({ word: 'a'.repeat(6990) + '\ud800', example: 'café 你好 𐐷'.repeat(1200) })
  ];
  for (const value of samples) {
    const chunks = f.context.auVolUtf8Chunks_(value);
    assert.equal(chunks.join(''), value);
    for (const chunk of chunks) assert.ok(Buffer.byteLength(chunk, 'utf8') <= 7000, 'Property stays within UTF-8 byte limit');
  }
  const id = f.sheet.data[1][13], example = 'café 你好 𐐷'.repeat(1300);
  f.context.auVolJournalWrite_({ key: 'unicode-round-trip', changes: [{ type: 'patch', id, fields: { example } }], receipt: { target: id } });
  const head = JSON.parse(f.props.get('J:head')); assert.ok(head.count > 1);
  for (let i = 0; i < head.count; i++) assert.ok(Buffer.byteLength(f.props.get(`J:${i}`), 'utf8') <= 7000);
  f.context.auVolRecover_();
  assert.equal(f.sheet.data[1][2], example);
  assert.equal(f.context.auVolReceiptGet_('unicode-round-trip').target, id);
  assert.equal(f.props.has('J:head'), false);
});

test('owner diagnostic reports whitelisted API failure metadata and never raw error, credentials or vocabulary', () => {
  const f = fixture(), secret = 'sensitive-diagnostic-sentinel';
  f.props.set('OPENAI_API_KEY', secret); f.props.set('OPENAI_MODEL', 'gpt-6-luna');
  f.state.responseCode = 400;
  f.state.body = { error: { code: 'unsupported_parameter', type: 'invalid_request_error', param: 'temperature', message: secret, headers: { Authorization: secret }, request: secret } };
  const result = f.context.checkAuVolTranslation();
  assert.equal(result.ok, false); assert.equal(result.model, 'gpt-6-luna'); assert.equal(result.outcome, 'http_error');
  assert.equal(result.attempts[0].httpStatus, 400); assert.equal(result.attempts[0].code, 'unsupported_parameter');
  assert.equal(result.attempts[0].type, 'invalid_request_error'); assert.equal(result.attempts[0].param, 'temperature');
  assert.equal(f.logs.length, 1); assert.equal(JSON.stringify(result).includes(secret), false); assert.equal(f.logs.join('').includes(secret), false);
  assert.equal(f.book.writes.length, 0); assert.equal(f.sheet.getLastRow(), 149);
  const request = JSON.parse(f.requests[0].options.payload); assert.equal(JSON.parse(request.input).heard, 'au vol test');
  assert.equal(request.text.format.strict, true); assert.equal(JSON.parse(f.props.get('OPENAI_USAGE')).calls, 1);
});
test('owner diagnostic rejects arbitrary error fields and distinguishes quota retries and incomplete output', () => {
  const f = fixture(), sentinel = 'never-output-this-value'; f.props.set('OPENAI_API_KEY', sentinel);
  f.state.responseCode = 429; f.state.body = { error: { code: 'insufficient_quota', type: sentinel, param: sentinel, message: sentinel } };
  const result = f.context.checkAuVolTranslation();
  assert.equal(result.attempts.length, 2); assert.equal(result.attempts[1].code, 'insufficient_quota');
  assert.equal(result.attempts[0].type, 'other'); assert.equal(result.attempts[0].param, 'other');
  assert.equal(JSON.stringify(result).includes(sentinel), false); assert.equal(f.logs.join('').includes(sentinel), false);
  f.state.responseCode = 200; f.state.body = { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] };
  const incomplete = f.context.checkAuVolTranslation(); assert.equal(incomplete.outcome, 'incomplete_response');
  assert.equal(incomplete.attempts[0].incompleteReason, 'max_output_tokens');
});
test('owner diagnostic success returns booleans only and uses the configurable translation request', () => {
  const f = fixture(); f.props.set('OPENAI_API_KEY', 'diagnostic-secret'); f.props.set('OPENAI_MODEL', 'gpt-4.1-mini');
  const result = f.context.checkAuVolTranslation();
  assert.equal(result.ok, true); assert.equal(result.outcome, 'success');
  assert.equal(Object.keys(result.fields).length, 8); assert.ok(Object.values(result.fields).every(value => value === true));
  assert.equal(JSON.stringify(result).includes('le machin'), false); assert.equal(f.logs.join('').includes('Passe-moi'), false);
  const payload = JSON.parse(f.requests[0].options.payload); assert.equal(payload.model, 'gpt-4.1-mini'); assert.equal(payload.reasoning, undefined);
  assert.equal(f.book.writes.length, 0); assert.equal(f.logs.length, 1);
});
test('owner diagnostic honors daily limit and is not exposed as a public web-app action', () => {
  const f = fixture(), token = 'diagnostic-test-token-at-least-32-characters';
  f.props.set('APP_TOKEN', token); f.props.set('OPENAI_API_KEY', 'diagnostic-secret'); f.props.set('DAILY_LIMIT', '0');
  assert.equal(f.context.checkAuVolTranslation().outcome, 'daily_limit'); assert.equal(f.requests.length, 0);
  const response = JSON.parse(f.context.doPost({ postData: { contents: JSON.stringify({ action: 'checkAuVolTranslation', token }) } }).text);
  assert.equal(response.error.code, 'bad_request'); assert.equal(f.requests.length, 0);
});

test('capture reuses one workbook handle per request, with a fresh handle on the next request', () => {
  const f = fixture(), token = 'performance-test-token-at-least-32-characters';
  f.props.set('APP_TOKEN', token); f.props.set('OPENAI_API_KEY', 'synthetic-test-key');
  const request = { action: 'capture', id: randomUUID(), heard: 'machin', token };
  const send = () => JSON.parse(f.context.doPost({ postData: { contents: JSON.stringify(request) } }).text);
  assert.equal(send().ok, true); assert.equal(f.book.opens, 1);
  assert.equal(send().ok, true); assert.equal(f.book.opens, 2); assert.equal(f.sheet.getLastRow(), 150);
  assert.equal(f.requests.length, 1, 'A retry does not repeat translation');
});
test('patch batches only adjacent changed cells and leaves custom columns and other rows intact', () => {
  const f = fixture(), id = f.sheet.data[1][13];
  f.sheet.data.forEach((row, index) => row.splice(1, 0, index === 0 ? 'User notes' : 'keep this note'));
  const other = structuredClone(f.sheet.data[2]);
  f.context.auVolSheetAdapter_().patch(id, { word: '=safe', translation: 'meaning', example: 'example', category: 'Everyday life', literal: 'literal', register: 'neutral', show: 'Bref', updated: '2026-12-11T03:00:00Z' });
  const batches = f.book.valueBatches.filter(batch => batch.sheet === f.sheet.id);
  assert.deepEqual(batches.map(batch => ({ col: batch.col, width: batch.width, height: batch.height })), [
    { col: 1, width: 1, height: 1 }, { col: 3, width: 6, height: 1 }, { col: 16, width: 1, height: 1 }
  ]);
  assert.equal(f.sheet.data[1][1], 'keep this note'); assert.deepEqual(f.sheet.data[2], other);
  assert.equal(f.sheet.data[1][0], '=safe'); assert.equal(f.book.writes[0].value, "'=safe");
  assert.ok(f.sheet.data[1][15] instanceof Date); assert.equal(f.sheet.formats.get('2:16'), 'yyyy-mm-dd hh:mm');
});
test('capture still reads fresh headers after translation and finds appended row by ID after a manual sort', () => {
  const f = fixture(); f.props.set('OPENAI_API_KEY', 'synthetic-test-key');
  const originalFetch = f.context.UrlFetchApp.fetch;
  f.context.UrlFetchApp.fetch = (...args) => {
    f.sheet.data = f.sheet.data.map(row => [row[13], ...row.slice(0, 13), row[14]]);
    f.sheet.data = [f.sheet.data[0], ...f.sheet.data.slice(1).reverse()];
    return originalFetch(...args);
  };
  const oldAppend = f.sheet.appendRow.bind(f.sheet);
  f.sheet.appendRow = row => { oldAppend(row); [f.sheet.data[1], f.sheet.data[f.sheet.data.length - 1]] = [f.sheet.data.at(-1), f.sheet.data[1]]; return f.sheet; };
  const id = randomUUID(), response = f.context.AuVolCore.create(f.context.auVolEnvironment_()).dispatch({ action: 'capture', id, heard: 'machin', show: 'Bref' });
  assert.equal(response.ok, true); assert.equal(f.book.opens, 1); assert.equal(f.sheet.data[1][0], id);
  assert.equal(f.sheet.data[1][1], 'le machin'); assert.equal(f.sheet.data[1][7], 'Bref');
  assert.ok(f.sheet.data[1][8] instanceof Date); assert.equal(f.sheet.formats.get('2:9'), 'yyyy-mm-dd hh:mm');
  assert.equal(f.sheet.formats.get('2:15'), 'yyyy-mm-dd hh:mm');
  assert.equal(f.book.formatBatches.filter(batch => batch.sheet === f.sheet.id).length, 1);
});

test('passage requests preserve target/context boundaries with matching strict-schema limits and output budget', () => {
  const f = fixture(); f.props.set('OPENAI_API_KEY', 'synthetic-test-key');
  const heard = "J'aurais dû fermer la fenêtre. Maintenant, le tapis est mouillé.";
  const line = 'La pluie a commencé pendant notre absence.';
  f.context.auVolTranslate_({ heard, line, show: '' }, ['Everyday life']);
  const payload = JSON.parse(f.requests[0].options.payload), input = JSON.parse(payload.input), schema = payload.text.format.schema;
  assert.equal(input.heard, heard); assert.equal(input.line, line); assert.ok(payload.max_output_tokens >= 4096);
  assert.equal(schema.properties.word.maxLength, 2000); assert.equal(schema.properties.translation.maxLength, 4000);
  assert.equal(schema.properties.literal.maxLength, 4000); assert.equal(schema.properties.example.maxLength, 2000);
  assert.equal(schema.properties.category.maxLength, 200);
  assert.equal(schema.properties.alternatives.items.properties.word.maxLength, 2000);
  assert.equal(schema.properties.alternatives.items.properties.translation.maxLength, 4000);
  assert.equal(payload.text.format.strict, true); assert.equal(schema.additionalProperties, false);
});
test('escaped maximum-length edits fit the endpoint envelope and remain recoverable through the journal', () => {
  const f = fixture(), token = 'maximum-payload-test-token-with-32-characters'; f.props.set('APP_TOKEN', token);
  const fields = { word: 'w' + '\\'.repeat(1999), translation: '"'.repeat(4000), literal: '\\'.repeat(4000), example: '"\n'.repeat(1000), category: 'c'.repeat(200), show: 's'.repeat(80), register: 'neutral' };
  const body = JSON.stringify({ action: 'update', id: f.sheet.data[1][13], opId: randomUUID(), token, fields });
  assert.ok(body.length > 20000);
  const response = JSON.parse(f.context.doPost({ postData: { contents: body } }).text);
  assert.equal(response.ok, true); assert.equal(response.entry.word, fields.word); assert.equal(response.entry.translation, fields.translation);
  assert.equal(response.entry.example, fields.example); assert.equal(f.props.has('J:head'), false);
  const excessive = JSON.parse(f.context.doPost({ postData: { contents: 'x'.repeat(100001) } }).text);
  assert.equal(excessive.error.code, 'bad_request');
});
