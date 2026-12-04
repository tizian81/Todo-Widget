/**
 * To-Do-Widget – Backend
 * Liest und ändert das Google Doc „To-Do“ mit den Abschnitten
 * „Offen“, „Schule“, „Arbeit“, „Erledigt“, „Schule erledigt“ und „Arbeit erledigt“.
 *
 * EINSTELLUNGEN stehen NICHT hier im Code, sondern in den Skripteigenschaften
 * (Zahnrad „Projekteinstellungen“ → ganz unten „Skripteigenschaften“):
 *   SECRET          dein geheimer Schlüssel (Pflicht)
 *   DOC_ID          ID des To-Do-Dokuments (aus docs.google.com/document/d/<ID>/edit)
 *   ERLEDIGT_TAGE   optional: Erledigtes nach so vielen Tagen löschen (Standard 30, 0 = nie)
 *   SCHULE_WOERTER  optional: eigene Stichwörter für „Schule“, durch Komma getrennt.
 *                   Ein Stichwort trifft jedes Wort, das damit beginnt („mathe“ → „Mathehausaufgaben“),
 *                   ein „-“ davor ist eine Ausnahme („-deutschland“). Ersetzt die Standardliste.
 *   ARBEIT_WOERTER  optional: eigene Stichwörter für „Arbeit“, genauso aufgebaut
 *                   (Standard: arbeit, -arbeitsblatt). „Arbeit“ hat Vorrang vor „Schule“.
 * Dadurch kann dieser Code bei Updates einfach komplett ersetzt werden.
 *
 * Aufrufe (App: POST, Test im Browser: GET), Parameter:
 *   key=…&action=list
 *   key=…&action=add&text=…
 *   key=…&action=complete&text=…
 *   key=…&action=uncomplete&text=…   (Rückgängig)
 *   key=…&action=edit&text=…&new=…
 * Optional: s=offen|schule|arbeit  Abschnitt der Aufgabe (bei add ohne s: per Stichwort),
 *           n=… wählt bei gleichlautenden Aufgaben das n-te Vorkommen (0 = erstes),
 *           id=… eindeutige Kennung; dieselbe Aktion wird nur einmal ausgeführt.
 */

// Version dieses Scripts – die App prüft sie (Api.REQUIRED_SCRIPT_VERSION).
const SCRIPT_VERSION = 4;

// Nur Platzhalter/Fallback – hier NICHTS eintragen, sondern Skripteigenschaften nutzen.
const SECRET = 'HIER_EIGENEN_SCHLUESSEL_EINTRAGEN';
const DOC_ID = '1No8m9ctdhS9C7WdcpDr0YvYTwxTS6c49_5Ur6bvU2WM';

// Standard-Stichwörter für „Schule“ (wie TaskLogic.DEFAULT_SCHOOL_WORDS in der App)
const DEFAULT_SCHOOL_WORDS = [
  'schul', '-schulter', '-schuld', 'sport', 'wirtschaft', 'prüfung',
  'hausaufgabe', 'hausi', 'mathe', 'deutsch', '-deutschland', 'englisch', 'französisch',
  'latein', 'spanisch', 'physik', 'chemie', 'biologie', 'geschichte', 'erdkunde',
  'geografie', 'geographie', 'politik', 'sowi', 'religion', 'ethik', 'informatik',
  'philosophie', 'referat', 'klausur', 'klassenarbeit', 'vokabel', 'lernzettel',
  'arbeitsblatt', 'lehrer', 'stundenplan', 'elternsprechtag', 'elternabend',
  'zeugnis', 'facharbeit', 'abitur', 'nachhilfe'
];

// Standard-Stichwörter für „Arbeit“ (wie TaskLogic.DEFAULT_WORK_WORDS in der App).
// „Klassenarbeit“ trifft nicht, weil das Wort nicht mit „arbeit“ beginnt.
const DEFAULT_WORK_WORDS = ['arbeit', '-arbeitsblatt'];

