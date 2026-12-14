/* Au vol domain logic. No Google services: exercised with the in-memory adapter. */
var AuVolCore = (function () {
  'use strict';
  var VERSION = '1.1.0';
  var COLUMNS = {
    word: 'Word', translation: 'Translation', example: 'Example', category: 'Category',
    literal: 'Literal', register: 'Register', show: 'Show', added: 'Added', lookups: 'Lookups',
    study: 'Study', lastStudied: 'Last studied', heard: 'Heard as', status: 'Status', id: 'ID', updated: 'Updated'
  };
  var FIELDS = Object.keys(COLUMNS);
  var LIMITS = { heard: 2000, word: 2000, line: 2000, example: 2000, translation: 4000, literal: 4000, category: 200, show: 80, register: 20 };
  var EDITABLE = ['word', 'translation', 'literal', 'example', 'category', 'register', 'show'];
  var REGISTERS = ['neutral', 'familier', 'argot', 'soutenu', 'vulgaire'];
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  function fault(code, message) { var e = new Error(message); e.code = code; return e; }
  function normalizeWord(value) {
    return String(value || '').normalize('NFC').toLowerCase().trim().replace(/[’‘]/g, "'")
      .replace(/^["'«»“”\s]+|["'«»“”\s]+$/g, '').replace(/\s+/g, ' ')
      .replace(/^(?:(?:le|la|les|un|une|des)\s+|l')/, '').trim();
  }
  function escapeFormula(value) { return typeof value === 'string' && /^[=+\-@]/.test(value) ? "'" + value : value; }
  function id(value, name) { if (typeof value !== 'string' || !UUID.test(value)) throw fault('bad_request', (name || 'ID') + ' must be a UUID.'); return value; }
  function text(value, name, max, required) {
    if (value == null && !required) return '';
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw fault('bad_request', name + ' must be ' + (required ? '1 to ' : 'at most ') + max + ' characters.');
    return value;
  }
  function translationUnchanged(a, b) {
    return ['word', 'translation', 'literal', 'register', 'category', 'example', 'heard', 'status', 'updated'].every(function (field) { return a[field] === b[field]; });
  }
  function cleanEntry(entry) {
    var result = {};
    FIELDS.forEach(function (key) {
      var v = entry[key];
      result[key] = v instanceof Date ? v.toISOString() : (v == null ? '' : v);
    });
    result.lookups = Number(result.lookups) > 0 ? Number(result.lookups) : 1;
    result.study = ['New', 'Learning', 'Known'].indexOf(result.study) >= 0 ? result.study : 'New';
    result.status = result.status === 'pending' ? 'pending' : 'ok';
    return result;
  }
  function categories(rows) { return Array.from(new Set(rows.map(function (r) { return String(r.category || '').trim(); }).filter(Boolean))); }
  function lexicalCount(value) {
    return (String(value || '').match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || []).length;
  }
  function collapsedTarget(heard, corrected) {
    // A deliberately narrow loss-of-input guard, not a sentence classifier. A substantial phrase
    // must not become one dictionary headword (possibly with its article or reflexive pronoun).
    return String(heard || '').trim().length >= 24 && lexicalCount(heard) >= 5 && lexicalCount(corrected) <= 2;
  }
  function comparisonText(value) { return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’‘]/g, "'").trim().replace(/\s+/g, ' ').replace(/[.!?…]+$/, '').trim(); }
  function validTranslation(value, allowed, request) {
    if (!value || typeof value !== 'object') throw fault('translation_failed', 'The translation was incomplete.');
    ['word', 'translation', 'literal', 'example', 'category', 'register'].forEach(function (k) {
      if (typeof value[k] !== 'string' || value[k].length > LIMITS[k]) throw fault('translation_failed', 'The translation was incomplete.');
    });
    if (!value.word.trim() || !value.translation.trim() || allowed.indexOf(value.category) < 0 || REGISTERS.indexOf(value.register) < 0 || ['high', 'medium', 'low'].indexOf(value.confidence) < 0 || !Array.isArray(value.alternatives)) throw fault('translation_failed', 'The translation was incomplete.');
    if (request && collapsedTarget(request.heard, value.word)) throw fault('translation_failed', 'The translation did not preserve the whole input.');
    value.alternatives = value.alternatives.slice(0, 3).filter(function (alt) {
      return alt && typeof alt.word === 'string' && !!alt.word.trim() && alt.word.length <= LIMITS.word && typeof alt.translation === 'string' && !!alt.translation.trim() && alt.translation.length <= LIMITS.translation && !(request && collapsedTarget(request.heard, alt.word));
    });
    if (value.confidence === 'high') value.alternatives = [];
    // The prompt leaves sentence examples empty. Also remove an accidental copy of the target
    // without guessing which grammatical forms are sentences or changing a supplied context line.
    if (request && !String(request.line || '').trim() && comparisonText(value.example) === comparisonText(value.word)) value.example = '';
    return value;
  }
  function create(env) {
    function locked(fn) { return env.withLock(function () { env.recover(); return fn(); }); }
    function rows() {
      var entries = env.sheet.read();
      entries.forEach(function (r) {
        if (!r.id) { var fresh = env.uuid(); env.sheet.assignId(r, fresh); r.id = fresh; }
      });
      return entries.map(cleanEntry);
    }
    function lookup(entries, target) { return entries.find(function (e) { return e.id === target; }); }
    function resolve(entries, target) {
      var seen = {}, original = target;
      for (var step = 0; step < 100; step++) {
        if (lookup(entries, target)) return { id: target, redirected: target !== original };
        if (seen[target]) throw fault('server_error', 'A merged word needs a sync history check.');
        seen[target] = true;
        var receipt = env.receipts.get('capture:' + target);
        if (!receipt || !receipt.target || receipt.target === target) return { id: target, redirected: target !== original };
        target = receipt.target;
      }
      throw fault('server_error', 'A merged word needs a sync history check.');
    }
    function prior(key, entries) {
      var cached = env.cache.get(key);
      if (cached) {
        if (!cached.entry) return cached;
        var cachedTarget = resolve(entries, cached.entry.id).id, latest = lookup(entries, cachedTarget);
        if (!latest) return { ok: true, deleted: true, id: cachedTarget };
        var fresh = Object.assign({}, cached, { entry: latest });
        if (cachedTarget !== cached.entry.id) fresh.duplicateOf = cachedTarget;
        if (latest.status !== 'pending' && fresh.error && fresh.error.code === 'translation_failed') { fresh.ok = true; delete fresh.error; }
        return fresh;
      }
      var receipt = env.receipts.get(key);
      if (!receipt) return null;
      var target = receipt.target ? resolve(entries, receipt.target).id : null;
      var current = target ? lookup(entries, target) : null;
      var response = { ok: true };
      if (current) response.entry = current;
      else { response.deleted = true; response.id = target || receipt.id; }
      if (receipt.duplicateOf) response.duplicateOf = target || receipt.duplicateOf;
      if (receipt.failed && current && current.status === 'pending') {
        response.ok = false; response.error = { code: 'translation_failed', message: 'Saved. Translation will be retried automatically.' };
      }
      if (receipt.confidence) response.confidence = receipt.confidence;
      if (receipt.alternatives) response.alternatives = receipt.alternatives;
      return response;
    }
    function commit(key, changes, response, receiptMetadata) {
      var receipt = { id: response.id || (response.entry && response.entry.id), target: response.entry && response.entry.id };
      if (response.duplicateOf) receipt.duplicateOf = response.duplicateOf;
      if (!response.ok) receipt.failed = true;
      if (response.confidence && response.confidence !== 'high') { receipt.confidence = response.confidence; receipt.alternatives = response.alternatives; }
      if (receiptMetadata) Object.assign(receipt, receiptMetadata);
      env.commit(key, changes, receipt);
      try { env.cache.put(key, response, 21600); } catch (_) { /* Durable receipt remains authoritative. */ }
      return response;
    }
    function translated(request, allowed) {
      var target = Object.assign({}, request);
      // Older entries may have the whole heard passage copied into Example. It is not separate context.
      if (comparisonText(target.line) === comparisonText(target.heard)) target.line = '';
      try { return { value: validTranslation(env.translate(target, allowed), allowed, target) }; }
      catch (e) { if (e.code === 'busy') throw e; return { error: true }; }
    }
    function capture(request) {
      id(request.id); text(request.heard, 'What you heard', LIMITS.heard, true); text(request.line, 'The line', LIMITS.line); text(request.show, 'Show', LIMITS.show);
      if (request.allowDuplicate != null && typeof request.allowDuplicate !== 'boolean') throw fault('bad_request', 'allowDuplicate must be true or false.');
      var key = 'capture:' + request.id;
      var initial = locked(function () {
        var all = rows(), previous = prior(key, all), existing = lookup(all, request.id);
        return { previous: previous || (existing ? { ok: true, entry: existing } : null), categories: categories(all) };
      });
      if (initial.previous) return initial.previous;
      var result = translated(request, initial.categories);
      return locked(function () {
        var all = rows(), previous = prior(key, all), existing = lookup(all, request.id);
        if (previous) return previous;
        if (existing) return { ok: true, entry: existing };
        var now = env.now(), tr = result.value;
        if (tr && categories(all).indexOf(tr.category) < 0) tr = null;
        var match = tr && !request.allowDuplicate && all.find(function (e) { return e.status === 'ok' && normalizeWord(e.word) === normalizeWord(tr.word); });
        if (match) {
          var patch = { lookups: match.lookups + 1, updated: now };
          if (!match.show && request.show) patch.show = request.show;
          var updated = Object.assign({}, match, patch);
          return commit(key, [{ type: 'patch', id: match.id, fields: patch }], { ok: true, entry: updated, duplicateOf: match.id, confidence: tr.confidence, alternatives: tr.alternatives });
        }
        var entry = { id: request.id, word: tr ? tr.word : request.heard, translation: tr ? tr.translation : '', literal: tr ? tr.literal : '', register: tr ? tr.register : '', category: tr ? tr.category : '', example: tr ? tr.example : (request.line || ''), show: request.show || '', added: now, lookups: 1, study: 'New', lastStudied: '', heard: request.heard, status: tr ? 'ok' : 'pending', updated: now };
        var response = { ok: !!tr, entry: entry };
        if (tr) { response.confidence = tr.confidence; response.alternatives = tr.alternatives; }
        else response.error = { code: 'translation_failed', message: 'Saved. Translation will be retried automatically.' };
        return commit(key, [{ type: 'append', entry: entry }], response, { allowDuplicate: request.allowDuplicate === true });
      });
    }
    function retranslate(request) {
      id(request.id); id(request.opId, 'Operation ID'); text(request.heard, 'What you heard', LIMITS.heard, true);
      var key = 'retranslate:' + request.opId;
      var initial = locked(function () {
        var all = rows(), previous = prior(key, all), resolved = resolve(all, request.id), entry = lookup(all, resolved.id);
        if (!previous && !entry) throw fault('bad_request', 'This word no longer exists.');
        return { previous: previous, entry: entry, categories: categories(all) };
      });
      if (initial.previous) return initial.previous;
      var result = translated({ heard: request.heard, line: initial.entry.example || '', show: initial.entry.show }, initial.categories);
      return locked(function () {
        var all = rows(), previous = prior(key, all), resolved = resolve(all, request.id), current = lookup(all, resolved.id);
        if (previous) return previous;
        if (!current) return commit(key, [], { ok: true, deleted: true, id: request.id });
        var tr = result.value;
        if (tr && categories(all).indexOf(tr.category) < 0) tr = null;
        // A concurrent edit wins. Do not overwrite newer human changes with an older API response.
        if (current.id !== initial.entry.id || !translationUnchanged(current, initial.entry)) return commit(key, [], { ok: true, entry: current });
        var patch = tr ? { word: tr.word, translation: tr.translation, literal: tr.literal, example: tr.example, category: tr.category, register: tr.register, status: 'ok', updated: env.now() } : { word: request.heard, heard: current.heard || '', translation: '', literal: '', example: current.example || '', register: '', status: 'pending', updated: env.now() };
        var response = { ok: !!tr, entry: Object.assign({}, current, patch) };
        if (tr) { response.confidence = tr.confidence; response.alternatives = tr.alternatives; }
        else response.error = { code: 'translation_failed', message: 'Saved. Translation will be retried automatically.' };
        return commit(key, [{ type: 'patch', id: current.id, fields: patch }], response);
      });
    }
    function mutate(request) {
      id(request.id); id(request.opId, 'Operation ID');
      var patch = {}, action = request.action, key = action + ':' + request.opId;
      if (action === 'update') {
        if (!request.fields || typeof request.fields !== 'object' || Array.isArray(request.fields) || !Object.keys(request.fields).length) throw fault('bad_request', 'Choose fields to update.');
        Object.keys(request.fields).forEach(function (k) {
          if (EDITABLE.indexOf(k) < 0) throw fault('bad_request', 'That field cannot be edited.');
          var max = LIMITS[k];
          patch[k] = text(request.fields[k], k, max, k === 'word');
          if (k === 'category') patch[k] = patch[k].trim();
          if (k === 'register' && patch[k] && REGISTERS.indexOf(patch[k]) < 0) throw fault('bad_request', 'Choose a valid register.');
        });
      } else if (action === 'study') {
        if (['known', 'learning'].indexOf(request.result) < 0) throw fault('bad_request', 'Study result must be known or learning.');
        patch.study = request.result === 'known' ? 'Known' : 'Learning';
        patch.lastStudied = env.now();
      }
      return locked(function () {
        var all = rows(), previous = prior(key, all), resolved = resolve(all, request.id), current = lookup(all, resolved.id);
        if (previous) return previous;
        if (action === 'delete') {
          if (request.undoCapture === true && resolved.redirected && current) return commit(key, [], { ok: true, entry: current, duplicateOf: current.id, undoSkipped: true });
          return commit(key, current ? [{ type: 'delete', id: current.id }] : [], { ok: true, deleted: true, id: current ? current.id : request.id });
        }
        if (!current && action === 'study') return commit(key, [], { ok: true, deleted: true, id: request.id });
        if (!current) throw fault('bad_request', 'This word no longer exists.');
        if (action === 'update' && current.status === 'pending') {
          var manualWord = patch.word == null ? current.word : patch.word;
          var manualTranslation = patch.translation == null ? current.translation : patch.translation;
          if (String(manualWord || '').trim() && String(manualTranslation || '').trim()) patch.status = 'ok';
        }
        patch.updated = env.now();
        return commit(key, [{ type: 'patch', id: current.id, fields: patch }], { ok: true, entry: Object.assign({}, current, patch) });
      });
    }
    function dispatch(request) {
      if (!request || typeof request !== 'object' || Array.isArray(request)) throw fault('bad_request', 'Send a JSON request.');
      if (request.action === 'capture') return capture(request);
      if (request.action === 'retranslate') return retranslate(request);
      if (['update', 'study', 'delete'].indexOf(request.action) >= 0) return mutate(request);
      if (request.action !== 'ping' && request.action !== 'list') throw fault('bad_request', 'Unknown action.');
      return locked(function () {
        var all = rows();
        if (request.action === 'ping') return { ok: true, version: VERSION, rowCount: all.length };
        var ordered = all.slice().sort(function (a, b) { return String(b.updated || b.added).localeCompare(String(a.updated || a.added)); });
        return { ok: true, version: VERSION, fields: FIELDS, rows: all.map(function (e) { return FIELDS.map(function (k) { return e[k]; }); }), categories: categories(all), recentShows: Array.from(new Set(ordered.map(function (e) { return e.show; }).filter(Boolean))).slice(0, 12) };
      });
    }
    function sweep() {
      var candidates = locked(function () {
        var all = rows();
        all.filter(function (e) { return e.status === 'pending' && String(e.word || '').trim() && String(e.translation || '').trim(); }).forEach(function (entry) {
          // A manual translation is an explicit completion. Preserve it instead of replacing it with a model guess.
          var patch = { status: 'ok', updated: env.now() };
          commit('manual:' + env.uuid(), [{ type: 'patch', id: entry.id, fields: patch }], { ok: true, entry: Object.assign({}, entry, patch) });
          entry.status = 'ok';
        });
        return all.filter(function (e) { return e.status === 'pending'; }).slice(0, 20);
      });
      var completed = 0, sweepStarted = Date.now();
      candidates.forEach(function (candidate) {
        if (Date.now() - sweepStarted > 240000) return;
        var allowed = locked(function () { return categories(rows()); });
        var result = translated({ heard: candidate.word || candidate.heard, line: candidate.example || '', show: candidate.show }, allowed);
        if (!result.value) return;
        locked(function () {
          var all = rows(), current = lookup(all, candidate.id), tr = result.value;
          if (!current || current.status !== 'pending' || !translationUnchanged(current, candidate) || categories(all).indexOf(tr.category) < 0) return;
          var captureReceipt = env.receipts.get('capture:' + current.id);
          var match = !(captureReceipt && captureReceipt.allowDuplicate) && all.find(function (e) { return e.id !== current.id && e.status === 'ok' && normalizeWord(e.word) === normalizeWord(tr.word); });
          var key = 'sweep:' + current.id + ':' + current.updated;
          var now = env.now();
          if (match) {
            var matchPatch = { lookups: match.lookups + current.lookups, updated: now };
            if (!match.show && current.show) matchPatch.show = current.show;
            commit(key, [{ type: 'patch', id: match.id, fields: matchPatch }, { type: 'receipt', key: 'capture:' + current.id, receipt: { target: match.id, duplicateOf: match.id } }, { type: 'delete', id: current.id }], { ok: true, entry: Object.assign({}, match, matchPatch), duplicateOf: match.id });
          } else {
            var patch = { word: tr.word, translation: tr.translation, literal: tr.literal, category: tr.category, register: tr.register, example: tr.example, status: 'ok', updated: now };
            commit(key, [{ type: 'patch', id: current.id, fields: patch }], { ok: true, entry: Object.assign({}, current, patch), confidence: tr.confidence, alternatives: tr.alternatives });
          }
          env.cache.remove('capture:' + current.id);
          completed += 1;
        });
      });
      return { checked: candidates.length, completed: completed };
    }
    return { dispatch: dispatch, sweep: sweep };
  }
  return { create: create, limits: LIMITS, validateTranslation: validTranslation, normalizeWord: normalizeWord, escapeFormula: escapeFormula, fields: FIELDS, columns: COLUMNS, version: VERSION, fault: fault, registers: REGISTERS };
}());
