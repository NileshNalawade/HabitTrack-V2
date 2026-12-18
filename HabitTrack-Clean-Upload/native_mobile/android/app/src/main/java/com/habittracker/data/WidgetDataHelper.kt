package com.habittracker.data

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import com.habittracker.widget.ExpenseWidgetProvider
import com.habittracker.widget.HabitWidgetProvider
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class SubtaskItem(
    val id: String,
    val name: String,
    val done: Boolean
)

data class HabitItem(
    val logId: String,
    val taskId: String = "",
    val name: String,
    val isCompleted: Boolean,
    val isAdhoc: Boolean = false,
    val isSkipped: Boolean = false,
    val subSummary: String = "",
    val description: String = "",
    val subtasks: List<SubtaskItem> = emptyList()
)

data class HabitSummary(
    val percentage: Int,
    val tasks: List<HabitItem>
)

object WidgetDataHelper {

    private const val PREFS_NAME = "HabitTrackWidgetPrefs"
    private const val KEY_HABITS = "cached_habits"
    private const val KEY_EXPENSES = "cached_expenses"
    private const val KEY_DAY_TYPE = "cached_day_type"
    private const val KEY_DATE = "cached_date"
    private const val KEY_PENDING_TOGGLES = "pending_toggles"
    private const val KEY_PENDING_SUBTASK_TOGGLES = "pending_subtask_toggles"
    private const val KEY_PENDING_EXPENSES = "pending_expenses"
    private const val KEY_PENDING_ADHOC = "pending_adhoc_tasks"
    private const val KEY_PENDING_DAY_TYPE = "pending_day_type"

    fun getTodayDateStr(): String {
        return SimpleDateFormat("yyyy-MM-dd", Locale.getDefault()).format(Date())
    }

