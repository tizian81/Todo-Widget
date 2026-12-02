/**
 * To-Do-Widget – Backend
 * Liest und ändert das Google Doc „To-Do“ mit den Abschnitten
 * „Offen“, „Schule“, „Erledigt“ und „Schule erledigt“.
 *
 * EINSTELLUNGEN stehen NICHT hier im Code, sondern in den Skripteigenschaften
 * (Zahnrad „Projekteinstellungen“ → ganz unten „Skripteigenschaften“):
 *   SECRET          dein geheimer Schlüssel (Pflicht)
 *   DOC_ID          ID des To-Do-Dokuments (aus docs.google.com/document/d/<ID>/edit)
 *   ERLEDIGT_TAGE   optional: Erledigtes nach so vielen Tagen löschen (Standard 30, 0 = nie)
 *   SCHULE_WOERTER  optional: eigene Stichwörter für „Schule“, durch Komma getrennt.
 *                   Ein Stichwort trifft jedes Wort, das damit beginnt („mathe“ → „Mathehausaufgaben“),
 *                   ein „-“ davor ist eine Ausnahme („-deutschland“). Ersetzt die Standardliste.
 * Dadurch kann dieser Code bei Updates einfach komplett ersetzt werden.
 *
 * Aufrufe (App: POST, Test im Browser: GET), Parameter:
 *   key=…&action=list
 *   key=…&action=add&text=…
 *   key=…&action=complete&text=…
 *   key=…&action=uncomplete&text=…   (Rückgängig)
 *   key=…&action=edit&text=…&new=…
 * Optional: s=offen|schule  Abschnitt der Aufgabe (bei add ohne s: per Stichwort),
 *           n=… wählt bei gleichlautenden Aufgaben das n-te Vorkommen (0 = erstes),
 *           id=… eindeutige Kennung; dieselbe Aktion wird nur einmal ausgeführt.
 */

// Version dieses Scripts – die App prüft sie (Api.REQUIRED_SCRIPT_VERSION).
const SCRIPT_VERSION = 3;

// Nur Platzhalter/Fallback – hier NICHTS eintragen, sondern Skripteigenschaften nutzen.
const SECRET = 'HIER_EIGENEN_SCHLUESSEL_EINTRAGEN';
const DOC_ID = '1No8m9ctdhS9C7WdcpDr0YvYTwxTS6c49_5Ur6bvU2WM';

// Standard-Stichwörter für „Schule“ (wie TaskLogic.DEFAULT_SCHOOL_WORDS in der App)
const DEFAULT_SCHOOL_WORDS = [
  'schule', 'schulaufgabe', 'schulbuch', 'schulheft', 'schulsachen', 'schulranzen',
  'hausaufgabe', 'hausi', 'mathe', 'deutsch', '-deutschland', 'englisch', 'französisch',
  'latein', 'spanisch', 'physik', 'chemie', 'biologie', 'geschichte', 'erdkunde',
  'geografie', 'geographie', 'politik', 'sowi', 'religion', 'ethik', 'informatik',
  'philosophie', 'referat', 'klausur', 'klassenarbeit', 'vokabel', 'lernzettel',
  'arbeitsblatt', 'lehrer', 'stundenplan', 'elternsprechtag', 'elternabend',
  'zeugnis', 'facharbeit', 'abitur', 'nachhilfe'
];

