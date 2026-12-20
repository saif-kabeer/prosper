/**
 * Prosper Academy bills. Bound to the "Prosper Academy bills" Google Sheet.
 *
 * Menu "Prosper bills":
 *   Create this month's bills   one bill per active student, one line per class
 *   Send unsent bills           makes the PDF and emails student and parent
 *   Mark paid and send receipt  for the bill row you have selected
 *   New admission bill          for the student row you have selected (offline only)
 *
 * PDFs come from a Google Doc template with ##placeholders## (see template/).
 * Template tables, in order: 0 header, 1 details, 2 lines with discount,
 * 3 lines without discount, 4 payment band, 5 footer.
 *
 * The Brevo key lives in Script Properties, never in the sheet or the repo.
 */

var TEMPLATE_DOC_ID = '1shbJvnptD0ScXK3wAAmJhkeWq8tgQGIy-jYoMbo5syA';
var TZ = 'Asia/Dhaka';
var MAX_RUN_MS = 5 * 60 * 1000; // Apps Script stops a run at 6 minutes.

var TABS = {
  Classes: ['Class', 'Board', 'Teacher', 'Monthly fee (Tk)'],
  Students: ['Student', 'Parent', 'Student email', 'Parent email', 'Mode', 'Active'],
  Enrolments: ['Student', 'Class', 'Discount (Tk)'],
  Bills: ['Bill no', 'Type', 'Student', 'Month', 'Total (Tk)', 'Status', 'Bill sent on', 'Method',
    'Reference', 'Paid on', 'Receipt sent on', 'Bill PDF', 'Receipt PDF', 'Note', 'Lines']
};

var DEFAULT_SETTINGS = [
  ['Due day of month', 5],
  ['Admission fee (Tk)', 1000],
  ['Send with', 'Brevo'],
  ['Sender name', 'Prosper Academy'],
  ['Sender email', 'invoices@prosper.academy'],
  ['Copy bills to', ''],
  ['Bill number prefix', 'PA'],
  ['Template doc ID', TEMPLATE_DOC_ID],
  ['PDF folder ID', ''],
  ['Cash line 1', 'Hand it to your teacher'],
  ['Cash line 2', 'in class'],
  ['bKash number', '01305643235'],
  ['bKash note', 'Use the Send Money option'],
  ['Bank account name', 'NM Saif Kabir'],
  ['Bank account number', '2704390505001'],
  ['Bank and branch', 'City Bank, Progati Sarani Branch'],
  ['Payment note', 'Paid by bKash or bank? Reply to this email with a screenshot of the payment.'],
  ['Venue name', 'Prosper Academy at EduPen Banani'],
  ['Venue address', 'House # 58/B, Road # 21, Kemal Ataturk Ave, Dhaka 1213']
];

// ---------- Menu ----------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Prosper bills')
    .addItem("Create this month's bills", 'createMonthlyBills')
    .addItem('Send unsent bills', 'sendUnsentBills')
    .addItem('Mark paid and send receipt', 'markPaidAndSendReceipt')
    .addItem('New admission bill', 'newAdmissionBill')
    .addSeparator()
    .addItem('Send a test bill to me', 'sendTestBill')
    .addItem('Set Brevo key', 'setBrevoKey')
    .addItem('Set up sheet', 'setUpSheet')
    .addToUi();
}

// ---------- Setup ----------

