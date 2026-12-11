/* Only this adapter touches the vocabulary tab. Resolve headers and IDs on every write. */
var AU_VOL_SPREADSHEET_ID = '1Uwq66DBWfeerlmUnZ9WYnPnYgzZvwJRv49L93DChtog';
var AU_VOL_SHEET_ID = 1878315182;
var AU_VOL_DATE_FIELDS = ['added', 'lastStudied', 'updated'];
function auVolBook_() {
  var book = SpreadsheetApp.openById(AU_VOL_SPREADSHEET_ID);
  if (book.getId() !== AU_VOL_SPREADSHEET_ID) throw AuVolCore.fault('server_error', 'This script is bound to the wrong spreadsheet.');
  return book;
}
function auVolSheet_(book) {
  var sheet = (book || auVolBook_()).getSheetById(AU_VOL_SHEET_ID);
  if (!sheet) throw AuVolCore.fault('server_error', 'The vocabulary tab could not be found by its sheet ID.');
  return sheet;
}
function auVolHeaders_(sheet, required) {
  var count = Math.max(1, sheet.getLastColumn());
  var values = sheet.getRange(1, 1, 1, count).getValues()[0], map = {};
  values.forEach(function (v, i) {
    var header = String(v || '').trim();
    if (!header) return;
    if (map[header]) throw AuVolCore.fault('server_error', 'The sheet contains a duplicate header: ' + header);
    map[header] = i + 1;
  });
  (required || Object.keys(AuVolCore.columns).map(function (k) { return AuVolCore.columns[k]; })).forEach(function (header) {
    if (!map[header]) throw AuVolCore.fault('server_error', 'The sheet is missing the ' + header + ' header. Run setupAuVol first.');
  });
  return { map: map, width: count };
}
function auVolMeaningful_(row, map) {
  return ['Word', 'Translation', 'Example', 'Category', 'Heard as', 'ID'].some(function (h) { return map[h] && row[map[h] - 1] !== '' && row[map[h] - 1] != null; });
}
function auVolSheetAdapter_(book) {
  // Reuse only the workbook handle in this adapter's execution. Cell values, headers and IDs stay fresh.
  book = book || auVolBook_();
  function locate(target) {
    var sheet = auVolSheet_(book), headers = auVolHeaders_(sheet), last = sheet.getLastRow();
    if (last < 2) return { sheet: sheet, headers: headers, row: 0 };
    var ids = sheet.getRange(2, headers.map.ID, last - 1, 1).getValues(), row = 0;
    ids.forEach(function (v, i) {
      if (String(v[0]) === target) {
        if (row) throw AuVolCore.fault('server_error', 'Two sheet rows have the same ID. Resolve the duplicate ID in the sheet.');
        row = i + 2;
      }
    });
    return { sheet: sheet, headers: headers, row: row };
  }
  function value(field, input) {
    if (AU_VOL_DATE_FIELDS.indexOf(field) >= 0 && input) {
      var date = new Date(input);
      if (isNaN(date.getTime())) throw AuVolCore.fault('bad_request', 'A date is invalid.');
      return date;
    }
    return AuVolCore.escapeFormula(input == null ? '' : input);
  }
  function formatDates(found, fields) {
    var ranges = [];
    AU_VOL_DATE_FIELDS.forEach(function (field) {
      if (!fields[field]) return;
      // A1 coordinates are derived from the current header map, never fixed column letters.
      var column = found.headers.map[AuVolCore.columns[field]], letters = '';
      while (column > 0) { var digit = (column - 1) % 26; letters = String.fromCharCode(65 + digit) + letters; column = Math.floor((column - 1) / 26); }
      ranges.push(letters + found.row);
    });
    if (ranges.length) found.sheet.getRangeList(ranges).setNumberFormat('yyyy-mm-dd hh:mm');
  }
  function write(target, fields) {
    var found = locate(target);
    if (!found.row) return false;
    var cells = Object.keys(fields).map(function (field) {
      if (!AuVolCore.columns[field]) throw AuVolCore.fault('server_error', 'Unknown stored field.');
      return { column: found.headers.map[AuVolCore.columns[field]], value: value(field, fields[field]) };
    }).sort(function (a, b) { return a.column - b.column; });
    // Batch only adjacent changed cells. Never include an untouched cell or another row.
    var groups = [];
    cells.forEach(function (cell) {
      var last = groups[groups.length - 1];
      if (last && last.column + last.values.length === cell.column) last.values.push(cell.value);
      else groups.push({ column: cell.column, values: [cell.value] });
    });
    groups.forEach(function (group) { found.sheet.getRange(found.row, group.column, 1, group.values.length).setValues([group.values]); });
    formatDates(found, fields);
    return true;
  }
  return {
    read: function () {
      var sheet = auVolSheet_(book), headers = auVolHeaders_(sheet), last = sheet.getLastRow();
      if (last < 2) return [];
      var data = sheet.getRange(2, 1, last - 1, headers.width).getValues(), seen = {};
      return data.map(function (cells, index) {
        if (!auVolMeaningful_(cells, headers.map)) return null;
        var entry = { _row: index + 2 };
        Object.keys(AuVolCore.columns).forEach(function (field) { entry[field] = cells[headers.map[AuVolCore.columns[field]] - 1]; });
        if (entry.id && seen[entry.id]) throw AuVolCore.fault('server_error', 'Two sheet rows have the same ID. Resolve the duplicate ID in the sheet.');
        if (entry.id) seen[entry.id] = true;
        return entry;
      }).filter(Boolean);
    },
    assignId: function (entry, fresh) {
      // The only write without an existing ID: re-read the provisional manual row under the script lock.
      var sheet = auVolSheet_(book), headers = auVolHeaders_(sheet);
      var cells = sheet.getRange(entry._row, 1, 1, headers.width).getValues()[0];
      if (cells[headers.map.ID - 1]) throw AuVolCore.fault('busy', 'The sheet changed while assigning an ID. Try again.');
      ['word', 'translation', 'example', 'category'].forEach(function (field) {
        if (String(cells[headers.map[AuVolCore.columns[field]] - 1]) !== String(entry[field])) throw AuVolCore.fault('busy', 'The sheet changed while assigning an ID. Try again.');
      });
      sheet.getRange(entry._row, headers.map.ID).setValue(fresh);
    },
    patch: write,
    append: function (entry) {
      var before = locate(entry.id);
      if (before.row) return;
      var headers = before.headers, row = new Array(headers.width).fill('');
      Object.keys(AuVolCore.columns).forEach(function (field) { row[headers.map[AuVolCore.columns[field]] - 1] = value(field, entry[field]); });
      before.sheet.appendRow(row);
      // Re-find the new row by ID in case a person sorted the sheet after the append.
      var found = locate(entry.id);
      if (found.row) formatDates(found, entry);
    },
    remove: function (target) { var found = locate(target); if (found.row) found.sheet.deleteRow(found.row); }
  };
}
