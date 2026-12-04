package de.tizian.todowidget

import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import android.widget.RemoteViewsService

class TodoWidgetService : RemoteViewsService() {
    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory =
        Factory(applicationContext)

    private class Factory(private val ctx: Context) : RemoteViewsFactory {
        private var rows: List<TaskLogic.Row> = emptyList()
        private var editMode = false

        override fun onCreate() {}
        override fun onDataSetChanged() {
            rows = TaskLogic.rows(Prefs.tasks(ctx))
            editMode = Prefs.editMode(ctx)
        }
        override fun onDestroy() {}
        override fun getCount(): Int = rows.size

        override fun getViewAt(position: Int): RemoteViews {
            val row = rows.getOrNull(position)
            if (row !is TaskLogic.Row.Task) {
                // Zwischenüberschrift „Schule“ bzw. „Arbeit“ (nicht antippbar)
                val header = RemoteViews(ctx.packageName, R.layout.widget_header)
                val title = if ((row as? TaskLogic.Row.Header)?.section == TaskLogic.WORK)
                    R.string.work_header else R.string.school_header
                header.setTextViewText(R.id.header_text, ctx.getString(title))
                return header
            }
            val views = RemoteViews(ctx.packageName, R.layout.widget_item)
            views.setTextViewText(R.id.text, row.text)
            views.setImageViewResource(
                R.id.check,
                if (editMode) R.drawable.ic_edit_active else R.drawable.ic_checkbox
            )
            views.setOnClickFillInIntent(
                R.id.item_root,
                Intent()
                    .putExtra(TodoWidgetProvider.EXTRA_TEXT, row.text)
                    .putExtra(TodoWidgetProvider.EXTRA_INDEX, row.n)
                    .putExtra(TodoWidgetProvider.EXTRA_SECTION, row.section)
            )
            return views
        }

        override fun getLoadingView(): RemoteViews? = null
        override fun getViewTypeCount(): Int = 2
        override fun getItemId(position: Int): Long = position.toLong()
        override fun hasStableIds(): Boolean = false
    }
}