    /**
     * Retrieves today's habits and subtasks. Automatically resets on date rollover.
     */
    fun getTodayHabitSummary(context: Context): HabitSummary {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val today = getTodayDateStr()
        val cachedDate = prefs.getString(KEY_DATE, "")
        val habitsJson = prefs.getString(KEY_HABITS, null)

        val taskList = mutableListOf<HabitItem>()

        if (habitsJson != null) {
            try {
                val array = JSONArray(habitsJson)
                val isNewDay = !cachedDate.isNullOrEmpty() && cachedDate != today

                val updatedArray = JSONArray()

                for (i in 0 until array.length()) {
                    val obj = array.getJSONObject(i)
                    val isAdhoc = obj.optBoolean("isAdhoc", false)

                    if (isNewDay && isAdhoc) {
                        continue
                    }

                    val logId = obj.optString("logId", "LOG_$i")
                    val taskId = obj.optString("taskId", "")
                    val name = obj.optString("taskName", "Habit")

                    val status = if (isNewDay) {
                        obj.put("status", "Pending")
                        "Pending"
                    } else {
                        obj.optString("status", "Pending")
                    }

                    // Parse subtasks array
                    val subList = mutableListOf<SubtaskItem>()
                    val subArr = obj.optJSONArray("subtasks")
                    if (subArr != null) {
                        for (sIdx in 0 until subArr.length()) {
                            val subObj = subArr.getJSONObject(sIdx)
                            if (isNewDay) subObj.put("done", false)
                            subList.add(
                                SubtaskItem(
                                    id = subObj.optString("id", "ST_$sIdx"),
                                    name = subObj.optString("name", "Subtask"),
                                    done = subObj.optBoolean("done", false)
                                )
                            )
                        }
                    }

                    val computedSubSummary = if (subList.isNotEmpty()) {
                        "${subList.count { it.done }}/${subList.size}"
                    } else {
                        obj.optString("subSummary", "")
                    }

                    taskList.add(
                        HabitItem(
                            logId = logId,
                            taskId = taskId,
                            name = name,
                            isCompleted = status == "Completed",
                            isAdhoc = isAdhoc,
                            isSkipped = status == "Skipped",
                            subSummary = computedSubSummary,
                            description = obj.optString("description", ""),
                            subtasks = subList
                        )
                    )
                    updatedArray.put(obj)
                }

                if (isNewDay) {
                    prefs.edit()
                        .putString(KEY_HABITS, updatedArray.toString())
                        .putString(KEY_DATE, today)
                        .putString(KEY_DAY_TYPE, "Normal")
                        .remove(KEY_PENDING_TOGGLES)
                        .remove(KEY_PENDING_SUBTASK_TOGGLES)
                        .remove(KEY_PENDING_DAY_TYPE)
                        .remove(KEY_PENDING_ADHOC)
                        .apply()
                } else if (cachedDate.isNullOrEmpty()) {
                    prefs.edit().putString(KEY_DATE, today).apply()
                }
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }

        val regularTasks = taskList.filter { !it.isAdhoc }
        val completedCount = regularTasks.count { it.isCompleted }
        val percentage = if (regularTasks.isNotEmpty()) {
            (completedCount * 100) / regularTasks.size
        } else {
            val allCompleted = taskList.count { it.isCompleted }
            if (taskList.isNotEmpty()) (allCompleted * 100) / taskList.size else 0
        }

        return HabitSummary(percentage, taskList)
    }

    /**
     * Saves habits, expenses, and dayType from the main web application while preserving
     * any un-ingested widget actions.
     */
    fun saveData(context: Context, habitsJson: String, expensesJson: String, dayType: String = "Normal") {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val today = getTodayDateStr()

        val pendingDayType = prefs.getString(KEY_PENDING_DAY_TYPE, null)
        val effectiveDayType = if (!pendingDayType.isNullOrBlank()) pendingDayType else dayType

        // Merge un-ingested parent toggles
        val pendingStr = prefs.getString(KEY_PENDING_TOGGLES, "{}")
        var workingHabitsJson = if (!pendingStr.isNullOrBlank() && pendingStr != "{}") {
            try {
                val pendingObj = JSONObject(pendingStr)
                val habitsArray = JSONArray(habitsJson)
                for (i in 0 until habitsArray.length()) {
                    val h = habitsArray.getJSONObject(i)
                    val logId = h.optString("logId", "")
                    val taskId = h.optString("taskId", "")
                    val taskName = h.optString("taskName", "")

                    var pendingStatus: String? = null
                    if (logId.isNotEmpty() && pendingObj.has(logId)) {
                        val v = pendingObj.get(logId)
                        pendingStatus = if (v is JSONObject) v.optString("status") else v.toString()
                    } else if (taskId.isNotEmpty() && pendingObj.has(taskId)) {
                        val v = pendingObj.get(taskId)
                        pendingStatus = if (v is JSONObject) v.optString("status") else v.toString()
                    } else if (taskName.isNotEmpty() && pendingObj.has(taskName)) {
                        val v = pendingObj.get(taskName)
                        pendingStatus = if (v is JSONObject) v.optString("status") else v.toString()
                    }

                    if (pendingStatus != null) {
                        h.put("status", pendingStatus)
                    }
                }
                habitsArray.toString()
            } catch (e: Exception) {
                habitsJson
            }
        } else {
            habitsJson
        }

        // Merge un-ingested subtask toggles
        val pendingSubStr = prefs.getString(KEY_PENDING_SUBTASK_TOGGLES, "{}")
        if (!pendingSubStr.isNullOrBlank() && pendingSubStr != "{}") {
            try {
                val subMap = JSONObject(pendingSubStr)
                val habitsArray = JSONArray(workingHabitsJson)
                for (i in 0 until habitsArray.length()) {
                    val h = habitsArray.getJSONObject(i)
                    val logId = h.optString("logId", "")
                    val subArr = h.optJSONArray("subtasks") ?: continue
                    var allDone = subArr.length() > 0
                    for (sIdx in 0 until subArr.length()) {
                        val subObj = subArr.getJSONObject(sIdx)
                        val subId = subObj.optString("id", "")
                        val key = "$logId|$subId"
                        if (subMap.has(key)) {
                            subObj.put("done", subMap.getJSONObject(key).optBoolean("done", false))
                        }
                        if (!subObj.optBoolean("done", false)) allDone = false
                    }
                    if (subArr.length() > 0) {
                        h.put("status", if (allDone) "Completed" else "Pending")
                        h.put("subSummary", "${(0 until subArr.length()).count { subArr.getJSONObject(it).optBoolean("done", false) }}/${subArr.length()}")
                    }
                }
                workingHabitsJson = habitsArray.toString()
            } catch (e: Exception) {
                // ignore
            }
        }

        // Merge un-ingested adhoc tasks
        val finalHabitsJson = try {
            val pendingAdHocStr = prefs.getString(KEY_PENDING_ADHOC, "[]")
            if (!pendingAdHocStr.isNullOrBlank() && pendingAdHocStr != "[]") {
                val pendingArr = JSONArray(pendingAdHocStr)
                val curArr = JSONArray(workingHabitsJson)
                for (p in 0 until pendingArr.length()) {
                    val pObj = pendingArr.getJSONObject(p)
                    val pLogId = pObj.optString("logId", "")
                    var found = false
                    for (c in 0 until curArr.length()) {
                        if (curArr.getJSONObject(c).optString("logId") == pLogId) {
                            found = true
                            break
                        }
                    }
                    if (!found) curArr.put(pObj)
                }
                curArr.toString()
            } else {
                workingHabitsJson
            }
        } catch (e: Exception) {
            workingHabitsJson
        }

        prefs.edit()
            .putString(KEY_HABITS, finalHabitsJson)
            .putString(KEY_EXPENSES, expensesJson)
            .putString(KEY_DAY_TYPE, effectiveDayType)
            .putString(KEY_DATE, today)
            .apply()
    }

    fun getDayType(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_DAY_TYPE, "Normal") ?: "Normal"
    }

