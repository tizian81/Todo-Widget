# To-Do Widget – Einrichtung

Android-Widget für deine Google-Docs-To-Do-Liste: anzeigen, abhaken (verschiebt nach „Erledigt“), hinzufügen.

## 1. Apps Script einrichten (Backend)

1. https://script.google.com → **Neues Projekt**, Namen z. B. „To-Do Widget“ vergeben.
2. Inhalt von `apps-script/Code.gs` komplett in `Code.gs` einfügen.
3. Speichern. Im Code selbst nichts ändern.
   Dann links **Projekteinstellungen** (Zahnrad) → ganz unten **Skripteigenschaften** → **Skripteigenschaft hinzufügen**:
   - `SECRET` = eigener langer Zufallsschlüssel (mind. 30 Zeichen, nur Buchstaben und Zahlen, z. B. aus einem Passwortmanager)
   - `DOC_ID` = ID deines To-Do-Docs (aus `docs.google.com/document/d/<ID>/edit`)
   - optional `ERLEDIGT_TAGE` = nach wie vielen Tagen Erledigtes gelöscht wird (Standard 30, `0` = nie)
   - optional `SCHULE_WOERTER` = eigene Stichwörter für „Schule“, durch Komma getrennt (ersetzt die Standardliste, siehe unten)
   - optional `ARBEIT_WOERTER` = eigene Stichwörter für „Arbeit“ (Standard: `arbeit, -arbeitsblatt`)

   → **Skripteigenschaften speichern**.
4. **Bereitstellen → Neue Bereitstellung** → Zahnrad → **Web-App**
   - Ausführen als: **Ich**
   - Zugriff: **Jeder**
5. **Bereitstellen** → Zugriff autorisieren → dein Google-Konto wählen.
   Bei „Google hat diese App nicht überprüft“: **Erweitert → Zu To-Do Widget (unsicher) wechseln** → Zulassen. (Das ist dein eigenes Script.)
6. **Web-App-URL** kopieren (endet auf `/exec`).

Test im Browser: `<URL>?action=list&key=<DEIN_SCHLÜSSEL>` → sollte `{"ok":true,"open":[…]}` zeigen.

**Script später ändern:** Code komplett ersetzen und speichern (Schlüssel und Doc-ID stehen in den Skripteigenschaften und bleiben erhalten) → Bereitstellen → Bereitstellungen verwalten → Stift → Version „Neue Version“ → Bereitstellen. So bleibt die URL gleich.
Ist das Script älter als die App, zeigt das Widget „⚠ Apps Script aktualisieren“; Änderungen bleiben bis dahin in der Warteschlange.

## 2. APK über GitHub bauen

1. Auf https://github.com einloggen → **New repository** → Name `TodoWidget`, **Private** → Create.
2. **uploading an existing file** → den **Inhalt** des entpackten Ordners hineinziehen (nicht den Ordner selbst) → Commit.
3. Prüfen, ob `.github/workflows/build.yml` mit hochgeladen wurde (versteckter Ordner, fehlt beim Hochladen oft). Falls nicht: **Add file → Create new file**, als Namen `.github/workflows/build.yml` eintippen, Inhalt der Datei einfügen → Commit.
4. Tab **Actions** → Build läuft automatisch (ca. 3–5 Min.). Grüner Haken = fertig.
5. Rechts **Releases** → neuester Build → `TodoWidget.apk`.

## 3. Auf dem Handy installieren

1. Auf dem Handy bei GitHub einloggen, `TodoWidget.apk` aus dem Release herunterladen und öffnen.
2. Beim ersten Mal „Unbekannte Apps installieren“ für den Browser bzw. „Eigene Dateien“ erlauben.
3. App **To-Do Widget** öffnen → Script-URL und Schlüssel eintragen → **Speichern & testen**.
4. Homescreen lange drücken → **Widgets** → **To-Do Widget** → platzieren, Größe anpassen.

## Bedienung

