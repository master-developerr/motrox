/*
  Motrox: keeps this Google Sheet up to date with the website's enquiries.

  The Motrox server sends the enquiries that are new or changed (and the entries people started but never sent).
  This script writes each one to its own row, found by the reference in column A (MX-XXXXXXXX), so sending the same
  enquiry twice never makes a second row. Two tabs are created by themselves:
    "Sent enquiries"      one row per enquiry that was sent
    "Unfinished entries"  entries that were never sent (a row leaves this tab once the enquiry is sent)

  Setup (once): see docs/sheets.md. The only setting is a script property called TOKEN (a long random password);
  the same password is stored on the Motrox server. Anything that arrives without the right password is refused.

  Everything is written as plain text, so a name or message that starts with = + - or @ is never run as a formula.
*/

var TABS = { sent: 'Sent enquiries', unfinished: 'Unfinished entries' };

function doPost(e) {
  var lock = null;
  try {
    var body = JSON.parse(e.postData.contents);
    var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || body.token !== token) return reply_({ ok: false, error: 'bad_token' });
    var name = TABS[body.tab];
    if (!name || !Array.isArray(body.headers) || !Array.isArray(body.rows)) return reply_({ ok: false, error: 'bad_request' });
    lock = LockService.getScriptLock();
    lock.waitLock(30000);
    write_(name, body.headers, body.rows, Array.isArray(body.remove) ? body.remove : []);
    return reply_({ ok: true });
  } catch (err) {
    return reply_({ ok: false, error: 'script_error' });
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (ignore) {}
    }
  }
}

// Opening the web address in a browser shows this, so you can tell it is deployed. It shows no data.
function doGet() {
  return reply_({ ok: true, message: 'Motrox sheet script is running' });
}

function write_(name, headers, rows, remove) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var width = headers.length;

  var current = sh.getLastRow() > 0 ? sh.getRange(1, 1, 1, width).getValues()[0] : [];
  if (current.join('|') !== headers.join('|')) {
    sh.getRange(1, 1, 1, width).setNumberFormat('@').setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }

  var last = sh.getLastRow();
  var rowOf = {};
  if (last > 1) {
    var refs = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < refs.length; i++) rowOf[String(refs[i][0])] = i + 2;
  }

  var added = [];
  var addedAt = {};
  for (var j = 0; j < rows.length; j++) {
    var row = pad_(rows[j], width);
    var ref = row[0];
    if (rowOf[ref]) {
      sh.getRange(rowOf[ref], 1, 1, width).setNumberFormat('@').setValues([row]);
    } else if (addedAt[ref] !== undefined) {
      added[addedAt[ref]] = row;
    } else {
      addedAt[ref] = added.length;
      added.push(row);
    }
  }
  if (added.length) {
    var start = sh.getLastRow() + 1;
    var needed = start + added.length - 1;
    if (needed > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), needed - sh.getMaxRows());
    sh.getRange(start, 1, added.length, width).setNumberFormat('@').setValues(added);
  }

  var gone = [];
  for (var k = 0; k < remove.length; k++) {
    var at = rowOf[String(remove[k])];
    if (at && gone.indexOf(at) === -1) gone.push(at);
  }
  gone.sort(function (a, b) { return b - a; });
  for (var m = 0; m < gone.length; m++) sh.deleteRow(gone[m]);
}

function pad_(row, width) {
  var out = [];
  for (var i = 0; i < width; i++) out.push(row[i] === undefined || row[i] === null ? '' : String(row[i]));
  return out;
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
