package de.tizian.todowidget

import java.util.Locale

/** Offene Aufgaben, getrennt nach Abschnitt „Offen“ und „Schule“. */
data class TaskLists(val open: List<String> = emptyList(), val school: List<String> = emptyList()) {
    fun section(s: String): List<String> = if (s == TaskLogic.SCHOOL) school else open
    fun with(s: String, list: List<String>): TaskLists =
        if (s == TaskLogic.SCHOOL) copy(school = list) else copy(open = list)
    val all: List<String> get() = open + school
    val size: Int get() = open.size + school.size
}

/**
 * Reine Listenlogik ohne Android-Abhängigkeiten (dadurch per Unit-Test prüfbar).
 * Muss sich genauso verhalten wie das Apps Script.
 */
object TaskLogic {
    const val OPEN = "offen"
    const val SCHOOL = "schule"

    /**
     * Standard-Stichwörter für Schulaufgaben (wie DEFAULT_SCHOOL_WORDS in Code.gs).
     * Ein Stichwort trifft jedes Wort, das damit beginnt („mathe“ → „Mathehausaufgaben“).
     * Ein „-“ davor ist eine Ausnahme („-deutschland“ verhindert „Deutschlandticket“).
     */
    val DEFAULT_SCHOOL_WORDS = listOf(
        "schule", "schulaufgabe", "schulbuch", "schulheft", "schulsachen", "schulranzen",
        "hausaufgabe", "hausi", "mathe", "deutsch", "-deutschland", "englisch", "französisch",
        "latein", "spanisch", "physik", "chemie", "biologie", "geschichte", "erdkunde",
        "geografie", "geographie", "politik", "sowi", "religion", "ethik", "informatik",
        "philosophie", "referat", "klausur", "klassenarbeit", "vokabel", "lernzettel",
        "arbeitsblatt", "lehrer", "stundenplan", "elternsprechtag", "elternabend",
        "zeugnis", "facharbeit", "abitur", "nachhilfe"
    )

    fun validSection(s: String?): String = if (s == SCHOOL) SCHOOL else OPEN

    /** Gehört die Aufgabe zu „Schule“? */
    fun classify(text: String, words: List<String> = DEFAULT_SCHOOL_WORDS): String {
        val clean = words.map { it.trim().lowercase(Locale.GERMAN) }.filter { it.isNotEmpty() }
        val include = clean.filter { !it.startsWith("-") }
        val exclude = clean.filter { it.startsWith("-") }.map { it.substring(1) }.filter { it.isNotEmpty() }
        val tokens = text.lowercase(Locale.GERMAN).split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }
        val hit = tokens.any { w -> exclude.none { w.startsWith(it) } && include.any { w.startsWith(it) } }
        return if (hit) SCHOOL else OPEN
    }

    /** Wendet eine Aktion lokal an. */
    fun apply(lists: TaskLists, op: Prefs.Op, words: List<String> = DEFAULT_SCHOOL_WORDS): TaskLists {
        val s = validSection(op.section)
        val list = lists.section(s)
        return when (op.action) {
            "add", "uncomplete" -> lists.with(s, list + op.text)
            "complete" -> {
                val i = nthIndex(list, op.text, op.n)
                if (i < 0) lists else lists.with(s, list.filterIndexed { idx, _ -> idx != i })
            }
            "edit" -> {
                val i = nthIndex(list, op.text, op.n)
                if (i < 0) return lists
                val target = classify(op.newText, words)
                if (target == s) {
                    lists.with(s, list.mapIndexed { idx, t -> if (idx == i) op.newText else t })
                } else {
                    // Passt jetzt in den anderen Abschnitt: dorthin verschieben
                    val removed = lists.with(s, list.filterIndexed { idx, _ -> idx != i })
                    removed.with(target, removed.section(target) + op.newText)
                }
            }
            else -> lists
        }
    }

    /** Position des n-ten Vorkommens von [text] (sonst des ersten, sonst -1). */
    fun nthIndex(list: List<String>, text: String, n: Int): Int {
        val hits = list.indices.filter { list[it] == text }
        return hits.getOrNull(n) ?: hits.firstOrNull() ?: -1
    }

    /** Welches Vorkommen ist die Aufgabe an [position] (0 = erstes gleichlautendes)? */
    fun occurrence(list: List<String>, position: Int): Int =
        list.take(position).count { it == list[position] }

    /** Leerzeichen/Zeilenumbrüche zusammenfassen, Ränder abschneiden. */
    fun normalize(text: String): String = text.trim().replace(Regex("\\s+"), " ")

    /**
     * Gibt es [text] schon (Groß-/Kleinschreibung egal)?
     * Beim Bearbeiten zählt der bearbeitete Eintrag [original] selbst nicht mit.
     */
    fun isDuplicate(tasks: List<String>, text: String, original: String? = null): Boolean {
        val others = tasks.toMutableList()
        if (original != null) others.remove(original)
        return others.any { it.equals(text, ignoreCase = true) }
    }

    /** Eine Zeile im Widget: Zwischenüberschrift oder Aufgabe. */
    sealed class Row {
        object SchoolHeader : Row()
        data class Task(val text: String, val section: String, val n: Int) : Row()
    }

    /** Zeilen fürs Widget: erst „Offen“, dann Überschrift „Schule“ mit den Schulaufgaben. */
    fun rows(lists: TaskLists): List<Row> {
        val rows = mutableListOf<Row>()
        lists.open.forEachIndexed { i, t -> rows += Row.Task(t, OPEN, occurrence(lists.open, i)) }
        if (lists.school.isNotEmpty()) {
            rows += Row.SchoolHeader
            lists.school.forEachIndexed { i, t -> rows += Row.Task(t, SCHOOL, occurrence(lists.school, i)) }
        }
        return rows
    }
}
