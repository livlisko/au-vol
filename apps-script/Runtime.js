/* Google service boundary, durable write-ahead journal, and the authenticated JSON endpoint. */
function auVolHash_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)).replace(/=+$/, '');
}
function auVolProps_() { return PropertiesService.getScriptProperties(); }
function auVolLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw AuVolCore.fault('busy', 'Au vol is syncing another change. Please try again.');
  try { return fn(); } finally { lock.releaseLock(); }
}
function auVolReceiptKey_(key) { return 'R:' + auVolHash_(key); }
function auVolHistory_(book) {
  book = book || auVolBook_();
  var props = auVolProps_(), stored = props.getProperty('SYNC_HISTORY_SHEET_ID');
  if (stored) {
    var existing = book.getSheetById(Number(stored));
    if (!existing) throw AuVolCore.fault('server_error', 'The sync history tab is missing. Restore it before syncing to preserve retry safety.');
    return existing;
  }
  // Create our own technical tab; never repurpose a pre-existing tab with the same title.
  var name = 'Au vol sync history', suffix = 1;
  while (book.getSheetByName(name)) name = 'Au vol sync history ' + (++suffix);
  var sheet = book.insertSheet(name);
  sheet.getRange(1, 1, 1, 2).setValues([['Operation ID', 'Receipt']]);
  sheet.hideSheet();
  props.setProperty('SYNC_HISTORY_SHEET_ID', String(sheet.getSheetId()));
  return sheet;
}
function auVolHistoryLocate_(key, book) {
  var sheet = auVolHistory_(book), headers = auVolHeaders_(sheet, ['Operation ID', 'Receipt']);
  var row = 0, count = sheet.getLastRow();
  if (count > 1) {
    var matches = sheet.getRange(2, headers.map['Operation ID'], count - 1, 1).createTextFinder(auVolReceiptKey_(key)).matchEntireCell(true).useRegularExpression(false).findAll();
    if (matches.length > 1) throw AuVolCore.fault('server_error', 'A sync receipt is duplicated. Review the sync history tab.');
    if (matches.length) row = matches[0].getRow();
  }
  return { sheet: sheet, headers: headers, row: row };
}
function auVolReceiptGet_(key, book) {
  var found = auVolHistoryLocate_(key, book);
  if (!found.row) return null;
  return JSON.parse(found.sheet.getRange(found.row, found.headers.map.Receipt).getValue());
}
function auVolReceiptPut_(key, receipt, book) {
  var found = auVolHistoryLocate_(key, book), value = JSON.stringify(receipt);
  if (found.row) found.sheet.getRange(found.row, found.headers.map.Receipt).setValue(value);
  else {
    var row = new Array(found.headers.width).fill('');
    row[found.headers.map['Operation ID'] - 1] = auVolReceiptKey_(key);
    row[found.headers.map.Receipt - 1] = value;
    found.sheet.appendRow(row);
  }
}
function auVolUtf8Chunks_(text) {
  // Count each Unicode code point once. Avoid a Google Utilities blob call for every character.
  // Iteration preserves surrogate pairs, and each property stays below the 9 KB service limit.
  var pieces = [], piece = '', bytes = 0;
  for (var char of text) {
    var point = char.codePointAt(0);
    var size = point <= 0x7F ? 1 : point <= 0x7FF ? 2 : point <= 0xFFFF ? 3 : 4;
    if (bytes + size > 7000) { pieces.push(piece); piece = ''; bytes = 0; }
    piece += char;
    bytes += size;
  }
  pieces.push(piece);
  return pieces;
}
function auVolJournalWrite_(payload) {
  var props = auVolProps_(), encoded = JSON.stringify(payload), pieces = auVolUtf8Chunks_(encoded);
  var updates = {};
  pieces.forEach(function (p, i) { updates['J:' + i] = p; });
  props.setProperties(updates, false);
  props.setProperty('J:head', JSON.stringify({ count: pieces.length, hash: auVolHash_(encoded) }));
}
function auVolRecover_(book) {
  var props = auVolProps_(), head = props.getProperty('J:head');
  if (!head) return;
  head = JSON.parse(head);
  var encoded = '';
  for (var i = 0; i < head.count; i++) encoded += props.getProperty('J:' + i) || '';
  if (auVolHash_(encoded) !== head.hash) throw AuVolCore.fault('server_error', 'A saved sync operation needs recovery. No new changes were written.');
  book = book || auVolBook_();
  var plan = JSON.parse(encoded), sheet = auVolSheetAdapter_(book);
  plan.changes.forEach(function (change) {
    if (change.type === 'append') sheet.append(change.entry);
    else if (change.type === 'patch') sheet.patch(change.id, change.fields);
    else if (change.type === 'delete') sheet.remove(change.id);
    else if (change.type === 'receipt') {
      auVolReceiptPut_(change.key, change.receipt, book);
      CacheService.getScriptCache().remove(auVolReceiptKey_(change.key));
    }
  });
  SpreadsheetApp.flush();
  auVolReceiptPut_(plan.key, plan.receipt, book);
  SpreadsheetApp.flush();
  props.deleteProperty('J:head');
  for (var j = 0; j < head.count; j++) props.deleteProperty('J:' + j);
}
function auVolEnvironment_() {
  // This handle belongs to one request/sweep environment, never a persistent cross-request cache.
  var cache = CacheService.getScriptCache(), book = auVolBook_();
  return {
    withLock: auVolLock_, recover: function () { auVolRecover_(book); }, sheet: auVolSheetAdapter_(book),
    now: function () { return new Date().toISOString(); }, uuid: function () { return Utilities.getUuid(); },
    cache: {
      get: function (key) { var value = cache.get(auVolReceiptKey_(key)); return value ? JSON.parse(value) : null; },
      put: function (key, response, ttl) { cache.put(auVolReceiptKey_(key), JSON.stringify(response), ttl); },
      remove: function (key) { cache.remove(auVolReceiptKey_(key)); }
    },
    receipts: {
      get: function (key) { return auVolReceiptGet_(key, book); }
    },
    commit: function (key, changes, receipt) { auVolJournalWrite_({ key: key, changes: changes, receipt: receipt }); auVolRecover_(book); },
    translate: auVolTranslate_
  };
}
function auVolAuthorize_(token) {
  var expected = auVolProps_().getProperty('APP_TOKEN');
  if (!expected || expected.length < 32 || typeof token !== 'string') return false;
  var a = auVolHash_(expected), b = auVolHash_(token), diff = a.length ^ b.length;
  for (var i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
function doPost(event) {
  var started = Date.now(), request = null, response, action = 'unknown', requestId = '';
  try {
    if (!event || !event.postData || !event.postData.contents || event.postData.contents.length > 100000) throw AuVolCore.fault('bad_request', 'Send a valid JSON request within supported input limits.');
    try { request = JSON.parse(event.postData.contents); } catch (_) { throw AuVolCore.fault('bad_request', 'The request is not valid JSON.'); }
    if (!request || typeof request !== 'object' || Array.isArray(request)) throw AuVolCore.fault('bad_request', 'Send a JSON object.');
    if (['ping', 'list', 'capture', 'retranslate', 'update', 'study', 'delete'].indexOf(request.action) >= 0) action = request.action;
    if (typeof request.id === 'string' && /^[a-f0-9-]{36}$/i.test(request.id)) requestId = request.id;
    if (!auVolAuthorize_(request.token)) throw AuVolCore.fault('unauthorized', 'That access key did not work. Paste your current key and try again.');
    response = AuVolCore.create(auVolEnvironment_()).dispatch(request);
    if (request.action === 'ping' && request.verifyOriginals === true && response.ok) {
      response.verification = verifyOriginalRows();
    }
  } catch (error) {
    var code = ['unauthorized', 'bad_request', 'busy', 'translation_failed', 'server_error'].indexOf(error.code) >= 0 ? error.code : 'server_error';
    response = { ok: false, error: { code: code, message: error.code ? error.message : 'Au vol could not sync just now. Your changes are safe on this device.' } };
  }
  console.log(JSON.stringify({ action: action, id: requestId, outcome: response.ok ? 'ok' : response.error.code, duration: Date.now() - started }));
  return ContentService.createTextOutput(JSON.stringify(response)).setMimeType(ContentService.MimeType.JSON);
}
function doGet() {
  // Reads also require an authenticated POST. Never accept tokens in URLs or expose data in a GET.
  return ContentService.createTextOutput(JSON.stringify({ ok: false, error: { code: 'unauthorized', message: 'Use an authenticated POST request.' } })).setMimeType(ContentService.MimeType.JSON);
}
function pendingSweep() {
  var started = Date.now(), outcome = 'ok';
  try { return AuVolCore.create(auVolEnvironment_()).sweep(); }
  catch (_) { outcome = 'server_error'; return { ok: false }; }
  finally { console.log(JSON.stringify({ action: 'pendingSweep', id: '', outcome: outcome, duration: Date.now() - started })); }
}