function setUpSheet() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(TABS).forEach(function (name) {
    var sheet = ss.getSheetByName(name) || ss.insertSheet(name);
    var headers = TABS[name];
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  });

  var students = ss.getSheetByName('Students');
  students.getRange('E2:E').setDataValidation(listRule_(['Offline', 'Online']));
  students.getRange('F2:F').insertCheckboxes();

  var enrol = ss.getSheetByName('Enrolments');
  enrol.getRange('A2:A').setDataValidation(rangeRule_(students.getRange('A2:A')));
  enrol.getRange('B2:B').setDataValidation(rangeRule_(ss.getSheetByName('Classes').getRange('A2:A')));

  var bills = ss.getSheetByName('Bills');
  bills.getRange('D2:D').setNumberFormat('@'); // keep 2027-01 as text
  bills.hideColumns(TABS.Bills.indexOf('Lines') + 1);

  var settings = ss.getSheetByName('Settings') || ss.insertSheet('Settings');
  if (settings.getLastRow() === 0) {
    settings.getRange(1, 1, 1, 2).setValues([['Setting', 'Value']]).setFontWeight('bold');
    settings.setFrozenRows(1);
  }
  var have = settingsMap_();
  DEFAULT_SETTINGS.forEach(function (pair) {
    if (pair[0] in have) return;
    // Text format first, so 01305643235 keeps its leading zero.
    settings.getRange(settings.getLastRow() + 1, 1, 1, 2).setNumberFormat('@')
      .setValues([[pair[0], String(pair[1])]]);
  });
  settings.getRange('B2:B').setNumberFormat('@').setHorizontalAlignment('left');

  var blank = ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank);

  SpreadsheetApp.getUi().alert('Sheet is set up. Fill in Classes, Students and Enrolments.');
}

function setBrevoKey() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt('Brevo key', 'Paste the API key from Brevo (SMTP & API > API keys). ' +
    'It is stored with this script, not in the sheet.', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var key = res.getResponseText().trim();
  if (!key) return;
  PropertiesService.getScriptProperties().setProperty('BREVO_KEY', key);
  ui.alert('Brevo key saved.');
}

// ---------- Create bills ----------

function createMonthlyBills() {
  var ui = SpreadsheetApp.getUi();
  var thisMonth = Utilities.formatDate(new Date(), TZ, 'yyyy-MM');
  var res = ui.prompt('Create bills', 'Month to bill, as YYYY-MM:', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var month = res.getResponseText().trim() || thisMonth;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    ui.alert('"' + month + '" is not a month. Type it like ' + thisMonth + '.');
    return;
  }

  var classes = indexBy_(readTab_('Classes'), 'Class');
  var enrolments = readTab_('Enrolments');
  var bills = readTab_('Bills');
  var created = 0, skipped = [];

  readTab_('Students').forEach(function (s) {
    if (!s['Student'] || s['Active'] !== true) return;
    var already = bills.some(function (b) {
      return b['Type'] === 'Monthly' && b['Student'] === s['Student'] && monthKey_(b['Month']) === month;
    });
    if (already) return;
    var mine = enrolments.filter(function (e) { return e['Student'] === s['Student'] && e['Class']; });
    if (!mine.length) { skipped.push(s['Student'] + ' (no classes)'); return; }
    var missing = mine.filter(function (e) { return !classes[e['Class']]; });
    if (missing.length) { skipped.push(s['Student'] + ' (class "' + missing[0]['Class'] + '" not in Classes)'); return; }

    var lines = mine.map(function (e) {
      var c = classes[e['Class']];
      return makeLine_(c['Class'], [c['Board'], c['Teacher']].filter(String).join(' \u00b7 '),
        c['Monthly fee (Tk)'], e['Discount (Tk)']);
    });
    appendBill_('Monthly', s['Student'], month, lines);
    created++;
  });

  ui.alert('Created ' + created + ' bill' + (created === 1 ? '' : 's') + ' for ' + monthLabel_(month) + '.' +
    (skipped.length ? '\n\nSkipped:\n' + skipped.join('\n') : '') +
    '\n\nCheck the Bills tab. To change a bill, delete its row, fix the enrolment, and create again. ' +
    'Then choose "Send unsent bills".');
}

