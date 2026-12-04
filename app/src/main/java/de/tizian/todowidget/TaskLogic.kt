package de.tizian.todowidget

import java.util.Locale

/** Offene Aufgaben, getrennt nach Abschnitt „Offen“, „Schule“ und „Arbeit“. */
data class TaskLists(
    val open: List<String> = emptyList(),
    val school: List<String> = emptyList(),
    val work: List<String> = emptyList()
) {
    fun section(s: String): List<String> = when (s) {
        TaskLogic.SCHOOL -> school
        TaskLogic.WORK -> work
        else -> open
    }
    fun with(s: String, list: List<String>): TaskLists = when (s) {
        TaskLogic.SCHOOL -> copy(school = list)
        TaskLogic.WORK -> copy(work = list)
        else -> copy(open = list)
    }
    val all: List<String> get() = open + school + work
    val size: Int get() = open.size + school.size + work.size
}

/** Stichwörter für „Schule“ und „Arbeit“ (vom Script übernommen, sonst Standard). */
data class Keywords(
    val school: List<String> = TaskLogic.DEFAULT_SCHOOL_WORDS,
    val work: List<String> = TaskLogic.DEFAULT_WORK_WORDS
)

/**
 * Reine Listenlogik ohne Android-Abhängigkeiten (dadurch per Unit-Test prüfbar).
 * Muss sich genauso verhalten wie das Apps Script.
 */
object TaskLogic {
    const val OPEN = "offen"
    const val SCHOOL = "schule"
    const val WORK = "arbeit"

    /**
     * Standard-Stichwörter für Schulaufgaben (wie DEFAULT_SCHOOL_WORDS in Code.gs).
     * Ein Stichwort trifft jedes Wort, das damit beginnt („mathe“ → „Mathehausaufgaben“).
     * Ein „-“ davor ist eine Ausnahme („-deutschland“ verhindert „Deutschlandticket“).
     */
    val DEFAULT_SCHOOL_WORDS = listOf(
        "schul", "-schulter", "-schuld", "sport", "wirtschaft", "prüfung",
        "hausaufgabe", "hausi", "mathe", "deutsch", "-deutschland", "englisch", "französisch",
        "latein", "spanisch", "physik", "chemie", "biologie", "geschichte", "erdkunde",
        "geografie", "geographie", "politik", "sowi", "religion", "ethik", "informatik",
        "philosophie", "referat", "klausur", "klassenarbeit", "vokabel", "lernzettel",
        "arbeitsblatt", "lehrer", "stundenplan", "elternsprechtag", "elternabend",
        "zeugnis", "facharbeit", "abitur", "nachhilfe"
    )

    /** Standard-Stichwörter für „Arbeit“ (wie DEFAULT_WORK_WORDS in Code.gs). */
    val DEFAULT_WORK_WORDS = listOf("arbeit", "-arbeitsblatt")

    fun validSection(s: String?): String = when (s) {
        SCHOOL -> SCHOOL
        WORK -> WORK
        else -> OPEN
    }

    /** Abschnitt per Stichwort: „Arbeit“ hat Vorrang vor „Schule“, sonst „Offen“. */
    fun classify(text: String, words: Keywords = Keywords()): String = when {
        matches(text, words.work) -> WORK
        matches(text, words.school) -> SCHOOL
        else -> OPEN
    }

    /** Beginnt ein Wort der Aufgabe mit einem Stichwort (und ist keine Ausnahme)? */
    fun matches(text: String, words: List<String>): Boolean {
        val clean = words.map { it.trim().lowercase(Locale.GERMAN) }.filter { it.isNotEmpty() }
        val include = clean.filter { !it.startsWith("-") }
        val exclude = clean.filter { it.startsWith("-") }.map { it.substring(1) }.filter { it.isNotEmpty() }
        val tokens = text.lowercase(Locale.GERMAN).split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }
        return tokens.any { w -> exclude.none { w.startsWith(it) } && include.any { w.startsWith(it) } }
    }

    /** Wendet eine Aktion lokal an. */
    fun apply(lists: TaskLists, op: Prefs.Op, words: Keywords = Keywords()): TaskLists {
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
        data class Header(val section: String) : Row()
        data class Task(val text: String, val section: String, val n: Int) : Row()
    }

    /** Zeilen fürs Widget: erst „Offen“, dann je Überschrift „Schule“ und „Arbeit“ mit ihren Aufgaben. */
    fun rows(lists: TaskLists): List<Row> {
        val rows = mutableListOf<Row>()
        for (s in listOf(OPEN, SCHOOL, WORK)) {
            val list = lists.section(s)
            if (s != OPEN && list.isNotEmpty()) rows += Row.Header(s)
            list.forEachIndexed { i, t -> rows += Row.Task(t, s, occurrence(list, i)) }
        }
        return rows
    }
}
