package de.tizian.todowidget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TaskLogicTest {

    private val S = TaskLogic.SCHOOL
    private val O = TaskLogic.OPEN
    private val W = TaskLogic.WORK

    private fun op(action: String, text: String, n: Int = 0, newText: String = "", section: String = O) =
        Prefs.Op(action, text, n, newText, section = section)

    private fun open(vararg t: String) = TaskLists(open = t.toList())
    private fun apply(l: TaskLists, o: Prefs.Op) = TaskLogic.apply(l, o)

    // ---------- Grundfunktionen ----------

    @Test fun addAppendsAtEnd() {
        assertEquals(open("A", "B"), apply(open("A"), op("add", "B")))
    }

    @Test fun addAllowsDuplicates() {
        assertEquals(open("A", "A"), apply(open("A"), op("add", "A")))
    }

    @Test fun addToSchool() {
        assertEquals(TaskLists(listOf("A"), listOf("Mathe")), apply(open("A"), op("add", "Mathe", section = S)))
    }

    @Test fun completeRemovesOnlyTappedOccurrence() {
        val l = open("Milch", "Brot", "Milch")
        assertEquals(open("Milch", "Brot"), apply(l, op("complete", "Milch", 1)))
        assertEquals(open("Brot", "Milch"), apply(l, op("complete", "Milch", 0)))
    }

    @Test fun completeWithTooHighIndexFallsBackToFirst() {
        assertEquals(open("B"), apply(open("A", "B"), op("complete", "A", 5)))
    }

    @Test fun completeUnknownTaskChangesNothing() {
        assertEquals(open("A"), apply(open("A"), op("complete", "X")))
    }

    @Test fun completeOnlyInGivenSection() {
        val l = TaskLists(listOf("Lernen"), listOf("Lernen"))
        assertEquals(TaskLists(listOf("Lernen"), emptyList()), apply(l, op("complete", "Lernen", section = S)))
    }

    @Test fun uncompleteAddsEvenIfSameTextIsStillOpen() {
        assertEquals(open("Milch", "Milch"), apply(open("Milch"), op("uncomplete", "Milch")))
    }

    @Test fun uncompleteReturnsToSchool() {
        assertEquals(TaskLists(emptyList(), listOf("Vokabeln")), apply(TaskLists(), op("uncomplete", "Vokabeln", section = S)))
    }

    @Test fun completeThenUndoRestoresTask() {
        val start = open("A", "B")
        val undone = apply(apply(start, op("complete", "A")), op("uncomplete", "A"))
        assertEquals(setOf("A", "B"), undone.open.toSet())
        assertEquals(2, undone.size)
    }

    @Test fun editReplacesTappedOccurrence() {
        assertEquals(
            open("Milch", "Brot", "Hafermilch"),
            apply(open("Milch", "Brot", "Milch"), op("edit", "Milch", 1, "Hafermilch"))
        )
    }

    @Test fun editMovesToSchoolWhenKeywordAdded() {
        assertEquals(
            TaskLists(listOf("Brot"), listOf("Mathe lernen")),
            apply(open("Lernen", "Brot"), op("edit", "Lernen", 0, "Mathe lernen"))
        )
    }

    @Test fun editMovesBackWhenKeywordRemoved() {
        assertEquals(
            TaskLists(listOf("Einkaufen"), emptyList()),
            apply(TaskLists(emptyList(), listOf("Mathe")), op("edit", "Mathe", 0, "Einkaufen", section = S))
        )
    }

    @Test fun unknownActionChangesNothing() {
        assertEquals(open("A"), apply(open("A"), op("foo", "A")))
    }

    // ---------- Schule erkennen ----------

    @Test fun classifySchoolWords() {
        listOf("Mathe Hausaufgaben", "Deutsch lernen", "Vokabeln Englisch", "Klausur Bio vorbereiten",
            "Mathehausaufgaben S. 42", "Referat Geschichte", "hausi machen", "Lernzettel Physik",
            "Französisch-Test", "Sport: Workout filmen", "Wirtschaft: Karikatur analysieren",
            "Schulfest vorbereiten", "Erdkunde: Gliederung schicken").forEach {
            assertEquals(it, S, TaskLogic.classify(it))
        }
    }

    @Test fun classifyOtherTasks() {
        listOf("Milch kaufen", "Deutschlandticket kaufen", "Zimmer aufräumen", "Oma anrufen",
            "Fahrrad reparieren", "Schulter dehnen", "Schulden bezahlen").forEach {
            assertEquals(it, O, TaskLogic.classify(it))
        }
    }

    @Test fun classifyIgnoresCaseAndUmlauts() {
        assertEquals(S, TaskLogic.classify("FRANZÖSISCH vokabeln"))
    }

    @Test fun classifyWithCustomWords() {
        val kw = { s: List<String> -> Keywords(school = s, work = emptyList()) }
        assertEquals(S, TaskLogic.classify("Bio lernen", kw(listOf("bio"))))
        assertEquals(O, TaskLogic.classify("Bioladen", kw(listOf("bio", "-bioladen"))))
        assertEquals(O, TaskLogic.classify("Mathe", kw(listOf("bio"))))
    }

    @Test fun validSectionDefaultsToOpen() {
        assertEquals(O, TaskLogic.validSection(null))
        assertEquals(O, TaskLogic.validSection("quatsch"))
        assertEquals(S, TaskLogic.validSection("schule"))
        assertEquals(W, TaskLogic.validSection("arbeit"))
    }

    // ---------- Arbeit ----------

    @Test fun classifyWork() {
        listOf("Arbeit: Bericht", "Arbeitszeiten eintragen", "Mathe für Arbeit").forEach {
            assertEquals(it, W, TaskLogic.classify(it))
        }
        listOf("Klassenarbeit Mathe", "Arbeitsblatt Deutsch").forEach {
            assertEquals(it, S, TaskLogic.classify(it))
        }
    }

    @Test fun addCompleteAndEditWork() {
        val l = apply(open("A"), op("add", "Bericht", section = W))
        assertEquals(TaskLists(listOf("A"), emptyList(), listOf("Bericht")), l)
        assertEquals(open("A"), apply(l, op("complete", "Bericht", section = W)))
        assertEquals(
            TaskLists(emptyList(), emptyList(), listOf("Arbeit: Bericht")),
            apply(open("Bericht"), op("edit", "Bericht", 0, "Arbeit: Bericht"))
        )
    }

    @Test fun rowsPutWorkUnderOwnHeaderAfterSchool() {
        assertEquals(
            listOf(
                TaskLogic.Row.Task("A", O, 0),
                TaskLogic.Row.Header(S),
                TaskLogic.Row.Task("Mathe", S, 0),
                TaskLogic.Row.Header(W),
                TaskLogic.Row.Task("Bericht", W, 0)
            ),
            TaskLogic.rows(TaskLists(listOf("A"), listOf("Mathe"), listOf("Bericht")))
        )
    }

    // ---------- Widget-Zeilen ----------

    @Test fun rowsWithoutSchoolHaveNoHeader() {
        assertEquals(
            listOf(TaskLogic.Row.Task("A", O, 0)),
            TaskLogic.rows(open("A"))
        )
    }

    @Test fun rowsPutSchoolUnderHeader() {
        val rows = TaskLogic.rows(TaskLists(listOf("A", "A"), listOf("Mathe")))
        assertEquals(
            listOf(
                TaskLogic.Row.Task("A", O, 0),
                TaskLogic.Row.Task("A", O, 1),
                TaskLogic.Row.Header(S),
                TaskLogic.Row.Task("Mathe", S, 0)
            ),
            rows
        )
    }

    @Test fun rowsEmptyWhenNothingOpen() {
        assertTrue(TaskLogic.rows(TaskLists()).isEmpty())
    }

    // ---------- Hilfsfunktionen ----------

    @Test fun occurrenceAndNthIndexAreInverse() {
        val list = listOf("A", "B", "A", "C", "A")
        list.indices.forEach { pos ->
            assertEquals(pos, TaskLogic.nthIndex(list, list[pos], TaskLogic.occurrence(list, pos)))
        }
    }

    @Test fun normalizeCollapsesWhitespace() {
        assertEquals("Brot kaufen", TaskLogic.normalize("  Brot \n  kaufen\t"))
    }

    @Test fun duplicateIgnoresCase() {
        assertTrue(TaskLogic.isDuplicate(listOf("Milch"), "milch"))
        assertFalse(TaskLogic.isDuplicate(listOf("Milch"), "Brot"))
    }

    @Test fun duplicateIgnoresEditedEntryItself() {
        assertFalse(TaskLogic.isDuplicate(listOf("Milch"), "MILCH", original = "Milch"))
        assertTrue(TaskLogic.isDuplicate(listOf("Milch", "Milch"), "Milch", original = "Milch"))
    }

    @Test fun opsGetUniqueIds() {
        assertNotEquals(op("add", "A").id, op("add", "A").id)
    }
}
