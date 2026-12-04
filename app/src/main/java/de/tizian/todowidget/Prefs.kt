package de.tizian.todowidget

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

object Prefs {
    private const val FILE = "todo_widget"
    private const val URL = "script_url"
    private const val KEY = "secret_key"
    private const val TASKS = "tasks"
    private const val UPDATED = "updated_at"
    private const val ERROR = "last_error"
    private const val DONE = "recently_done"
    private const val DONE_MAX = 10
    private const val PENDING = "pending_ops"
    private const val EDIT_MODE = "edit_mode"
    private const val CRASH = "last_crash"
    private const val SCHOOL_WORDS = "school_words"
    private const val WORK_WORDS = "work_words"

    /**
     * Eine Aktion für das Script.
     * @param n       welches Vorkommen bei gleichlautenden Aufgaben (0 = erstes)
     * @param newText neuer Text (nur bei „edit“)
     * @param id      eindeutige Kennung, damit das Script Wiederholungen erkennt
     * @param section Abschnitt der Aufgabe: „offen“, „schule“ oder „arbeit“
     */
    data class Op(
        val action: String,
        val text: String,
        val n: Int = 0,
        val newText: String = "",
        val id: String = java.util.UUID.randomUUID().toString(),
        val section: String = TaskLogic.OPEN
    )

    /** Zuletzt abgehakte Aufgabe mit ihrem Abschnitt (für „Rückgängig“). */
    data class Done(val text: String, val section: String)

    private fun p(ctx: Context): SharedPreferences =
        ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    private fun strings(arr: JSONArray?): List<String> =
        if (arr == null) emptyList() else (0 until arr.length()).map { arr.getString(it) }

    fun url(ctx: Context): String = p(ctx).getString(URL, "") ?: ""
    fun key(ctx: Context): String = p(ctx).getString(KEY, "") ?: ""
    fun isConfigured(ctx: Context) = url(ctx).isNotBlank() && key(ctx).isNotBlank()

    fun saveConfig(ctx: Context, url: String, key: String) {
        p(ctx).edit().putString(URL, url.trim()).putString(KEY, key.trim()).apply()
    }

    fun tasks(ctx: Context): TaskLists {
        val raw = p(ctx).getString(TASKS, null) ?: return TaskLists()
        return try {
            val o = JSONObject(raw)
            TaskLists(strings(o.optJSONArray("o")), strings(o.optJSONArray("s")), strings(o.optJSONArray("w")))
        } catch (e: Exception) {
            // Altes Format (vor „Schule“): nur eine Liste
            try { TaskLists(strings(JSONArray(raw))) } catch (e2: Exception) { TaskLists() }
        }
    }

    private fun encode(t: TaskLists): String =
        JSONObject().put("o", JSONArray(t.open)).put("s", JSONArray(t.school))
            .put("w", JSONArray(t.work)).toString()

    /** Speichert eine frisch vom Server geladene Liste. */
    fun saveTasks(ctx: Context, tasks: TaskLists) {
        p(ctx).edit()
            .putString(TASKS, encode(tasks))
            .putLong(UPDATED, System.currentTimeMillis())
            .remove(ERROR)
            .commit()
    }

    /** Lokale Änderung (z. B. sofort abgehakt), ohne Zeitstempel zu ändern. */
    fun setTasksLocal(ctx: Context, tasks: TaskLists) {
        p(ctx).edit().putString(TASKS, encode(tasks)).commit()
    }

    /** Stichwörter für „Schule“ und „Arbeit“ (vom Script übernommen, sonst Standardlisten). */
    fun keywords(ctx: Context): Keywords = Keywords(
        words(ctx, SCHOOL_WORDS, TaskLogic.DEFAULT_SCHOOL_WORDS),
        words(ctx, WORK_WORDS, TaskLogic.DEFAULT_WORK_WORDS)
    )

    private fun words(ctx: Context, name: String, default: List<String>): List<String> {
        val raw = p(ctx).getString(name, null) ?: return default
        return try {
            strings(JSONArray(raw)).ifEmpty { default }
        } catch (e: Exception) {
            default
        }
    }