function newAdmissionBill() {
  var ui = SpreadsheetApp.getUi();
  var sheet = SpreadsheetApp.getActiveSheet();
  if (sheet.getName() !== 'Students' || sheet.getActiveRange().getRow() < 2) {
    ui.alert('Select the student\'s row in the Students tab first.');
    return;
  }
  var s = readTab_('Students')[sheet.getActiveRange().getRow() - 2];
  if (!s || !s['Student']) { ui.alert('That row has no student.'); return; }
  if (s['Mode'] !== 'Offline') {
    ui.alert(s['Student'] + ' is not an offline student. Admission is charged for offline classes only.');
    return;
  }
  var standard = Number(settingsMap_()['Admission fee (Tk)']) || 0;
  var res = ui.prompt('Admission bill for ' + s['Student'],
    'Amount in Tk. Leave empty for ' + fmt_(standard) + '.', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var typed = res.getResponseText().trim().replace(/,/g, '');
  var amount = typed === '' ? standard : Number(typed);
  if (isNaN(amount) || amount < 0) { ui.alert('"' + typed + '" is not an amount. Type a number like 1000.'); return; }

  var fee = Math.max(standard, amount);
  var line = makeLine_('Admission fee', 'One time, offline classes', fee, fee - amount);
  var no = appendBill_('Admission', s['Student'], Utilities.formatDate(new Date(), TZ, 'yyyy-MM'), [line]);
  ui.alert('Admission bill ' + no + ' created for Tk ' + fmt_(amount) + '. Choose "Send unsent bills" to email it.');
}

function makeLine_(name, sub, fee, discount) {
  fee = Number(fee) || 0;
  discount = Math.min(Math.max(Number(discount) || 0, 0), fee);
  return { name: String(name), sub: String(sub || ''), fee: fee, discount: discount, amount: fee - discount };
}

function appendBill_(type, student, month, lines) {
  var sheet = SpreadsheetApp.getActive().getSheetByName('Bills');
  var no = nextBillNo_(month);
  var total = lines.reduce(function (sum, l) { return sum + l.amount; }, 0);
  var row = TABS.Bills.map(function () { return ''; });
  var set = function (h, v) { row[TABS.Bills.indexOf(h)] = v; };
  set('Bill no', no); set('Type', type); set('Student', student); set('Month', month);
  set('Total (Tk)', total); set('Status', 'Unpaid'); set('Lines', JSON.stringify(lines));
  sheet.appendRow(row);
  sheet.getRange(sheet.getLastRow(), TABS.Bills.indexOf('Month') + 1).setNumberFormat('@').setValue(month);
  return no;
}

function nextBillNo_(month) {
  var prefix = (settingsMap_()['Bill number prefix'] || 'PA') + '-' + month.slice(2, 4) + month.slice(5, 7) + '-';
  var max = 0;
  readTab_('Bills').forEach(function (b) {
    var no = String(b['Bill no']);
    if (no.indexOf(prefix) === 0) max = Math.max(max, parseInt(no.slice(prefix.length), 10) || 0);
  });
  return prefix + ('00' + (max + 1)).slice(-3);
}

// ---------- Send bills ----------

function sendUnsentBills() {
  var ui = SpreadsheetApp.getUi();
  var todo = readTab_('Bills').filter(function (b) { return b['Bill no'] && !b['Bill sent on']; });
  if (!todo.length) { ui.alert('No unsent bills.'); return; }
  var problem = sendingProblem_();
  if (problem) { ui.alert(problem); return; }
  var ok = ui.alert('Send ' + todo.length + ' bill' + (todo.length === 1 ? '' : 's') + '?',
    'Each goes to the student and the parent, where an email is filled in.', ui.ButtonSet.OK_CANCEL);
  if (ok !== ui.Button.OK) return;

  var started = Date.now(), sent = 0, failed = [], left = 0;
  var students = indexBy_(readTab_('Students'), 'Student');
  todo.forEach(function (b) {
    if (Date.now() - started > MAX_RUN_MS) { left++; return; }
    try {
      var s = students[b['Student']];
      if (!s) throw new Error('student not found in Students tab');
      var to = recipients_(s);
      if (!to.length) throw new Error('no email for student or parent');
      var pdf = makePdf_(b, s, false);
      sendEmail_(to, billSubject_(b), billText_(b), pdf.blob);
      setBillCells_(b._row, { 'Bill sent on': new Date(), 'Bill PDF': pdf.url, 'Note': '' });
      sent++;
    } catch (err) {
      setBillCells_(b._row, { 'Note': 'Not sent: ' + err.message });
      failed.push(b['Bill no'] + ': ' + err.message);
    }
  });
  ui.alert('Sent ' + sent + '.' +
    (failed.length ? '\n\nNot sent (see the Note column):\n' + failed.join('\n') : '') +
    (left ? '\n\n' + left + ' still to send. Choose "Send unsent bills" again.' : ''));
}

function markPaidAndSendReceipt() {
  var ui = SpreadsheetApp.getUi();
  var sheet = SpreadsheetApp.getActiveSheet();
  var rowNo = sheet.getActiveRange().getRow();
  if (sheet.getName() !== 'Bills' || rowNo < 2) { ui.alert('Select the bill\'s row in the Bills tab first.'); return; }
  var b = readTab_('Bills')[rowNo - 2];
  if (!b || !b['Bill no']) { ui.alert('That row has no bill.'); return; }
  if (b['Status'] === 'Paid' && b['Receipt sent on']) {
    ui.alert('Bill ' + b['Bill no'] + ' is already paid and its receipt was sent.');
    return;
  }

  if (b['Status'] !== 'Paid') {
    var res = ui.prompt('Bill ' + b['Bill no'] + ', ' + b['Student'] + ', Tk ' + fmt_(b['Total (Tk)']),
      'Paid how? Type cash, bkash or bank.', ui.ButtonSet.OK_CANCEL);
    if (res.getSelectedButton() !== ui.Button.OK) return;
    var method = { cash: 'Cash', bkash: 'bKash', bank: 'Bank transfer' }[res.getResponseText().trim().toLowerCase()];
    if (!method) { ui.alert('Type cash, bkash or bank.'); return; }
    var ref = ui.prompt('Reference', 'Transaction ID or note. Leave empty if none.', ui.ButtonSet.OK_CANCEL);
    if (ref.getSelectedButton() !== ui.Button.OK) return;
    b['Status'] = 'Paid'; b['Method'] = method; b['Reference'] = ref.getResponseText().trim(); b['Paid on'] = new Date();
    setBillCells_(b._row, { 'Status': 'Paid', 'Method': method, 'Reference': b['Reference'], 'Paid on': b['Paid on'] });
  }

  var problem = sendingProblem_();
  if (problem) { ui.alert('Marked paid. Receipt not sent.\n\n' + problem); return; }
  var extra = ui.prompt('Message with the receipt', 'A line to put at the top of the email. Leave empty if none.',
    ui.ButtonSet.OK_CANCEL);
  if (extra.getSelectedButton() !== ui.Button.OK) { ui.alert('Marked paid. Receipt not sent.'); return; }
  try {
    var s = indexBy_(readTab_('Students'), 'Student')[b['Student']];
    if (!s) throw new Error('student not found in Students tab');
    var to = recipients_(s);
    if (!to.length) throw new Error('no email for student or parent');
    var pdf = makePdf_(b, s, true);
    sendEmail_(to, 'Prosper Academy receipt ' + b['Bill no'] + ' for ' + b['Student'], receiptText_(b, extra.getResponseText().trim()), pdf.blob);
    setBillCells_(b._row, { 'Receipt sent on': new Date(), 'Receipt PDF': pdf.url, 'Note': '' });
    ui.alert('Marked paid. Receipt sent to ' + to.map(function (t) { return t.email; }).join(' and ') + '.');
  } catch (err) {
    setBillCells_(b._row, { 'Note': 'Receipt not sent: ' + err.message });
    ui.alert('Marked paid. Receipt not sent: ' + err.message + '\n\nFix it, select the row and choose this again.');
  }
}

function sendTestBill() {
  var ui = SpreadsheetApp.getUi();
  var problem = sendingProblem_();
  if (problem) { ui.alert(problem); return; }
  var me = Session.getActiveUser().getEmail();
  var month = Utilities.formatDate(new Date(), TZ, 'yyyy-MM');
  var bill = { 'Bill no': 'TEST-001', 'Type': 'Monthly', 'Student': 'Test Student', 'Month': month,
    'Lines': JSON.stringify([makeLine_('Test class', 'Test board \u00b7 Test teacher', 1000, 0)]) };
  var student = { 'Student': 'Test Student', 'Parent': '', 'Mode': 'Offline' };
  var pdf = makePdf_(bill, student, false);
  sendEmail_([{ email: me, name: 'Test' }], 'Test: ' + billSubject_(bill), billText_(bill), pdf.blob, true);
  ui.alert('Test bill sent to ' + me + '.');
}

// ---------- PDF ----------

function makePdf_(bill, student, isReceipt) {
  var cfg = settingsMap_();
  var lines = JSON.parse(bill['Lines'] || '[]');
  var total = lines.reduce(function (sum, l) { return sum + l.amount; }, 0);
  var month = monthKey_(bill['Month']);
  var isAdmission = bill['Type'] === 'Admission';
  var offline = student['Mode'] !== 'Online';
  var kind = isReceipt ? 'receipt' : 'bill';
  var dueDate = dueDate_(month, cfg);

  var folder = pdfFolder_(cfg);
  var name = 'Prosper Academy ' + kind + ' ' + bill['Bill no'] + ' ' + bill['Student'];
  var copy = DriveApp.getFileById(cfg['Template doc ID'] || TEMPLATE_DOC_ID).makeCopy(name, folder);
  var doc = DocumentApp.openById(copy.getId());
  var body = doc.getBody();
  var tables = body.getTables();
  if (tables.length !== 6) throw new Error('template has ' + tables.length + ' tables, expected 6');

  // Lines: keep the table that matches, one row per class.
  var hasDiscount = lines.some(function (l) { return l.discount > 0; });
  var lineTable = tables[hasDiscount ? 2 : 3];
  tables[hasDiscount ? 3 : 2].removeFromParent();
  var proto = lineTable.getRow(1);
  for (var i = 1; i < lines.length; i++) lineTable.appendTableRow(proto.copy());
  lines.forEach(function (l, i) {
    var row = lineTable.getRow(i + 1);
    put_(row, 'class', l.name);
    put_(row, 'class_sub', l.sub);
    put_(row, 'fee', fmt_(l.fee));
    put_(row, 'disc', l.discount > 0 ? '\u2212' + fmt_(l.discount) : '');
    put_(row, 'amt', fmt_(l.amount));
  });

  // Receipts have no "How to pay" band.
  if (isReceipt) tables[4].removeFromParent();

  // Online students: no EduPen lockup.
  if (!offline) tables[0].getRow(0).getCell(1).clear();

  // Details: a field with no value is left out, and the rest move up.
  var details = [['Student', bill['Student']]];
  if (student['Parent']) details.push(['Parent', student['Parent']]);
  if (isReceipt) details.push(['Paid on', longDate_(bill['Paid on'] || new Date())]);
  else if (!isAdmission) details.push(['Due by', longDate_(dueDate)]);
  for (var d = 0; d < 3; d++) {
    put_(body, 'l' + (d + 1), details[d] ? details[d][0] : '');
    put_(body, 'v' + (d + 1), details[d] ? details[d][1] : '');
  }

  var title = isAdmission ? 'Admission ' + kind : (isReceipt ? 'Receipt' : 'Bill') + ' for ' + monthLabel_(month);
  var state = isReceipt ? 'Paid by ' + paidBy_(bill['Method']) : (isAdmission ? 'Due now' : 'Due ' + longDate_(dueDate));
  var fields = {
    venue_label: offline ? 'Classes at' : '',
    doc_label: isReceipt ? 'Receipt' : 'Bill',
    number: bill['Bill no'],
    issued: longDate_(new Date()),
    title: title,
    total_label: isReceipt ? 'Total paid' : 'Total due',
    total: 'Tk ' + fmt_(total),
    state: state,
    pay_heading: 'How to pay',
    p1t: 'Cash', p1a: cfg['Cash line 1'], p1b: cfg['Cash line 2'], p1c: '',
    p2t: 'bKash', p2a: cfg['bKash number'], p2b: cfg['bKash note'], p2c: '',
    p3t: 'Bank transfer (NPSB)', p3a: cfg['Bank account name'], p3b: cfg['Bank account number'], p3c: cfg['Bank and branch'],
    pay_note: cfg['Payment note'],
    foot1: offline ? cfg['Venue name'] : 'Prosper Academy',
    foot2: offline ? cfg['Venue address'] : '',
    foot3: 'Questions about this ' + kind + '?',
    foot4: 'Reply to this email.'
  };
  Object.keys(fields).forEach(function (k) { put_(body, k, fields[k]); });

  doc.saveAndClose();
  var blob = copy.getAs('application/pdf').setName(name + '.pdf');
  var pdfFile = folder.createFile(blob);
  copy.setTrashed(true);
  return { blob: blob, url: pdfFile.getUrl() };
}

/** Replace ##key## inside a document element. */
function put_(element, key, value) {
  element.replaceText('##' + key + '##', value === null || value === undefined ? '' : String(value));
}

function pdfFolder_(cfg) {
  if (cfg['PDF folder ID']) return DriveApp.getFolderById(cfg['PDF folder ID']);
  var folder = DriveApp.createFolder('Prosper Academy bills (PDF)');
  setSetting_('PDF folder ID', folder.getId());
  return folder;
}

// ---------- Email ----------

function sendingProblem_() {
  var cfg = settingsMap_();
  if (String(cfg['Send with']).toLowerCase() === 'gmail') return '';
  if (!PropertiesService.getScriptProperties().getProperty('BREVO_KEY')) {
    return 'No Brevo key yet. Choose "Set Brevo key" in this menu and paste the key from Brevo. ' +
      'To test from your own Gmail first, set "Send with" to Gmail in the Settings tab.';
  }
  return '';
}

// Addresses in the "Copy bills to" setting, without any that already get the email.
function copies_(cfg, to) {
  var taken = to.map(function (t) { return t.email.toLowerCase(); });
  var out = [];
  String(cfg['Copy bills to'] || '').split(/[\s,;]+/).forEach(function (email) {
    if (email && taken.indexOf(email.toLowerCase()) === -1) {
      taken.push(email.toLowerCase());
      out.push(email);
    }
  });
  return out;
}

// Bills and receipts also go, as hidden copies, to the "Copy bills to" addresses. Test bills do not.
function sendEmail_(to, subject, text, pdfBlob, noCopies) {
  var cfg = settingsMap_();
  var copies = noCopies ? [] : copies_(cfg, to);
  if (String(cfg['Send with']).toLowerCase() === 'gmail') {
    var mail = { to: to.map(function (t) { return t.email; }).join(','), subject: subject, body: text,
      name: cfg['Sender name'], attachments: [pdfBlob] };
    if (copies.length) mail.bcc = copies.join(',');
    MailApp.sendEmail(mail);
    return;
  }
  var payload = {
    sender: { name: cfg['Sender name'], email: cfg['Sender email'] },
    replyTo: { name: cfg['Sender name'], email: cfg['Sender email'] },
    to: to,
    subject: subject,
    textContent: text,
    attachment: [{ name: pdfBlob.getName(), content: Utilities.base64Encode(pdfBlob.getBytes()) }]
  };
  if (copies.length) payload.bcc = copies.map(function (email) { return { email: email }; });
  var res = UrlFetchApp.fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'api-key': PropertiesService.getScriptProperties().getProperty('BREVO_KEY') },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) {
    throw new Error('Brevo refused the email (' + res.getResponseCode() + '): ' + res.getContentText().slice(0, 200));
  }
}

