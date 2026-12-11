/* One-time migration and backups. Run setupAuVol in the Apps Script editor after authorizing. */
function auVolSnapshot_(sheet) {
  var last = sheet.getLastRow(), rows = last > 1 ? sheet.getRange(2, 1, last - 1, 4).getValues() : [];
  var formulas = last > 1 ? sheet.getRange(2, 1, last - 1, 4).getFormulas() : [];
  var normalized = rows.map(function (row, i) { return row.map(function (v, j) { return { value: v instanceof Date ? v.toISOString() : v, formula: formulas[i][j] || '' }; }); });
  return { rowCount: Math.max(0, last - 1), checksum: auVolHash_(JSON.stringify(normalized)), rows: rows, formulas: formulas };
}
function auVolRestoreMigration_(sheet, backup, originalWidth) {
  // Rollback changes cell by cell, preserving the original tab ID, formatting, widths and all other tabs.
  var last = Math.max(sheet.getLastRow(), backup.getLastRow()), width = Math.max(sheet.getLastColumn(), backup.getLastColumn());
  var oldValues = backup.getRange(1, 1, Math.max(1, backup.getLastRow()), Math.max(1, backup.getLastColumn())).getValues();
  var oldFormulas = backup.getRange(1, 1, Math.max(1, backup.getLastRow()), Math.max(1, backup.getLastColumn())).getFormulas();
  var currentValues = sheet.getRange(1, 1, Math.max(1, last), Math.max(1, width)).getValues();
  var currentFormulas = sheet.getRange(1, 1, Math.max(1, last), Math.max(1, width)).getFormulas();
  for (var row = 0; row < last; row++) {
    for (var col = 0; col < width; col++) {
      var previous = oldValues[row] && oldValues[row][col] != null ? oldValues[row][col] : '';
      var formula = oldFormulas[row] && oldFormulas[row][col] || '';
      if (JSON.stringify(previous) === JSON.stringify(currentValues[row][col]) && formula === currentFormulas[row][col]) continue;
      var cell = sheet.getRange(row + 1, col + 1);
      if (formula) cell.setFormula(formula);
      else if (previous === '') cell.clearContent();
      else cell.setValue(AuVolCore.escapeFormula(previous));
    }
  }
  // Any newly inserted columns are removed only on failed migration, restoring original tab dimensions.
  if (originalWidth && sheet.getMaxColumns() > originalWidth) sheet.deleteColumns(originalWidth + 1, sheet.getMaxColumns() - originalWidth);
  SpreadsheetApp.flush();
}
function migrateAuVol() {
  return auVolLock_(function () {
    var props = auVolProps_(), book = auVolBook_(), sheet = auVolSheet_();
    var done = props.getProperty('MIGRATION_DONE');
    if (done) return JSON.parse(done);
    var originalHeaders = sheet.getRange(1, 1, 1, 4).getValues()[0];
    if (JSON.stringify(originalHeaders) !== JSON.stringify(['Word', 'Translation', 'Example', 'Category'])) throw new Error('Migration stopped: the first four headers differ from the agreed source. No changes were made.');
    var before = auVolSnapshot_(sheet);
    if (before.rowCount !== 148) throw new Error('Migration stopped: expected 148 existing rows, found ' + before.rowCount + '. No changes were made.');
    if (book.getSheetByName('Backup before Au vol')) throw new Error('Migration stopped: the migration backup already exists. Review the previous attempt before continuing.');
    var originalWidth = sheet.getMaxColumns(), backup = sheet.copyTo(book).setName('Backup before Au vol');
    backup.hideSheet();
    props.setProperty('MIGRATION_STARTED', JSON.stringify({ checksum: before.checksum, rowCount: before.rowCount, originalWidth: originalWidth, backupId: backup.getSheetId() }));
    try {
      var headers = Object.keys(AuVolCore.columns).map(function (k) { return AuVolCore.columns[k]; }).slice(4);
      var startColumn = sheet.getLastColumn() + 1;
      if (sheet.getMaxColumns() < startColumn + headers.length - 1) sheet.insertColumnsAfter(sheet.getMaxColumns(), startColumn + headers.length - 1 - sheet.getMaxColumns());
      headers.forEach(function (header, index) { sheet.getRange(1, startColumn + index).setValue(header); });
      var map = auVolHeaders_(sheet).map, now = new Date();
      for (var row = 2; row <= before.rowCount + 1; row++) {
        sheet.getRange(row, map.ID).setValue(Utilities.getUuid());
        sheet.getRange(row, map.Lookups).setValue(1);
        sheet.getRange(row, map.Study).setValue('New');
        sheet.getRange(row, map.Status).setValue('ok');
        sheet.getRange(row, map.Updated).setValue(now).setNumberFormat('yyyy-mm-dd hh:mm');
      }
      SpreadsheetApp.flush();
      var after = auVolSnapshot_(sheet);
      if (after.rowCount !== before.rowCount || after.checksum !== before.checksum) throw new Error('Migration verification failed.');
      var record = { rowCount: after.rowCount, checksum: after.checksum, completedAt: new Date().toISOString(), backupId: backup.getSheetId() };
      props.setProperty('MIGRATION_DONE', JSON.stringify(record));
      props.deleteProperty('MIGRATION_STARTED');
      return record;
    } catch (error) {
      auVolRestoreMigration_(sheet, backup, originalWidth);
      var restored = auVolSnapshot_(sheet);
      if (restored.rowCount !== before.rowCount || restored.checksum !== before.checksum) throw new Error('Migration failed and restoration requires review. The hidden backup is intact.');
      throw new Error('Migration failed. Original data was restored from the hidden backup.');
    }
  });
}
function setupAuVol() {
  var props = auVolProps_();
  if (!props.getProperty('APP_TOKEN')) props.setProperty('APP_TOKEN', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
  if (!props.getProperty('OPENAI_MODEL')) props.setProperty('OPENAI_MODEL', 'gpt-6-luna');
  if (!props.getProperty('DAILY_LIMIT')) props.setProperty('DAILY_LIMIT', '400');
  var book = auVolBook_();
  // Real date cells display in the spreadsheet's timezone; preserve it when already correct.
  if (book.getSpreadsheetTimeZone() !== 'America/New_York') book.setSpreadsheetTimeZone('America/New_York');
  var migration = migrateAuVol();
  auVolLock_(function () { auVolHistory_(); });
  installAuVolTriggers();
  return { ok: true, version: AuVolCore.version, migration: migration, openaiKeyConfigured: !!props.getProperty('OPENAI_API_KEY') };
}
function installAuVolTriggers() {
  var triggers = ScriptApp.getProjectTriggers();
  ['pendingSweep', 'weeklyBackup'].forEach(function (name) {
    var matching = triggers.filter(function (t) { return t.getHandlerFunction() === name; });
    matching.slice(1).forEach(function (t) { ScriptApp.deleteTrigger(t); });
    if (!matching.length) {
      if (name === 'pendingSweep') ScriptApp.newTrigger(name).timeBased().everyMinutes(15).create();
      else ScriptApp.newTrigger(name).timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(4).inTimezone('America/New_York').create();
    }
  });
  return { ok: true };
}
function weeklyBackup() {
  return auVolLock_(function () {
    auVolRecover_();
    var props = auVolProps_(), book = auVolBook_(), sheet = auVolSheet_();
    var date = Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd'), name = 'Backup ' + date;
    var records = JSON.parse(props.getProperty('WEEKLY_BACKUPS') || '[]');
    records = records.filter(function (record) { return !!book.getSheetById(record.id); });
    if (!records.some(function (record) { return record.date === date; })) {
      if (book.getSheetByName(name)) throw new Error('The weekly backup name is already used by a tab Au vol did not create. No existing tab was changed.');
      var created = sheet.copyTo(book).setName(name).hideSheet();
      records.push({ id: created.getSheetId(), date: date });
      props.setProperty('WEEKLY_BACKUPS', JSON.stringify(records));
    }
    records.sort(function (a, b) { return b.date.localeCompare(a.date); });
    var migration = JSON.parse(props.getProperty('MIGRATION_DONE') || '{}');
    records.slice(4).forEach(function (record) {
      if (record.id === AU_VOL_SHEET_ID || record.id === migration.backupId || String(record.id) === props.getProperty('SYNC_HISTORY_SHEET_ID')) throw new Error('A protected tab appeared in the backup list. No protected tab was deleted.');
      var old = book.getSheetById(record.id);
      if (old) book.deleteSheet(old);
    });
    records = records.slice(0, 4);
    props.setProperty('WEEKLY_BACKUPS', JSON.stringify(records));
    return { ok: true, backupsKept: records.length };
  });
}
function verifyOriginalRows() {
  return auVolLock_(function () {
    var book = auVolBook_(), sheet = auVolSheet_(), backup = book.getSheetByName('Backup before Au vol');
    if (!backup) throw new Error('The migration backup does not exist.');
    var original = auVolSnapshot_(backup), current = auVolSnapshot_(sheet);
    return { ok: original.rowCount === current.rowCount && original.checksum === current.checksum, originalRowCount: original.rowCount, rowCount: current.rowCount, originalChecksum: original.checksum, checksum: current.checksum };
  });
}
