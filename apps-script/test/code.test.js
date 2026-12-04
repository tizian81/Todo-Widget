/**
 * Tests für apps-script/Code.gs mit einem nachgebauten Google Doc.
 * Ausführen: node apps-script/test/code.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

// ---------- Mini-Nachbau der Apps-Script-Dienste ----------
const ElementType = { PARAGRAPH: 'PARAGRAPH', LIST_ITEM: 'LIST_ITEM' };
const ParagraphHeading = { NORMAL: 'NORMAL', HEADING2: 'HEADING2' };

class El {
  constructor(type, text, heading) {
    this.type = type; this.text = text; this.heading = heading || ParagraphHeading.NORMAL;
    this.strike = false; this.parent = null;
  }
  getType() { return this.type; }
  getText() { return this.text; }
  setText(t) { this.text = t; return this; }
  asParagraph() { return this; }
  asListItem() { return this; }
  getHeading() { return this.heading; }
  setHeading(h) { this.heading = h; return this; }
  setGlyphType() { return this; }
  copy() { const c = new El(this.type, this.text, this.heading); c.strike = this.strike; return c; }
  editAsText() { const self = this; return { setStrikethrough(v) { self.strike = v; } }; }
  removeFromParent() {
    const b = this.parent; const i = b.children.indexOf(this);
    if (b.children.length === 1) throw new Error('Letztes Element kann nicht entfernt werden');
    b.children.splice(i, 1); this.parent = null;
  }
}

class Body {
  constructor() { this.children = []; }
  getNumChildren() { return this.children.length; }
  getChild(i) { return this.children[i]; }
  getChildIndex(el) {
    const i = this.children.indexOf(el);
    if (i < 0) throw new Error('Element ist kein Kind');
    return i;
  }
  _insert(i, el) { el.parent = this; this.children.splice(i, 0, el); return el; }
  appendParagraph(t) { return this._insert(this.children.length, new El(ElementType.PARAGRAPH, t)); }
  insertParagraph(i, t) { return this._insert(i, new El(ElementType.PARAGRAPH, t)); }
  insertListItem(i, x) {
    return this._insert(i, typeof x === 'string' ? new El(ElementType.LIST_ITEM, x) : x);
  }
}

class Doc {
  constructor() { this.body = new Body(); this.ranges = []; }
  getBody() { return this.body; }
  newRange() {
    const els = [];
    return { addElement(e) { els.push(e); return this; }, build() { return els; } };
  }
  addNamedRange(name, els) {
    const doc = this;
    const nr = {
      name,
      getName() { return this.name; },
      getRange: () => ({
        getRangeElements: () => els.filter(e => e.parent).map(e => ({ getElement: () => e })),
      }),
      remove() { doc.ranges = doc.ranges.filter(r => r !== nr); },
    };
    this.ranges.push(nr);
    return nr;
  }
  getNamedRanges() { return this.ranges.slice(); }
}

function setup(lines, props) {
  const doc = new Doc();
  lines.forEach(l => {
    if (l.startsWith('# ')) doc.body.appendParagraph(l.slice(2)).setHeading(ParagraphHeading.HEADING2);
    else doc.body.insertListItem(doc.body.getNumChildren(), l.replace(/^- /, ''));
  });
  const store = Object.assign({ SECRET: 'geheim', DOC_ID: 'doc1', letztes_aufraeumen: String(Date.now()) }, props);
  const cache = {};
  const ctx = {
    console,
    DocumentApp: { ElementType, ParagraphHeading, GlyphType: { BULLET: 'BULLET' }, openById: () => doc },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in store ? store[k] : null),
      setProperty: (k, v) => { store[k] = v; },
    }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: s => ({ setMimeType() { return JSON.parse(s); } }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8'), ctx);
  const call = params => ctx.doPost({ parameter: Object.assign({ key: 'geheim' }, params) });
  const section = name => {
    const out = []; let on = false;
    doc.body.children.forEach(c => {
      if (c.type === ElementType.PARAGRAPH && c.heading !== ParagraphHeading.NORMAL) on = c.text.toLowerCase() === name;
      else if (on && c.type === ElementType.LIST_ITEM) out.push(c.text + (c.strike ? ' ~' : ''));
    });
    return out;
  };
  return { doc, ctx, store, call, section };
}

// ---------- Tests ----------
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('falscher Schlüssel', () => {
  const t = setup(['# Offen', '- A', '# Erledigt']);
  const r = t.call({ key: 'falsch', action: 'list' });
  assert.strictEqual(r.error, 'unauthorized');
  assert.strictEqual(r.version, 4);
});

test('Platzhalter-Schlüssel wird abgelehnt', () => {
  const t = setup(['# Offen', '- A'], { SECRET: '' });
  assert.strictEqual(t.call({ key: 'HIER_EIGENEN_SCHLUESSEL_EINTRAGEN' }).error, 'unauthorized');
});

test('list liefert offene Aufgaben und Version', () => {
  const t = setup(['# Offen', '- A', '- B', '# Erledigt', '- C']);
  const r = t.call({ action: 'list' });
  assert.deepStrictEqual(r.open, ['A', 'B']);
  assert.strictEqual(r.version, 4);
  assert.strictEqual(r.ok, true);
});

test('add hängt an, leere Aufgabe ist Fehler', () => {
  const t = setup(['# Offen', '- A', '# Erledigt']);
  assert.deepStrictEqual(t.call({ action: 'add', text: 'B' }).open, ['A', 'B']);
  assert.strictEqual(t.call({ action: 'add', text: '  ' }).ok, false);
});

test('complete verschiebt nach Erledigt und streicht durch', () => {
  const t = setup(['# Offen', '- A', '- B', '# Erledigt', '- X']);
  assert.deepStrictEqual(t.call({ action: 'complete', text: 'A' }).open, ['B']);
  assert.deepStrictEqual(t.section('erledigt'), ['X', 'A ~']);
});

test('complete trifft das n-te gleichlautende Vorkommen', () => {
  const t = setup(['# Offen', '- Milch', '- Brot', '- Milch', '# Erledigt']);
  t.doc.body.children[3].strike = false; t.doc.body.children[3].marker = 'zweite';
  t.call({ action: 'complete', text: 'Milch', n: '1' });
  assert.deepStrictEqual(t.section('offen'), ['Milch', 'Brot']);
  assert.strictEqual(t.doc.body.children[1].marker, undefined, 'erste Milch bleibt offen');
});

test('uncomplete holt zurück, auch wenn gleiche Aufgabe noch offen', () => {
  const t = setup(['# Offen', '- Milch', '- Milch', '# Erledigt']);
  t.call({ action: 'complete', text: 'Milch' });
  assert.deepStrictEqual(t.section('offen'), ['Milch']);
  t.call({ action: 'uncomplete', text: 'Milch' });
  assert.deepStrictEqual(t.section('offen'), ['Milch', 'Milch']);
  assert.deepStrictEqual(t.section('erledigt'), []);
});

test('uncomplete entfernt Durchstreichen', () => {
  const t = setup(['# Offen', '- A', '# Erledigt']);
  t.call({ action: 'complete', text: 'A' });
  t.call({ action: 'uncomplete', text: 'A' });
  assert.deepStrictEqual(t.section('offen'), ['A']);
});

test('Erledigt als letztes Element im Doc kann zurückgeholt werden', () => {
  const t = setup(['# Offen', '# Erledigt', '- A']);
  t.call({ action: 'uncomplete', text: 'A' });
  assert.deepStrictEqual(t.section('offen'), ['A']);
});

test('edit ändert das n-te Vorkommen', () => {
  const t = setup(['# Offen', '- Milch', '- Milch', '# Erledigt']);
  const r = t.call({ action: 'edit', text: 'Milch', n: '1', new: 'Hafermilch' });
  assert.deepStrictEqual(r.open, ['Milch', 'Hafermilch']);
  assert.strictEqual(t.call({ action: 'edit', text: 'Milch', new: '' }).ok, false);
});

test('gleiche Aktions-ID wird nur einmal ausgeführt', () => {
  const t = setup(['# Offen', '# Erledigt']);
  t.call({ action: 'add', text: 'A', id: 'x1' });
  t.call({ action: 'add', text: 'A', id: 'x1' });
  assert.deepStrictEqual(t.section('offen'), ['A']);
  t.call({ action: 'add', text: 'A', id: 'x2' });
  assert.deepStrictEqual(t.section('offen'), ['A', 'A']);
});

test('unbekannte Aktion', () => {
  const t = setup(['# Offen']);
  assert.strictEqual(t.call({ action: 'quatsch' }).error, 'Unbekannte Aktion');
});

test('Aufräumen löscht nur alte erledigte Einträge', () => {
  const t = setup(['# Offen', '- A', '- B', '# Erledigt', '- Alt']);
  t.call({ action: 'complete', text: 'A' });
  // „A“ vor 40 Tagen erledigt, „Alt“ hat noch kein Datum
  const old = Date.now() - 40 * 864e5;
  t.doc.ranges[0].name = 'erledigt_' + old;
  t.ctx.erledigteAufraeumen();
  assert.deepStrictEqual(t.section('erledigt'), ['Alt']);
  assert.strictEqual(t.doc.ranges.length, 1, '„Alt“ bekommt ein Datum');
  t.ctx.erledigteAufraeumen();
  assert.deepStrictEqual(t.section('erledigt'), ['Alt'], 'frisch markiert bleibt stehen');
});

test('ERLEDIGT_TAGE=0 löscht nie', () => {
  const t = setup(['# Offen', '- A', '# Erledigt'], { ERLEDIGT_TAGE: '0' });
  t.call({ action: 'complete', text: 'A' });
  const old = Date.now() - 400 * 864e5;
  t.doc.ranges[0].name = 'erledigt_' + old;
  t.ctx.erledigteAufraeumen();
  assert.deepStrictEqual(t.section('erledigt'), ['A ~']);
});

test('Aufräumen läuft automatisch höchstens einmal täglich', () => {
  const t = setup(['# Offen', '# Erledigt', '- X'], { letztes_aufraeumen: '0' });
  t.call({ action: 'list' });
  assert.strictEqual(t.doc.ranges.length, 1, 'erster Aufruf markiert');
  t.doc.ranges = [];
  t.call({ action: 'list' });
  assert.strictEqual(t.doc.ranges.length, 0, 'zweiter Aufruf am selben Tag tut nichts');
});

// ---------- Schule ----------

test('list liefert Schule getrennt und die Stichwörter', () => {
  const t = setup(['# Offen', '- A', '# Schule', '- Mathe', '# Erledigt', '# Schule erledigt', '- Alt']);
  const r = t.call({ action: 'list' });
  assert.deepStrictEqual(r.open, ['A']);
  assert.deepStrictEqual(r.school, ['Mathe']);
  assert.ok(r.schoolWords.indexOf('mathe') >= 0);
});

test('add ohne s sortiert per Stichwort ein und legt „Schule“ hinter „Offen“ an', () => {
  const t = setup(['# Offen', '- A', '# Erledigt', '- X']);
  const r = t.call({ action: 'add', text: 'Mathehausaufgaben S. 12' });
  assert.deepStrictEqual(r.open, ['A']);
  assert.deepStrictEqual(r.school, ['Mathehausaufgaben S. 12']);
  const headings = t.doc.body.children.filter(c => c.type === 'PARAGRAPH').map(c => c.text);
  assert.deepStrictEqual(headings, ['Offen', 'Schule', 'Erledigt']);
});

test('add mit s übernimmt den Abschnitt der App', () => {
  const t = setup(['# Offen', '# Schule', '# Erledigt']);
  assert.deepStrictEqual(t.call({ action: 'add', text: 'Milch', s: 'schule' }).school, ['Milch']);
  assert.deepStrictEqual(t.call({ action: 'add', text: 'Mathe', s: 'offen' }).open, ['Mathe']);
});

test('Stichwort-Erkennung inkl. Ausnahmen', () => {
  const t = setup(['# Offen', '# Schule', '# Erledigt']);
  ['Deutschlandticket kaufen', 'Schulter dehnen', 'Milch kaufen', 'Schulden bezahlen'].forEach(x => t.call({ action: 'add', text: x }));
  ['Deutsch lernen', 'Vokabeln Englisch', 'FRANZÖSISCH-Test', 'hausi'].forEach(x => t.call({ action: 'add', text: x }));
  assert.deepStrictEqual(t.section('offen'), ['Deutschlandticket kaufen', 'Schulter dehnen', 'Milch kaufen', 'Schulden bezahlen']);
  assert.deepStrictEqual(t.section('schule'), ['Deutsch lernen', 'Vokabeln Englisch', 'FRANZÖSISCH-Test', 'hausi']);
});

test('Sport, Wirtschaft und Schul… sind Schule', () => {
  const t = setup(['# Offen', '# Schule', '# Erledigt']);
  ['Sport: Workout filmen', 'Wirtschaft: Karikatur', 'Schulfest', 'Prüfung vorbereiten']
    .forEach(x => assert.strictEqual(t.call({ action: 'add', text: x }).school.slice(-1)[0], x));
});

test('SCHULE_WOERTER ersetzt die Standardliste', () => {
  const t = setup(['# Offen', '# Schule', '# Erledigt'], { SCHULE_WOERTER: 'bio, -bioladen' });
  t.call({ action: 'add', text: 'Bio lernen' });
  t.call({ action: 'add', text: 'Bioladen' });
  t.call({ action: 'add', text: 'Mathe' });
  assert.deepStrictEqual(t.section('schule'), ['Bio lernen']);
  assert.deepStrictEqual(t.section('offen'), ['Bioladen', 'Mathe']);
});

test('complete einer Schulaufgabe → „Schule erledigt“ (wird angelegt)', () => {
  const t = setup(['# Offen', '- A', '# Schule', '- Mathe', '# Erledigt']);
  const r = t.call({ action: 'complete', text: 'Mathe', s: 'schule' });
  assert.deepStrictEqual(r.school, []);
  assert.deepStrictEqual(t.section('schule erledigt'), ['Mathe ~']);
  assert.deepStrictEqual(t.section('erledigt'), []);
});

test('complete trifft nur den angegebenen Abschnitt', () => {
  const t = setup(['# Offen', '- Lernen', '# Schule', '- Lernen', '# Erledigt']);
  t.call({ action: 'complete', text: 'Lernen', s: 'schule' });
  assert.deepStrictEqual(t.section('offen'), ['Lernen']);
  assert.deepStrictEqual(t.section('schule'), []);
});

test('uncomplete holt Schulaufgabe aus „Schule erledigt“ zurück', () => {
  const t = setup(['# Offen', '# Schule', '- Mathe', '# Erledigt', '- Mathe', '# Schule erledigt']);
  t.call({ action: 'complete', text: 'Mathe', s: 'schule' });
  t.call({ action: 'uncomplete', text: 'Mathe', s: 'schule' });
  assert.deepStrictEqual(t.section('schule'), ['Mathe']);
  assert.deepStrictEqual(t.section('erledigt'), ['Mathe'], 'normales Erledigt bleibt unberührt');
  assert.deepStrictEqual(t.section('schule erledigt'), []);
});

test('edit verschiebt zwischen Offen und Schule', () => {
  const t = setup(['# Offen', '- Lernen', '# Schule', '- Mathe', '# Erledigt']);
  let r = t.call({ action: 'edit', text: 'Lernen', new: 'Mathe lernen', s: 'offen' });
  assert.deepStrictEqual(r.open, []);
  assert.deepStrictEqual(r.school, ['Mathe', 'Mathe lernen']);
  r = t.call({ action: 'edit', text: 'Mathe', new: 'Einkaufen', s: 'schule' });
  assert.deepStrictEqual(r.open, ['Einkaufen']);
  assert.deepStrictEqual(r.school, ['Mathe lernen']);
});

test('schuleEinsortieren verschiebt bestehende Schulaufgaben', () => {
  const t = setup(['# Offen', '- Milch', '- Mathe Hausaufgaben', '- Vokabeln', '- Zimmer', '# Erledigt']);
  t.ctx.schuleEinsortieren();
  assert.deepStrictEqual(t.section('offen'), ['Milch', 'Zimmer']);
  assert.deepStrictEqual(t.section('schule'), ['Mathe Hausaufgaben', 'Vokabeln']);
});

test('Aufräumen berücksichtigt auch „Schule erledigt“', () => {
  const t = setup(['# Offen', '# Schule', '- Mathe', '# Erledigt', '# Schule erledigt']);
  t.call({ action: 'complete', text: 'Mathe', s: 'schule' });
  t.doc.ranges[0].name = 'erledigt_' + (Date.now() - 40 * 864e5);
  t.ctx.erledigteAufraeumen();
  assert.deepStrictEqual(t.section('schule erledigt'), []);
});

// ---------- Direkt im Doc eingetragen ----------

test('erster Aufruf merkt sich nur den Stand, verschiebt nichts', () => {
  const t = setup(['# Offen', '- Mathe', '# Schule', '# Erledigt']);
  assert.deepStrictEqual(t.call({ action: 'list' }).open, ['Mathe']);
});

test('neu im Doc unter „Offen“ eingetragene Schulaufgabe wandert nach „Schule“', () => {
  const t = setup(['# Offen', '- Milch', '# Schule', '# Erledigt']);
  t.call({ action: 'list' });
  // Nutzer schreibt direkt ins Doc
  t.doc.body.insertListItem(2, 'Vokabeln Englisch');
  t.doc.body.insertListItem(3, 'Zimmer aufräumen');
  const r = t.call({ action: 'list' });
  assert.deepStrictEqual(r.open, ['Milch', 'Zimmer aufräumen']);
  assert.deepStrictEqual(r.school, ['Vokabeln Englisch']);
});

test('von Hand nach „Offen“ verschobene Schulaufgabe bleibt dort', () => {
  const t = setup(['# Offen', '# Schule', '- Mathe', '# Erledigt']);
  t.call({ action: 'list' });
  // Nutzer verschiebt „Mathe“ im Doc nach „Offen“
  const el = t.doc.body.children[2];
  el.removeFromParent();
  t.doc.body.insertListItem(1, el);
  const r = t.call({ action: 'list' });
  assert.deepStrictEqual(r.open, ['Mathe']);
  assert.deepStrictEqual(r.school, []);
});

test('App-Entscheidung „offen“ wird nicht vom Einsortieren überstimmt', () => {
  const t = setup(['# Offen', '# Schule', '# Erledigt']);
  t.call({ action: 'list' });
  const r = t.call({ action: 'add', text: 'Mathe', s: 'offen' });
  assert.deepStrictEqual(r.open, ['Mathe']);
  assert.deepStrictEqual(t.call({ action: 'list' }).open, ['Mathe']);
});

// ---------- Arbeit ----------

test('list liefert Arbeit getrennt und die Stichwörter', () => {
  const t = setup(['# Offen', '- A', '# Arbeit', '- Bericht', '# Erledigt']);
  const r = t.call({ action: 'list' });
  assert.deepStrictEqual(r.open, ['A']);
  assert.deepStrictEqual(r.work, ['Bericht']);
  assert.deepStrictEqual(r.workWords, ['arbeit', '-arbeitsblatt']);
});

test('Stichwort „arbeit“ → Arbeit, Klassenarbeit/Arbeitsblatt bleiben Schule', () => {
  const t = setup(['# Offen', '# Schule', '# Erledigt']);
  ['Arbeit: Bericht schreiben', 'Arbeitszeiten eintragen', 'Mathe für Arbeit']
    .forEach(x => assert.strictEqual(t.call({ action: 'add', text: x }).work.slice(-1)[0], x));
  ['Klassenarbeit Mathe', 'Arbeitsblatt Deutsch']
    .forEach(x => assert.strictEqual(t.call({ action: 'add', text: x }).school.slice(-1)[0], x));
  assert.deepStrictEqual(t.section('arbeit'), ['Arbeit: Bericht schreiben', 'Arbeitszeiten eintragen', 'Mathe für Arbeit']);
});

test('„Arbeit“ wird hinter „Schule“ angelegt', () => {
  const t = setup(['# Offen', '- A', '# Schule', '- Mathe', '# Erledigt']);
  t.call({ action: 'add', text: 'Arbeit erledigen' });
  const headings = t.doc.body.children.filter(c => c.type === 'PARAGRAPH').map(c => c.text);
  assert.deepStrictEqual(headings, ['Offen', 'Schule', 'Arbeit', 'Erledigt']);
});

test('complete/uncomplete einer Arbeitsaufgabe nutzt „Arbeit erledigt“', () => {
  const t = setup(['# Offen', '# Arbeit', '- Bericht', '# Erledigt']);
  assert.deepStrictEqual(t.call({ action: 'complete', text: 'Bericht', s: 'arbeit' }).work, []);
  assert.deepStrictEqual(t.section('arbeit erledigt'), ['Bericht ~']);
  assert.deepStrictEqual(t.section('erledigt'), []);
  assert.deepStrictEqual(t.call({ action: 'uncomplete', text: 'Bericht', s: 'arbeit' }).work, ['Bericht']);
});

test('edit verschiebt nach Arbeit', () => {
  const t = setup(['# Offen', '- Bericht', '# Erledigt']);
  const r = t.call({ action: 'edit', text: 'Bericht', new: 'Arbeit: Bericht', s: 'offen' });
  assert.deepStrictEqual(r.open, []);
  assert.deepStrictEqual(r.work, ['Arbeit: Bericht']);
});

test('ARBEIT_WOERTER ersetzt die Standardliste', () => {
  const t = setup(['# Offen', '# Erledigt'], { ARBEIT_WOERTER: 'kunde, büro' });
  assert.deepStrictEqual(t.call({ action: 'add', text: 'Kunde anrufen' }).work, ['Kunde anrufen']);
  assert.deepStrictEqual(t.call({ action: 'add', text: 'Arbeit' }).open, ['Arbeit']);
});

test('im Doc eingetragene Arbeitsaufgabe wandert nach „Arbeit“, schuleEinsortieren auch', () => {
  const t = setup(['# Offen', '- Milch', '# Erledigt']);
  t.call({ action: 'list' });
  t.doc.body.insertListItem(2, 'Arbeit vorbereiten');
  assert.deepStrictEqual(t.call({ action: 'list' }).work, ['Arbeit vorbereiten']);
  const u = setup(['# Offen', '- Arbeit planen', '- Mathe', '- Milch', '# Erledigt']);
  u.ctx.schuleEinsortieren();
  assert.deepStrictEqual(u.section('offen'), ['Milch']);
  assert.deepStrictEqual(u.section('schule'), ['Mathe']);
  assert.deepStrictEqual(u.section('arbeit'), ['Arbeit planen']);
});

test('Aufräumen berücksichtigt auch „Arbeit erledigt“', () => {
  const t = setup(['# Offen', '# Arbeit', '- X', '# Erledigt']);
  t.call({ action: 'complete', text: 'X', s: 'arbeit' });
  t.doc.ranges[0].name = 'erledigt_' + (Date.now() - 40 * 864e5);
  t.ctx.erledigteAufraeumen();
  assert.deepStrictEqual(t.section('arbeit erledigt'), []);
});

test('GET funktioniert weiterhin (Browser-Test)', () => {
  const t = setup(['# Offen', '- A']);
  assert.deepStrictEqual(t.ctx.doGet({ parameter: { key: 'geheim', action: 'list' } }).open, ['A']);
});

let failed = 0;
tests.forEach(([name, fn]) => {
  try { fn(); console.log('✓ ' + name); }
  catch (e) { failed++; console.log('✗ ' + name + '\n   ' + e.message); }
});
console.log(`\n${tests.length - failed}/${tests.length} Tests bestanden`);
process.exit(failed ? 1 : 0);
