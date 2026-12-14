// Pure shared client utilities. No browser globals or dependencies.
export const ENTRY_FIELDS = ['id', 'word', 'translation', 'example', 'category', 'literal', 'register', 'show', 'added', 'lookups', 'study', 'lastStudied', 'heard', 'status', 'updated'];
export const EDIT_FIELDS = ['word', 'translation', 'literal', 'example', 'category', 'register', 'show'];
export const RETRY_DELAYS = [2000, 5000, 15000, 60000];

export function normalizedKey(value) {
  return String(value ?? '').normalize('NFC').toLowerCase().trim()
    .replace(/[‘’]/g, "'").replace(/\s+/g, ' ')
    .replace(/^["'«»“”\s]+|["'«»“”\s]+$/g, '').trim()
    .replace(/^(?:(?:le|la|les|un|une|des)\s+|l')/u, '').trim();
}

export function searchKey(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr').replace(/[‘’]/g, "'");
}

export function searchEntries(entries, query = '') {
  const needle = searchKey(query).trim();
  return entries.filter(entry => !needle || ['word', 'translation', 'example', 'show'].some(field => searchKey(entry[field]).includes(needle)));
}

export function formulaEscape(value) {
  return typeof value === 'string' && /^[=+\-@]/.test(value) ? `'${value}` : value;
}

// Attempt is the number of failed sends. The fifth waits for the next app open.
export function retryDelay(attempt) {
  return RETRY_DELAYS[attempt - 1] ?? null;
}

export function orderedOperations(operations) {
  return [...operations].sort((a, b) => a.sequence - b.sequence || String(a.opId).localeCompare(String(b.opId)));
}

export function decodeRows(response) {
  if (Array.isArray(response.entries)) return response.entries;
  const fields = response.fields || ENTRY_FIELDS;
  return (response.rows || []).map(row => Array.isArray(row) ? Object.fromEntries(fields.map((field, index) => [field, row[index] ?? ''])) : row);
}

export function applyOperation(entries, operation) {
  const map = new Map(entries.map(entry => [entry.id, { ...entry }]));
  const { action, payload, createdAt } = operation;
  const entry = map.get(payload.id);
  if (action === 'capture') {
    if (!entry) map.set(payload.id, {
      id: payload.id, word: payload.heard, translation: '', literal: '', example: payload.line || '',
      category: '', register: '', show: payload.show || '', added: createdAt, lookups: 1,
      study: 'New', lastStudied: '', heard: payload.heard, status: 'pending', updated: createdAt, _local: true,
    });
  } else if (action === 'delete') {
    map.delete(payload.id);
  } else if (entry) {
    if (action === 'update') {
      for (const field of EDIT_FIELDS) if (Object.hasOwn(payload.fields || {}, field)) entry[field] = payload.fields[field];
    } else if (action === 'study') {
      entry.study = payload.result === 'known' ? 'Known' : 'Learning';
      entry.lastStudied = createdAt;
    } else if (action === 'retranslate') {
      entry.word = payload.heard;
      entry.status = 'pending';
    }
    entry.updated = createdAt;
    entry._local = true;
  }
  return [...map.values()];
}

/** Refresh uses server truth except rows with unsent local operations. */
export function mergeEntries(serverEntries, cachedEntries, operations) {
  const pending = orderedOperations(operations);
  const protectedIds = new Set(pending.map(op => op.payload.id));
  const map = new Map(serverEntries.map(entry => [entry.id, { ...entry }]));
  for (const entry of cachedEntries) if (protectedIds.has(entry.id)) map.set(entry.id, { ...entry });
  let result = [...map.values()];
  for (const operation of pending) result = applyOperation(result, operation);
  return result;
}

export function filterEntries(entries, { query = '', show = '', category = '', study = '', sort = 'newest' } = {}) {
  const result = searchEntries(entries, query).filter(entry =>
    (!show || entry.show === show) && (!category || entry.category === category) &&
    (!study || (Array.isArray(study) ? study.includes(entry.study || 'New') : (entry.study || 'New') === study)));
  const alphabetical = (a, b) => String(a.word || '').localeCompare(String(b.word || ''), 'fr');
  if (sort === 'az' || sort === 'alphabetical') result.sort(alphabetical);
  else if (sort === 'lookups') result.sort((a, b) => Number(b.lookups || 0) - Number(a.lookups || 0) || alphabetical(a, b));
  else {
    const timestamp = value => { const parsed = Date.parse(value); return Number.isFinite(parsed) ? parsed : -Infinity; };
    result.sort((a, b) => timestamp(b.added) - timestamp(a.added) || alphabetical(a, b));
  }
  return result;
}

export function shuffle(entries, random = Math.random) {
  const result = [...entries];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10).join('')}`;
}

/** Enter submits a capture, while Shift+Enter and composition keep editing text. */
export function shouldSubmitCapture(event, composing = false) {
  return event.key === 'Enter' && !event.shiftKey && !event.isComposing && !composing && event.keyCode !== 229 && !event.repeat;
}

/** Older sentence rows may repeat their corrected text in Example. */
export function hasDistinctExample(entry) {
  const comparable = value => String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr');
  return Boolean(comparable(entry.example)) && comparable(entry.example) !== comparable(entry.word);
}