// Abschnitte im Doc (Überschriften, Groß-/Kleinschreibung egal)
const OPEN = 'offen';
const SCHOOL = 'schule';
const DONE = 'erledigt';
const SCHOOL_DONE = 'schule erledigt';
const WORK = 'arbeit';
const WORK_DONE = 'arbeit erledigt';
const TITLES = {
  'offen': 'Offen', 'schule': 'Schule', 'arbeit': 'Arbeit',
  'erledigt': 'Erledigt', 'schule erledigt': 'Schule erledigt', 'arbeit erledigt': 'Arbeit erledigt'
};
const ACTIVE = [OPEN, SCHOOL, WORK];
const DONE_SECTIONS = [DONE, SCHOOL_DONE, WORK_DONE];

const DONE_PREFIX = 'erledigt_';        // Named Ranges: erledigt_<Zeitstempel>
const CLEANUP_KEY = 'letztes_aufraeumen';
const KNOWN_KEY = 'bekannte_aufgaben';   // Kurz-Kennungen bereits gesehener Aufgaben

function doGet(e) { return handle_(e); }
function doPost(e) { return handle_(e); }

function config_(name, fallback) {
  const v = PropertiesService.getScriptProperties().getProperty(name);
  return (v && v.trim()) ? v.trim() : fallback;
}

