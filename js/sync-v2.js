import { applyOperation, decodeRows, EDIT_FIELDS, mergeEntries, orderedOperations, retryDelay, uuid } from './core-v2.js';

const MUTATIONS = new Set(['capture', 'retranslate', 'update', 'study', 'delete']);
const clone = value => structuredClone(value);

/**
 * Persistent, local-first sync. onChange receives {entries,outbox,settings}.
 * onResult receives {operation,response} only after a server acknowledgement is
 * atomically committed. Failed translations with a saved entry are acknowledgements.
 * The caller invokes refresh on open, visibility return and the online event.
 */
export class SyncEngine {
  constructor({ store, endpoint, onChange = () => {}, onResult = () => {}, fetch = globalThis.fetch?.bind(globalThis),
    online = () => globalThis.navigator?.onLine !== false, now = () => Date.now(), makeId = uuid,
    schedule = (fn, delay) => setTimeout(fn, delay), cancel = handle => clearTimeout(handle), autoFlush = true } = {}) {
    if (!store) throw new Error('Au vol needs a local store.');
    Object.assign(this, { store, endpoint, onChange, onResult, fetch, online, now, makeId, schedule, cancel, autoFlush });
    this.state = { entries: [], outbox: [], settings: {} };
    this.syncing = false;
    this._flushPromise = null;
    this._refreshPromise = null;
    this._timer = null;
    this._closed = false;
    this._ackRevision = 0;
    this._acknowledgedIds = new Map();
  }

  async init() { await this._publish(); return this; }

  async _publish() {
    this.state = await this.store.read();
    this.state.outbox = orderedOperations(this.state.outbox);
    if (!this._closed) this.onChange(clone(this.state));
    return this.state;
  }

  status() {
    return {
      online: this.online(), waiting: this.state.outbox.length, lastSynced: this.state.settings.lastSynced || '',
      lastError: this.state.settings.lastError || null, needsKey: !this.state.settings.key || Boolean(this.state.settings.needsKey),
      syncing: this.syncing,
    };
  }

  async setSetting(key, value) {
    await this.store.mutate(state => { state.settings[key] = clone(value); });
    await this._publish();
  }

  async connect(key) {
    const trimmed = String(key || '').trim();
    if (!trimmed) throw new Error('Paste your access key first.');
    const response = await this._request({ action: 'ping' }, trimmed);
    if (!response.ok) throw new Error(response.error?.message || 'Could not connect. Check your access key.');
    await this.store.mutate(state => {
      state.settings.key = trimmed;
      state.settings.serverVersion = response.version || response.serverVersion || '';
      state.settings.needsKey = false;
      state.settings.lastError = null;
    });
    await this._publish();
    return response;
  }

  async enqueue(action, payload = {}) {
    if (!MUTATIONS.has(action)) throw new Error('Unknown change.');
    const operation = await this.store.mutate(state => {
      const data = clone(payload);
      if (action === 'capture') data.id ||= this.makeId();
      if (!data.id) throw new Error('This word has no ID.');
      const alias = state.settings.captureAliases?.[data.id];
      if (alias && action !== 'capture') {
        if (action === 'delete' && data.undoCapture) return { skipped: true, action, payload: data };
        data.id = alias;
      }
      const opId = data.opId || this.makeId();
      delete data.opId;
      const existing = state.outbox.find(op => op.opId === opId);
      if (existing) return clone(existing);
      const op = {
        opId, action, payload: data, sequence: Number(state.settings.nextSequence || 0) + 1,
        createdAt: new Date(this.now()).toISOString(), attempts: 0, nextAttempt: 0, blocked: false,
      };
      state.settings.nextSequence = op.sequence;
      state.entries = applyOperation(state.entries, op);
      state.outbox.push(op);
      return clone(op);
    });
    await this._publish();
    if (this.autoFlush) this.flush().catch(() => {});
    return operation;
  }

