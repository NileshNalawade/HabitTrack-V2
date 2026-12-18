import Foundation

struct WidgetSubtaskItem: Identifiable, Hashable {
    let id: String
    let name: String
    let done: Bool
}

struct WidgetHabitItem: Identifiable {
    let id: String
    let taskId: String
    let name: String
    let isCompleted: Bool
    let isAdhoc: Bool
    let isSkipped: Bool
    let subSummary: String
    let description: String
    let subtasks: [WidgetSubtaskItem]
}

struct HabitSummaryData {
    let percentage: Int
    let dayType: String
    let tasks: [WidgetHabitItem]
}

struct ExpenseSummaryData {
    let todayTotal: Double
    let entryCount: Int
}

final class WidgetDataStore {
    static let shared = WidgetDataStore()

    private let appGroupId = "group.com.habittracker.app"
    private let keyHabits = "cached_habits"
    private let keyExpenses = "cached_expenses"
    private let keyDayType = "cached_day_type"
    private let keyDate = "cached_date"
    private let keyPendingToggles = "pending_toggles"
    private let keyPendingSubtaskToggles = "pending_subtask_toggles"
    private let keyPendingExpenses = "pending_expenses"
    private let keyPendingAdHoc = "pending_adhoc_tasks"
    private let keyPendingDayType = "pending_day_type"

    private var defaults: UserDefaults {
        UserDefaults(suiteName: appGroupId) ?? UserDefaults.standard
    }

    private init() {}

    func todayDateString() -> String {
        let df = DateFormatter()
        df.locale = Locale(identifier: "en_US_POSIX")
        df.dateFormat = "yyyy-MM-dd"
        return df.string(from: Date())
    }

    // MARK: - Read Habits Summary for Widget
    func getTodayHabitSummary() -> HabitSummaryData {
        let prefs = defaults
        let today = todayDateString()
        let cachedDate = prefs.string(forKey: keyDate) ?? ""
        let habitsJson = prefs.string(forKey: keyHabits)
        var dayType = prefs.string(forKey: keyDayType) ?? "Normal"

        var list: [WidgetHabitItem] = []

        if let jsonStr = habitsJson,
           let data = jsonStr.data(using: .utf8),
           var array = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] {

            let isNewDay = !cachedDate.isEmpty && cachedDate != today
            var updatedArray: [[String: Any]] = []

            for idx in 0..<array.count {
                var obj = array[idx]
                let isAdhoc = (obj["isAdhoc"] as? Bool) ?? false
                if isNewDay && isAdhoc {
                    continue
                }

                let logId = (obj["logId"] as? String) ?? "LOG_\(idx)"
                let taskId = (obj["taskId"] as? String) ?? ""
                let name = (obj["taskName"] as? String) ?? "Habit"
                var status = (obj["status"] as? String) ?? "Pending"

                if isNewDay {
                    status = "Pending"
                    obj["status"] = "Pending"
                }

                var subList: [WidgetSubtaskItem] = []
                if var subArr = obj["subtasks"] as? [[String: Any]] {
                    for sIdx in 0..<subArr.count {
                        if isNewDay {
                            subArr[sIdx]["done"] = false
                        }
                        let sId = (subArr[sIdx]["id"] as? String) ?? "ST_\(sIdx)"
                        let sName = (subArr[sIdx]["name"] as? String) ?? "Subtask"
                        let sDone = (subArr[sIdx]["done"] as? Bool) ?? false
                        subList.append(WidgetSubtaskItem(id: sId, name: sName, done: sDone))
                    }
                    obj["subtasks"] = subArr
                }

                let subSummary: String
                if !subList.isEmpty {
                    let doneCount = subList.filter { $0.done }.count
                    subSummary = "\(doneCount)/\(subList.count)"
                } else {
                    subSummary = (obj["subSummary"] as? String) ?? ""
                }

                list.append(WidgetHabitItem(
                    id: logId,
                    taskId: taskId,
                    name: name,
                    isCompleted: status == "Completed",
                    isAdhoc: isAdhoc,
                    isSkipped: status == "Skipped",
                    subSummary: subSummary,
                    description: (obj["description"] as? String) ?? "",
                    subtasks: subList
                ))
                updatedArray.append(obj)
            }

            if isNewDay {
                dayType = "Normal"
                if let outData = try? JSONSerialization.data(withJSONObject: updatedArray),
                   let outStr = String(data: outData, encoding: .utf8) {
                    prefs.set(outStr, forKey: keyHabits)
                }
                prefs.set(today, forKey: keyDate)
                prefs.set("Normal", forKey: keyDayType)
                prefs.removeObject(forKey: keyPendingToggles)
                prefs.removeObject(forKey: keyPendingSubtaskToggles)
                prefs.removeObject(forKey: keyPendingDayType)
                prefs.removeObject(forKey: keyPendingAdHoc)
            } else if cachedDate.isEmpty {
                prefs.set(today, forKey: keyDate)
            }
        }

