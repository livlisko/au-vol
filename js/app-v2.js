import { openStore } from './store-v2.js';
import { SyncEngine } from './sync-v2.js';
import { filterEntries, hasDistinctExample, shouldSubmitCapture } from './core-v2.js';
import { ENDPOINT, APP_VERSION } from './config-v2.js';

const $ = id => document.getElementById(id);
const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
const palette = ['#FFE14D', '#4DE1FF', '#FF5FD2', '#5BE38A', '#FF6B6B', '#FFFFFF'];
const categoryColors = { 'Language & Expressions': '#4DE1FF', 'Everyday life': '#FFE14D', 'Beach & Nature': '#5BE38A', 'At home': '#FF5FD2', Body: '#FF6B6B' };
const registers = ['neutral', 'familier', 'argot', 'soutenu', 'vulgaire'];
let sync;
let ready = false;
let activeTab = 'catch';
let forcedSetup = false;
let session = [];
let resultId = null;
let editingId = null;
let editingOperation = null;
let detailSnapshot = {};
let deck = [];
let deckStarted = false;
let studyIndex = 0;
let studyKnown = 0;
let studyLearning = 0;
let revealed = false;
let studyBusy = false;
let toastTimer;
let undoTimer;
let captureComposing = false;
let captureSaving = false;