    fun cycleDayType(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val current = prefs.getString(KEY_DAY_TYPE, "Normal") ?: "Normal"
        val next = when (current) {
            "Normal" -> "Rest Day"
            "Rest Day" -> "Holiday"
            else -> "Normal"
        }

        val isRest = (next == "Rest Day" || next == "Holiday")
        val habitsJson = prefs.getString(KEY_HABITS, null)
        val updatedHabitsJson = if (habitsJson != null) {
            try {
                val arr = JSONArray(habitsJson)
                for (i in 0 until arr.length()) {
                    val obj = arr.getJSONObject(i)
                    val isAdhoc = obj.optBoolean("isAdhoc", false)
                    if (!isAdhoc) {
                        val st = obj.optString("status", "Pending")
                        if (isRest && st == "Pending") {
                            obj.put("status", "Skipped")
                        } else if (!isRest && st == "Skipped") {
                            obj.put("status", "Pending")
                        }
                    }
                }
                arr.toString()
            } catch (e: Exception) {
                habitsJson
            }
        } else null

        val editor = prefs.edit()
            .putString(KEY_DAY_TYPE, next)
            .putString(KEY_PENDING_DAY_TYPE, next)
        if (updatedHabitsJson != null) {
            editor.putString(KEY_HABITS, updatedHabitsJson)
        }
        editor.apply()
        return next
    }