function recipients_(student) {
  var out = [];
  var add = function (email, name) {
    email = String(email || '').trim();
    if (email && !out.some(function (t) { return t.email.toLowerCase() === email.toLowerCase(); })) {
      out.push({ email: email, name: String(name || student['Student']) });
    }
  };
  add(student['Parent email'], student['Parent']);
  add(student['Student email'], student['Student']);
  return out;
}

function billSubject_(b) {
  return b['Type'] === 'Admission'
    ? 'Prosper Academy admission bill for ' + b['Student']
    : 'Prosper Academy bill for ' + monthLabel_(monthKey_(b['Month'])) + ', ' + b['Student'];
}

function billText_(b) {
  var cfg = settingsMap_();
  var lines = JSON.parse(b['Lines'] || '[]');
  var total = lines.reduce(function (sum, l) { return sum + l.amount; }, 0);
  var month = monthKey_(b['Month']);
  var what = b['Type'] === 'Admission'
    ? 'The admission bill for ' + b['Student'] + ' is attached.\nTotal: Tk ' + fmt_(total) + '.'
    : 'The bill for ' + monthLabel_(month) + ' for ' + b['Student'] + ' is attached.\nTotal: Tk ' + fmt_(total) +
      ', due by ' + longDate_(dueDate_(month, cfg)) + '.';
  return ['Hello,', '', what, '', 'How to pay',
    'Cash: ' + [cfg['Cash line 1'], cfg['Cash line 2']].filter(String).join(' '),
    'bKash: ' + cfg['bKash number'] + '. ' + cfg['bKash note'],
    'Bank transfer (NPSB): ' + [cfg['Bank account name'], cfg['Bank account number'], cfg['Bank and branch']].join(', '),
    '', cfg['Payment note'], '', cfg['Sender name']].join('\n');
}