    fun saveKeywords(ctx: Context, school: List<String>, work: List<String>) {
        val e = p(ctx).edit()
        if (school.isNotEmpty()) e.putString(SCHOOL_WORDS, JSONArray(school).toString())
        if (work.isNotEmpty()) e.putString(WORK_WORDS, JSONArray(work).toString())
        e.commit()
    }

    /** Zuletzt abgehakte Aufgaben (neueste am Ende) für „Rückgängig“. */
    fun recentlyDone(ctx: Context): List<Done> {
        val raw = p(ctx).getString(DONE, "[]") ?: "[]"
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map {
                val o = arr.optJSONObject(it)
                if (o != null) Done(o.getString("t"), TaskLogic.validSection(o.optString("s")))
                else Done(arr.getString(it), TaskLogic.OPEN)   // altes Format
            }
        } catch (e: Exception) {
            emptyList()
        }
    }

    private fun saveDone(ctx: Context, list: List<Done>) {
        val arr = JSONArray()
        list.forEach { arr.put(JSONObject().put("t", it.text).put("s", it.section)) }
        p(ctx).edit().putString(DONE, arr.toString()).commit()
    }

    fun pushDone(ctx: Context, done: Done) = saveDone(ctx, (recentlyDone(ctx) + done).takeLast(DONE_MAX))

    /** Nimmt die zuletzt abgehakte Aufgabe vom Stapel (null, wenn leer). */
    fun popDone(ctx: Context): Done? {
        val list = recentlyDone(ctx)
        if (list.isEmpty()) return null
        saveDone(ctx, list.dropLast(1))
        return list.last()
    }

    /** Noch nicht ans Script geschickte Aktionen, älteste zuerst. */
    @Synchronized
    fun pending(ctx: Context): List<Op> {
        val raw = p(ctx).getString(PENDING, "[]") ?: "[]"
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map {
                val o = arr.getJSONObject(it)
                Op(
                    o.getString("a"), o.getString("t"), o.optInt("n", 0), o.optString("x", ""),
                    o.optString("i", ""), TaskLogic.validSection(o.optString("s"))
                )
            }
        } catch (e: Exception) {
            emptyList()
        }
    }

    private fun savePending(ctx: Context, ops: List<Op>) {
        val arr = JSONArray()
        ops.forEach {
            arr.put(
                JSONObject().put("a", it.action).put("t", it.text).put("n", it.n)
                    .put("x", it.newText).put("i", it.id).put("s", it.section)
            )
        }
        p(ctx).edit().putString(PENDING, arr.toString()).commit()
    }

    @Synchronized
    fun addPending(ctx: Context, op: Op) = savePending(ctx, pending(ctx) + op)

    /** Entfernt die erste Aktion, sofern sie noch [op] ist. */
    @Synchronized
    fun removeFirstPending(ctx: Context, op: Op) {
        val ops = pending(ctx)
        if (ops.firstOrNull() == op) savePending(ctx, ops.drop(1))
    }

    /** Bearbeiten-Modus im Widget: Antippen öffnet den Editor statt abzuhaken. */
    fun editMode(ctx: Context): Boolean = p(ctx).getBoolean(EDIT_MODE, false)
    fun setEditMode(ctx: Context, on: Boolean) {
        p(ctx).edit().putBoolean(EDIT_MODE, on).commit()
    }

    fun crash(ctx: Context): String? = p(ctx).getString(CRASH, null)
    fun setCrash(ctx: Context, trace: String) {
        p(ctx).edit().putString(CRASH, trace).commit()
    }
    fun clearCrash(ctx: Context) {
        p(ctx).edit().remove(CRASH).commit()
    }

    fun updatedAt(ctx: Context): Long = p(ctx).getLong(UPDATED, 0L)
    fun error(ctx: Context): String? = p(ctx).getString(ERROR, null)
    fun setError(ctx: Context, msg: String) {
        p(ctx).edit().putString(ERROR, msg).commit()
    }
}