function handle_(e) {
  const p = (e && e.parameter) || {};
  const secret = config_('SECRET', SECRET);
  if (secret.indexOf('HIER_') === 0 || p.key !== secret) {
    return json_({ ok: false, error: 'unauthorized' });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const doc = DocumentApp.openById(config_('DOC_ID', DOC_ID));
    const body = doc.getBody();
    const action = p.action || 'list';
    const text = (p.text || '').trim();
    const n = parseInt(p.n, 10) || 0;
    const words = keywords_();
    const sec = validSection_(p.s);

    // Wiederholung derselben Aktion (z. B. Antwort ging unterwegs verloren)?
    const cache = CacheService.getScriptCache();
    const opKey = p.id ? 'op_' + p.id : null;
    const already = opKey && cache.get(opKey);

    if (!already) {
      if (action === 'add') {
        if (!text) return json_({ ok: false, error: 'Leere Aufgabe' });
        // Abschnitt von der App übernehmen, sonst per Stichwort bestimmen
        addTo_(body, p.s ? sec : classify_(text, words), text, null);
      } else if (action === 'complete') {
        const item = findIn_(body, sec, text, n);
        if (item) {
          // Erst in den passenden Erledigt-Abschnitt einfügen, dann entfernen
          const li = addTo_(body, doneOf_(sec), text, item);
          markDone_(doc, li, Date.now());
          removeItem_(body, item);
        }
      } else if (action === 'uncomplete') {
        // Zuletzt erledigten passenden Eintrag zurück in seinen Abschnitt holen
        // (funktioniert auch, wenn eine gleichlautende Aufgabe noch offen ist)
        const done = text ? findDone_(body, doneOf_(sec), text) : null;
        if (done) {
          addTo_(body, sec, text, done);
          removeItem_(body, done);
        }
      } else if (action === 'edit') {
        const newText = (p['new'] || '').trim();
        if (!newText) return json_({ ok: false, error: 'Leere Aufgabe' });
        const item = findIn_(body, sec, text, n);
        if (item) {
          const target = classify_(newText, words);
          if (target === sec) {
            item.setText(newText);
            item.editAsText().setStrikethrough(false);
          } else {
            // Passt jetzt in den anderen Abschnitt: dorthin verschieben
            addTo_(body, target, newText, item);
            removeItem_(body, item);
          }
        }
      } else if (action !== 'list') {
        return json_({ ok: false, error: 'Unbekannte Aktion' });
      }
      if (opKey && action !== 'list') cache.put(opKey, '1', 21600); // 6 Stunden merken
    }

    // Direkt im Doc unter „Offen“ eingetragene Schul-/Arbeitsaufgaben einsortieren
    try { autoSort_(body, words, [text, (p['new'] || '').trim()]); } catch (err) { console.warn(err); }

    // Höchstens einmal am Tag alte erledigte Einträge löschen
    try { cleanupIfDue_(doc); } catch (err) { console.warn(err); }

    return json_({
      ok: true,
      open: listSection_(body, OPEN),
      school: listSection_(body, SCHOOL),
      work: listSection_(body, WORK),
      schoolWords: words.school,
      workWords: words.work
    });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function json_(obj) {
  obj.version = SCRIPT_VERSION;
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/** Index der Überschrift „Offen“ bzw. „Erledigt“ (-1 wenn nicht vorhanden). */
function headingIndex_(body, name) {
  for (let i = 0; i < body.getNumChildren(); i++) {
    const el = body.getChild(i);
    if (el.getType() !== DocumentApp.ElementType.PARAGRAPH) continue;
    const par = el.asParagraph();
    if (par.getHeading() === DocumentApp.ParagraphHeading.NORMAL) continue;
    if (par.getText().trim().toLowerCase() === name) return i;
  }
  return -1;
}

/** Alle Listeneinträge direkt unter einer Überschrift (bis zur nächsten Überschrift). */
function itemsUnder_(body, name) {
  const start = headingIndex_(body, name);
  const items = [];
  if (start < 0) return items;
  for (let i = start + 1; i < body.getNumChildren(); i++) {
    const el = body.getChild(i);
    const type = el.getType();
    if (type === DocumentApp.ElementType.PARAGRAPH &&
        el.asParagraph().getHeading() !== DocumentApp.ParagraphHeading.NORMAL) break;
    if (type === DocumentApp.ElementType.LIST_ITEM) items.push({ index: i, el: el.asListItem() });
  }
  return items;
}

function validSection_(s) { return (s === SCHOOL || s === WORK) ? s : OPEN; }
function doneOf_(sec) { return sec === SCHOOL ? SCHOOL_DONE : sec === WORK ? WORK_DONE : DONE; }
function isDone_(name) { return DONE_SECTIONS.indexOf(name) >= 0; }

/** Stichwortliste aus einer Skripteigenschaft (durch Komma getrennt) oder Standardliste. */
function wordList_(property, defaults) {
  const custom = config_(property, '');
  const list = custom ? custom.split(',') : defaults;
  return list.map(function (w) { return w.trim().toLowerCase(); })
    .filter(function (w) { return w.length > 0; });
}

/** Stichwörter für „Schule“ und „Arbeit“. */
function keywords_() {
  return {
    school: wordList_('SCHULE_WOERTER', DEFAULT_SCHOOL_WORDS),
    work: wordList_('ARBEIT_WOERTER', DEFAULT_WORK_WORDS)
  };
}

/** Kurze Kennung eines Aufgabentexts (spart Platz in den Skripteigenschaften). */
function hash_(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/**
 * Sortiert Aufgaben, die direkt im Doc unter „Offen“ neu eingetragen wurden, per
 * Stichwort nach „Schule“ bzw. „Arbeit“. Bereits bekannte Aufgaben (auch von Hand verschobene)
 * bleiben, wo sie sind. [touched] = Texte, über die die App in diesem Aufruf
 * selbst entschieden hat. Beim allerersten Lauf wird nur der Stand gemerkt.
 */
function autoSort_(body, words, touched) {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty(KNOWN_KEY);
  const known = {};
  (raw ? raw.split(',') : []).forEach(function (k) { if (k) known[k] = true; });
  touched.forEach(function (t) { if (t) known[hash_(t)] = true; });

  if (raw !== null) {
    itemsUnder_(body, OPEN)
      .filter(function (x) {
        const t = x.el.getText().trim();
        return t && !known[hash_(t)];
      })
      .map(function (x) { return x.el; })
      .forEach(function (el) { sortItem_(body, el, words); });
  }

  // Aktuellen Stand merken
  const now = {};
  ACTIVE.forEach(function (name) {
    listSection_(body, name).forEach(function (t) { now[hash_(t)] = true; });
  });
  props.setProperty(KNOWN_KEY, Object.keys(now).join(','));
}

/** Verschiebt einen Eintrag aus „Offen“ in seinen Stichwort-Abschnitt (falls einer passt). */
function sortItem_(body, el, words) {
  const t = el.getText().trim();
  const target = t ? classify_(t, words) : OPEN;
  if (target === OPEN) return;
  addTo_(body, target, t, el);
  removeItem_(body, el);
}

/** „arbeit“ bzw. „schule“, wenn ein Stichwort passt (Arbeit hat Vorrang), sonst „offen“. */
function classify_(text, words) {
  if (matches_(text, words.work)) return WORK;
  if (matches_(text, words.school)) return SCHOOL;
  return OPEN;
}

/** Beginnt ein Wort der Aufgabe mit einem Stichwort (und ist keine Ausnahme)? */
function matches_(text, words) {
  const include = words.filter(function (w) { return w.charAt(0) !== '-'; });
  const exclude = words.filter(function (w) { return w.charAt(0) === '-'; })
    .map(function (w) { return w.substring(1); })
    .filter(function (w) { return w.length > 0; });
  const tokens = String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter(function (t) { return t.length > 0; });
  return tokens.some(function (t) {
    const excluded = exclude.some(function (x) { return t.indexOf(x) === 0; });
    return !excluded && include.some(function (w) { return t.indexOf(w) === 0; });
  });
}

function listSection_(body, name) {
  return itemsUnder_(body, name)
    .map(function (x) { return x.el.getText().trim(); })
    .filter(function (t) { return t.length > 0; });
}

/** n-ter Eintrag mit diesem Text im Abschnitt (sonst der erste, sonst null). */
function findIn_(body, name, text, n) {
  const hits = itemsUnder_(body, name).filter(function (x) {
    return x.el.getText().trim() === text;
  });
  const hit = hits[n || 0] || hits[0];
  return hit ? hit.el : null;
}

/** Zuletzt hinzugefügter passender Eintrag in einem Erledigt-Abschnitt (oder null). */
function findDone_(body, name, text) {
  const hits = itemsUnder_(body, name).filter(function (x) {
    return x.el.getText().trim() === text;
  });
  return hits.length ? hits[hits.length - 1].el : null;
}

/** Fügt einen Eintrag am Ende des Abschnitts ein (legt die Überschrift notfalls an). */
function addTo_(body, name, text, template) {
  let h = headingIndex_(body, name);
  if (h < 0) h = createHeading_(body, name);
  const items = itemsUnder_(body, name);
  // Vorlage für Formatierung: übergebenes Item, sonst ein bestehendes aus einem Abschnitt
  let tpl = template || null;
  ACTIVE.concat(DONE_SECTIONS).forEach(function (sec) {
    if (!tpl) tpl = (itemsUnder_(body, sec)[0] || {}).el || null;
  });
  const pos = items.length ? items[items.length - 1].index + 1 : h + 1;

  let li;
  if (tpl) {
    li = body.insertListItem(pos, tpl.copy());
    li.setText(text);
  } else {
    li = body.insertListItem(pos, text).setGlyphType(DocumentApp.GlyphType.BULLET);
  }
  // Erledigtes durchgestrichen, Offenes normal
  li.editAsText().setStrikethrough(isDone_(name));
  return li;
}

/** Index hinter dem letzten Eintrag eines Abschnitts (-1, wenn es ihn nicht gibt). */
function afterSection_(body, name) {
  const h = headingIndex_(body, name);
  if (h < 0) return -1;
  const items = itemsUnder_(body, name);
  return items.length ? items[items.length - 1].index + 1 : h + 1;
}

/**
 * Legt eine fehlende Überschrift an: „Schule“ hinter „Offen“, „Arbeit“ hinter
 * „Schule“ (bzw. „Offen“), alle anderen am Ende. Gibt den Index der neuen Überschrift zurück.
 */
function createHeading_(body, name) {
  const ref = headingIndex_(body, OPEN);
  const level = ref >= 0 ? body.getChild(ref).asParagraph().getHeading()
                         : DocumentApp.ParagraphHeading.HEADING2;
  let pos = body.getNumChildren();
  if (name === SCHOOL || name === WORK) {
    const after = name === WORK ? afterSection_(body, SCHOOL) : -1;
    const anchor = after >= 0 ? after : afterSection_(body, OPEN);
    if (anchor >= 0) pos = anchor;
  }
  if (pos >= body.getNumChildren()) {
    body.appendParagraph(TITLES[name]).setHeading(level);
    return body.getNumChildren() - 1;
  }
  body.insertParagraph(pos, TITLES[name]).setHeading(level);
  return pos;
}

/** Entfernt einen Eintrag; das letzte Element eines Docs darf nicht gelöscht werden. */
function removeItem_(body, el) {
  if (body.getChildIndex(el) === body.getNumChildren() - 1) body.appendParagraph('');
  el.removeFromParent();
}

/** Merkt sich unsichtbar (Named Range), wann ein Eintrag erledigt wurde. */
function markDone_(doc, li, time) {
  doc.addNamedRange(DONE_PREFIX + time, doc.newRange().addElement(li).build());
}

function cleanupIfDue_(doc) {
  const props = PropertiesService.getScriptProperties();
  const last = Number(props.getProperty(CLEANUP_KEY) || 0);
  if (Date.now() - last < 24 * 60 * 60 * 1000) return;
  props.setProperty(CLEANUP_KEY, String(Date.now()));
  erledigteAufraeumen(doc);
}

/**
 * Löscht Einträge unter „Erledigt“, „Schule erledigt“ und „Arbeit erledigt“, die älter als ERLEDIGT_TAGE (Standard 30) sind.
 * Läuft automatisch höchstens einmal täglich; kann auch von Hand ausgeführt werden.
 * Einträge ohne Datum (z. B. von vor diesem Update) bekommen beim ersten Lauf das
 * heutige Datum und werden entsprechend später gelöscht.
 * Gelöschtes bleibt über Datei → Versionsverlauf wiederherstellbar.
 */
function erledigteAufraeumen(openDoc) {
  const days = parseInt(config_('ERLEDIGT_TAGE', '30'), 10);
  // Beim Ausführen im Editor wird kein Dokument übergeben
  const doc = (openDoc && openDoc.getBody) ? openDoc : DocumentApp.openById(config_('DOC_ID', DOC_ID));
  const body = doc.getBody();
  const now = Date.now();
  const maxAge = (isNaN(days) ? 30 : days) * 24 * 60 * 60 * 1000;

  const doneItems = [].concat.apply([], DONE_SECTIONS.map(function (n) { return itemsUnder_(body, n); }));
  const doneIdx = {};
  doneItems.forEach(function (x) { doneIdx[x.index] = x.el; });

  // Vorhandene Markierungen auswerten
  const dated = {};      // Index im Body → Zeitstempel
  const toRemove = [];
  doc.getNamedRanges().forEach(function (nr) {
    const name = nr.getName();
    if (name.indexOf(DONE_PREFIX) !== 0) return;
    const time = Number(name.substring(DONE_PREFIX.length));
    const els = nr.getRange().getRangeElements();
    let idx = -1;
    try {
      if (els.length) idx = body.getChildIndex(els[0].getElement());
    } catch (err) { idx = -1; }
    if (idx < 0 || !doneIdx[idx]) { nr.remove(); return; }   // Eintrag weg oder nicht mehr erledigt
    dated[idx] = time;
    if (days > 0 && now - time > maxAge) toRemove.push({ idx: idx, nr: nr });
  });

  // Einträge ohne Datum markieren
  doneItems.forEach(function (x) {
    if (!(x.index in dated) && x.el.getText().trim()) markDone_(doc, x.el, now);
  });

  // Von hinten nach vorne löschen, damit die Indizes stimmen
  toRemove.sort(function (a, b) { return b.idx - a.idx; }).forEach(function (r) {
    r.nr.remove();
    removeItem_(body, doneIdx[r.idx]);
  });
}

/**
 * Einmalig von Hand ausführen (im Editor oben auswählen → „Ausführen“):
 * streicht alle Einträge in den Erledigt-Abschnitten durch und entfernt
 * das Durchstreichen bei allen Einträgen unter „Offen“/„Schule“/„Arbeit“.
 */
function erledigteDurchstreichen() {
  const body = DocumentApp.openById(config_('DOC_ID', DOC_ID)).getBody();
  DONE_SECTIONS.forEach(function (name) {
    itemsUnder_(body, name).forEach(function (x) {
      if (x.el.getText().length) x.el.editAsText().setStrikethrough(true);
    });
  });
  ACTIVE.forEach(function (name) {
    itemsUnder_(body, name).forEach(function (x) {
      if (x.el.getText().length) x.el.editAsText().setStrikethrough(false);
    });
  });
}

/**
 * Einmalig von Hand ausführen (im Editor oben auswählen → „Ausführen“):
 * verschiebt offene Aufgaben mit Schul- bzw. Arbeits-Stichwort von „Offen“ nach
 * „Schule“ bzw. „Arbeit“. Legt fehlende Überschriften an.
 */
function schuleEinsortieren() {
  const body = DocumentApp.openById(config_('DOC_ID', DOC_ID)).getBody();
  const words = keywords_();
  itemsUnder_(body, OPEN)
    .map(function (x) { return x.el; })
    .forEach(function (el) { sortItem_(body, el, words); });
}