    fun getPendingDayType(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_PENDING_DAY_TYPE, "") ?: ""
    }

    fun clearPendingDayType(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().remove(KEY_PENDING_DAY_TYPE).apply()
    }

    /**
     * Toggles a habit directly from the widget and updates any subtasks inside it.
     */
    fun toggleHabit(context: Context, logId: String) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val today = getTodayDateStr()
        val habitsJson = prefs.getString(KEY_HABITS, null) ?: return

        try {
            val array = JSONArray(habitsJson)
            var newStatus = "Pending"
            var matchedTaskId = ""
            var matchedTaskName = ""
            var matchedObj: JSONObject? = null

            for (i in 0 until array.length()) {
                val obj = array.getJSONObject(i)
                val currLogId = obj.optString("logId", "")
                val currTaskId = obj.optString("taskId", "")
                val currTaskName = obj.optString("taskName", "")

                if (currLogId == logId || (currTaskId.isNotEmpty() && currTaskId == logId)) {
                    val current = obj.optString("status")
                    newStatus = if (current == "Completed") "Pending" else "Completed"
                    obj.put("status", newStatus)
                    matchedTaskId = currTaskId
                    matchedTaskName = currTaskName
                    matchedObj = obj

                    val subArr = obj.optJSONArray("subtasks")
                    if (subArr != null && subArr.length() > 0) {
                        val markAll = (newStatus == "Completed")
                        for (sIdx in 0 until subArr.length()) {
                            subArr.getJSONObject(sIdx).put("done", markAll)
                        }
                        obj.put("subSummary", "${if (markAll) subArr.length() else 0}/${subArr.length()}")
                    }
                    break
                }
            }

            val editor = prefs.edit()
            editor.putString(KEY_HABITS, array.toString())
            editor.putString(KEY_DATE, today)

            // Record in pending_toggles
            val pendingStr = prefs.getString(KEY_PENDING_TOGGLES, "{}")
            val pendingObj = try { JSONObject(pendingStr ?: "{}") } catch (e: Exception) { JSONObject() }
            val itemInfo = JSONObject().apply {
                put("status", newStatus)
                put("logId", logId)
                put("taskId", matchedTaskId)
                put("taskName", matchedTaskName)
            }
            pendingObj.put(logId, itemInfo)
            if (matchedTaskId.isNotEmpty()) pendingObj.put(matchedTaskId, itemInfo)
            if (matchedTaskName.isNotEmpty()) pendingObj.put(matchedTaskName, itemInfo)
            editor.putString(KEY_PENDING_TOGGLES, pendingObj.toString())

            // Also record subtask states if parent had subtasks
            val subArr = matchedObj?.optJSONArray("subtasks")
            if (subArr != null && subArr.length() > 0) {
                val pendingSubStr = prefs.getString(KEY_PENDING_SUBTASK_TOGGLES, "{}")
                val pendingSubObj = try { JSONObject(pendingSubStr ?: "{}") } catch (e: Exception) { JSONObject() }
                for (sIdx in 0 until subArr.length()) {
                    val s = subArr.getJSONObject(sIdx)
                    val sId = s.optString("id", "")
                    if (sId.isNotEmpty()) {
                        pendingSubObj.put("$logId|$sId", JSONObject().apply {
                            put("logId", logId)
                            put("taskId", matchedTaskId)
                            put("taskName", matchedTaskName)
                            put("subId", sId)
                            put("subName", s.optString("name", ""))
                            put("done", s.optBoolean("done", false))
                        })
                    }
                }
                editor.putString(KEY_PENDING_SUBTASK_TOGGLES, pendingSubObj.toString())
            }

            editor.apply()
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    /**
     * Toggles a specific subtask directly from the home screen widget!
     * Updates parent completion state automatically if all subtasks are checked.
     */
    fun toggleSubtask(context: Context, logId: String, subId: String) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val today = getTodayDateStr()
        val habitsJson = prefs.getString(KEY_HABITS, null) ?: return

        try {
            val array = JSONArray(habitsJson)
            var matchedDone = false
            var matchedSubName = ""
            var matchedTaskId = ""
            var matchedTaskName = ""

            for (i in 0 until array.length()) {
                val obj = array.getJSONObject(i)
                if (obj.optString("logId") == logId) {
                    matchedTaskId = obj.optString("taskId", "")
                    matchedTaskName = obj.optString("taskName", "")
                    val subArr = obj.optJSONArray("subtasks") ?: break
                    var doneCount = 0
                    for (sIdx in 0 until subArr.length()) {
                        val s = subArr.getJSONObject(sIdx)
                        if (s.optString("id") == subId) {
                            matchedDone = !s.optBoolean("done", false)
                            s.put("done", matchedDone)
                            matchedSubName = s.optString("name", "")
                        }
                        if (s.optBoolean("done", false)) doneCount++
                    }
                    val allDone = subArr.length() > 0 && doneCount == subArr.length()
                    obj.put("status", if (allDone) "Completed" else "Pending")
                    obj.put("subSummary", "$doneCount/${subArr.length()}")
                    break
                }
            }

            val pendingSubStr = prefs.getString(KEY_PENDING_SUBTASK_TOGGLES, "{}")
            val pendingSubObj = try { JSONObject(pendingSubStr ?: "{}") } catch (e: Exception) { JSONObject() }
            pendingSubObj.put("$logId|$subId", JSONObject().apply {
                put("logId", logId)
                put("taskId", matchedTaskId)
                put("taskName", matchedTaskName)
                put("subId", subId)
                put("subName", matchedSubName)
                put("done", matchedDone)
            })

            prefs.edit()
                .putString(KEY_HABITS, array.toString())
                .putString(KEY_DATE, today)
                .putString(KEY_PENDING_SUBTASK_TOGGLES, pendingSubObj.toString())
                .apply()
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    fun getPendingSubtaskTogglesJson(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_PENDING_SUBTASK_TOGGLES, "{}") ?: "{}"
    }

    fun clearPendingSubtaskToggles(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().remove(KEY_PENDING_SUBTASK_TOGGLES).apply()
    }

    /**
     * Adds an expense directly from the widget (or quick dialog) without launching the main app.
     */
    fun addExpense(context: Context, item: String, amount: Double) {
        if (amount <= 0.0) return
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val today = getTodayDateStr()
        val timestamp = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.getDefault()).format(Date())

        val newExp = JSONObject().apply {
            put("expenseId", "E_WIDGET_${System.currentTimeMillis()}")
            put("date", today)
            put("item", item.ifBlank { "Quick Spend" })
            put("amount", amount)
            put("timestamp", timestamp)
        }

        try {
            val expJson = prefs.getString(KEY_EXPENSES, "[]")
            val expArray = try { JSONArray(expJson ?: "[]") } catch (e: Exception) { JSONArray() }
            expArray.put(newExp)

            val pendingExpJson = prefs.getString(KEY_PENDING_EXPENSES, "[]")
            val pendingArray = try { JSONArray(pendingExpJson ?: "[]") } catch (e: Exception) { JSONArray() }
            pendingArray.put(newExp)

            prefs.edit()
                .putString(KEY_EXPENSES, expArray.toString())
                .putString(KEY_PENDING_EXPENSES, pendingArray.toString())
                .putString(KEY_DATE, today)
                .apply()

            refreshExpenseWidget(context)
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    fun getTodayExpenseTotal(context: Context): Double {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val expensesJson = prefs.getString(KEY_EXPENSES, null) ?: return 0.0
        var total = 0.0
        val today = getTodayDateStr()

        try {
            val array = JSONArray(expensesJson)
            for (i in 0 until array.length()) {
                val obj = array.getJSONObject(i)
                if (obj.optString("date") == today) {
                    total += obj.optDouble("amount", 0.0)
                }
            }
        } catch (e: Exception) {
            total = 0.0
        }
        return total
    }

    fun getPendingTogglesJson(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_PENDING_TOGGLES, "{}") ?: "{}"
    }

    fun clearPendingToggles(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().remove(KEY_PENDING_TOGGLES).apply()
    }

    fun getPendingExpensesJson(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_PENDING_EXPENSES, "[]") ?: "[]"
    }

    fun clearPendingExpenses(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().remove(KEY_PENDING_EXPENSES).apply()
    }

    fun addAdHocTask(context: Context, taskName: String, notes: String = "") {
        if (taskName.isBlank()) return
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val today = getTodayDateStr()
        val logId = "ADHOC_${System.currentTimeMillis()}"

        val taskObj = JSONObject().apply {
            put("logId", logId)
            put("taskId", "")
            put("taskName", taskName.trim())
            put("status", "Pending")
            put("isAdhoc", true)
            put("date", today)
            put("notes", notes.trim())
            put("subtasks", JSONArray())
        }

        try {
            val habitsJson = prefs.getString(KEY_HABITS, "[]")
            val habitsArray = try { JSONArray(habitsJson ?: "[]") } catch (e: Exception) { JSONArray() }
            habitsArray.put(taskObj)

            val pendingJson = prefs.getString(KEY_PENDING_ADHOC, "[]")
            val pendingArray = try { JSONArray(pendingJson ?: "[]") } catch (e: Exception) { JSONArray() }
            pendingArray.put(taskObj)

            prefs.edit()
                .putString(KEY_HABITS, habitsArray.toString())
                .putString(KEY_PENDING_ADHOC, pendingArray.toString())
                .putString(KEY_DATE, today)
                .apply()

            refreshHabitWidget(context)
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    fun getPendingAdHocTasksJson(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_PENDING_ADHOC, "[]") ?: "[]"
    }

    fun clearPendingAdHocTasks(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().remove(KEY_PENDING_ADHOC).apply()
    }

    fun refreshExpenseWidget(context: Context) {
        val appWidgetManager = AppWidgetManager.getInstance(context)
        val ids = appWidgetManager.getAppWidgetIds(ComponentName(context, ExpenseWidgetProvider::class.java))
        for (id in ids) {
            ExpenseWidgetProvider.updateAppWidget(context, appWidgetManager, id)
        }
    }

    fun refreshHabitWidget(context: Context) {
        val appWidgetManager = AppWidgetManager.getInstance(context)
        val ids = appWidgetManager.getAppWidgetIds(ComponentName(context, HabitWidgetProvider::class.java))
        for (id in ids) {
            HabitWidgetProvider.updateAppWidget(context, appWidgetManager, id)
        }
    }
}