function receiptText_(b, extra) {
  var cfg = settingsMap_();
  var lines = JSON.parse(b['Lines'] || '[]');
  var total = lines.reduce(function (sum, l) { return sum + l.amount; }, 0);
  var what = b['Type'] === 'Admission' ? 'the admission fee' : monthLabel_(monthKey_(b['Month']));
  return ['Hello,', ''].concat(extra ? [extra, ''] : []).concat(['We received Tk ' + fmt_(total) + ' by ' + paidBy_(b['Method']) + ' on ' +
    longDate_(b['Paid on'] || new Date()) + ' for ' + b['Student'] + ', ' + what + '.',
    'The receipt is attached.', '', 'Thank you.', cfg['Sender name']]).join('\n');
}

// ---------- Helpers ----------

function readTab_(name) {
  var sheet = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sheet) throw new Error('No "' + name + '" tab. Choose "Set up sheet" in the Prosper bills menu.');
  var values = sheet.getDataRange().getValues();
  var headers = values.shift() || [];
  return values.map(function (row, i) {
    var o = { _row: i + 2 };
    headers.forEach(function (h, c) { o[h] = typeof row[c] === 'string' ? row[c].trim() : row[c]; });
    return o;
  });
}

function indexBy_(rows, key) {
  var map = {};
  rows.forEach(function (r) { if (r[key]) map[r[key]] = r; });
  return map;
}