  async _request(body, key) {
    if (!this.endpoint) throw new Error('The server address has not been configured.');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 65000);
    try {
      const response = await this.fetch(this.endpoint, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...body, token: key }), redirect: 'follow', cache: 'no-store', signal: controller.signal,
      });
      if (!response.ok) throw new Error('The server could not be reached. Your changes are saved on this device.');
      const result = await response.json();
      if (!result || typeof result.ok !== 'boolean') throw new Error('The server returned an unreadable response. Your changes are saved on this device.');
      return result;
    } finally { clearTimeout(timeout); }
  }

  async flush() {
    if (this._flushPromise) return this._flushPromise;
    if (this._closed) return;
    this._flushPromise = this._flushLoop().finally(() => { this._flushPromise = null; });
    return this._flushPromise;
  }

  async _flushLoop() {
    if (this._timer !== null) { this.cancel(this._timer); this._timer = null; }
    this.syncing = true;
    try {
      while (!this._closed) {
        const current = await this.store.read();
        const op = orderedOperations(current.outbox)[0];
        if (!op || !this.online() || !current.settings.key || current.settings.needsKey || op.blocked || op.nextAttempt === null) break;
        if (op.nextAttempt > this.now()) { this._schedule(op.nextAttempt - this.now()); break; }
        let response;
        try {
          response = await this._request({ action: op.action, ...op.payload, opId: op.opId }, current.settings.key);
        } catch (error) {
          await this._fail(op, { code: 'network', message: error.name === 'AbortError' ? 'The server took too long. Your changes are saved and will retry.' : error.message });
          break;
        }
        if (response.ok || (response.error?.code === 'translation_failed' && response.entry)) {
          const committed = await this._acknowledge(op, response);
          await this._publish();
          if (committed && !this._closed) this.onResult({ operation: clone(op), response: clone(response) });
          continue;
        }
        await this._fail(op, response.error || { code: 'server_error', message: 'Could not sync this change.' });
        break;
      }
    } finally {
      this.syncing = false;
      await this._publish();
    }
  }

  _schedule(delay) {
    if (this._closed || !this.autoFlush) return;
    this._timer = this.schedule(() => { this._timer = null; this.flush().catch(() => {}); }, Math.max(0, delay));
  }

  async _fail(operation, error) {
    let delay = null;
    await this.store.mutate(state => {
      const op = state.outbox.find(item => item.opId === operation.opId);
      if (!op) return;
      const safeError = { code: error.code || 'server_error', message: String(error.message || 'Could not sync this change.'), opId: op.opId };
      op.error = safeError;
      state.settings.lastError = safeError;
      if (error.code === 'unauthorized') state.settings.needsKey = true;
      else if (error.code === 'bad_request') op.blocked = true;
      else {
        op.attempts += 1;
        delay = retryDelay(op.attempts);
        op.nextAttempt = delay === null ? null : this.now() + delay;
      }
    });
    await this._publish();
    if (delay !== null) this._schedule(delay);
  }

  async _acknowledge(operation, response) {
    return this.store.mutate(state => {
      if (!state.outbox.some(op => op.opId === operation.opId)) return false;
      state.outbox = state.outbox.filter(op => op.opId !== operation.opId);
      const originalId = operation.payload.id;
      const returnedId = response.entry?.id || response.id || originalId;
      this._ackRevision += 1;
      this._acknowledgedIds.set(originalId, this._ackRevision);
      this._acknowledgedIds.set(returnedId, this._ackRevision);
      if (returnedId !== originalId) {
        state.settings.captureAliases ||= {};
        state.settings.captureAliases[originalId] = returnedId;
        state.outbox = state.outbox.filter(op => !(op.payload.id === originalId && op.action === 'delete' && op.payload.undoCapture));
        for (const op of state.outbox) if (op.payload.id === originalId) op.payload.id = returnedId;
      }
      const map = new Map(state.entries.map(entry => [entry.id, entry]));
      if (returnedId !== originalId || operation.action === 'delete' || response.deleted) map.delete(originalId);
      if (response.deleted) map.delete(returnedId);
      if (response.entry && !response.deleted) {
        const entry = { ...response.entry };
        delete entry._local;
        if (response.confidence) entry.confidence = response.confidence;
        if (response.alternatives) entry.alternatives = response.alternatives;
        map.set(returnedId, entry);
      } else if (operation.action !== 'delete' && !response.deleted && map.has(returnedId)) {
        map.set(returnedId, { ...map.get(returnedId), _local: false });
      }
      let entries = [...map.values()];
      for (const op of orderedOperations(state.outbox)) entries = applyOperation(entries, op);
      state.entries = entries;
      state.settings.lastSynced = new Date(this.now()).toISOString();
      state.settings.lastError = response.error?.code === 'translation_failed' ? {
        code: 'translation_failed', message: response.error.message || 'Saved. Translation will retry automatically.', opId: operation.opId,
      } : null;
      return true;
    });
  }

  /** New app open, foreground return, or reconnect starts a fresh backoff cycle. */
  async refresh() {
    if (this._refreshPromise) return this._refreshPromise;
    this._refreshPromise = this._refresh().finally(() => { this._refreshPromise = null; });
    return this._refreshPromise;
  }

  async _refresh() {
    await this.retry({ send: false });
    await this.flush();
    const current = await this.store.read();
    if (!this.online() || !current.settings.key || current.settings.needsKey) return;
    const listRevision = this._ackRevision;
    try {
      const response = await this._request({ action: 'list' }, current.settings.key);
      if (!response.ok) {
        await this.store.mutate(state => {
          state.settings.lastError = response.error || { code: 'server_error', message: 'Could not refresh your library.' };
          if (response.error?.code === 'unauthorized') state.settings.needsKey = true;
        });
      } else {
        await this.store.mutate(state => {
          // A capture/edit can be acknowledged while an older list response is
          // in flight. Preserve those newer values and deletions as well as
          // the operations that are still waiting in the outbox.
          const remote = new Map(decodeRows(response).map(entry => [entry.id, entry]));
          const local = new Map(state.entries.map(entry => [entry.id, entry]));
          for (const [id, revision] of this._acknowledgedIds) if (revision > listRevision) {
            if (local.has(id)) remote.set(id, local.get(id));
            else remote.delete(id);
          }
          state.entries = mergeEntries([...remote.values()], state.entries, state.outbox);
          state.settings.categories = response.categories || [];
          state.settings.recentShows = [...new Set([...(response.recentShows || []), ...(state.settings.recentShows || [])])].filter(Boolean).slice(0, 12);
          state.settings.serverVersion = response.version || response.serverVersion || state.settings.serverVersion || '';
          state.settings.lastSynced = new Date(this.now()).toISOString();
          // Keep validation errors visible until that operation is repaired.
          if (!state.outbox.some(op => op.error)) state.settings.lastError = null;
        });
      }
    } catch (error) {
      await this.store.mutate(state => { state.settings.lastError = { code: 'network', message: error.name === 'AbortError' ? 'Refresh timed out. Your saved words are available here.' : error.message }; });
    }
    await this._publish();
  }

  async retry({ send = true } = {}) {
    await this.store.mutate(state => {
      for (const op of state.outbox) if (!op.blocked) { op.attempts = 0; op.nextAttempt = 0; }
    });
    if (send) return this.flush();
  }

  /** Correct a retained bad_request without silently discarding user input. */
  async repairOperation(opId, payload) {
    await this.store.mutate(state => {
      const op = state.outbox.find(item => item.opId === opId);
      if (!op) throw new Error('This change has already synced.');
      if (!op.blocked || op.error?.code !== 'bad_request') throw new Error('This change may already be syncing. Wait for its result before editing it.');
      const replacement = { ...op.payload, ...clone(payload), id: op.payload.id };
      if (op.action === 'update') replacement.fields = { ...op.payload.fields, ...clone(payload.fields || {}) };
      op.payload = replacement;
      op.blocked = false;
      op.error = null;
      op.attempts = 0;
      op.nextAttempt = 0;
      // A rejected capture has never reached the Sheet. Recreate its provisional
      // cache row from the repaired input, then replay later edits in order.
      let entries = op.action === 'capture' ? state.entries.filter(entry => entry.id !== op.payload.id) : state.entries;
      const ordered = orderedOperations(state.outbox);
      for (const pending of ordered.slice(ordered.findIndex(item => item.opId === opId))) entries = applyOperation(entries, pending);
      state.entries = entries;
      state.settings.lastError = state.outbox.find(item => item.error)?.error || null;
    });
    await this._publish();
    if (this.autoFlush) return this.flush();
  }

  /** Explicitly preserve a locally edited word whose Sheet row was deleted. */
  async saveAsNew(opId) {
    const saved = await this.store.mutate(state => {
      const queue = orderedOperations(state.outbox);
      const index = queue.findIndex(item => item.opId === opId);
      const previous = queue[index];
      if (!previous) throw new Error('This change has already synced.');
      if (!previous.blocked || previous.error?.code !== 'bad_request' ||
          !['update', 'retranslate', 'study'].includes(previous.action) ||
          previous.error.message !== 'This word no longer exists.') {
        throw new Error('Only a saved change to a deleted word can be recovered as a new word.');
      }
      const oldId = previous.payload.id;
      const cached = state.entries.find(entry => entry.id === oldId);
      if (!cached) throw new Error('The local copy of this word is unavailable. The waiting change is still saved.');
      const retranslating = previous.action === 'retranslate';
      const heard = String(retranslating ? previous.payload.heard || '' : cached.word || previous.payload.heard || cached.heard || '');
      if (!heard.trim() || heard.length > 2000) throw new Error('Keep the French text between 1 and 2000 characters before saving it as new.');
      const id = this.makeId();
      const createdAt = new Date(this.now()).toISOString();
      const capture = {
        ...previous, action: 'capture',
        payload: { id, heard, line: retranslating ? '' : String(cached.example || '').length <= 2000 ? String(cached.example || '') : '',
          show: String(cached.show || '').length <= 80 ? String(cached.show || '') : '', allowDuplicate: true },
        createdAt, attempts: 0, nextAttempt: 0, blocked: false, error: null,
        // Retain the rejected request until the replacement is acknowledged.
        recovery: { originalOperation: clone(previous), entry: clone(cached) },
      };
      // A retranslation's cached meaning still belongs to the rejected guess.
      // Keep the fresh generated fields; later explicit edits already remain
      // in the queue and will replay after the recovered capture.
      const fields = retranslating ? { show: String(cached.show || '') } :
        Object.fromEntries(EDIT_FIELDS.map(field => [field, String(cached[field] ?? '')]));
      if (!retranslating) fields.word ||= heard;
      const restore = { opId: this.makeId(), action: 'update', payload: { id, fields }, createdAt,
        attempts: 0, nextAttempt: 0, blocked: false };
      const inserted = [capture, restore];
      const laterStudy = queue.slice(index + 1).some(op => op.payload.id === oldId && op.action === 'study');
      if (!laterStudy && ['Learning', 'Known'].includes(cached.study)) inserted.push({
        opId: this.makeId(), action: 'study', payload: { id, result: cached.study === 'Known' ? 'known' : 'learning' },
        createdAt, attempts: 0, nextAttempt: 0, blocked: false,
      });
      queue.splice(index, 1, ...inserted);
      for (let i = index + inserted.length; i < queue.length; i++) if (queue[i].payload.id === oldId) queue[i].payload.id = id;
      queue.forEach((op, sequence) => { op.sequence = sequence + 1; });
      state.settings.nextSequence = queue.length;
      state.settings.captureAliases ||= {};
      state.settings.captureAliases[oldId] = id;
      state.outbox = queue;
      let entries = state.entries.filter(entry => entry.id !== oldId);
      for (const op of queue.slice(index)) entries = applyOperation(entries, op);
      state.entries = entries;
      state.settings.lastError = queue.find(op => op.error)?.error || null;
      // Protect this local replacement from a list already in flight.
      this._ackRevision += 1;
      this._acknowledgedIds.set(oldId, this._ackRevision);
      this._acknowledgedIds.set(id, this._ackRevision);
      return { id, operation: clone(capture) };
    });
    await this._publish();
    if (this.autoFlush) this.flush().catch(() => {});
    return saved;
  }

  close() {
    this._closed = true;
    if (this._timer !== null) this.cancel(this._timer);
    this.store.close();
  }
}