function textClass(base, value) { const length = String(value || '').length; return base + (length > 260 ? ' text-passage' : length > 90 ? ' text-long' : ''); }
function resizeHeardInput() { const input = $('heard-input'); input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 260)}px`; }
function state() { return sync?.state || { entries: [], outbox: [], settings: {} }; }
function categories() { return [...new Set([...(state().settings.categories || []), ...state().entries.map(row => row.category)].filter(Boolean))].sort((a, b) => a.localeCompare(b)); }
function colorFor(category) { if (categoryColors[category]) return categoryColors[category]; const unknown = categories().filter(name => !categoryColors[name]); return palette[Math.max(unknown.indexOf(category), 0) % palette.length]; }
function categoryStyle(node, category) { node.style.setProperty('--category', colorFor(category)); }
function notify(message) { clearTimeout(toastTimer); $('notice').textContent = message; $('notice').hidden = false; toastTimer = setTimeout(() => { $('notice').hidden = true; }, 4000); }
function describeError(error) { return String(error?.message || 'Something went wrong. Your saved words are still here.'); }
function currentEntry(id) { return state().entries.find(row => row.id === id); }
function hasQueuedCapture(id) { return state().outbox.some(op => op.action === 'capture' && op.payload.id === id); }
function dateLabel(value) { if (!value) return 'Not yet'; const date = new Date(value); return Number.isNaN(date.valueOf()) ? 'Not yet' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date); }
function setOptions(select, values, firstLabel, extra = []) {
  const signature = JSON.stringify([values, firstLabel, extra]);
  if (select.dataset.options === signature) return;
  const old = select.value;
  const options = [];
  if (firstLabel !== null) options.push(new Option(firstLabel, ''));
  values.forEach(value => options.push(new Option(value, value)));
  extra.forEach(([label, value]) => options.push(new Option(label, value)));
  select.replaceChildren(...options); select.value = old; select.dataset.options = signature;
}
function showApp() {
  const needsKey = !ready || forcedSetup || sync.status().needsKey;
  $('setup-screen').hidden = !needsKey;
  $('tabs').hidden = needsKey;
  for (const tab of ['catch', 'library', 'study']) $(tab + '-screen').hidden = needsKey || activeTab !== tab;
  if (needsKey) { $('detail-dialog').close(); $('settings-dialog').close(); }
}
function renderSync() {
  if (!sync) return;
  const status = sync.status();
  const label = $('sync-indicator');
  label.className = 'sync-indicator';
  if (!status.online) { label.textContent = status.waiting ? `Offline · ${status.waiting} waiting` : 'Offline'; label.classList.add('offline'); }
  else if (status.needsKey || forcedSetup) { label.textContent = 'Connect your library'; label.classList.add('offline'); }
  else if (status.waiting) { label.textContent = `${status.waiting} waiting`; label.classList.add('waiting'); }
  else if (status.syncing) { label.textContent = 'Syncing'; label.classList.add('waiting'); }
  else if (status.lastError && status.lastError.code !== 'translation_failed') { label.textContent = 'Sync needs attention'; label.classList.add('waiting'); }
  else { label.textContent = status.lastSynced ? 'Synced' : 'Connecting'; }
  showApp();
  if ($('settings-dialog').open) renderSettings();
}
function renderWatching() {
  $('watching-label').textContent = state().settings.nowWatching || 'Not watching anything';
  const shows = [...new Set([...(state().settings.recentShows || []), ...state().entries.map(row => row.show)].filter(Boolean))].slice(0, 10);
  const buttons = shows.map(show => { const button = el('button', '', show); button.type = 'button'; button.addEventListener('click', () => chooseShow(show)); return button; });
  $('recent-shows').replaceChildren(...buttons);
}
async function chooseShow(show) {
  try { await sync.setSetting('nowWatching', show); if (show) await sync.setSetting('recentShows', [...new Set([show, ...(state().settings.recentShows || [])])].slice(0, 12)); $('watching-panel').hidden = true; $('watching-toggle').setAttribute('aria-expanded', 'false'); $('show-input').value = ''; }
  catch (error) { notify(describeError(error)); }
}
function metaRow(entry, withCategory = true) {
  const row = el('div', 'meta-row');
  if (entry.register) row.append(el('span', 'pill register-pill', entry.register));
  if (withCategory && entry.category) row.append(el('span', 'pill category-pill', entry.category));
  return row;
}
function subtitleCard(entry) {
  const card = el('article', 'subtitle-card'); categoryStyle(card, entry.category);
  const word = el('h2', textClass('word', entry.word || entry.heard), entry.word || entry.heard); word.lang = 'fr'; card.append(word);
  if (entry.translation) card.append(el('p', textClass('translation', entry.translation), entry.translation));
  if (entry.literal) { const literal = el('p', 'literal', 'Literally '); literal.append(el('span', '', entry.literal)); card.append(literal); }
  const meta = metaRow(entry); if (meta.childElementCount) card.append(meta);
  if (hasDistinctExample(entry)) { const example = el('p', 'example', entry.example); example.lang = 'fr'; card.append(example); }
  if (entry.status === 'pending' || hasQueuedCapture(entry.id)) {
    const pending = el('p', 'pending-copy');
    const queued = hasQueuedCapture(entry.id);
    if (queued && navigator.onLine) pending.append(el('span', 'pulse-dot'));
    pending.append(document.createTextNode(queued ? (navigator.onLine ? 'Translating…' : 'Saved here. Waiting for a connection.') : 'Saved. Translation will retry automatically.'));
    card.append(pending);
  }
  return card;
}
function renderResult() {
  const record = session.find(item => item.id === resultId);
  const entry = currentEntry(resultId);
  const host = $('result'); host.replaceChildren();
  if (!entry || !record) return;
  host.append(subtitleCard(entry));
  const footer = el('div', 'result-footer');
  if (entry.show) footer.append(el('span', 'show-tag', entry.show));
  else footer.append(el('span'));
  if (!record.duplicate && Date.now() < record.undoUntil) {
    const undo = el('button', 'secondary', 'Undo'); undo.type = 'button';
    undo.addEventListener('click', async () => {
      undo.disabled = true;
      try { await sync.enqueue('delete', { id: record.id, undoCapture: true }); session = session.filter(item => item !== record); resultId = session[0]?.id || null; renderResult(); renderSession(); notify('Capture undone.'); }
      catch (error) { notify(describeError(error)); undo.disabled = false; }
    });
    footer.append(undo);
  }
  host.append(footer);
  if (record.duplicate) {
    host.append(el('p', 'result-notice', `Looked up ${Number(entry.lookups) || 1} times`));
    const separate = el('button', 'text-button', 'Different meaning? Save separately'); separate.type = 'button';
    separate.addEventListener('click', async () => { separate.disabled = true; await capture(record.request, true); }); host.append(separate);
  } else if (Number(entry.lookups) > 1) host.append(el('p', 'result-notice', `Looked up ${entry.lookups} times`));
  const alternatives = record.alternatives || entry.alternatives || [];
  const confidence = record.confidence || entry.confidence;
  if (confidence && confidence !== 'high' && alternatives.length) {
    const choices = el('div', 'alternatives'); choices.append(el('p', '', 'Did you mean'));
    const chips = el('div', 'chip-list');
    for (const alternative of alternatives) {
      const chip = el('button', '', alternative.word); chip.type = 'button'; chip.title = alternative.translation || ''; chip.lang = 'fr';
      chip.addEventListener('click', async () => {
        chip.disabled = true;
        if (record.duplicate) {
          // The matched row predates this capture. Keep it intact when choosing
          // another interpretation, and let normal capture dedupe find that one.
          const saved = await capture({ ...record.request, heard: alternative.word });
          if (!saved) chip.disabled = false;
          return;
        }
        try { record.alternatives = []; record.confidence = 'high'; await sync.enqueue('retranslate', { id: entry.id, heard: alternative.word }); renderResult(); }
        catch (error) { notify(describeError(error)); chip.disabled = false; }
      });
      chips.append(chip);
    }
    choices.append(chips); host.append(choices);
  }
  clearTimeout(undoTimer);
  if (!record.duplicate && record.undoUntil > Date.now()) undoTimer = setTimeout(renderResult, record.undoUntil - Date.now() + 50);
}
function renderSession() {
  const host = $('session-list');
  const seen = new Set();
  const cards = session.filter(item => currentEntry(item.id) && !seen.has(item.id) && seen.add(item.id)).map(item => {
    const entry = currentEntry(item.id); const button = el('button', 'session-item'); if (String(entry.word || entry.heard || '').length > 90 || String(entry.translation || '').length > 90) button.classList.add('passage'); button.type = 'button'; categoryStyle(button, entry.category);
    const word = el('strong', '', entry.word || entry.heard); word.lang = 'fr'; button.append(word, el('span', '', entry.translation || (entry.status === 'pending' ? 'Waiting to translate' : '')));
    button.addEventListener('click', () => { resultId = item.id; renderResult(); $('result').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' }); });
    return button;
  });
  host.replaceChildren(...(cards.length ? cards : [el('p', 'empty-state', 'Hear something new? Catch your first word above.')]));
}
async function capture(request, allowDuplicate = false) {
  $('catch-error').textContent = '';
  try {
    const operation = await sync.enqueue('capture', { ...request, allowDuplicate });
    const id = operation.payload.id;
    session.unshift({ id, request, duplicate: false, undoUntil: Date.now() + 10000 }); resultId = id;
    renderResult(); renderSession();
    return true;
  } catch (error) { $('catch-error').textContent = describeError(error); return false; }
}
function onResult({ operation, response }) {
  const id = operation.payload.id;
  const record = session.find(item => item.id === id);
  if (record && response.entry) {
    record.id = response.entry.id; record.duplicate = Boolean(response.duplicateOf);
    record.confidence = response.confidence || response.entry.confidence; record.alternatives = response.alternatives || response.entry.alternatives || [];
    if (operation.action === 'capture' && !record.duplicate) record.undoUntil = Date.now() + 10000;
    if (resultId === id) resultId = record.id;
  }
  renderResult(); renderSession();
}
function libraryFilters() { return { query: $('search-input').value, show: $('filter-show').value, category: $('filter-category').value, study: $('filter-study').value, sort: $('sort-input').value }; }
function filteredEntries(forStudy = false) {
  const filters = libraryFilters();
  if (forStudy && !filters.study) filters.study = ['New', 'Learning'];
  return filterEntries(state().entries, filters);
}
function renderLibrary() {
  const shows = [...new Set(state().entries.map(row => row.show).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  setOptions($('filter-show'), shows, 'All shows'); setOptions($('filter-category'), categories(), 'All categories');
  const entries = filteredEntries(); $('library-count').textContent = `${entries.length} ${entries.length === 1 ? 'word' : 'words'}`;
  const cards = entries.map(entry => {
    const button = el('button', 'library-card'); button.type = 'button'; categoryStyle(button, entry.category);
    const word = el('h2', textClass('', entry.word || entry.heard), entry.word || entry.heard || 'Untitled entry'); word.lang = 'fr';
    button.append(word, el('p', 'translation', entry.translation || (entry.status === 'pending' ? 'Waiting to translate' : 'Add a translation')));
    const meta = metaRow(entry, false); if (entry.show) meta.append(el('span', 'card-show', entry.show)); if (entry.category) { const category = el('span', 'sr-only', entry.category); meta.append(category); }
    if (meta.childElementCount) button.append(meta);
    if (Number(entry.lookups) > 1) button.append(el('p', 'lookup-count', `Looked up ${entry.lookups} times`));
    button.addEventListener('click', () => openDetail(entry.id)); return button;
  });
  $('library-list').replaceChildren(...(cards.length ? cards : [el('p', 'empty-state', state().entries.length ? 'No words match these filters.' : 'Your words will appear here. Catch a word to begin.')]));
}
function openDetail(id, operation = null) {
  const entry = currentEntry(id); if (!entry) return;
  editingId = id; editingOperation = operation; const form = $('detail-form');
  const cats = categories(); if (entry.category && !cats.includes(entry.category)) cats.push(entry.category);
  setOptions($('edit-category'), cats, 'Choose a category', [['New category', '__new__']]);
  const values = { ...entry, ...(operation?.action === 'update' ? operation.payload.fields : {}) };
  if (operation?.action === 'capture') Object.assign(values, { word: operation.payload.heard, example: operation.payload.line, show: operation.payload.show });
  if (operation?.action === 'retranslate') values.word = operation.payload.heard;
  for (const name of ['word', 'translation', 'literal', 'example', 'category', 'register', 'show']) {
    form.elements[name].value = values[name] || '';
    const captureOnly = operation && ['capture', 'retranslate'].includes(operation.action);
    form.elements[name].closest('label').hidden = Boolean(captureOnly && !(operation.action === 'capture' ? ['word', 'example', 'show'] : ['word']).includes(name));
  }
  form.querySelector('.form-pair').hidden = Boolean(operation && ['capture', 'retranslate'].includes(operation.action));
  if (entry.register && !registers.includes(entry.register)) { const option = new Option(entry.register, entry.register); form.elements.register.append(option); form.elements.register.value = entry.register; }
  detailSnapshot = Object.fromEntries(['word', 'translation', 'literal', 'example', 'category', 'register', 'show'].map(name => [name, form.elements[name].value]));
  $('detail-title').textContent = operation ? 'Review saved change' : 'Edit word';
  $('save-detail').textContent = operation ? 'Retry change' : 'Save changes';
  $('delete-word').hidden = Boolean(operation);
  $('new-category-label').hidden = true; $('new-category').value = ''; $('detail-error').textContent = operation?.error?.message || '';
  $('settings-dialog').close(); $('detail-dialog').showModal();
}
function startDeck() {
  deck = filteredEntries(true).filter(entry => entry.status !== 'pending').map(entry => entry.id);
  for (let index = deck.length - 1; index > 0; index--) { const other = Math.floor(Math.random() * (index + 1)); [deck[index], deck[other]] = [deck[other], deck[index]]; }
  studyIndex = 0; studyKnown = 0; studyLearning = 0; revealed = false; deckStarted = true; renderStudy();
}
function renderStudy() {
  if (!deckStarted) return;
  while (studyIndex < deck.length && !currentEntry(deck[studyIndex])) studyIndex += 1;
  const host = $('study-content'); host.replaceChildren();
  $('language-label').textContent = $('language-first').checked ? 'French first' : 'English first';
  if (studyIndex >= deck.length) {
    $('study-progress').textContent = deck.length ? `${deck.length} of ${deck.length}` : 'Your next words are waiting';
    const end = el('div', 'study-end'); end.append(el('h2', '', deck.length ? 'A little more fluent.' : 'Nothing to study yet'));
    end.append(el('p', '', deck.length ? 'You made time for your French.' : 'Catch a new word, or change your Library filters to choose another deck.'));
    if (deck.length) { const totals = el('div', 'study-totals'); for (const [count, label] of [[studyKnown, 'Got it'], [studyLearning, 'Not yet']]) { const box = el('div'); box.append(el('strong', '', count), el('span', '', label)); totals.append(box); } end.append(totals); }
    const restart = el('button', 'primary', 'Study again'); restart.type = 'button'; restart.addEventListener('click', startDeck); end.append(restart); host.append(end); return;
  }
  $('study-progress').textContent = `${studyIndex + 1} of ${deck.length}`;
  const entry = currentEntry(deck[studyIndex]); const french = $('language-first').checked;
  const card = el('button', 'flashcard'); if (String(entry.word || '').length > 90 || String(entry.translation || '').length > 90) card.classList.add('passage'); card.type = 'button'; card.setAttribute('aria-label', revealed ? 'Hide the answer' : 'Reveal the answer');
  if (!revealed) { const front = el('strong', textClass('word', french ? entry.word : entry.translation), french ? entry.word : entry.translation); if (french) front.lang = 'fr'; card.append(front, el('span', 'flip-hint', 'Tap to reveal')); }
  else {
    const answer = el('strong', textClass('translation', french ? entry.translation : entry.word), french ? entry.translation : entry.word); if (!french) answer.lang = 'fr'; card.append(answer);
    if (entry.literal) card.append(el('p', 'literal', `Literally ${entry.literal}`));
    if (hasDistinctExample(entry)) { const example = el('p', 'example', entry.example); example.lang = 'fr'; card.append(example); }
    if (entry.register) card.append(el('span', 'pill register-pill', entry.register));
  }
  card.addEventListener('click', () => { revealed = !revealed; renderStudy(); }); host.append(card);
  const actions = el('div', 'study-actions');
  for (const [label, result, cls] of [['Not yet', 'learning', 'secondary'], ['Got it', 'known', 'primary']]) {
    const button = el('button', cls, label); button.type = 'button'; button.disabled = studyBusy;
    button.addEventListener('click', async () => {
      if (studyBusy) return; studyBusy = true; actions.querySelectorAll('button').forEach(node => { node.disabled = true; });
      try { await sync.enqueue('study', { id: entry.id, result }); if (result === 'known') studyKnown++; else studyLearning++; studyIndex++; revealed = false; }
      catch (error) { notify(describeError(error)); }
      finally { studyBusy = false; renderStudy(); }
    }); actions.append(button);
  }
  host.append(actions);
}
function renderSettings() {
  const status = sync.status(); const details = $('sync-details');
  const info = [['Last synced', dateLabel(status.lastSynced)], ['Items waiting', String(status.waiting)], ['Last error', status.lastError?.message || 'None']];
  details.replaceChildren(...info.map(([label, value]) => { const row = el('div'); row.append(el('dt', '', label), el('dd', '', value)); return row; }));
  const errors = state().outbox.filter(op => op.error).map(op => {
    const item = el('div', 'outbox-error'); item.append(el('p', '', `${op.action === 'capture' ? `“${op.payload.heard}”` : 'A saved change'}: ${op.error.message}`));
    if (op.blocked) {
      const canReview = ['capture', 'update', 'retranslate'].includes(op.action) && currentEntry(op.payload.id);
      const review = el('button', 'text-button', canReview ? 'Review change' : 'Retry change'); review.type = 'button';
      review.addEventListener('click', async () => { if (canReview) openDetail(op.payload.id, op); else { review.disabled = true; try { await sync.repairOperation(op.opId, {}); } catch (error) { notify(describeError(error)); } finally { review.disabled = false; } } });
      item.append(review);
      const canSaveAsNew = op.error?.code === 'bad_request' && op.error.message === 'This word no longer exists.' && ['update', 'retranslate', 'study'].includes(op.action) && currentEntry(op.payload.id);
      if (canSaveAsNew) {
        const recover = el('button', 'text-button', 'Save as new word'); recover.type = 'button'; recover.style.marginInlineStart = '16px';
        recover.addEventListener('click', async () => {
          if (!confirm('This word was removed from the sheet. Save your local changes as a new word?')) return;
          recover.disabled = true;
          try {
            await sync.saveAsNew(op.opId);
            $('detail-dialog').close(); $('settings-dialog').close();
            notify('Saved as a new word.');
          } catch (error) { notify(describeError(error)); recover.disabled = false; }
        });
        item.append(recover);
      }
    }
    return item;
  });
  $('outbox-errors').replaceChildren(...errors); $('versions').textContent = `App ${APP_VERSION} · Server ${state().settings.serverVersion || 'not connected'}`;
}
function changeTab(tab) {
  activeTab = tab;
  document.querySelectorAll('[data-tab]').forEach(button => { if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); });
  if (tab === 'study') startDeck(); if (tab === 'library') renderLibrary(); showApp(); window.scrollTo({ top: 0 });
}
function renderAll() {
  if (!ready) return;
  renderSync(); renderWatching(); renderResult(); renderSession(); renderLibrary(); if (activeTab === 'study') renderStudy();
}

// The fragment is removed before any asynchronous work, requests or navigation.
const setupParams = new URLSearchParams(location.hash.slice(1));
const fragmentKey = setupParams.get('key');
if (fragmentKey !== null) history.replaceState(null, '', location.pathname + location.search);

async function boot() {
  try {
    sync = new SyncEngine({ store: await openStore(), endpoint: ENDPOINT, onChange: renderAll, onResult });
    await sync.init(); ready = true; renderAll();
    if (fragmentKey) {
      $('access-key').value = fragmentKey;
      await sync.setSetting('key', fragmentKey);
      try { await sync.connect(fragmentKey); $('access-key').value = ''; notify('Your library is connected.'); }
      catch (error) { forcedSetup = true; $('setup-error').textContent = describeError(error); showApp(); }
    }
    if (!sync.status().needsKey && !forcedSetup) { sync.refresh().catch(error => notify(describeError(error))); if (matchMedia('(hover: hover) and (pointer: fine)').matches) $('heard-input').focus(); }
  } catch (error) {
    $('setup-screen').hidden = false; $('setup-error').textContent = 'Au vol could not open device storage. Allow website storage, then reopen the app.';
    $('connect-button').disabled = true; $('sync-indicator').textContent = 'Storage unavailable';
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(registration => registration.update()).catch(() => {});
}

$('heard-input').addEventListener('compositionstart', () => { captureComposing = true; });
$('heard-input').addEventListener('compositionend', () => { captureComposing = false; });
$('heard-input').addEventListener('input', resizeHeardInput);
$('heard-input').addEventListener('keydown', event => {
  if (shouldSubmitCapture(event, captureComposing)) { event.preventDefault(); $('capture-form').requestSubmit(); }
});
$('capture-form').addEventListener('submit', async event => {
  event.preventDefault(); if (captureSaving || captureComposing) return;
  const heard = $('heard-input').value; const line = $('line-input').value;
  if (!heard.trim()) { $('heard-input').focus(); return; }
  captureSaving = true;
  try {
    const success = await capture({ heard, line, show: state().settings.nowWatching || '' });
    if (success) {
      if ($('heard-input').value === heard) { $('heard-input').value = ''; resizeHeardInput(); }
      if ($('line-input').value === line) $('line-input').value = '';
      $('line-details').open = false;
      if (matchMedia('(hover: hover) and (pointer: fine)').matches) $('heard-input').focus();
    }
  } finally { captureSaving = false; }
});
$('watching-toggle').addEventListener('click', () => { const open = $('watching-panel').hidden; $('watching-panel').hidden = !open; $('watching-toggle').setAttribute('aria-expanded', String(open)); if (open) $('show-input').focus(); });
$('watching-form').addEventListener('submit', event => { event.preventDefault(); const show = $('show-input').value.trim(); if (show) chooseShow(show); });
$('clear-show').addEventListener('click', () => chooseShow(''));
for (const tab of document.querySelectorAll('[data-tab]')) tab.addEventListener('click', () => changeTab(tab.dataset.tab));
for (const id of ['search-input', 'filter-show', 'filter-category', 'filter-study', 'sort-input']) $(id).addEventListener(id === 'search-input' ? 'input' : 'change', renderLibrary);
$('language-first').addEventListener('change', () => { revealed = false; renderStudy(); });
$('settings-button').addEventListener('click', () => { renderSettings(); $('settings-dialog').showModal(); });
for (const button of document.querySelectorAll('[data-close]')) button.addEventListener('click', () => $(button.dataset.close).close());
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('click', event => { if (event.target === dialog) { const bounds = dialog.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close(); } });
$('edit-category').addEventListener('change', () => { $('new-category-label').hidden = $('edit-category').value !== '__new__'; if (!$('new-category-label').hidden) $('new-category').focus(); });
$('detail-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget; const fields = {};
  for (const name of ['word', 'translation', 'literal', 'example', 'category', 'register', 'show']) fields[name] = form.elements[name].value;
  if (fields.category === '__new__') { fields.category = $('new-category').value.trim(); if (!fields.category) { $('new-category').focus(); $('detail-error').textContent = 'Give your new category a name.'; return; } }
  if (!fields.word.trim()) { $('detail-error').textContent = 'Add a French word, expression or sentence.'; return; }
  const button = form.querySelector('[type=submit]'); button.disabled = true;
  try {
    const changed = Object.fromEntries(Object.entries(fields).filter(([name, value]) => value !== detailSnapshot[name]));
    if (editingOperation) {
      const operation = editingOperation;
      const payload = operation.action === 'capture' ? { heard: fields.word, line: fields.example, show: fields.show } : operation.action === 'retranslate' ? { heard: fields.word } : { fields: { ...operation.payload.fields, ...changed } };
      await sync.repairOperation(operation.opId, payload);
    } else if (Object.keys(changed).length) await sync.enqueue('update', { id: editingId, fields: changed });
    $('detail-dialog').close(); notify(editingOperation ? 'Change ready to sync.' : 'Changes saved.');
  }
  catch (error) { $('detail-error').textContent = describeError(error); }
  finally { button.disabled = false; }
});
$('delete-word').addEventListener('click', async () => {
  const entry = currentEntry(editingId); if (!entry || !confirm(`Delete “${entry.word || entry.heard}” from your library?`)) return;
  try { await sync.enqueue('delete', { id: editingId }); $('detail-dialog').close(); notify('Word deleted.'); }
  catch (error) { $('detail-error').textContent = describeError(error); }
});
$('retry-sync').addEventListener('click', async () => { $('retry-sync').disabled = true; try { await sync.refresh(); } finally { $('retry-sync').disabled = false; renderSettings(); } });
$('change-key').addEventListener('click', () => { forcedSetup = true; $('settings-dialog').close(); $('access-key').value = ''; $('setup-error').textContent = ''; renderSync(); $('access-key').focus(); });
$('paste-key').addEventListener('click', async () => { try { $('access-key').value = await navigator.clipboard.readText(); $('setup-error').textContent = ''; } catch { $('setup-error').textContent = 'Paste directly into the access key field.'; $('access-key').focus(); } });
$('setup-form').addEventListener('submit', async event => {
  event.preventDefault(); $('connect-button').disabled = true; $('setup-error').textContent = 'Connecting…';
  try { await sync.connect($('access-key').value); forcedSetup = false; $('access-key').value = ''; $('setup-error').textContent = ''; renderAll(); notify('Your library is connected.'); await sync.refresh(); }
  catch (error) { $('setup-error').textContent = describeError(error); }
  finally { $('connect-button').disabled = false; }
});
window.addEventListener('online', () => { if (ready) sync.refresh().catch(error => notify(describeError(error))); });
window.addEventListener('offline', renderSync);
document.addEventListener('visibilitychange', () => { if (!document.hidden && ready && !sync.status().needsKey) sync.refresh().catch(error => notify(describeError(error))); });
boot();