function settingsMap_() {
  var sheet = SpreadsheetApp.getActive().getSheetByName('Settings');
  var map = {};
  if (!sheet || sheet.getLastRow() < 2) return map;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getDisplayValues().forEach(function (r) {
    if (r[0]) map[r[0].trim()] = r[1].trim();
  });
  return map;
}

function setSetting_(key, value) {
  var sheet = SpreadsheetApp.getActive().getSheetByName('Settings');
  var keys = sheet.getRange(1, 1, sheet.getLastRow(), 1).getValues();
  for (var i = 0; i < keys.length; i++) {
    if (String(keys[i][0]).trim() === key) { sheet.getRange(i + 1, 2).setValue(value); return; }
  }
  sheet.appendRow([key, value]);
}

function setBillCells_(rowNo, cells) {
  var sheet = SpreadsheetApp.getActive().getSheetByName('Bills');
  Object.keys(cells).forEach(function (h) {
    sheet.getRange(rowNo, TABS.Bills.indexOf(h) + 1).setValue(cells[h]);
  });
}

function listRule_(values) {
  return SpreadsheetApp.newDataValidation().requireValueInList(values, true).setAllowInvalid(false).build();
}

function rangeRule_(range) {
  return SpreadsheetApp.newDataValidation().requireValueInRange(range, true).setAllowInvalid(false).build();
}

/** Sheets may turn 2027-01 into a date; always hand back YYYY-MM text. */
function monthKey_(v) {
  if (isDate_(v)) return Utilities.formatDate(v, TZ, 'yyyy-MM');
  return String(v).trim().slice(0, 7);
}

function isDate_(v) {
  return Object.prototype.toString.call(v) === '[object Date]';
}

function monthLabel_(month) {
  var names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
    'October', 'November', 'December'];
  return names[Number(month.slice(5, 7)) - 1] + ' ' + month.slice(0, 4);
}

function dueDate_(month, cfg) {
  var day = Math.min(Math.max(parseInt(cfg['Due day of month'], 10) || 5, 1), 28);
  return new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, day, 12);
}

function longDate_(d) {
  return Utilities.formatDate(isDate_(d) ? d : new Date(d), TZ, 'd MMMM yyyy');
}

function paidBy_(method) {
  return { 'Cash': 'cash', 'bKash': 'bKash', 'Bank transfer': 'bank transfer' }[method] || String(method || 'cash');
}

function fmt_(n) {
  return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