        let regular = list.filter { !$0.isAdhoc }
        let pct: Int
        if !regular.isEmpty {
            pct = (regular.filter { $0.isCompleted }.count * 100) / regular.count
        } else if !list.isEmpty {
            pct = (list.filter { $0.isCompleted }.count * 100) / list.count
        } else {
            pct = 0
        }

        return HabitSummaryData(percentage: pct, dayType: dayType, tasks: list)
    }

    // MARK: - Save Synced Data From WebView
    func saveData(habitsJson: String, expensesJson: String, dayType: String) {
        let prefs = defaults
        let today = todayDateString()

        let pendingDay = prefs.string(forKey: keyPendingDayType) ?? ""
        let effectiveDayType = pendingDay.isEmpty ? dayType : pendingDay

        var workingArray: [[String: Any]] = []
        if let d = habitsJson.data(using: .utf8),
           let parsed = (try? JSONSerialization.jsonObject(with: d)) as? [[String: Any]] {
            workingArray = parsed
        }

        // Preserve un-ingested parent toggles
        if let pendingStr = prefs.string(forKey: keyPendingToggles),
           let pd = pendingStr.data(using: .utf8),
           let pendingDict = (try? JSONSerialization.jsonObject(with: pd)) as? [String: Any],
           !pendingDict.isEmpty {
            for idx in 0..<workingArray.count {
                let logId = (workingArray[idx]["logId"] as? String) ?? ""
                let taskId = (workingArray[idx]["taskId"] as? String) ?? ""
                let taskName = (workingArray[idx]["taskName"] as? String) ?? ""

                var matchedStatus: String?
                for keyCandidate in [logId, taskId, taskName] where !keyCandidate.isEmpty {
                    if let info = pendingDict[keyCandidate] as? [String: Any],
                       let st = info["status"] as? String {
                        matchedStatus = st
                        break
                    } else if let st = pendingDict[keyCandidate] as? String {
                        matchedStatus = st
                        break
                    }
                }
                if let st = matchedStatus {
                    workingArray[idx]["status"] = st
                }
            }
        }

        // Preserve un-ingested subtask toggles
        if let subStr = prefs.string(forKey: keyPendingSubtaskToggles),
           let sd = subStr.data(using: .utf8),
           let subDict = (try? JSONSerialization.jsonObject(with: sd)) as? [String: [String: Any]],
           !subDict.isEmpty {
            for idx in 0..<workingArray.count {
                let logId = (workingArray[idx]["logId"] as? String) ?? ""
                guard var subArr = workingArray[idx]["subtasks"] as? [[String: Any]], !subArr.isEmpty else { continue }
                var doneCt = 0
                for sIdx in 0..<subArr.count {
                    let sId = (subArr[sIdx]["id"] as? String) ?? ""
                    let key = "\(logId)|\(sId)"
                    if let info = subDict[key], let doneVal = info["done"] as? Bool {
                        subArr[sIdx]["done"] = doneVal
                    }
                    if (subArr[sIdx]["done"] as? Bool) == true { doneCt += 1 }
                }
                workingArray[idx]["subtasks"] = subArr
                workingArray[idx]["status"] = (doneCt == subArr.count) ? "Completed" : "Pending"
                workingArray[idx]["subSummary"] = "\(doneCt)/\(subArr.count)"
            }
        }

        if let outData = try? JSONSerialization.data(withJSONObject: workingArray),
           let outStr = String(data: outData, encoding: .utf8) {
            prefs.set(outStr, forKey: keyHabits)
        } else {
            prefs.set(habitsJson, forKey: keyHabits)
        }

        prefs.set(expensesJson, forKey: keyExpenses)
        prefs.set(effectiveDayType, forKey: keyDayType)
        prefs.set(today, forKey: keyDate)
    }

    // MARK: - Interactive Widget Actions
    func toggleHabit(logId: String) {
        let prefs = defaults
        let today = todayDateString()
        guard let habitsJson = prefs.string(forKey: keyHabits),
              let data = habitsJson.data(using: .utf8),
              var array = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else { return }

        var newStatus = "Pending"
        var matchedTaskId = ""
        var matchedTaskName = ""
        var matchedSubs: [[String: Any]] = []

        for idx in 0..<array.count {
            let currLogId = (array[idx]["logId"] as? String) ?? ""
            let currTaskId = (array[idx]["taskId"] as? String) ?? ""
            let currTaskName = (array[idx]["taskName"] as? String) ?? ""

            if currLogId == logId || (!currTaskId.isEmpty && currTaskId == logId) {
                let current = (array[idx]["status"] as? String) ?? "Pending"
                newStatus = (current == "Completed") ? "Pending" : "Completed"
                array[idx]["status"] = newStatus
                matchedTaskId = currTaskId
                matchedTaskName = currTaskName

                if var subArr = array[idx]["subtasks"] as? [[String: Any]], !subArr.isEmpty {
                    let markAll = (newStatus == "Completed")
                    for sIdx in 0..<subArr.count {
                        subArr[sIdx]["done"] = markAll
                    }
                    array[idx]["subtasks"] = subArr
                    array[idx]["subSummary"] = "\(markAll ? subArr.count : 0)/\(subArr.count)"
                    matchedSubs = subArr
                }
                break
            }
        }

        if let outData = try? JSONSerialization.data(withJSONObject: array),
           let outStr = String(data: outData, encoding: .utf8) {
            prefs.set(outStr, forKey: keyHabits)
        }
        prefs.set(today, forKey: keyDate)

        var pendingDict: [String: Any] = [:]
        if let pStr = prefs.string(forKey: keyPendingToggles),
           let pd = pStr.data(using: .utf8),
           let existing = (try? JSONSerialization.jsonObject(with: pd)) as? [String: Any] {
            pendingDict = existing
        }
        let info: [String: Any] = [
            "status": newStatus,
            "logId": logId,
            "taskId": matchedTaskId,
            "taskName": matchedTaskName
        ]
        pendingDict[logId] = info
        if !matchedTaskId.isEmpty { pendingDict[matchedTaskId] = info }
        if !matchedTaskName.isEmpty { pendingDict[matchedTaskName] = info }

        if let pOut = try? JSONSerialization.data(withJSONObject: pendingDict),
           let pStr = String(data: pOut, encoding: .utf8) {
            prefs.set(pStr, forKey: keyPendingToggles)
        }

        if !matchedSubs.isEmpty {
            var subDict: [String: Any] = [:]
            if let sStr = prefs.string(forKey: keyPendingSubtaskToggles),
               let sd = sStr.data(using: .utf8),
               let existing = (try? JSONSerialization.jsonObject(with: sd)) as? [String: Any] {
                subDict = existing
            }
            for s in matchedSubs {
                let sId = (s["id"] as? String) ?? ""
                if !sId.isEmpty {
                    subDict["\(logId)|\(sId)"] = [
                        "logId": logId,
                        "taskId": matchedTaskId,
                        "taskName": matchedTaskName,
                        "subId": sId,
                        "subName": (s["name"] as? String) ?? "",
                        "done": (s["done"] as? Bool) ?? false
                    ]
                }
            }
            if let sOut = try? JSONSerialization.data(withJSONObject: subDict),
               let sStr = String(data: sOut, encoding: .utf8) {
                prefs.set(sStr, forKey: keyPendingSubtaskToggles)
            }
        }
    }

    func toggleSubtask(logId: String, subId: String) {
        let prefs = defaults
        let today = todayDateString()
        guard let habitsJson = prefs.string(forKey: keyHabits),
              let data = habitsJson.data(using: .utf8),
              var array = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else { return }

        var matchedDone = false
        var matchedSubName = ""
        var matchedTaskId = ""
        var matchedTaskName = ""

        for idx in 0..<array.count {
            if (array[idx]["logId"] as? String) == logId {
                matchedTaskId = (array[idx]["taskId"] as? String) ?? ""
                matchedTaskName = (array[idx]["taskName"] as? String) ?? ""
                guard var subArr = array[idx]["subtasks"] as? [[String: Any]] else { break }
                var doneCt = 0
                for sIdx in 0..<subArr.count {
                    if (subArr[sIdx]["id"] as? String) == subId {
                        matchedDone = !((subArr[sIdx]["done"] as? Bool) ?? false)
                        subArr[sIdx]["done"] = matchedDone
                        matchedSubName = (subArr[sIdx]["name"] as? String) ?? ""
                    }
                    if (subArr[sIdx]["done"] as? Bool) == true { doneCt += 1 }
                }
                let allDone = !subArr.isEmpty && doneCt == subArr.count
                array[idx]["subtasks"] = subArr
                array[idx]["status"] = allDone ? "Completed" : "Pending"
                array[idx]["subSummary"] = "\(doneCt)/\(subArr.count)"
                break
            }
        }

        if let outData = try? JSONSerialization.data(withJSONObject: array),
           let outStr = String(data: outData, encoding: .utf8) {
            prefs.set(outStr, forKey: keyHabits)
        }
        prefs.set(today, forKey: keyDate)

        var subDict: [String: Any] = [:]
        if let sStr = prefs.string(forKey: keyPendingSubtaskToggles),
           let sd = sStr.data(using: .utf8),
           let existing = (try? JSONSerialization.jsonObject(with: sd)) as? [String: Any] {
            subDict = existing
        }
        subDict["\(logId)|\(subId)"] = [
            "logId": logId,
            "taskId": matchedTaskId,
            "taskName": matchedTaskName,
            "subId": subId,
            "subName": matchedSubName,
            "done": matchedDone
        ]
        if let sOut = try? JSONSerialization.data(withJSONObject: subDict),
           let sStr = String(data: sOut, encoding: .utf8) {
            prefs.set(sStr, forKey: keyPendingSubtaskToggles)
        }
    }

    func cycleDayType() {
        let prefs = defaults
        let current = prefs.string(forKey: keyDayType) ?? "Normal"
        let next: String
        switch current {
        case "Normal": next = "Rest Day"
        case "Rest Day": next = "Holiday"
        default: next = "Normal"
        }

        let isRest = (next == "Rest Day" || next == "Holiday")
        if let habitsJson = prefs.string(forKey: keyHabits),
           let data = habitsJson.data(using: .utf8),
           var array = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] {
            for idx in 0..<array.count {
                let isAdhoc = (array[idx]["isAdhoc"] as? Bool) ?? false
                if !isAdhoc {
                    let st = (array[idx]["status"] as? String) ?? "Pending"
                    if isRest && st == "Pending" {
                        array[idx]["status"] = "Skipped"
                    } else if !isRest && st == "Skipped" {
                        array[idx]["status"] = "Pending"
                    }
                }
            }
            if let outData = try? JSONSerialization.data(withJSONObject: array),
               let outStr = String(data: outData, encoding: .utf8) {
                prefs.set(outStr, forKey: keyHabits)
            }
        }

        prefs.set(next, forKey: keyDayType)
        prefs.set(next, forKey: keyPendingDayType)
    }

    // MARK: - Expenses
    func getTodayExpenseSummary() -> ExpenseSummaryData {
        let prefs = defaults
        let today = todayDateString()
        guard let expJson = prefs.string(forKey: keyExpenses),
              let data = expJson.data(using: .utf8),
              let array = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else {
            return ExpenseSummaryData(todayTotal: 0.0, entryCount: 0)
        }

        var total = 0.0
        var count = 0
        for obj in array where (obj["date"] as? String) == today {
            let amt = (obj["amount"] as? Double) ?? Double("\(obj["amount"] ?? 0)") ?? 0.0
            total += amt
            count += 1
        }
        return ExpenseSummaryData(todayTotal: total, entryCount: count)
    }

    func addExpense(item: String, amount: Double) {
        guard amount > 0 else { return }
        let prefs = defaults
        let today = todayDateString()
        let isoFormatter = ISO8601DateFormatter()
        let newExp: [String: Any] = [
            "expenseId": "E_IOS_\(Int(Date().timeIntervalSince1970 * 1000))",
            "date": today,
            "item": item.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Quick Spend" : item,
            "amount": amount,
            "timestamp": isoFormatter.string(from: Date())
        ]

        var expArray: [[String: Any]] = []
        if let expJson = prefs.string(forKey: keyExpenses),
           let data = expJson.data(using: .utf8),
           let parsed = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] {
            expArray = parsed
        }
        expArray.append(newExp)

        var pendingArray: [[String: Any]] = []
        if let pJson = prefs.string(forKey: keyPendingExpenses),
           let pData = pJson.data(using: .utf8),
           let parsed = (try? JSONSerialization.jsonObject(with: pData)) as? [[String: Any]] {
            pendingArray = parsed
        }
        pendingArray.append(newExp)

        if let outData = try? JSONSerialization.data(withJSONObject: expArray),
           let outStr = String(data: outData, encoding: .utf8) {
            prefs.set(outStr, forKey: keyExpenses)
        }
        if let pOut = try? JSONSerialization.data(withJSONObject: pendingArray),
           let pStr = String(data: pOut, encoding: .utf8) {
            prefs.set(pStr, forKey: keyPendingExpenses)
        }
        prefs.set(today, forKey: keyDate)
    }

    // MARK: - Pending Bridge Payloads
    func getPendingTogglesJson() -> String { defaults.string(forKey: keyPendingToggles) ?? "{}" }
    func clearPendingToggles() { defaults.removeObject(forKey: keyPendingToggles) }

    func getPendingSubtaskTogglesJson() -> String { defaults.string(forKey: keyPendingSubtaskToggles) ?? "{}" }
    func clearPendingSubtaskToggles() { defaults.removeObject(forKey: keyPendingSubtaskToggles) }

    func getPendingExpensesJson() -> String { defaults.string(forKey: keyPendingExpenses) ?? "[]" }
    func clearPendingExpenses() { defaults.removeObject(forKey: keyPendingExpenses) }

    func getPendingAdHocJson() -> String { defaults.string(forKey: keyPendingAdHoc) ?? "[]" }
    func clearPendingAdHoc() { defaults.removeObject(forKey: keyPendingAdHoc) }

    func getPendingDayType() -> String { defaults.string(forKey: keyPendingDayType) ?? "" }
    func clearPendingDayType() { defaults.removeObject(forKey: keyPendingDayType) }
}