- Aufgabe antippen → abgehakt (wandert im Doc nach „Erledigt“, „Schule erledigt“ bzw. „Arbeit erledigt“)
- Schulaufgaben stehen im Widget unter der Zwischenüberschrift **Schule** (im Doc: Abschnitt „Schule“). Erkannt wird per Stichwort, siehe unten. Genauso stehen Arbeitsaufgaben unter **Arbeit**.
- **+** → neue Aufgabe
- **Teilen** aus einer anderen App → „Zur To-Do-Liste“ → Text prüfen → Hinzufügen
- Ohne Netz: Abhaken/Hinzufügen funktioniert trotzdem, oben steht „N ausstehend“; wird automatisch nachgeholt, sobald wieder Netz da ist
- **✎** → Bearbeiten-Modus: Aufgabe antippen → Text ändern → Speichern (danach wieder normaler Modus)
- Doppelte Aufgaben: Beim Hinzufügen kommt ein Hinweis, nochmal tippen trägt sie trotzdem ein. Abhaken/Bearbeiten trifft genau den angetippten Eintrag.
- **↶** → letzte abgehakte Aufgabe zurück nach „Offen“ (erscheint nach dem Abhaken, merkt sich die letzten 10)
- **↻** → aktualisieren (sonst automatisch etwa alle 15 Min., wenn Netz da ist)
- „To-Do“-Titel antippen → Einstellungen
- Oben rechts steht die Uhrzeit der letzten Aktualisierung oder ein ⚠ mit Fehler.

## Schule

Neue Aufgaben landen automatisch unter „Schule“, wenn ein Wort mit einem Stichwort beginnt, z. B. *Mathe*, *Deutsch*, *Englisch*, *Hausaufgabe*, *hausi*, *Vokabel*, *Klausur*, *Klassenarbeit*, *Referat*, *Lernzettel* oder Fächer wie *Erdkunde*, *Wirtschaft*, *Sport*, *Physik*, *Chemie*, *Biologie*, *Geschichte*, außerdem alles mit *Schul…* (Schule, Schulfest, …) und *Prüfung*. Zusammengesetzte Wörter zählen mit („Mathehausaufgaben“). Ausnahme: *Deutschland…*.

- Beim Bearbeiten wird neu einsortiert: Kommt ein Stichwort dazu oder fällt weg, wandert die Aufgabe in den anderen Abschnitt.
- Eigene Liste: Skripteigenschaft `SCHULE_WOERTER`, z. B. `mathe, deutsch, bio, -bioladen, hausaufgabe` – ein `-` davor ist eine Ausnahme. Die App übernimmt die Liste automatisch beim nächsten Aktualisieren.

## Arbeit

Aufgaben mit einem Wort, das mit *arbeit* beginnt („Arbeit: Bericht“, „Arbeitszeiten eintragen“), landen unter „Arbeit“ (im Doc hinter „Schule“, erledigt unter „Arbeit erledigt“). *Klassenarbeit* und *Arbeitsblatt* bleiben bei Schule. Passt beides, hat „Arbeit“ Vorrang. Eigene Liste: Skripteigenschaft `ARBEIT_WOERTER`, z. B. `arbeit, kunde, büro`.

- Bestehende Aufgaben einmalig einsortieren (Schule und Arbeit): im Script-Editor die Funktion `schuleEinsortieren` auswählen → **Ausführen**.
- Direkt im Doc unter „Offen“ eingetragene Aufgaben mit Stichwort verschiebt das Script beim nächsten Abruf (↻ bzw. automatisch) ebenfalls nach „Schule“.
- Im Doc kannst du Aufgaben jederzeit auch von Hand zwischen „Offen“ und „Schule“ verschieben; das wird respektiert (bekannte Aufgaben werden nicht erneut einsortiert).

## Hinweise

- Erledigte Aufgaben werden im Doc durchgestrichen. Bestehende Einträge einmalig per Funktion `erledigteDurchstreichen` im Script-Editor durchstreichen.
- Das Doc nutzt die Überschriften „Offen“, „Schule“, „Arbeit“, „Erledigt“, „Schule erledigt“ und „Arbeit erledigt“ (fehlende werden automatisch angelegt), Aufgaben sind Aufzählungspunkte darunter.
- Wer URL **und** Schlüssel kennt, kann die Liste lesen und ändern. Schlüssel also nicht weitergeben. Neuer Schlüssel: Skripteigenschaft `SECRET` ändern, in der App neu eintragen. Die App sendet den Schlüssel per POST, nicht in der URL.
- Erledigte Einträge werden nach `ERLEDIGT_TAGE` (Standard 30) automatisch gelöscht (höchstens einmal täglich geprüft). Wiederherstellen über Datei → Versionsverlauf im Doc.
- Signaturschlüssel liegt in `app/signing.keystore`, damit Updates sich über die alte Version installieren lassen. Repo deshalb privat lassen.
- Updates: geänderte Dateien im Repo hochladen → neue APK unter Releases → einfach drüber installieren.