// Abschnitte im Doc (Überschriften, Groß-/Kleinschreibung egal)
const OPEN = 'offen';
const SCHOOL = 'schule';
const DONE = 'erledigt';
const SCHOOL_DONE = 'schule erledigt';
const TITLES = { 'offen': 'Offen', 'schule': 'Schule', 'erledigt': 'Erledigt', 'schule erledigt': 'Schule erledigt' };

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
    const words = schoolWords_();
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
          // Erst in „Erledigt“ bzw. „Schule erledigt“ einfügen, dann entfernen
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

    // Direkt im Doc unter „Offen“ eingetragene Schulaufgaben nach „Schule“ verschieben
    try { autoSort_(body, words, [text, (p['new'] || '').trim()]); } catch (err) { console.warn(err); }

    // Höchstens einmal am Tag alte erledigte Einträge löschen
    try { cleanupIfDue_(doc); } catch (err) { console.warn(err); }

    return json_({
      ok: true,
      open: listSection_(body, OPEN),
      school: listSection_(body, SCHOOL),
      schoolWords: words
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

function validSection_(s) { return s === SCHOOL ? SCHOOL : OPEN; }
function doneOf_(sec) { return sec === SCHOOL ? SCHOOL_DONE : DONE; }
function isDone_(name) { return name === DONE || name === SCHOOL_DONE; }

/** Stichwörter für „Schule“: Skripteigenschaft SCHULE_WOERTER oder Standardliste. */
function schoolWords_() {
  const custom = config_('SCHULE_WOERTER', '');
  const list = custom ? custom.split(',') : DEFAULT_SCHOOL_WORDS;
  return list.map(function (w) { return w.trim().toLowerCase(); })
    .filter(function (w) { return w.length > 0; });
}

/** Kurze Kennung eines Aufgabentexts (spart Platz in den Skripteigenschaften). */
function hash_(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/**
 * Sortiert Aufgaben, die direkt im Doc unter „Offen“ neu eingetragen wurden, per
 * Stichwort nach „Schule“. Bereits bekannte Aufgaben (auch von Hand verschobene)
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
        return t && !known[hash_(t)] && classify_(t, words) === SCHOOL;
      })
      .map(function (x) { return x.el; })
      .forEach(function (el) {
        addTo_(body, SCHOOL, el.getText().trim(), el);
        removeItem_(body, el);
      });
  }

  // Aktuellen Stand merken
  const now = {};
  listSection_(body, OPEN).concat(listSection_(body, SCHOOL))
    .forEach(function (t) { now[hash_(t)] = true; });
  props.setProperty(KNOWN_KEY, Object.keys(now).join(','));
}

/** „schule“, wenn ein Wort der Aufgabe mit einem Stichwort beginnt (und keine Ausnahme ist). */
function classify_(text, words) {
  const include = words.filter(function (w) { return w.charAt(0) !== '-'; });
  const exclude = words.filter(function (w) { return w.charAt(0) === '-'; })
    .map(function (w) { return w.substring(1); })
    .filter(function (w) { return w.length > 0; });
  const tokens = String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter(function (t) { return t.length > 0; });
  const hit = tokens.some(function (t) {
    const excluded = exclude.some(function (x) { return t.indexOf(x) === 0; });
    return !excluded && include.some(function (w) { return t.indexOf(w) === 0; });
  });
  return hit ? SCHOOL : OPEN;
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
  const tpl = template ||
    (itemsUnder_(body, OPEN)[0] || itemsUnder_(body, SCHOOL)[0] ||
     itemsUnder_(body, DONE)[0] || itemsUnder_(body, SCHOOL_DONE)[0] || {}).el || null;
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

/**
 * Legt eine fehlende Überschrift an: „Schule“ direkt hinter dem Abschnitt „Offen“,
 * alle anderen am Ende. Gibt den Index der neuen Überschrift zurück.
 */
function createHeading_(body, name) {
  const ref = headingIndex_(body, OPEN);
  const level = ref >= 0 ? body.getChild(ref).asParagraph().getHeading()
                         : DocumentApp.ParagraphHeading.HEADING2;
  let pos = body.getNumChildren();
  if (name === SCHOOL && ref >= 0) {
    const open = itemsUnder_(body, OPEN);
    pos = open.length ? open[open.length - 1].index + 1 : ref + 1;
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
 * Löscht Einträge unter „Erledigt“ und „Schule erledigt“, die älter als ERLEDIGT_TAGE (Standard 30) sind.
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

  const doneItems = itemsUnder_(body, DONE).concat(itemsUnder_(body, SCHOOL_DONE));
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
 * streicht alle Einträge unter „Erledigt“/„Schule erledigt“ durch und entfernt
 * das Durchstreichen bei allen Einträgen unter „Offen“/„Schule“.
 */
function erledigteDurchstreichen() {
  const body = DocumentApp.openById(config_('DOC_ID', DOC_ID)).getBody();
  [DONE, SCHOOL_DONE].forEach(function (name) {
    itemsUnder_(body, name).forEach(function (x) {
      if (x.el.getText().length) x.el.editAsText().setStrikethrough(true);
    });
  });
  [OPEN, SCHOOL].forEach(function (name) {
    itemsUnder_(body, name).forEach(function (x) {
      if (x.el.getText().length) x.el.editAsText().setStrikethrough(false);
    });
  });
}

/**
 * Einmalig von Hand ausführen (im Editor oben auswählen → „Ausführen“):
 * verschiebt offene Aufgaben mit Schul-Stichwort von „Offen“ nach „Schule“.
 * Legt die Überschrift „Schule“ an, falls sie fehlt.
 */
function schuleEinsortieren() {
  const body = DocumentApp.openById(config_('DOC_ID', DOC_ID)).getBody();
  const words = schoolWords_();
  itemsUnder_(body, OPEN)
    .filter(function (x) { return x.el.getText().trim() && classify_(x.el.getText(), words) === SCHOOL; })
    .map(function (x) { return x.el; })
    .forEach(function (el) {
      addTo_(body, SCHOOL, el.getText().trim(), el);
      removeItem_(body, el);
    });
}
