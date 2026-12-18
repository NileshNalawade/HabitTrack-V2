package com.habittracker.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Paint
import android.net.Uri
import android.widget.RemoteViews
import com.habittracker.R
import com.habittracker.data.WidgetDataHelper

/**
 * Android RemoteViews Interactive Habit Tracker Widget
 * Shows ALL habits (recurring + today-only), nested interactive subtasks, Day Type selector,
 * + Today Only popup, and 1-tap toggles.
 */
class HabitWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        for (appWidgetId in appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId)
        }
    }

    companion object {
        fun updateAppWidget(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetId: Int
        ) {
            val views = RemoteViews(context.packageName, R.layout.widget_habit_tracker)
            val todayData = WidgetDataHelper.getTodayHabitSummary(context)

            // 1. Progress & Header
            views.setTextViewText(R.id.widget_progress_text, "${todayData.percentage}%")
            views.setProgressBar(R.id.widget_progress_bar, 100, todayData.percentage, false)

            // 2. Day Type Selector (Normal, Rest Day, Holiday)
            val dayType = WidgetDataHelper.getDayType(context)
            val dayLabel = when (dayType) {
                "Rest Day" -> "🏖️ Rest Day"
                "Holiday"  -> "🎉 Holiday"
                else       -> "☀️ Normal"
            }
            views.setTextViewText(R.id.btn_widget_day_type, dayLabel)

            val cycleIntent = Intent(context, WidgetActionReceiver::class.java).apply {
                action = WidgetActionReceiver.ACTION_CYCLE_DAY_TYPE
            }
            val cyclePendingIntent = PendingIntent.getBroadcast(
                context,
                201,
                cycleIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.btn_widget_day_type, cyclePendingIntent)

            // 3. + Today Only shortcut button (Launches floating QuickTaskActivity in isolated popup task)
            val todayOnlyIntent = Intent(context, QuickTaskActivity::class.java).apply {
                data = Uri.parse("habittrack://widget/quick-task")
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
            }
            val todayOnlyPendingIntent = PendingIntent.getActivity(
                context,
                2026,
                todayOnlyIntent,
                PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.btn_widget_today_only, todayOnlyPendingIntent)

            // 4. Render Tasks + Nested Interactive Subtasks
            views.removeAllViews(R.id.widget_task_container)

            if (todayData.tasks.isEmpty()) {
                val emptyView = RemoteViews(context.packageName, R.layout.widget_empty_state_row)
                views.addView(R.id.widget_task_container, emptyView)
            } else {
                var reqCounter = 3000
                todayData.tasks.forEach { task ->
                    val rowView = RemoteViews(context.packageName, R.layout.widget_task_row_item)
                    val prefix = if (task.isAdhoc) "📌 " else ""
                    val subTag = if (task.subSummary.isNotEmpty()) " (${task.subSummary})" else ""
                    val descTag = if (task.description.isNotEmpty()) " • ${task.description}" else ""
                    val displayName = "$prefix${task.name}$subTag$descTag"
                    rowView.setTextViewText(R.id.widget_item_text, displayName)

                    val checkIcon = if (task.isCompleted) R.drawable.ic_check_circle else R.drawable.ic_circle_outline
                    rowView.setImageViewResource(R.id.widget_item_btn_check, checkIcon)

                    if (task.isCompleted) {
                        rowView.setInt(
                            R.id.widget_item_text,
                            "setPaintFlags",
                            Paint.ANTI_ALIAS_FLAG or Paint.STRIKE_THRU_TEXT_FLAG
                        )
                        rowView.setTextColor(R.id.widget_item_text, Color.parseColor("#7899A0"))
                    } else if (task.isSkipped) {
                        rowView.setInt(R.id.widget_item_text, "setPaintFlags", Paint.ANTI_ALIAS_FLAG)
                        rowView.setTextColor(R.id.widget_item_text, Color.parseColor("#F5C842"))
                    } else {
                        rowView.setInt(R.id.widget_item_text, "setPaintFlags", Paint.ANTI_ALIAS_FLAG)
                        rowView.setTextColor(R.id.widget_item_text, Color.parseColor("#E8F5EE"))
                    }

                    val intent = Intent(context, WidgetActionReceiver::class.java).apply {
                        action = WidgetActionReceiver.ACTION_TOGGLE_HABIT
                        data = Uri.parse("habittrack://widget/toggle/${task.logId}")
                        putExtra(WidgetActionReceiver.EXTRA_LOG_ID, task.logId)
                    }
                    val pendingIntent = PendingIntent.getBroadcast(
                        context,
                        reqCounter++,
                        intent,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                    rowView.setOnClickPendingIntent(R.id.widget_item_btn_check, pendingIntent)
                    rowView.setOnClickPendingIntent(R.id.widget_item_text, pendingIntent)

                    views.addView(R.id.widget_task_container, rowView)

                    // Render nested interactive subtask rows right underneath the main task
                    task.subtasks.forEach { sub ->
                        val subView = RemoteViews(context.packageName, R.layout.widget_subtask_row_item)
                        subView.setTextViewText(R.id.widget_sub_text, sub.name)

                        val subIcon = if (sub.done) R.drawable.ic_check_circle else R.drawable.ic_circle_outline
                        subView.setImageViewResource(R.id.widget_sub_btn_check, subIcon)

                        if (sub.done) {
                            subView.setInt(
                                R.id.widget_sub_text,
                                "setPaintFlags",
                                Paint.ANTI_ALIAS_FLAG or Paint.STRIKE_THRU_TEXT_FLAG
                            )
                            subView.setTextColor(R.id.widget_sub_text, Color.parseColor("#7899A0"))
                        } else {
                            subView.setInt(R.id.widget_sub_text, "setPaintFlags", Paint.ANTI_ALIAS_FLAG)
                            subView.setTextColor(R.id.widget_sub_text, Color.parseColor("#ACE1C8"))
                        }

                        val subIntent = Intent(context, WidgetActionReceiver::class.java).apply {
                            action = WidgetActionReceiver.ACTION_TOGGLE_SUBTASK
                            data = Uri.parse("habittrack://widget/subtask/${task.logId}/${sub.id}")
                            putExtra(WidgetActionReceiver.EXTRA_LOG_ID, task.logId)
                            putExtra(WidgetActionReceiver.EXTRA_SUB_ID, sub.id)
                        }
                        val subPending = PendingIntent.getBroadcast(
                            context,
                            reqCounter++,
                            subIntent,
                            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                        )
                        subView.setOnClickPendingIntent(R.id.widget_sub_btn_check, subPending)
                        subView.setOnClickPendingIntent(R.id.widget_sub_text, subPending)

                        views.addView(R.id.widget_task_container, subView)
                    }
                }
            }

            appWidgetManager.updateAppWidget(appWidgetId, views)
        }
    }
}
