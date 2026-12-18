/**
 * HabitTrack — bundle.js
 * 100% offline, zero-dependency, single IIFE.
 * Clean separation: Habits are tracked independently; Expenses are standalone.
 * Expense quick-add only asks Item & Amount (Date is auto-set to Today).
 */
(function () {
  'use strict';

  // ── STORAGE KEYS ──────────────────────────────────────────
  var KEYS = {
    TASKS: 'ht_tasks_master',
    LOGS: 'ht_daily_logs',
    OVERRIDES: 'ht_day_overrides',
    EXPENSES: 'ht_expenses'
  };

  // ── SEED DATA (Clean, day 0 start) ─────────────────────────
  var SEED_TASKS = [];

  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function offsetDate(base, days) {
    var d = new Date(base + 'T12:00:00');
    d.setDate(d.getDate() + days);
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function parseSubtasks(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) {
      return raw.map(function (s, idx) {
        if (typeof s === 'string') return { id: 'ST_' + Date.now() + '_' + idx, name: s.trim() };
        return { id: s.id || ('ST_' + Date.now() + '_' + idx), name: String(s.name || '').trim() };
      }).filter(function (s) { return s.name.length > 0; });
    }
    return String(raw).split(/[\n,]+/).map(function (part, idx) {
      return { id: 'ST_' + Date.now() + '_' + idx, name: part.trim() };
    }).filter(function (s) { return s.name.length > 0; });
  }

  function cloneSubtasksForLog(subtasks) {
    if (!Array.isArray(subtasks) || !subtasks.length) return [];
    return subtasks.map(function (s, idx) {
      return { id: s.id || ('ST_' + Date.now() + '_' + idx), name: s.name, done: !!s.done };
    });
  }

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function seedLogs() {
    return [];
  }

  var SEED_OVERRIDES = [];

  var SEED_EXPENSES = [];

  // ── LOCAL DATABASE ─────────────────────────────────────────
  var db = {
    tasks: [],
    logs: [],
    overrides: [],
    expenses: [],
    _listeners: [],

    init: function () {
      try {
        // Enforce Day 0 clean start (purge any previous dummy seed data)
        var currentTasks = localStorage.getItem(KEYS.TASKS) || '';
        if (currentTasks.indexOf('Wake up at 6:00 AM') !== -1 || currentTasks.indexOf('T001') !== -1 || localStorage.getItem('ht_clean_v3') !== 'true') {
          localStorage.removeItem(KEYS.TASKS);
          localStorage.removeItem(KEYS.LOGS);
          localStorage.removeItem(KEYS.OVERRIDES);
          localStorage.removeItem(KEYS.EXPENSES);
          localStorage.setItem('ht_clean_v3', 'true');
        }

        var st = localStorage.getItem(KEYS.TASKS);
        if (st) {
          this.tasks = JSON.parse(localStorage.getItem(KEYS.TASKS) || '[]');
          this.logs = JSON.parse(localStorage.getItem(KEYS.LOGS) || '[]');
          this.overrides = JSON.parse(localStorage.getItem(KEYS.OVERRIDES) || '[]');
          this.expenses = JSON.parse(localStorage.getItem(KEYS.EXPENSES) || '[]');
        } else {
          this.tasks = [];
          this.logs = [];
          this.overrides = [];
          this.expenses = [];
        }
        // Normalize any old expense records (item vs description)
        this.expenses.forEach(function (e) {
          if (!e.item && e.description) e.item = e.description;
          if (!e.item) e.item = 'Expense';
        });
        this._createLogsForDate(todayStr());
        if (typeof window.syncFromNativeWidget === 'function') {
          window.syncFromNativeWidget();
        } else {
          this._saveAll();
        }
      } catch (e) {
        console.warn('DB init error:', e);
        this.tasks = [];
        this.logs = [];
        this.overrides = [];
        this.expenses = [];
        this._createLogsForDate(todayStr());
      }
    },

    _saveAll: function () {
      try {
        localStorage.setItem(KEYS.TASKS, JSON.stringify(this.tasks));
        localStorage.setItem(KEYS.LOGS, JSON.stringify(this.logs));
        localStorage.setItem(KEYS.OVERRIDES, JSON.stringify(this.overrides));
        localStorage.setItem(KEYS.EXPENSES, JSON.stringify(this.expenses));
        // Real-time sync with native Android Home Screen Widgets if running in APK
        if (window.AndroidBridge && typeof window.AndroidBridge.syncData === 'function') {
          var ds = todayStr();
          var todayHabits = this.logs.filter(function (l) { return l.date === ds; }).map(function (l) {
            var subs = Array.isArray(l.subtasks) ? l.subtasks : [];
            var subDone = subs.filter(function (s) { return s.done; }).length;
            var subSummary = subs.length > 0 ? (subDone + '/' + subs.length) : '';
            return {
              logId: l.logId,
              taskId: l.taskId || '',
              taskName: l.taskName,
              status: l.status,
              isAdhoc: !!l.isAdhoc,
              date: l.date,
              subSummary: subSummary,
              description: l.description || '',
              subtasks: subs.map(function (s) { return { id: s.id, name: s.name, done: !!s.done }; })
            };
          });
          var ovr = this.getOverride ? this.getOverride(ds) : null;
          var dayType = ovr ? ovr.dayType : 'Normal';
          window.AndroidBridge.syncData(JSON.stringify(todayHabits), JSON.stringify(this.expenses), dayType);
        } else if (window.AndroidBridge && typeof window.AndroidBridge.notifyDataChanged === 'function') {
          window.AndroidBridge.notifyDataChanged();
        }
      } catch (e) { console.warn('Save failed:', e); }
    },

    _notify: function (evt) {
      this._saveAll();
      var ev = evt || {};
      this._listeners.forEach(function (fn) {
        try { fn(ev); } catch (e) { console.error('Listener error:', e); }
      });
    },

    subscribe: function (fn) {
      this._listeners.push(fn);
    },

    _createLogsForDate: function (ds) {
      var ovr = this.getOverride(ds);
      var isRest = ovr && (ovr.dayType === 'Rest Day' || ovr.dayType === 'Holiday' || ovr.dayType === 'Free Day');
      var self = this;
      this.tasks.forEach(function (t) {
        var already = self.logs.some(function (l) { return l.date === ds && l.taskId === t.taskId; });
        if (!already) {
          self.logs.push({
            logId: 'L_' + ds.replace(/-/g, '') + '_' + t.taskId + '_' + Date.now(),
            date: ds,
            taskId: t.taskId,
            taskName: t.taskName,
            status: isRest ? 'Skipped' : 'Pending',
            completionTimestamp: null,
            isAdhoc: false,
            notes: isRest ? ovr.dayType + ' — streak protected' : '',
            subtasks: cloneSubtasksForLog(t.subtasks),
            hasDescription: !!t.hasDescription,
            description: ''
          });
        }
      });
    },

    getLogsForDate: function (ds) {
      this._createLogsForDate(ds);
      return this.logs.filter(function (l) { return l.date === ds; });
    },

    getOverride: function (ds) {
      var o = this.overrides.find(function (x) { return x.date === ds; });
      return o || { date: ds, dayType: 'Normal', reason: '' };
    },

    setOverride: function (ds, dayType) {
      var idx = this.overrides.findIndex(function (x) { return x.date === ds; });
      if (dayType === 'Normal') {
        if (idx >= 0) this.overrides.splice(idx, 1);
      } else {
        if (idx >= 0) { this.overrides[idx].dayType = dayType; }
        else { this.overrides.push({ date: ds, dayType: dayType, reason: '' }); }
      }
      var isRest = (dayType === 'Rest Day' || dayType === 'Holiday' || dayType === 'Free Day');
      this.logs.forEach(function (l) {
        if (l.date === ds) {
          if (isRest && !l.isAdhoc && l.status === 'Pending') {
            l.status = 'Skipped';
            l.notes = dayType + ' — streak protected';
          } else if (isRest && !l.isAdhoc && l.status === 'Skipped') {
            l.notes = dayType + ' — streak protected';
          } else if (!isRest && l.status === 'Skipped') {
            l.status = 'Pending';
            l.notes = '';
            l.completionTimestamp = null;
          }
        }
      });
      this._notify({ type: 'OVERRIDE_SET', date: ds });
    },

    toggleTask: function (logId) {
      var log = this.logs.find(function (l) { return l.logId === logId; });
      if (!log) return null;
      var prev = log.status;
      if (log.status === 'Completed') {
        log.status = 'Pending';
        log.completionTimestamp = null;
        if (Array.isArray(log.subtasks) && log.subtasks.length > 0 && log.subtasks.every(function (s) { return s.done; })) {
          log.subtasks.forEach(function (s) { s.done = false; });
        }
      } else {
        log.status = 'Completed';
        log.completionTimestamp = new Date().toISOString();
        if (Array.isArray(log.subtasks) && log.subtasks.length > 0) {
          log.subtasks.forEach(function (s) { s.done = true; });
        }
      }
      this._notify({ type: 'TASK_TOGGLED', logId: logId, taskId: log.taskId, status: log.status, prev: prev });
      return log;
    },

    toggleSubtask: function (logId, subId) {
      var log = this.logs.find(function (l) { return l.logId === logId; });
      if (!log || !Array.isArray(log.subtasks)) return null;
      var sub = log.subtasks.find(function (s) { return s.id === subId; });
      if (!sub) return null;
      sub.done = !sub.done;

      var allDone = log.subtasks.length > 0 && log.subtasks.every(function (s) { return s.done; });
      if (allDone) {
        log.status = 'Completed';
        log.completionTimestamp = new Date().toISOString();
      } else if (log.status === 'Completed') {
        log.status = 'Pending';
        log.completionTimestamp = null;
      }
      this._notify({ type: 'SUBTASK_TOGGLED', logId: logId, subId: subId });
      return log;
    },

    addLogSubtask: function (logId, name) {
      var clean = String(name || '').trim();
      if (!clean) return;
      var log = this.logs.find(function (l) { return l.logId === logId; });
      if (!log) return;
      if (!Array.isArray(log.subtasks)) log.subtasks = [];
      log.subtasks.push({ id: 'ST_' + Date.now() + '_' + log.subtasks.length, name: clean, done: false });
      if (log.status === 'Completed') {
        log.status = 'Pending';
        log.completionTimestamp = null;
      }
      this._notify({ type: 'SUBTASK_ADDED', logId: logId });
    },

    removeLogSubtask: function (logId, subId) {
      var log = this.logs.find(function (l) { return l.logId === logId; });
      if (!log || !Array.isArray(log.subtasks)) return;
      log.subtasks = log.subtasks.filter(function (s) { return s.id !== subId; });
      if (log.subtasks.length > 0 && log.subtasks.every(function (s) { return s.done; })) {
        log.status = 'Completed';
        if (!log.completionTimestamp) log.completionTimestamp = new Date().toISOString();
      }
      this._notify({ type: 'SUBTASK_REMOVED', logId: logId });
    },

    setLogDescription: function (logId, desc) {
      var log = this.logs.find(function (l) { return l.logId === logId; });
      if (!log) return;
      log.description = String(desc || '').trim();
      if (log.description) log.hasDescription = true;
      this._notify({ type: 'DESCRIPTION_UPDATED', logId: logId });
    },

    getRecentDescriptions: function (taskId, taskName) {
      var seen = {};
      var res = [];
      for (var i = this.logs.length - 1; i >= 0; i--) {
        var l = this.logs[i];
        var sameTask = (taskId && l.taskId === taskId) || (!taskId && l.taskName === taskName) || (l.taskName === taskName);
        var d = (l.description || '').trim();
        if (sameTask && d && !seen[d.toLowerCase()]) {
          seen[d.toLowerCase()] = true;
          res.push(d);
          if (res.length >= 6) break;
        }
      }
      return res;
    },

    addAdHoc: function (ds, name, notes, subtasks, hasDescription) {
      var parsedSubs = parseSubtasks(subtasks);
      this.logs.push({
        logId: 'ADHOC_' + Date.now(),
        date: ds, taskId: null, taskName: name,
        status: 'Pending', completionTimestamp: null,
        isAdhoc: true, notes: notes || '',
        subtasks: cloneSubtasksForLog(parsedSubs),
        hasDescription: !!hasDescription,
        description: ''
      });
      this._notify({ type: 'ADHOC_ADDED' });
    },

    // Standalone Expense: automatically takes today's date, optional category & linkedHabit
    addExpense: function (item, amount, category, linkedHabit) {
      var cleanItem = item.trim();
      var cat = (category || '').trim() || this._inferCategory(cleanItem, linkedHabit || '');
      var exp = {
        expenseId: 'E_' + Date.now(),
        date: todayStr(), // Always automatically today
        item: cleanItem,
        amount: parseFloat(amount) || 0,
        category: cat,
        linkedHabit: (linkedHabit || '').trim(),
        timestamp: new Date().toISOString()
      };
      this.expenses.unshift(exp);
      this._notify({ type: 'EXPENSE_ADDED' });
      return exp;
    },

    _inferCategory: function (itemName, linkedHabit) {
      var s = (itemName + ' ' + linkedHabit).toLowerCase();
      if (/(gym|protein|workout|fitness|whey|creatine|yoga|run|sport)/.test(s)) return 'Fitness';
      if (/(coffee|chai|tea|food|lunch|dinner|breakfast|grocer|snack|meal|milk|fruit)/.test(s)) return 'Food';
      if (/(auto|cab|uber|ola|bus|metro|train|fuel|petrol|travel|ride)/.test(s)) return 'Transport';
      if (/(book|notebook|study|course|pen|read|exam|tuition)/.test(s)) return 'Study';
      return linkedHabit ? 'Other' : 'General';
    },

    deleteExpense: function (id) {
      this.expenses = this.expenses.filter(function (e) { return e.expenseId !== id; });
      this._notify({ type: 'EXPENSE_DELETED' });
    },

    addTask: function (obj) {
      obj.taskId = 'T_' + Date.now();
      obj.createdDate = todayStr();
      obj.subtasks = parseSubtasks(obj.subtasks);
      obj.hasDescription = !!obj.hasDescription;
      this.tasks.push(obj);
      // Immediately inject into today's daily checklist if today exists
      var today = todayStr();
      var ovr = this.getOverride(today);
      var isRest = ovr && (ovr.dayType === 'Rest Day' || ovr.dayType === 'Holiday' || ovr.dayType === 'Free Day');
      var alreadyInToday = this.logs.some(function (l) { return l.date === today && l.taskId === obj.taskId; });
      if (!alreadyInToday) {
        this.logs.push({
          logId: 'L_' + today.replace(/-/g, '') + '_' + obj.taskId + '_' + Date.now(),
          date: today,
          taskId: obj.taskId,
          taskName: obj.taskName,
          status: isRest ? 'Skipped' : 'Pending',
          completionTimestamp: null,
          isAdhoc: false,
          notes: isRest ? ovr.dayType + ' — streak protected' : '',
          subtasks: cloneSubtasksForLog(obj.subtasks),
          hasDescription: !!obj.hasDescription,
          description: ''
        });
      }
      this._notify({ type: 'TASK_MASTER_ADDED' });
    },

    updateTask: function (taskId, updates) {
      var task = this.getTaskById(taskId);
      if (!task) return;
      if (updates.taskName) task.taskName = updates.taskName;
      if (updates.icon) task.icon = updates.icon;
      if (updates.targetFrequency) task.targetFrequency = updates.targetFrequency;
      task.subtasks = parseSubtasks(updates.subtasks);
      task.hasDescription = !!updates.hasDescription;

      // Sync today's log entry so changes apply immediately
      var today = todayStr();
      this.logs.forEach(function (l) {
        if (l.date === today && l.taskId === taskId) {
          l.taskName = task.taskName;
          l.hasDescription = task.hasDescription;
          var oldDoneMap = {};
          (l.subtasks || []).forEach(function (s) { oldDoneMap[s.name] = !!s.done; });
          l.subtasks = task.subtasks.map(function (s) {
            return { id: s.id, name: s.name, done: !!oldDoneMap[s.name] };
          });
        }
      });
      this._notify({ type: 'TASK_MASTER_UPDATED', taskId: taskId });
    },

    deleteTask: function (id) {
      this.tasks = this.tasks.filter(function (t) { return t.taskId !== id; });
      var today = todayStr();
      this.logs = this.logs.filter(function (l) {
        // Preserve any completed logs (today and past) - never wipe completion history
        if (l.taskId === id && l.status === 'Completed') return true;
        // Preserve all historical logs from past days
        if (l.taskId === id && l.date < today) return true;
        // Only remove today's pending/incomplete log
        return l.taskId !== id;
      });
      this._notify({ type: 'TASK_MASTER_DELETED' });
    },

    getTaskById: function (id) {
      return this.tasks.find(function (t) { return t.taskId === id; }) || null;
    },

    getStreaks: function () {
      var today = todayStr();
      var allDates = [];
      var d = new Date(today + 'T12:00:00');
      for (var i = 0; i < 60; i++) {
        allDates.unshift(
          d.getFullYear() + '-' +
          String(d.getMonth() + 1).padStart(2, '0') + '-' +
          String(d.getDate()).padStart(2, '0')
        );
        d.setDate(d.getDate() - 1);
      }

      var currentStreak = 0, bestStreak = 0, tempStreak = 0;
      for (var j = 0; j < allDates.length; j++) {
        var ds = allDates[j];
        var ovr = this.getOverride(ds);
        var isRest = ovr.dayType === 'Rest Day' || ovr.dayType === 'Holiday' || ovr.dayType === 'Free Day';
        var dayLogs = this.logs.filter(function (l) { return l.date === ds && !l.isAdhoc; });
        var completed = dayLogs.filter(function (l) { return l.status === 'Completed'; }).length;
        var success = isRest || (dayLogs.length > 0 && completed > 0);
        if (success) {
          tempStreak++;
          if (tempStreak > bestStreak) bestStreak = tempStreak;
        } else {
          if (ds < today) tempStreak = 0;
        }
      }
      currentStreak = tempStreak;
      return { current: currentStreak, best: Math.max(currentStreak, bestStreak) };
    },

    getTodaySpend: function () {
      var today = todayStr();
      return this.expenses
        .filter(function (e) { return e.date === today; })
        .reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);
    },

    getTotalSpend: function () {
      return this.expenses.reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);
    },

    exportAll: function () {
      return { Tasks_Master: this.tasks, Daily_Logs: this.logs, Day_Overrides: this.overrides, Expenses: this.expenses };
    }
  };

  // ── EXCEL BRIDGE (OpenXML 4-sheet generator) ────────────────
  var excelBridge = {
    fileHandle: null,
    syncCb: null,

    onSyncChange: function (fn) { this.syncCb = fn; },

    _notify: function (msg) {
      if (this.syncCb) this.syncCb(msg);
    },

    triggerSync: function () {
      var self = this;
      if (this.fileHandle) {
        this._writeToBound();
      } else {
        setTimeout(function () { self._notify('Auto-saved in memory'); }, 80);
      }
    },

    async bindLocalFile() {
      if (!window.showSaveFilePicker) { alert('File System Access API not supported in this browser.'); return false; }
      try {
        this.fileHandle = await window.showSaveFilePicker({
          suggestedName: 'Habit_Expense_Tracker.xlsx',
          types: [{ description: 'Excel Workbook', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }]
        });
        await this._writeToBound();
        return true;
      } catch (e) { return false; }
    },

    async _writeToBound() {
      if (!this.fileHandle) return;
      try {
        var buf = this._buildXlsx();
        var writable = await this.fileHandle.createWritable();
        await writable.write(buf);
        await writable.close();
        this._notify('Saved to ' + this.fileHandle.name);
      } catch (e) { console.warn('Write error:', e); }
    },

    downloadXlsx: function () {
      try {
        var buf = this._buildXlsx();
        var blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = 'Habit_Expense_Tracker.xlsx';
        document.body.appendChild(a); a.click();
        setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 300);
        return true;
      } catch (e) { console.error('Download error:', e); return false; }
    },

    _buildXlsx: function () {
      var data = db.exportAll();
      var zip = new _SimpleZip();

      function esc(v) {
        if (v == null) return '';
        return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      }

      function buildSheet(headers, rows) {
        var cols = headers.map(function (_, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="20" customWidth="1"/>'; }).join('');
        var xml = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>' + cols + '</cols><sheetData>';
        var all = [headers].concat(rows);
        all.forEach(function (row, ri) {
          xml += '<row r="' + (ri + 1) + '">';
          row.forEach(function (cell, ci) {
            var addr = String.fromCharCode(65 + ci) + (ri + 1);
            var v = esc(cell);
            if (ri === 0 || typeof cell === 'string') {
              xml += '<c r="' + addr + '" t="inlineStr"><is><t>' + v + '</t></is></c>';
            } else {
              xml += '<c r="' + addr + '"><v>' + v + '</v></c>';
            }
          });
          xml += '</row>';
        });
        xml += '</sheetData></worksheet>';
        return xml;
      }

      var sheet1 = buildSheet(
        ['Task ID', 'Task Name', 'Frequency', 'Created Date'],
        data.Tasks_Master.map(function (t) { return [t.taskId, t.taskName, t.targetFrequency, t.createdDate]; })
      );
      var sheet2 = buildSheet(
        ['Log ID', 'Date', 'Task ID', 'Task Name', 'Status', 'Completed At', 'Is Adhoc', 'Notes'],
        data.Daily_Logs.map(function (l) {
          var subs = Array.isArray(l.subtasks) ? l.subtasks : [];
          var subNote = subs.length ? ('Subtasks: ' + subs.filter(function (s) { return s.done; }).length + '/' + subs.length) : '';
          var combinedNotes = [l.description || '', subNote, l.notes || ''].filter(Boolean).join(' | ');
          return [l.logId, l.date, l.taskId || '', l.taskName, l.status, l.completionTimestamp || '', l.isAdhoc ? 'TRUE' : 'FALSE', combinedNotes];
        })
      );
      var sheet3 = buildSheet(
        ['Date', 'Day Type', 'Reason'],
        data.Day_Overrides.map(function (o) { return [o.date, o.dayType, o.reason || '']; })
      );
      var sheet4 = buildSheet(
        ['Expense ID', 'Date', 'Item Name', 'Amount', 'Timestamp'],
        data.Expenses.map(function (e) { return [e.expenseId, e.date, e.item || e.description || 'Expense', Number(e.amount) || 0, e.timestamp || '']; })
      );

      var ct = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>';
      var rootRels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
      var wbRels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/></Relationships>';
      var wb = '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Tasks_Master" sheetId="1" r:id="rId1"/><sheet name="Daily_Logs" sheetId="2" r:id="rId2"/><sheet name="Day_Overrides" sheetId="3" r:id="rId3"/><sheet name="Expenses" sheetId="4" r:id="rId4"/></sheets></workbook>';

      zip.add('[Content_Types].xml', ct);
      zip.add('_rels/.rels', rootRels);
      zip.add('xl/_rels/workbook.xml.rels', wbRels);
      zip.add('xl/workbook.xml', wb);
      zip.add('xl/worksheets/sheet1.xml', sheet1);
      zip.add('xl/worksheets/sheet2.xml', sheet2);
      zip.add('xl/worksheets/sheet3.xml', sheet3);
      zip.add('xl/worksheets/sheet4.xml', sheet4);
      return zip.generate();
    }
  };

  // ── SIMPLE ZIP ─────────────────────────────────────────────
  function _SimpleZip() { this.files = []; }
  _SimpleZip.prototype.add = function (name, content) {
    var enc = new TextEncoder();
    var data = enc.encode(content);
    var nameB = enc.encode(name);
    var crc = _crc32(data);
    this.files.push({ name: name, nameB: nameB, data: data, crc: crc });
  };
  _SimpleZip.prototype.generate = function () {
    var files = this.files;
    var totalSz = 0;
    files.forEach(function (f) { totalSz += 30 + f.nameB.length + f.data.length + 46 + f.nameB.length; });
    totalSz += 22;
    var buf = new ArrayBuffer(totalSz);
    var view = new DataView(buf);
    var bytes = new Uint8Array(buf);
    var off = 0, offsets = [];
    files.forEach(function (f) {
      offsets.push(off);
      view.setUint32(off, 0x04034b50, true); view.setUint16(off + 4, 20, true);
      view.setUint16(off + 6, 0x0800, true); view.setUint16(off + 8, 0, true);
      view.setUint16(off + 10, 0, true); view.setUint16(off + 12, 0, true);
      view.setUint32(off + 14, f.crc, true);
      view.setUint32(off + 18, f.data.length, true);
      view.setUint32(off + 22, f.data.length, true);
      view.setUint16(off + 26, f.nameB.length, true);
      view.setUint16(off + 28, 0, true);
      off += 30;
      bytes.set(f.nameB, off); off += f.nameB.length;
      bytes.set(f.data, off); off += f.data.length;
    });
    var cdStart = off;
    files.forEach(function (f, i) {
      view.setUint32(off, 0x02014b50, true); view.setUint16(off + 4, 20, true);
      view.setUint16(off + 6, 20, true); view.setUint16(off + 8, 0, true);
      view.setUint16(off + 10, 0x0800, true); view.setUint16(off + 12, 0, true);
      view.setUint16(off + 14, 0, true); view.setUint32(off + 16, f.crc, true);
      view.setUint32(off + 20, f.data.length, true);
      view.setUint32(off + 24, f.data.length, true);
      view.setUint16(off + 28, f.nameB.length, true);
      view.setUint16(off + 30, 0, true); view.setUint16(off + 32, 0, true);
      view.setUint16(off + 34, 0, true); view.setUint16(off + 36, 0, true);
      view.setUint32(off + 38, 0, true); view.setUint32(off + 42, offsets[i], true);
      off += 46;
      bytes.set(f.nameB, off); off += f.nameB.length;
    });
    var cdSz = off - cdStart;
    view.setUint32(off, 0x06054b50, true); view.setUint16(off + 4, 0, true);
    view.setUint16(off + 6, 0, true); view.setUint16(off + 8, files.length, true);
    view.setUint16(off + 10, files.length, true);
    view.setUint32(off + 12, cdSz, true); view.setUint32(off + 16, cdStart, true);
    view.setUint16(off + 20, 0, true);
    return buf;
  };

  var _CRC32_TABLE = (function () {
    var t = new Uint32Array(256), c;
    for (var n = 0; n < 256; n++) {
      c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c;
    }
    return t;
  })();

  function _crc32(bytes) {
    var crc = 0 ^ -1;
    for (var i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ _CRC32_TABLE[(crc ^ bytes[i]) & 0xFF];
    return (crc ^ -1) >>> 0;
  }

  // ── ANALYTICS ENGINE ──────────────────────────────────────
  var analytics = {
    _canvas: function (id) {
      var c = document.getElementById(id);
      if (!c) return null;
      var w = c.parentElement ? c.parentElement.clientWidth : (c.width || 600);
      c.width = Math.max(w, 200);
      var ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      return { ctx: ctx, w: c.width, h: c.height };
    },

    drawHeatmap: function (id) {
      var r = this._canvas(id);
      if (!r) return;
      var ctx = r.ctx, W = r.w, H = r.h;
      var today = todayStr();
      var cols = 13, rows = 7;
      var cellW = (W - 30) / cols, cellH = (H - 14) / rows;
      var days = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
      days.forEach(function (d, i) {
        ctx.fillStyle = '#4B6180'; ctx.font = '9px sans-serif'; ctx.textAlign = 'right';
        ctx.fillText(d, 26, (i + 0.75) * cellH + 7);
      });
      for (var col = 0; col < cols; col++) {
        for (var row = 0; row < rows; row++) {
          var daysAgo = (cols - 1 - col) * 7 + (6 - row);
          var d2 = new Date(today + 'T12:00:00');
          d2.setDate(d2.getDate() - daysAgo);
          var ds2 = d2.getFullYear() + '-' + String(d2.getMonth() + 1).padStart(2, '0') + '-' + String(d2.getDate()).padStart(2, '0');
          var logs = db.logs.filter(function (l) { return l.date === ds2 && !l.isAdhoc; });
          var done = logs.filter(function (l) { return l.status === 'Completed'; }).length;
          var total = logs.length;
          var ovr = db.getOverride(ds2);
          var isRest = ovr.dayType !== 'Normal';
          var rate = total > 0 ? done / total : 0;
          var color;
          if (isRest) color = 'rgba(239, 68, 68, 0.45)'; // Glowy red-tinted rest indicator
          else if (rate >= 0.8) color = '#2563EB';
          else if (rate >= 0.5) color = 'rgba(37,99,235,0.6)';
          else if (rate > 0) color = 'rgba(37,99,235,0.25)';
          else color = 'rgba(255,255,255,0.04)';
          var x = 30 + col * cellW + 1, y = row * cellH + 7 + 1;
          ctx.fillStyle = color;
          var r2 = 2, rw = cellW - 3, rh = cellH - 3;
          ctx.beginPath(); ctx.moveTo(x + r2, y); ctx.lineTo(x + rw - r2, y);
          ctx.quadraticCurveTo(x + rw, y, x + rw, y + r2); ctx.lineTo(x + rw, y + rh - r2);
          ctx.quadraticCurveTo(x + rw, y + rh, x + rw - r2, y + rh); ctx.lineTo(x + r2, y + rh);
          ctx.quadraticCurveTo(x, y + rh, x, y + rh - r2); ctx.lineTo(x, y + r2);
          ctx.quadraticCurveTo(x, y, x + r2, y); ctx.closePath(); ctx.fill();
        }
      }
    },

    drawBars: function (id) {
      var r = this._canvas(id);
      if (!r) return;
      var ctx = r.ctx, W = r.w, H = r.h;
      var weeks = ['Wk -3', 'Wk -2', 'Wk -1', 'This Wk'];
      var today = todayStr();
      var rates = weeks.map(function (_, i) {
        var offset = (3 - i) * 7;
        var total = 0, done = 0;
        for (var d = 0; d < 7; d++) {
          var dt = new Date(today + 'T12:00:00');
          dt.setDate(dt.getDate() - offset + d);
          var ds3 = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
          var logs = db.logs.filter(function (l) { return l.date === ds3 && !l.isAdhoc; });
          total += logs.length;
          done += logs.filter(function (l) { return l.status === 'Completed'; }).length;
        }
        return total > 0 ? Math.round((done / total) * 100) : 0;
      });
      var padX = 30, padY = 28, bw = 34;
      var step = (W - padX * 2) / weeks.length;
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fillRect(padX, padY, W - padX * 2, H - padY * 2);
      rates.forEach(function (rate, i) {
        var x = padX + i * step + (step - bw) / 2;
        var bh = Math.max(2, (rate / 100) * (H - padY * 2));
        var y = H - padY - bh;
        var grad = ctx.createLinearGradient(0, y, 0, H - padY);
        grad.addColorStop(0, '#2563EB');
        grad.addColorStop(1, '#153580');
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, bw, bh, 4) : ctx.rect(x, y, bw, bh);
        ctx.fill();
        ctx.fillStyle = '#E2E8F0'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(rate + '%', x + bw / 2, y - 5);
        ctx.fillStyle = '#4B6180'; ctx.font = '9px sans-serif';
        ctx.fillText(weeks[i], x + bw / 2, H - padY + 14);
      });
    },

    drawTrend: function (id) {
      var r = this._canvas(id);
      if (!r) return;
      var ctx = r.ctx, W = r.w, H = r.h;
      var today = todayStr();
      var pts = [];
      for (var i = 13; i >= 0; i--) {
        var d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() - i);
        var ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        var total = db.expenses.filter(function (e) { return e.date === ds; })
          .reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);
        pts.push({ x: 0, y: 0, total: total, label: (d.getMonth() + 1) + '/' + d.getDate() });
      }
      var padX = 40, padY = 28;
      var plotW = W - padX * 2, plotH = H - padY * 2;
      var maxV = Math.max.apply(null, pts.map(function (p) { return p.total; }).concat([30]));
      pts.forEach(function (p, i) {
        p.x = padX + (i / (pts.length - 1)) * plotW;
        p.y = H - padY - (p.total / maxV) * plotH;
      });
      // Gradient fill under curve with a touch of glowy red + blue
      ctx.beginPath(); ctx.moveTo(pts[0].x, H - padY);
      pts.forEach(function (p) { ctx.lineTo(p.x, p.y); });
      ctx.lineTo(pts[pts.length - 1].x, H - padY); ctx.closePath();
      var grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, 'rgba(239,68,68,0.22)');
      grad.addColorStop(0.6, 'rgba(37,99,235,0.12)');
      grad.addColorStop(1, 'rgba(37,99,235,0)');
      ctx.fillStyle = grad; ctx.fill();

      // Trend line
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      pts.forEach(function (p) { ctx.lineTo(p.x, p.y); });
      ctx.strokeStyle = '#EF4444'; ctx.lineWidth = 2.2; ctx.stroke();

      // Points & glow
      pts.forEach(function (p, i) {
        ctx.beginPath(); ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = p.total > 0 ? '#EF4444' : '#1F2D42'; ctx.fill();
        if (i % 2 === 0) {
          ctx.fillStyle = '#4B6180'; ctx.font = '9px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(p.label, p.x, H - padY + 14);
        }
        if (p.total > 0) {
          ctx.fillStyle = '#F87171'; ctx.font = '9px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText('₹' + p.total.toFixed(0), p.x, p.y - 8);
        }
      });
    }
  };

  // ── APP UI ─────────────────────────────────────────────────
  var ui = {
    tab: 'today',
    selDate: todayStr(),
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(),
    widgetStyle: 'android',
    expenseFilter: 'All',
    expandedLogs: {},

    init: function () {
      this._bindNav();
      this._bindTopBar();
      this._bindModals();
      this._bindSync();

      if (window.location.hash === '#widgets' || window.location.hash === '#widget' || window.location.search.indexOf('widget') !== -1) {
        document.body.classList.add('widget-standalone-mode');
        this.switchTab('widgets');
      }

      var self = this;
      window.addEventListener('hashchange', function () {
        if (window.location.hash === '#widgets' || window.location.hash === '#widget') {
          document.body.classList.add('widget-standalone-mode');
          self.switchTab('widgets');
        }
      });

      db.subscribe(function (evt) {
        ui._onDbChange(evt);
      });

      this._render();
      this._updateHeader();
    },

    switchTab: function (tabName) {
      this.tab = tabName;
      document.querySelectorAll('.bottom-nav-item').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-tab') === tabName);
      });
      document.querySelectorAll('[data-drawer-tab]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-drawer-tab') === tabName);
      });
      document.querySelectorAll('.view-container').forEach(function (v) {
        v.classList.toggle('active', v.id === 'view-' + tabName);
      });
      this._updateHeader();
      this._render();
    },

    _onDbChange: function (evt) {
      this._updateHeader();
      this._render();
      excelBridge.triggerSync();
    },

    _updateHeader: function () {
      var backBtn = document.getElementById('btn-header-back');
      var iconTile = document.getElementById('header-icon-tile');
      var titleEl = document.getElementById('header-view-title');
      var subEl = document.getElementById('header-view-sub');
      var calNav = document.getElementById('header-cal-nav');
      var calMonthEl = document.getElementById('hdr-cal-month');

      var showBack = (this.tab === 'calendar' || this.tab === 'widgets');
      if (backBtn) backBtn.style.display = showBack ? 'flex' : 'none';
      if (iconTile) iconTile.style.display = (this.tab === 'calendar') ? 'none' : 'flex';
      if (calNav) calNav.style.display = (this.tab === 'calendar') ? 'flex' : 'none';

      var icons = {
        today: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
        expenses: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="13" rx="2.5"/><path d="M2 10h20"/><path d="M16 14h2"/></svg>',
        analytics: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="6" y1="19" x2="6" y2="12"/><line x1="12" y1="19" x2="12" y2="5"/><line x1="18" y1="19" x2="18" y2="9"/></svg>',
        widgets: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>'
      };
      if (iconTile && icons[this.tab]) iconTile.innerHTML = icons[this.tab];

      if (this.tab === 'today') {
        var todaySub = new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'short' });
        if (titleEl) titleEl.textContent = 'Today';
        if (subEl) subEl.textContent = todaySub;
      } else if (this.tab === 'expenses') {
        if (titleEl) titleEl.textContent = 'Expenses';
        if (subEl) subEl.textContent = 'Habit-linked and general spending';
      } else if (this.tab === 'analytics') {
        if (titleEl) titleEl.textContent = 'Analytics';
        if (subEl) subEl.textContent = 'Consistency and spending, last 16 weeks';
      } else if (this.tab === 'calendar') {
        if (titleEl) titleEl.textContent = 'History';
        if (subEl) subEl.textContent = 'View and log past habits';
        if (calMonthEl) {
          calMonthEl.textContent = new Date(this.calYear, this.calMonth, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
        }
      } else if (this.tab === 'widgets') {
        if (titleEl) titleEl.textContent = 'Widgets';
        if (subEl) subEl.textContent = 'Home screen widgets & quick actions';
      }
    },

    _render: function () {
      switch (this.tab) {
        case 'today': this._renderToday(); break;
        case 'calendar': this._renderCalendar(); break;
        case 'expenses': this._renderExpenses(); break;
        case 'analytics': this._renderAnalytics(); break;
        case 'widgets': this._renderWidgets(); break;
      }
    },

    _bindNav: function () {
      document.querySelectorAll('.bottom-nav-item').forEach(function (btn) {
        btn.addEventListener('click', function () {
          ui.switchTab(btn.getAttribute('data-tab'));
        });
      });
    },

    _bindTopBar: function () {
      // Sandwich Drawer Controls
      var menuToggle = document.getElementById('btn-menu-toggle');
      var menuClose = document.getElementById('btn-menu-close');
      var drawer = document.getElementById('sandwich-drawer');
      var backdrop = document.getElementById('sandwich-backdrop');

      var openDrawer = function () {
        if (drawer) drawer.classList.add('open');
        if (backdrop) backdrop.classList.add('open');
      };
      var closeDrawer = function () {
        if (drawer) drawer.classList.remove('open');
        if (backdrop) backdrop.classList.remove('open');
      };

      if (menuToggle) menuToggle.addEventListener('click', openDrawer);
      if (menuClose) menuClose.addEventListener('click', closeDrawer);
      if (backdrop) backdrop.addEventListener('click', closeDrawer);

      var backBtn = document.getElementById('btn-header-back');
      if (backBtn) backBtn.addEventListener('click', function () { ui.switchTab('today'); });

      var hdrPrev = document.getElementById('hdr-cal-prev');
      if (hdrPrev) hdrPrev.addEventListener('click', function () {
        ui.calMonth--;
        if (ui.calMonth < 0) { ui.calMonth = 11; ui.calYear--; }
        ui._updateHeader();
        ui._renderCalendar();
      });
      var hdrNext = document.getElementById('hdr-cal-next');
      if (hdrNext) hdrNext.addEventListener('click', function () {
        ui.calMonth++;
        if (ui.calMonth > 11) { ui.calMonth = 0; ui.calYear++; }
        ui._updateHeader();
        ui._renderCalendar();
      });

      // Drawer navigation for Calendar & Widgets
      var navCalBtn = document.getElementById('btn-nav-calendar');
      if (navCalBtn) navCalBtn.addEventListener('click', function () {
        closeDrawer();
        ui.switchTab('calendar');
      });
      var navWidgetsBtn = document.getElementById('btn-nav-widgets');
      if (navWidgetsBtn) navWidgetsBtn.addEventListener('click', function () {
        closeDrawer();
        ui.switchTab('widgets');
      });

      // Theme Toggle (Light / Dark)
      var themeBtn = document.getElementById('btn-theme-toggle');
      var applyTheme = function (theme) {
        document.documentElement.setAttribute('data-theme', theme);
        localStorage.setItem('habittrack_theme', theme);
        var subEl = document.getElementById('theme-sub-label');
        var pillEl = document.getElementById('theme-switch-pill');
        var iconBox = document.getElementById('theme-icon-box');
        var metaTheme = document.querySelector('meta[name="theme-color"]');
        if (subEl) subEl.textContent = theme === 'light' ? 'Light is on. Switch to dark' : 'Dark is on. Switch to light';
        if (pillEl) pillEl.classList.toggle('on', theme === 'dark');
        if (metaTheme) metaTheme.setAttribute('content', theme === 'light' ? '#F6F7FB' : '#08091A');
        if (iconBox) {
          iconBox.innerHTML = theme === 'light'
            ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>'
            : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
        }
      };
      var savedTheme = localStorage.getItem('habittrack_theme') || 'dark';
      applyTheme(savedTheme);
      if (themeBtn) {
        themeBtn.addEventListener('click', function () {
          var cur = document.documentElement.getAttribute('data-theme') || 'dark';
          applyTheme(cur === 'light' ? 'dark' : 'light');
        });
      }

      var dlBtn = document.getElementById('btn-download-xlsx');
      if (dlBtn) dlBtn.addEventListener('click', function () {
        closeDrawer();
        excelBridge.downloadXlsx();
        ui._toast('Exported 4-sheet Habit_Expense_Tracker.xlsx', 'success');
      });

      var bindBtn = document.getElementById('btn-bind-file');
      if (bindBtn) bindBtn.addEventListener('click', async function () {
        closeDrawer();
        var ok = await excelBridge.bindLocalFile();
        if (ok) ui._toast('Bound to local disk file for auto-saving!', 'success');
        else ui._toast('Bind cancelled or not supported.', 'info');
      });

      var impBtn = document.getElementById('btn-import-modal');
      if (impBtn) impBtn.addEventListener('click', function () {
        closeDrawer();
        ui._openModal('modal-import');
      });

      var habBtn = document.getElementById('btn-manage-master');
      if (habBtn) habBtn.addEventListener('click', function () {
        closeDrawer();
        ui._renderMasterModal();
        ui._openModal('modal-master-tasks');
      });

      var resetBtn = document.getElementById('btn-reset-data');
      if (resetBtn) resetBtn.addEventListener('click', function () {
        closeDrawer();
        if (confirm('Clear all habits & expenses to start fresh from Day 0?')) {
          localStorage.clear();
          localStorage.setItem('ht_clean_v3', 'true');
          db.tasks = [];
          db.logs = [];
          db.overrides = [];
          db.expenses = [];
          db._saveAll();
          ui._render();
          ui._toast('All data cleared. Streaks started from Day 0.', 'info');
        }
      });
    },

    _bindSync: function () {
      excelBridge.onSyncChange(function (msg) {
        var pill = document.getElementById('sync-status-pill');
        var lbl = document.getElementById('sync-time-label');
        if (pill) { pill.className = 'sync-pill synced'; pill.innerHTML = '<span class="sync-dot active"></span> Excel Synced'; }
        if (lbl) lbl.textContent = msg;
      });
    },

    _bindModals: function () {
      // Close on overlay click or ×
      document.querySelectorAll('.modal-overlay').forEach(function (ov) {
        ov.addEventListener('click', function (e) {
          if (e.target === ov || e.target.classList.contains('btn-modal-close') || e.target.closest('.btn-modal-close')) {
            ov.classList.remove('show');
          }
        });
      });

      // Ad-Hoc form
      var adhocForm = document.getElementById('form-adhoc-task');
      if (adhocForm) adhocForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var date = document.getElementById('adhoc-date-input').value;
        var name = document.getElementById('adhoc-name-input').value.trim();
        var notes = document.getElementById('adhoc-notes-input').value;
        var subsEl = document.getElementById('adhoc-subtasks-input');
        var hasDescEl = document.getElementById('adhoc-has-desc');
        if (name) {
          db.addAdHoc(date || todayStr(), name, notes, subsEl ? subsEl.value : '', hasDescEl ? hasDescEl.checked : false);
          ui._closeModal('modal-adhoc');
          adhocForm.reset();
          ui._toast('Ad-hoc task added for today!', 'success');
        }
      });

      // Activity Description modal form ("What did you do?")
      var descForm = document.getElementById('form-task-description');
      if (descForm) descForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var logId = document.getElementById('desc-log-id').value;
        var val = document.getElementById('desc-modal-input').value;
        db.setLogDescription(logId, val);
        ui._closeModal('modal-task-description');
        ui._toast(val.trim() ? 'Activity description saved!' : 'Description cleared.', 'success');
      });
      var clearDescBtn = document.getElementById('btn-clear-desc');
      if (clearDescBtn) clearDescBtn.addEventListener('click', function () {
        var inp = document.getElementById('desc-modal-input');
        if (inp) { inp.value = ''; inp.focus(); }
      });

      // Quick Expense modal form (Item, Amount, Category, Optional Habit Link)
      var expForm = document.getElementById('form-add-expense');
      if (expForm) expForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var item = document.getElementById('exp-item-input').value;
        var amount = parseFloat(document.getElementById('exp-amount-input').value);
        var catEl = document.getElementById('exp-category-input');
        var linkEl = document.getElementById('exp-habit-link-input');
        if (item.trim() && amount > 0) {
          db.addExpense(item, amount, catEl ? catEl.value : '', linkEl ? linkEl.value : '');
          ui._closeModal('modal-expense');
          expForm.reset();
          ui._toast('Logged ₹' + amount.toFixed(0) + ' for ' + item.trim(), 'success');
        }
      });

      // Import dropzone
      var dropzone = document.getElementById('excel-dropzone');
      var fileInput = document.getElementById('excel-file-input');
      if (dropzone && fileInput) {
        dropzone.addEventListener('click', function () { fileInput.click(); });
        dropzone.addEventListener('dragover', function (e) { e.preventDefault(); dropzone.style.borderColor = '#3B82F6'; });
        dropzone.addEventListener('dragleave', function () { dropzone.style.borderColor = ''; });
        dropzone.addEventListener('drop', function (e) {
          e.preventDefault(); dropzone.style.borderColor = '';
          if (e.dataTransfer.files[0]) ui._importFile(e.dataTransfer.files[0]);
        });
        fileInput.addEventListener('change', function () {
          if (fileInput.files[0]) ui._importFile(fileInput.files[0]);
        });
      }
    },

    _importFile: function (file) {
      if (file.name.endsWith('.json')) {
        var reader = new FileReader();
        reader.onload = function (e) {
          try {
            var data = JSON.parse(e.target.result);
            if (data.Tasks_Master) db.tasks = data.Tasks_Master;
            if (data.Daily_Logs) db.logs = data.Daily_Logs;
            if (data.Day_Overrides) db.overrides = data.Day_Overrides;
            if (data.Expenses) db.expenses = data.Expenses;
            db._notify({ type: 'IMPORT' });
            ui._closeModal('modal-import');
            ui._toast('Restored data successfully!', 'success');
          } catch (err) { ui._toast('Import failed: invalid JSON.', 'error'); }
        };
        reader.readAsText(file);
      } else {
        ui._toast('Upload a JSON backup file.', 'info');
      }
    },

    _openModal: function (id, prefillHabitName) {
      var el = document.getElementById(id);
      if (!el) return;
      el.classList.add('show');
      if (id === 'modal-expense') {
        var dateEl = document.getElementById('modal-today-date-text');
        if (dateEl) dateEl.textContent = todayStr();
        var itemInp = document.getElementById('exp-item-input');
        if (itemInp) { itemInp.value = ''; setTimeout(function () { itemInp.focus(); }, 100); }
        var amtInp = document.getElementById('exp-amount-input');
        if (amtInp) amtInp.value = '';
        var linkSel = document.getElementById('exp-habit-link-input');
        if (linkSel) {
          var opts = '<option value="">General (not linked)</option>' +
            db.tasks.map(function (t) {
              return '<option value="' + escHtml(t.taskName) + '">' + escHtml(t.taskName) + '</option>';
            }).join('');
          linkSel.innerHTML = opts;
          linkSel.value = prefillHabitName || '';
        }
      }
    },

    _closeModal: function (id) { var el = document.getElementById(id); if (el) el.classList.remove('show'); },

    _toast: function (msg, type) {
      var c = document.getElementById('toast-container');
      if (!c) return;
      var t = document.createElement('div');
      t.className = 'toast-msg toast-' + (type || 'info');
      t.textContent = msg;
      c.appendChild(t);
      setTimeout(function () {
        t.classList.add('fade-out');
        setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 350);
      }, 2600);
    },

    // ── TODAY VIEW ───────────────────────────────────────────
    _renderToday: function () {
      var con = document.getElementById('view-today');
      if (!con) return;
      var today = todayStr();
      var logs = db.getLogsForDate(today);
      var ovr = db.getOverride(today);
      var regular = logs.filter(function (l) { return !l.isAdhoc; });
      var adhoc = logs.filter(function (l) { return l.isAdhoc; });
      var done = regular.filter(function (l) { return l.status === 'Completed'; }).length;
      var pct = regular.length > 0 ? Math.round((done / regular.length) * 100) : 0;
      var st = db.getStreaks();
      var todaySpend = db.getTodaySpend();
      var isRest = ovr.dayType !== 'Normal';

      var circ = 2 * Math.PI * 31;
      var offset = circ - (pct / 100) * circ;

      // Summary line for hero card (shows active subtask progress if any, else remaining)
      var activeSubLog = regular.find(function (l) {
        return Array.isArray(l.subtasks) && l.subtasks.length > 0 && l.status !== 'Completed';
      });
      var heroSubText;
      if (isRest) {
        heroSubText = ovr.dayType + ' active · streak protected';
      } else if (activeSubLog) {
        var sDone = activeSubLog.subtasks.filter(function (s) { return s.done; }).length;
        heroSubText = activeSubLog.taskName + ': ' + sDone + ' of ' + activeSubLog.subtasks.length + ' steps done';
      } else if (regular.length === 0) {
        heroSubText = 'Tap Manage to add your daily habits';
      } else if (pct === 100) {
        heroSubText = 'All habits completed today!';
      } else {
        heroSubText = (regular.length - done) + ' remaining today';
      }

      con.innerHTML =
        '<div class="hero-ring-card">' +
          '<div class="ring-wrap">' +
            '<svg class="ring-svg" viewBox="0 0 78 78">' +
              '<circle class="ring-track" cx="39" cy="39" r="31"/>' +
              '<circle class="ring-arc" cx="39" cy="39" r="31" stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '"/>' +
            '</svg>' +
            '<div class="ring-center"><span class="ring-pct">' + pct + '%</span></div>' +
          '</div>' +
          '<div class="hero-meta">' +
            '<div class="hero-title">' + done + ' of ' + regular.length + ' habits</div>' +
            '<div class="hero-sub">' + escHtml(heroSubText) + '</div>' +
            '<div class="hero-pills">' +
              '<span class="pill-gold">' + st.current + 'd streak</span>' +
              '<span class="pill-neutral">₹' + Math.round(todaySpend).toLocaleString('en-IN') + '</span>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="section-head-row">' +
          '<div style="display:flex;align-items:center;gap:6px;">' +
            '<h2 class="section-heading">Recurring habits</h2>' +
            '<button type="button" class="btn-soft-link" id="btn-add-recurring" title="Manage recurring habits">⚙ Manage</button>' +
          '</div>' +
          '<button type="button" class="btn-gold-outline" id="btn-adhoc-open">+ Today only</button>' +
        '</div>' +

        '<div class="task-cards-list">' +
          (regular.length > 0
            ? regular.map(function (l) { return ui._taskCardHtml(l, false); }).join('')
            : '<div class="task-card" id="btn-add-recurring-empty"><div class="task-card-main"><div class="task-card-info"><div class="task-name">No recurring habits yet</div><div class="task-subtitle">Tap here to create your daily habits &amp; steps</div></div></div></div>') +
        '</div>' +

        (adhoc.length > 0
          ? '<div class="adhoc-section">' +
              '<div class="section-head-row">' +
                '<h2 class="section-heading">Today only</h2>' +
                '<span class="pill-gold">' + adhoc.length + ' task' + (adhoc.length > 1 ? 's' : '') + '</span>' +
              '</div>' +
              '<div class="task-cards-list">' +
                adhoc.map(function (l) { return ui._taskCardHtml(l, true); }).join('') +
              '</div>' +
            '</div>'
          : '');

      ui._bindTaskCardEvents(con);

      var adhocBtn = con.querySelector('#btn-adhoc-open');
      if (adhocBtn) adhocBtn.addEventListener('click', function () {
        var inp = document.getElementById('adhoc-date-input');
        if (inp) inp.value = today;
        ui._openModal('modal-adhoc');
      });

      var openRecurringModal = function () {
        ui._renderMasterModal();
        ui._openModal('modal-master-tasks');
      };
      var addRecBtn = con.querySelector('#btn-add-recurring');
      if (addRecBtn) addRecBtn.addEventListener('click', openRecurringModal);
      var emptyRec = con.querySelector('#btn-add-recurring-empty');
      if (emptyRec) emptyRec.addEventListener('click', openRecurringModal);
    },

    _openDescriptionModal: function (logId) {
      var log = db.logs.find(function (l) { return l.logId === logId; });
      if (!log) return;
      var idEl = document.getElementById('desc-log-id');
      var nameEl = document.getElementById('desc-modal-task-name');
      var inpEl = document.getElementById('desc-modal-input');
      var recentWrap = document.getElementById('desc-recent-wrap');
      var recentChips = document.getElementById('desc-recent-chips');
      if (idEl) idEl.value = log.logId;
      if (nameEl) nameEl.textContent = log.taskName + ' (' + log.date + ')';
      if (inpEl) inpEl.value = log.description || '';

      var recents = db.getRecentDescriptions(log.taskId, log.taskName);
      if (recentWrap && recentChips) {
        if (recents.length > 0) {
          recentWrap.style.display = 'block';
          recentChips.innerHTML = recents.map(function (txt) {
            return '<button type="button" class="desc-chip" data-val="' + escHtml(txt) + '">' + escHtml(txt) + '</button>';
          }).join('');
          recentChips.querySelectorAll('.desc-chip').forEach(function (chip) {
            chip.onclick = function () {
              if (inpEl) {
                inpEl.value = chip.getAttribute('data-val');
                inpEl.focus();
              }
            };
          });
        } else {
          recentWrap.style.display = 'none';
          recentChips.innerHTML = '';
        }
      }
      ui._openModal('modal-task-description');
      if (inpEl) setTimeout(function () { inpEl.focus(); }, 100);
    },

    _bindTaskCardEvents: function (con) {
      con.querySelectorAll('.task-circle-btn, .step-ring-btn').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          db.toggleTask(btn.getAttribute('data-log-id'));
        });
      });

      con.querySelectorAll('.task-card[data-log-id]').forEach(function (card) {
        card.addEventListener('click', function () {
          var lid = card.getAttribute('data-log-id');
          if (card.getAttribute('data-has-subtasks') === '1') {
            ui.expandedLogs[lid] = ui.expandedLogs[lid] === false ? true : false;
            ui._render();
          } else {
            db.toggleTask(lid);
          }
        });
      });

      con.querySelectorAll('.btn-card-desc, .task-right-desc').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          ui._openDescriptionModal(btn.getAttribute('data-log-id'));
        });
      });

      con.querySelectorAll('.btn-card-exp').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          ui._openModal('modal-expense', btn.getAttribute('data-habit-name') || '');
        });
      });

      con.querySelectorAll('.subtask-row').forEach(function (row) {
        row.addEventListener('click', function (e) {
          e.stopPropagation();
          if (e.target.closest('.subtask-del-btn')) return;
          db.toggleSubtask(row.getAttribute('data-log-id'), row.getAttribute('data-sub-id'));
        });
      });

      con.querySelectorAll('.subtask-del-btn').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          db.removeLogSubtask(btn.getAttribute('data-log-id'), btn.getAttribute('data-sub-id'));
        });
      });

      con.querySelectorAll('.subtask-add-inline').forEach(function (wrap) {
        wrap.addEventListener('click', function (e) { e.stopPropagation(); });
        var inp = wrap.querySelector('.subtask-add-input');
        var addBtn = wrap.querySelector('.subtask-add-btn');
        var submitSub = function () {
          if (inp && inp.value.trim()) {
            db.addLogSubtask(wrap.getAttribute('data-log-id'), inp.value.trim());
          }
        };
        if (addBtn) addBtn.addEventListener('click', function (e) { e.stopPropagation(); submitSub(); });
        if (inp) inp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submitSub(); }
        });
      });
    },

    _taskCardHtml: function (log, isAdhoc) {
      var isAd = isAdhoc || log.isAdhoc;
      var tm = !isAd ? db.getTaskById(log.taskId) : null;
      var done = log.status === 'Completed';
      var skip = log.status === 'Skipped';
      var icon = tm ? (tm.icon || '') : '';
      var hasDescOpt = !!(log.hasDescription || (tm && tm.hasDescription));
      var descText = (log.description || '').trim();
      var subs = Array.isArray(log.subtasks) ? log.subtasks : [];
      var hasSubs = subs.length > 0;
      var subDone = subs.filter(function (s) { return s.done; }).length;
      var isExpanded = hasSubs && (ui.expandedLogs[log.logId] !== false);

      // Left control: step ring if subtasks exist, else circle check
      var leftControlHtml;
      if (hasSubs) {
        var r = 12;
        var c = 2 * Math.PI * r;
        var off = c - ((subDone / subs.length) * c);
        var allSubDone = (subDone === subs.length);
        leftControlHtml =
          '<button type="button" class="step-ring-btn" data-log-id="' + log.logId + '" title="Toggle all steps">' +
            '<svg class="step-ring-svg" viewBox="0 0 30 30">' +
              '<circle class="step-ring-track" cx="15" cy="15" r="' + r + '"/>' +
              '<circle class="step-ring-arc' + (allSubDone ? ' done' : '') + '" cx="15" cy="15" r="' + r + '" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"/>' +
            '</svg>' +
            '<span class="step-ring-label' + (allSubDone ? ' done' : '') + '">' + subDone + '/' + subs.length + '</span>' +
          '</button>';
      } else {
        leftControlHtml =
          '<button type="button" class="task-circle-btn' + (done ? ' checked' : '') + (skip ? ' skipped' : '') + '" data-log-id="' + log.logId + '">' +
            (done ? '✓' : skip ? '⏸' : '') +
          '</button>';
      }

      // Subtitle text
      var subtitleParts = [];
      if (hasSubs) {
        subtitleParts.push(subDone + ' of ' + subs.length + ' steps');
      } else if (done && log.completionTimestamp) {
        subtitleParts.push('Done at ' + new Date(log.completionTimestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
      }
      if (descText) {
        subtitleParts.push(descText);
      } else if (!hasSubs && !done && hasDescOpt) {
        subtitleParts.push('Tap icon to add description');
      } else if (skip && log.notes) {
        subtitleParts.push(log.notes);
      } else if (!hasSubs && !done && log.notes) {
        subtitleParts.push(log.notes);
      }
      var subtitleStr = subtitleParts.join(' · ');

      // Right action icon
      var rightHtml;
      if (hasSubs) {
        rightHtml = '<span class="task-right-icon">' + (isExpanded ? '⌃' : '⌄') + '</span>';
      } else {
        var rightGlyph = (icon && icon !== '⭐') ? escHtml(icon) : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>';
        rightHtml = '<button type="button" class="task-right-icon task-right-desc" data-log-id="' + log.logId + '" title="Add description">' + rightGlyph + '</button>';
      }

      // Expanded subtasks + bottom action buttons (+ Expense, Add description)
      var expandedHtml = '';
      if (hasSubs && isExpanded) {
        expandedHtml =
          '<div class="subtasks-panel">' +
            subs.map(function (s) {
              return '<div class="subtask-row" data-log-id="' + log.logId + '" data-sub-id="' + s.id + '">' +
                '<button type="button" class="subtask-check' + (s.done ? ' done' : '') + '">' + (s.done ? '✓' : '') + '</button>' +
                '<span class="subtask-name' + (s.done ? ' done' : '') + '">' + escHtml(s.name) + '</span>' +
                '<button type="button" class="subtask-del-btn" data-log-id="' + log.logId + '" data-sub-id="' + s.id + '" title="Remove">✕</button>' +
              '</div>';
            }).join('') +
            '<div class="subtask-add-inline" data-log-id="' + log.logId + '">' +
              '<input type="text" class="subtask-add-input" placeholder="+ Add step...">' +
              '<button type="button" class="subtask-add-btn">Add</button>' +
            '</div>' +
          '</div>' +
          '<div class="card-actions-row">' +
            '<button type="button" class="btn-card-gold btn-card-exp" data-habit-name="' + escHtml(log.taskName) + '">+ Expense</button>' +
            '<button type="button" class="btn-card-outline btn-card-desc" data-log-id="' + log.logId + '">' + (descText ? 'Edit description' : 'Add description') + '</button>' +
          '</div>';
      }

      return '<div class="task-card' + (done ? ' is-completed' : '') + (skip ? ' is-skipped' : '') + (isExpanded ? ' is-expanded' : '') + '" data-log-id="' + log.logId + '" data-has-subtasks="' + (hasSubs ? '1' : '0') + '">' +
        '<div class="task-card-main">' +
          '<div class="task-card-left">' +
            leftControlHtml +
            '<div class="task-card-info">' +
              '<div class="task-title-line">' +
                '<span class="task-name' + (done ? ' strikethrough' : '') + '">' + escHtml(log.taskName) + '</span>' +
                (isAd ? '<span class="adhoc-tag">Today only</span>' : '') +
              '</div>' +
              (subtitleStr ? '<div class="task-subtitle' + (skip ? ' muted' : '') + '">' + escHtml(subtitleStr) + '</div>' : '') +
            '</div>' +
          '</div>' +
          rightHtml +
        '</div>' +
        expandedHtml +
      '</div>';
    },

    // ── CALENDAR & HISTORY VIEW ──────────────────────────────
    _renderCalendar: function () {
      var con = document.getElementById('view-calendar');
      if (!con) return;
      var yr = this.calYear, mo = this.calMonth;
      var rawFirst = new Date(yr, mo, 1).getDay(); // 0=Sun..6=Sat
      var firstMonOffset = (rawFirst + 6) % 7;     // Monday-first
      var daysInMo = new Date(yr, mo + 1, 0).getDate();
      var selLogs = db.getLogsForDate(this.selDate);
      var selOvr = db.getOverride(this.selDate);
      var isSelRest = selOvr.dayType !== 'Normal';
      var selDone = selLogs.filter(function (l) { return l.status === 'Completed'; }).length;
      var selSpend = db.expenses.filter(function (e) { return e.date === ui.selDate; })
        .reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);

      var calDays = Array(firstMonOffset).fill('<div class="cal-day empty"></div>').join('');
      for (var d = 1; d <= daysInMo; d++) {
        var ds = yr + '-' + String(mo + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
        var ovr = db.getOverride(ds);
        var isRest = ovr.dayType !== 'Normal';
        var dayLogs = db.logs.filter(function (l) { return l.date === ds && !l.isAdhoc; });
        var doneCt = dayLogs.filter(function (l) { return l.status === 'Completed'; }).length;
        var ratio = dayLogs.length > 0 ? (doneCt / dayLogs.length) : 0;
        var lvlCls = '';
        if (isRest) lvlCls = ' day-rest';
        else if (ratio >= 0.85) lvlCls = ' lvl-4';
        else if (ratio >= 0.55) lvlCls = ' lvl-3';
        else if (ratio >= 0.25) lvlCls = ' lvl-2';
        else if (doneCt > 0) lvlCls = ' lvl-1';
        var isSel = ds === this.selDate;

        calDays += '<button type="button" class="cal-day' + lvlCls + (isSel ? ' selected' : '') + '" data-date="' + ds + '">' + d + '</button>';
      }

      var selDateFormatted = new Date(this.selDate + 'T12:00:00').toLocaleDateString('en-US', {
        weekday: 'long', day: 'numeric', month: 'short'
      });
      var today = todayStr();

      con.innerHTML =
        '<div class="calendar-card">' +
          '<div class="calendar-weekdays"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div>' +
          '<div class="calendar-grid">' + calDays + '</div>' +
          '<div class="hm-legend" style="justify-content:center;margin-top:14px;">' +
            '<span>None</span>' +
            '<span class="hm-leg-box" style="background:var(--hm-0);"></span>' +
            '<span class="hm-leg-box" style="background:var(--hm-1);"></span>' +
            '<span class="hm-leg-box" style="background:var(--hm-2);"></span>' +
            '<span class="hm-leg-box" style="background:var(--hm-3);"></span>' +
            '<span class="hm-leg-box" style="background:var(--hm-4);"></span>' +
            '<span>All done</span>' +
            '<span class="hm-leg-box" style="margin-left:8px;background:var(--hm-rest-bg);border:1.5px solid var(--hm-rest-border);"></span>' +
            '<span>Rest</span>' +
          '</div>' +
        '</div>' +

        '<div class="history-head-row">' +
          '<div>' +
            '<div class="history-date-title">' + selDateFormatted + '</div>' +
            '<div class="history-date-sub">' + selDone + ' of ' + selLogs.length + ' done · ₹' + Math.round(selSpend).toLocaleString('en-IN') + ' spent</div>' +
          '</div>' +
          '<div class="mode-segmented">' +
            '<button type="button" class="mode-seg-btn' + (!isSelRest ? ' active' : '') + '" data-daymode="Normal">Normal</button>' +
            '<button type="button" class="mode-seg-btn' + (isSelRest ? ' active' : '') + '" data-daymode="Rest Day">Rest</button>' +
          '</div>' +
        '</div>' +

        '<div class="history-logs-list">' +
          (selLogs.length > 0 ? selLogs.map(function (l) {
            var done = l.status === 'Completed';
            var skip = l.status === 'Skipped';
            var isMissed = !done && !skip && ui.selDate <= today;
            var subs = Array.isArray(l.subtasks) ? l.subtasks : [];
            var subDesc = subs.length > 0
              ? subs.map(function (s) { return s.name; }).join(', ') + ' · ' + subs.filter(function (s) { return s.done; }).length + ' of ' + subs.length
              : '';
            var subLine = l.description || subDesc || (done ? 'Logged on the day' : skip ? (l.notes || 'Rest day') : 'Missed. Tap to log it now');
            var rightMeta = done && l.completionTimestamp
              ? '<span class="history-time-right">' + new Date(l.completionTimestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '</span>'
              : (skip
                ? '<span class="history-time-right">Rest</span>'
                : '<span class="history-missed-right">Missed</span>');

            return '<div class="history-log-card' + (isMissed ? ' is-missed' : '') + '" data-hist-log-id="' + l.logId + '">' +
              '<button type="button" class="task-circle-btn' + (done ? ' checked' : '') + (skip ? ' skipped' : '') + '">' + (done ? '✓' : skip ? '⏸' : '') + '</button>' +
              '<div class="task-card-info">' +
                '<div class="task-name' + (done ? ' strikethrough' : '') + '">' + escHtml(l.taskName) + '</div>' +
                '<div class="task-subtitle">' + escHtml(subLine) + '</div>' +
              '</div>' +
              rightMeta +
            '</div>';
          }).join('') : '<div class="task-card"><div class="task-subtitle muted">No habits recorded for this date.</div></div>') +
        '</div>';

      con.querySelectorAll('.cal-day:not(.empty)').forEach(function (el) {
        el.onclick = function () { ui.selDate = el.getAttribute('data-date'); ui._renderCalendar(); };
      });
      con.querySelectorAll('.mode-seg-btn').forEach(function (btn) {
        btn.onclick = function () {
          db.setOverride(ui.selDate, btn.getAttribute('data-daymode'));
        };
      });
      con.querySelectorAll('.history-log-card').forEach(function (card) {
        card.onclick = function () {
          db.toggleTask(card.getAttribute('data-hist-log-id'));
        };
      });
    },

    // ── EXPENSES VIEW ────────────────────────────────────────
    _renderExpenses: function () {
      var con = document.getElementById('view-expenses');
      if (!con) return;
      var today = todayStr();
      var yesterday = addDays(today, -1);
      var all = db.expenses.slice();

      var totalSpend = all.reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);
      var habitSpend = all.filter(function (e) { return !!(e.linkedHabit && e.linkedHabit.trim()); })
        .reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);
      var otherSpend = Math.max(0, totalSpend - habitSpend);
      var linkedPct = totalSpend > 0 ? Math.round((habitSpend / totalSpend) * 100) : 0;

      var circ = 2 * Math.PI * 31;
      var offset = circ - (linkedPct / 100) * circ;

      // Filter chips
      var catSet = { 'All': true, 'Habit-linked': true, 'General': true };
      var baseCats = ['Fitness', 'Food', 'Transport', 'Study'];
      baseCats.forEach(function (c) { catSet[c] = true; });
      all.forEach(function (e) {
        var c = (e.category || '').trim();
        if (c) catSet[c] = true;
      });
      var filterKeys = Object.keys(catSet);

      var filtered = all.filter(function (e) {
        var f = ui.expenseFilter;
        var cat = (e.category || db._inferCategory(e.item || '', e.linkedHabit || '')).trim();
        if (f === 'All') return true;
        if (f === 'Habit-linked') return !!(e.linkedHabit && e.linkedHabit.trim());
        if (f === 'General') return !(e.linkedHabit && e.linkedHabit.trim());
        return cat.toLowerCase() === f.toLowerCase();
      });

      // Group filtered expenses by date
      var groups = [];
      var groupMap = {};
      filtered.forEach(function (e) {
        var dt = e.date || today;
        if (!groupMap[dt]) {
          groupMap[dt] = { date: dt, total: 0, items: [] };
          groups.push(groupMap[dt]);
        }
        groupMap[dt].total += (Number(e.amount) || 0);
        groupMap[dt].items.push(e);
      });

      function expIcon(cat, linked) {
        var c = (cat || '').toLowerCase();
        var cls = linked ? 'gold' : 'indigo';
        var svg = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>';
        if (c === 'fitness') svg = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6.5 6.5v11M17.5 6.5v11M3 9v6M21 9v6M6.5 12h11"/></svg>';
        else if (c === 'food') svg = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>';
        else if (c === 'transport') svg = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="7" rx="2"/><path d="M5 11l2-5h10l2 5"/><circle cx="7.5" cy="18" r="1.5"/><circle cx="16.5" cy="18" r="1.5"/></svg>';
        else if (c === 'study') svg = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>';
        return '<div class="exp-icon-tile ' + cls + '">' + svg + '</div>';
      }

      con.innerHTML =
        '<div class="hero-ring-card">' +
          '<div class="ring-wrap">' +
            '<svg class="ring-svg" viewBox="0 0 78 78">' +
              '<circle class="ring-track" cx="39" cy="39" r="31"/>' +
              '<circle class="ring-arc gold" cx="39" cy="39" r="31" stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '"/>' +
            '</svg>' +
            '<div class="ring-center"><span class="ring-pct">' + linkedPct + '%</span><span class="ring-sub">linked</span></div>' +
          '</div>' +
          '<div class="hero-meta">' +
            '<div class="hero-big-amount">₹' + Math.round(totalSpend).toLocaleString('en-IN') + '</div>' +
            '<div class="hero-sub">Total outlay · ' + all.length + ' entr' + (all.length === 1 ? 'y' : 'ies') + '</div>' +
            '<div class="hero-pills">' +
              '<span class="pill-gold">Habit ₹' + Math.round(habitSpend).toLocaleString('en-IN') + '</span>' +
              '<span class="pill-neutral">Other ₹' + Math.round(otherSpend).toLocaleString('en-IN') + '</span>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="exp-filter-row">' +
          filterKeys.map(function (k) {
            return '<button type="button" class="filter-chip' + (ui.expenseFilter === k ? ' active' : '') + '" data-exp-filter="' + escHtml(k) + '">' + escHtml(k) + '</button>';
          }).join('') +
        '</div>' +

        '<div class="section-head-row">' +
          '<h2 class="section-heading">Recent</h2>' +
          '<button type="button" class="btn-gold-outline" id="btn-open-exp-modal">+ Log expense</button>' +
        '</div>' +

        (groups.length > 0 ? groups.map(function (g) {
          var dateLbl = g.date === today ? 'Today' : (g.date === yesterday ? 'Yesterday' : g.date);
          return '<div class="exp-group-header"><span>' + dateLbl + '</span><span>₹' + Math.round(g.total).toLocaleString('en-IN') + '</span></div>' +
            g.items.map(function (e) {
              var cat = (e.category || db._inferCategory(e.item || '', e.linkedHabit || '')).trim();
              var linked = (e.linkedHabit || '').trim();
              var subTxt = cat + ' · ' + (linked ? ('linked to ' + linked) : 'general');
              return '<div class="exp-item-card">' +
                expIcon(cat, !!linked) +
                '<div class="exp-item-info">' +
                  '<div class="exp-item-name">' + escHtml(e.item || e.description || 'Expense') + '</div>' +
                  '<div class="exp-item-sub">' + escHtml(subTxt) + '</div>' +
                '</div>' +
                '<span class="exp-item-amt">₹' + Math.round(Number(e.amount) || 0).toLocaleString('en-IN') + '</span>' +
                '<button type="button" class="btn-delete-expense" data-id="' + e.expenseId + '" title="Delete">✕</button>' +
              '</div>';
            }).join('');
        }).join('') : '<div class="task-card"><div class="task-subtitle muted">No expenses logged yet. Tap + Log expense above.</div></div>');

      con.querySelectorAll('.filter-chip').forEach(function (chip) {
        chip.onclick = function () {
          ui.expenseFilter = chip.getAttribute('data-exp-filter');
          ui._renderExpenses();
        };
      });
      con.querySelector('#btn-open-exp-modal').onclick = function () { ui._openModal('modal-expense'); };
      con.querySelectorAll('.btn-delete-expense').forEach(function (btn) {
        btn.onclick = function () { db.deleteExpense(btn.getAttribute('data-id')); };
      });
    },

    // ── ANALYTICS VIEW ───────────────────────────────────────
    _renderAnalytics: function () {
      var con = document.getElementById('view-analytics');
      if (!con) return;
      var today = todayStr();
      var st = db.getStreaks();
      var totalLogs = db.logs.filter(function (l) { return !l.isAdhoc; });
      var totalDone = totalLogs.filter(function (l) { return l.status === 'Completed'; }).length;
      var rate = totalLogs.length > 0 ? Math.round((totalDone / totalLogs.length) * 100) : 0;

      // 1. 16-week Habit Consistency Heatmap HTML
      var colsHtml = '';
      for (var c = 15; c >= 0; c--) {
        var cells = '';
        for (var r = 6; r >= 0; r--) {
          var daysAgo = c * 7 + r;
          var d2 = new Date(today + 'T12:00:00');
          d2.setDate(d2.getDate() - daysAgo);
          var ds2 = d2.getFullYear() + '-' + String(d2.getMonth() + 1).padStart(2, '0') + '-' + String(d2.getDate()).padStart(2, '0');
          var dayLogs = db.logs.filter(function (l) { return l.date === ds2 && !l.isAdhoc; });
          var ovr = db.getOverride(ds2);
          var isRest = ovr.dayType !== 'Normal';
          var dDone = dayLogs.filter(function (l) { return l.status === 'Completed'; }).length;
          var ratio = dayLogs.length > 0 ? (dDone / dayLogs.length) : 0;
          var cls = '';
          if (isRest) cls = ' rest';
          else if (ratio >= 0.85) cls = ' l4';
          else if (ratio >= 0.55) cls = ' l3';
          else if (ratio >= 0.25) cls = ' l2';
          else if (dDone > 0) cls = ' l1';
          cells += '<div class="hm-cell' + cls + '" title="' + ds2 + '"></div>';
        }
        colsHtml += '<div class="hm-col">' + cells + '</div>';
      }

      // 2. This Week (Monday..Sunday)
      var nowD = new Date(today + 'T12:00:00');
      var monDiff = (nowD.getDay() + 6) % 7;
      var dayLetters = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
      var weekBarsHtml = dayLetters.map(function (lbl, idx) {
        var wd = new Date(nowD);
        wd.setDate(nowD.getDate() - monDiff + idx);
        var wds = wd.getFullYear() + '-' + String(wd.getMonth() + 1).padStart(2, '0') + '-' + String(wd.getDate()).padStart(2, '0');
        var wLogs = db.logs.filter(function (l) { return l.date === wds && !l.isAdhoc; });
        var wOvr = db.getOverride(wds);
        var wRest = wOvr.dayType !== 'Normal';
        var wDone = wLogs.filter(function (l) { return l.status === 'Completed'; }).length;
        var wPct = wLogs.length > 0 ? Math.round((wDone / wLogs.length) * 100) : 0;
        var barCls = wRest ? ' rest' : (wPct === 0 ? ' empty' : (wPct < 55 ? ' gold' : ''));
        var valLabel = wRest ? 'Rest' : (wPct > 0 ? String(wPct) : '0');
        var heightPx = wRest ? 6 : Math.max(4, Math.round((wPct / 100) * 62));

        return '<div class="wbar-col">' +
          '<span class="wbar-val">' + valLabel + '</span>' +
          '<div class="wbar-fill' + barCls + '" style="height:' + heightPx + 'px;"></div>' +
          '<span class="wbar-lbl">' + lbl + '</span>' +
        '</div>';
      }).join('');

      // 3. Where Money Goes (Category Breakdown Donut)
      var catTotals = {};
      var expTotal = 0;
      db.expenses.forEach(function (e) {
        var amt = Number(e.amount) || 0;
        if (amt <= 0) return;
        var cat = (e.category || db._inferCategory(e.item || '', e.linkedHabit || '')).trim();
        if (cat === 'General') cat = 'Other';
        catTotals[cat] = (catTotals[cat] || 0) + amt;
        expTotal += amt;
      });
      var catEntries = Object.keys(catTotals).map(function (k) {
        return { name: k, amount: catTotals[k], pct: expTotal > 0 ? Math.round((catTotals[k] / expTotal) * 100) : 0 };
      }).sort(function (a, b) { return b.amount - a.amount; }).slice(0, 4);

      var palette = ['#EAB308', '#4EBA8B', '#5246E8', '#818CF8'];
      var dR = 34, dCirc = 2 * Math.PI * dR, accOffset = 0;
      var donutSegs = '';
      if (expTotal > 0) {
        donutSegs = catEntries.map(function (ce, idx) {
          var len = (ce.amount / expTotal) * dCirc;
          var seg = '<circle cx="46" cy="46" r="' + dR + '" fill="none" stroke="' + palette[idx % palette.length] + '" stroke-width="14" stroke-dasharray="' + len.toFixed(1) + ' ' + dCirc.toFixed(1) + '" stroke-dashoffset="' + (-accOffset).toFixed(1) + '"/>';
          accOffset += len;
          return seg;
        }).join('');
      } else {
        donutSegs = '<circle cx="46" cy="46" r="' + dR + '" fill="none" stroke="var(--ring-track)" stroke-width="14"/>';
      }

      con.innerHTML =
        '<div class="analytics-3col">' +
          '<div class="stat-mini-card gold">' +
            '<span class="stat-mini-label">Current streak</span>' +
            '<span class="stat-mini-val">' + st.current + ' days</span>' +
          '</div>' +
          '<div class="stat-mini-card">' +
            '<span class="stat-mini-label">Best streak</span>' +
            '<span class="stat-mini-val">' + st.best + ' days</span>' +
          '</div>' +
          '<div class="stat-mini-card celadon">' +
            '<span class="stat-mini-label">Completion</span>' +
            '<span class="stat-mini-val">' + rate + '%</span>' +
          '</div>' +
        '</div>' +

        '<div class="chart-panel">' +
          '<div class="panel-head-row">' +
            '<h3 class="panel-title">Habit consistency</h3>' +
            '<span class="panel-meta">16 weeks</span>' +
          '</div>' +
          '<div class="hm-grid">' + colsHtml + '</div>' +
          '<div class="hm-legend">' +
            '<span>Less</span>' +
            '<span class="hm-leg-box" style="background:var(--hm-0);"></span>' +
            '<span class="hm-leg-box" style="background:var(--hm-1);"></span>' +
            '<span class="hm-leg-box" style="background:var(--hm-2);"></span>' +
            '<span class="hm-leg-box" style="background:var(--hm-3);"></span>' +
            '<span class="hm-leg-box" style="background:var(--hm-4);"></span>' +
            '<span>More</span>' +
            '<span class="hm-leg-box" style="margin-left:10px;background:var(--hm-rest-bg);border:1.5px solid var(--hm-rest-border);"></span>' +
            '<span>Rest day</span>' +
          '</div>' +
        '</div>' +

        '<div class="chart-panel">' +
          '<div class="panel-head-row">' +
            '<h3 class="panel-title">This week</h3>' +
            '<span class="panel-meta">% of habits done</span>' +
          '</div>' +
          '<div class="weekly-bars">' + weekBarsHtml + '</div>' +
        '</div>' +

        '<div class="chart-panel">' +
          '<div class="panel-head-row">' +
            '<h3 class="panel-title">Where money goes</h3>' +
          '</div>' +
          '<div class="donut-row">' +
            '<svg width="92" height="92" viewBox="0 0 92 92" style="transform:rotate(-90deg);flex-shrink:0;">' + donutSegs + '</svg>' +
            '<div class="donut-legend">' +
              (catEntries.length > 0 ? catEntries.map(function (ce, idx) {
                return '<div class="donut-leg-item">' +
                  '<div class="donut-leg-left"><span class="donut-dot" style="background:' + palette[idx % palette.length] + ';"></span><span>' + escHtml(ce.name) + '</span></div>' +
                  '<span class="donut-leg-pct">' + ce.pct + '%</span>' +
                '</div>';
              }).join('') : '<div class="task-subtitle muted">Log expenses to see category breakdown</div>') +
            '</div>' +
          '</div>' +
        '</div>';
    },

    // ── WIDGETS VIEW ─────────────────────────────────────────
    _renderWidgets: function () {
      var con = document.getElementById('view-widgets');
      if (!con) return;
      var today = todayStr();
      var logs = db.getLogsForDate(today).filter(function (l) { return !l.isAdhoc; });
      // Fallback if no logs yet
      if (!logs.length) {
        db._createLogsForDate(today);
        logs = db.logs.filter(function (l) { return l.date === today && !l.isAdhoc; });
      }
      var done = logs.filter(function (l) { return l.status === 'Completed'; }).length;
      var pct = logs.length > 0 ? Math.round((done / logs.length) * 100) : 0;
      var spend = db.getTodaySpend();
      var isAndroid = (ui.widgetStyle === 'android');

      con.innerHTML =
        '<div class="widgets-layout-grid">' +
          '<div class="sim-phone-outer">' +
            '<div class="sim-mode-bar">' +
              '<button type="button" class="sim-tab-btn' + (isAndroid ? ' active' : '') + '" id="btn-style-android">🤖 Android</button>' +
              '<button type="button" class="sim-tab-btn' + (!isAndroid ? ' active' : '') + '" id="btn-style-ios">🍎 iOS 17+</button>' +
            '</div>' +
            '<div class="widget-phone-screen ' + (isAndroid ? 'mode-android' : 'mode-ios') + '">' +
        '<!-- Widget 1: Habit Tracker Widget -->' +
        '<div class="widget-box widget-habit-box">' +
        '<div class="widget-title-row">' +
        '<div style="display:flex;align-items:center;gap:6px;">' +
        '<span style="font-size:14px;">⚡</span>' +
        '<span class="widget-title">Daily Habits</span>' +
        '</div>' +
        '<span class="widget-badge-progress">' + done + ' / ' + logs.length + ' (' + pct + '%)</span>' +
        '</div>' +
        '<div class="widget-tasks-list">' +
        logs.map(function (l) {
          var isCompleted = l.status === 'Completed';
          var subs = Array.isArray(l.subtasks) ? l.subtasks : [];
          var subDone = subs.filter(function (s) { return s.done; }).length;
          var subBadge = subs.length > 0 ? ' (' + subDone + '/' + subs.length + ')' : '';
          var descBadge = l.description ? ' • ' + l.description : '';
          var subRows = subs.map(function (s) {
            return '<div class="widget-subtask-interactive" data-log-id="' + l.logId + '" data-sub-id="' + s.id + '" title="Tap to toggle subtask">' +
              '<div class="widget-sub-check-box' + (s.done ? ' is-done' : '') + '">' + (s.done ? '✓' : '') + '</div>' +
              '<span class="widget-sub-label' + (s.done ? ' text-strikethrough' : '') + '">' + escHtml(s.name) + '</span>' +
              '</div>';
          }).join('');
          return '<div class="widget-task-interactive" data-log-id="' + l.logId + '" title="Tap to toggle">' +
            '<div class="widget-check-box' + (isCompleted ? ' is-done' : '') + '">' +
            (isCompleted ? '✓' : '') +
            '</div>' +
            '<span class="widget-task-label' + (isCompleted ? ' text-strikethrough' : '') + '">' + escHtml(l.taskName + subBadge + descBadge) + '</span>' +
            '</div>' + subRows;
        }).join('') +
        '</div>' +
        '<div class="widget-progress-rail">' +
        '<div class="widget-progress-fill" style="width:' + pct + '%;"></div>' +
        '</div>' +
        '</div>' +
        '<!-- Widget 2: Standalone Expense Tracker Widget -->' +
        '<div class="widget-box widget-expense-box">' +
          '<div class="widget-title-row">' +
            '<span class="widget-title">💳 Today\'s Spend</span>' +
            '<span class="pill-gold" style="padding:2px 8px;font-size:10px;">Live</span>' +
          '</div>' +
          '<div class="widget-expense-amount">₹' + spend.toFixed(0) + '</div>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;">' +
            '<span style="font-size:10.5px;color:#98D8B8;">' + (db.expenses.filter(function (e) { return e.date === today; }).length) + ' items today</span>' +
            '<button type="button" class="btn-gold-outline" id="widget-add-exp-btn">+ Add expense</button>' +
          '</div>' +
        '</div>' +
        '</div>' +
        '</div>' +
        '<div class="native-code-panel">' +
        '<div class="code-panel-header">' +
        '<h3>📱 Native Widget Architecture</h3>' +
        '<p>Configured in <code>/native_mobile/android</code> & <code>/native_mobile/ios</code></p>' +
        '</div>' +
        '<div class="code-content-wrap">' +
        '<pre><code>// Android RemoteViews 1-Tap Toggle\nclass WidgetActionReceiver : BroadcastReceiver() {\n  override fun onReceive(ctx: Context, intent: Intent) {\n    val logId = intent.getStringExtra("EXTRA_LOG_ID")\n    WidgetDataHelper.toggleHabit(ctx, logId)\n    // Instantly refreshes launcher widget without opening main UI\n    AppWidgetManager.getInstance(ctx).updateAppWidget(...)\n  }\n}\n\n// iOS 17+ WidgetKit AppIntent\nstruct ToggleHabitIntent: AppIntent {\n  @Parameter(title: "Log ID") var logId: String\n  func perform() async throws -> some IntentResult {\n    WidgetDataStore.shared.toggle(logId)\n    WidgetCenter.shared.reloadAllTimelines()\n    return .result()\n  }\n}</code></pre>' +
        '</div>' +
        '</div>' +
        '</div>';

      // Style switchers
      var btnAndroid = con.querySelector('#btn-style-android');
      if (btnAndroid) btnAndroid.onclick = function () { ui.widgetStyle = 'android'; ui._renderWidgets(); };
      var btnIos = con.querySelector('#btn-style-ios');
      if (btnIos) btnIos.onclick = function () { ui.widgetStyle = 'ios'; ui._renderWidgets(); };

      // Interactive 1-tap checkbox toggles inside widget preview
      con.querySelectorAll('.widget-task-interactive').forEach(function (row) {
        row.onclick = function (e) {
          e.stopPropagation();
          var logId = row.getAttribute('data-log-id');
          db.toggleTask(logId);
        };
      });
      con.querySelectorAll('.widget-subtask-interactive').forEach(function (row) {
        row.onclick = function (e) {
          e.stopPropagation();
          db.toggleSubtask(row.getAttribute('data-log-id'), row.getAttribute('data-sub-id'));
        };
      });

      // Quick add expense inside widget preview
      var widgetBtn = con.querySelector('#widget-add-exp-btn');
      if (widgetBtn) widgetBtn.onclick = function () { ui._openModal('modal-expense'); };
    },

    // ── MASTER HABITS MODAL ──────────────────────────────────
    _renderMasterModal: function () {
      var list = document.getElementById('master-tasks-list');
      if (!list) return;
      list.innerHTML = db.tasks.map(function (t) {
        var subCount = Array.isArray(t.subtasks) ? t.subtasks.length : 0;
        var badges = '';
        if (subCount > 0) badges += '<span class="subtask-count-pill" style="margin-left:4px;">' + subCount + ' subtasks</span>';
        if (t.hasDescription) badges += '<span class="adhoc-tag" style="margin-left:4px;">📝 Description</span>';
        return '<div class="master-task-item">' +
          '<div class="master-task-left" style="flex-wrap:wrap;">' +
          '<span>' + (t.icon || '⭐') + '</span>' +
          '<strong>' + escHtml(t.taskName) + '</strong>' +
          '<span style="font-size:10px;color:var(--text-m);">(' + t.targetFrequency + ')</span>' +
          badges +
          '</div>' +
          '<div style="display:flex;align-items:center;">' +
          '<button type="button" class="btn-edit-master" data-tid="' + t.taskId + '">Edit</button>' +
          '<button type="button" class="btn-delete-master" data-tid="' + t.taskId + '">Delete</button>' +
          '</div>' +
          '</div>';
      }).join('') || '<div style="color:var(--text-m);font-size:12px;padding:8px 0;">No recurring habits configured.</div>';

      var form = document.getElementById('form-add-master-task');
      var editIdEl = document.getElementById('master-edit-id');
      var headingEl = document.getElementById('master-form-heading');
      var submitBtn = document.getElementById('btn-submit-master');
      var cancelEditBtn = document.getElementById('btn-cancel-edit-master');
      var nameInp = document.getElementById('master-name-input');
      var iconInp = document.getElementById('master-icon-input');
      var freqInp = document.getElementById('master-freq-input');
      var subsInp = document.getElementById('master-subtasks-input');
      var descChk = document.getElementById('master-has-desc');

      var resetMasterForm = function () {
        if (form) form.reset();
        if (editIdEl) editIdEl.value = '';
        if (iconInp) iconInp.value = '⭐';
        if (subsInp) subsInp.value = '';
        if (descChk) descChk.checked = false;
        if (headingEl) headingEl.textContent = '+ Add New Recurring Habit';
        if (submitBtn) submitBtn.textContent = 'Save Recurring Habit';
        if (cancelEditBtn) cancelEditBtn.style.display = 'none';
      };

      if (cancelEditBtn) cancelEditBtn.onclick = resetMasterForm;

      list.querySelectorAll('.btn-edit-master').forEach(function (btn) {
        btn.onclick = function () {
          var t = db.getTaskById(btn.getAttribute('data-tid'));
          if (!t) return;
          if (editIdEl) editIdEl.value = t.taskId;
          if (nameInp) nameInp.value = t.taskName;
          if (iconInp) iconInp.value = t.icon || '⭐';
          if (freqInp) freqInp.value = t.targetFrequency || 'Daily';
          if (subsInp) subsInp.value = (t.subtasks || []).map(function (s) { return s.name; }).join(', ');
          if (descChk) descChk.checked = !!t.hasDescription;
          if (headingEl) headingEl.textContent = '✏️ Edit Recurring Habit';
          if (submitBtn) submitBtn.textContent = 'Update Habit';
          if (cancelEditBtn) cancelEditBtn.style.display = 'inline-flex';
          if (nameInp) nameInp.focus();
        };
      });

      list.querySelectorAll('.btn-delete-master').forEach(function (btn) {
        btn.onclick = function () {
          if (editIdEl && editIdEl.value === btn.getAttribute('data-tid')) resetMasterForm();
          db.deleteTask(btn.getAttribute('data-tid'));
          ui._renderMasterModal();
        };
      });

      if (form) {
        form.onsubmit = function (e) {
          e.preventDefault();
          var name = nameInp.value.trim();
          var icon = iconInp.value.trim() || '⭐';
          var freq = freqInp.value;
          var subsRaw = subsInp ? subsInp.value : '';
          var hasDesc = descChk ? descChk.checked : false;
          var editingId = editIdEl ? editIdEl.value : '';
          if (name) {
            if (editingId) {
              db.updateTask(editingId, { taskName: name, icon: icon, targetFrequency: freq, subtasks: subsRaw, hasDescription: hasDesc });
              resetMasterForm();
              ui._renderMasterModal();
              ui._toast('Updated recurring habit!', 'success');
            } else {
              db.addTask({ taskName: name, icon: icon, targetFrequency: freq, subtasks: subsRaw, hasDescription: hasDesc });
              resetMasterForm();
              ui._renderMasterModal();
              ui._toast('Added habit to recurring daily schedule!', 'success');
            }
          }
        };
      }
    }
  };

  // ── TWO-WAY NATIVE WIDGET SYNCHRONIZER ─────────────────────
  window.syncFromNativeWidget = function () {
    if (!window.AndroidBridge) return;
    try {
      var changed = false;
      var today = todayStr();

      // 0. Sync Day Type cycled on home screen widget (Normal <-> Rest Day <-> Holiday)
      if (typeof window.AndroidBridge.getPendingDayType === 'function') {
        var pendingDayType = window.AndroidBridge.getPendingDayType();
        if (pendingDayType && pendingDayType.trim() !== '') {
          db.setOverride(today, pendingDayType.trim());
          if (typeof window.AndroidBridge.clearPendingDayType === 'function') {
            window.AndroidBridge.clearPendingDayType();
          }
          changed = true;
        }
      }

      // 1. Ingest any "Today Only" (ad-hoc) tasks added directly from widget FIRST (so toggles can match them!)
      if (typeof window.AndroidBridge.getPendingAdHocTasks === 'function') {
        var adhocStr = window.AndroidBridge.getPendingAdHocTasks();
        if (adhocStr && adhocStr !== '[]') {
          var pendingAdHocs = JSON.parse(adhocStr);
          if (Array.isArray(pendingAdHocs) && pendingAdHocs.length > 0) {
            pendingAdHocs.forEach(function (pa) {
              var exists = db.logs.some(function (l) { return l.logId === pa.logId || (l.date === pa.date && l.taskName === pa.taskName && l.isAdhoc); });
              if (!exists) {
                db.logs.push({
                  logId: pa.logId || ('ADHOC_' + Date.now()),
                  date: pa.date || todayStr(),
                  taskId: null,
                  taskName: pa.taskName,
                  status: pa.status || 'Pending',
                  completionTimestamp: null,
                  isAdhoc: true,
                  notes: pa.notes || ''
                });
                changed = true;
              }
            });
            if (typeof window.AndroidBridge.clearPendingAdHocTasks === 'function') {
              window.AndroidBridge.clearPendingAdHocTasks();
            }
          }
        }
      }

      // 2. Ingest any habit checkbox toggles clicked on home screen widget
      if (typeof window.AndroidBridge.getPendingToggles === 'function') {
        var togglesStr = window.AndroidBridge.getPendingToggles();
        if (togglesStr && togglesStr !== '{}') {
          var toggles = JSON.parse(togglesStr);
          for (var key in toggles) {
            var val = toggles[key];
            var newStatus = (val && typeof val === 'object') ? val.status : val;
            var taskId = (val && typeof val === 'object') ? val.taskId : null;
            var taskName = (val && typeof val === 'object') ? val.taskName : null;

            // Search by logId OR taskId (for today) OR taskName (for today)
            var targetLog = db.logs.find(function (l) {
              if (l.logId === key) return true;
              if (taskId && l.date === today && l.taskId === taskId) return true;
              if (taskName && l.date === today && l.taskName === taskName) return true;
              return false;
            });

            if (targetLog) {
              if (targetLog.status !== newStatus) {
                targetLog.status = newStatus;
                targetLog.completionTimestamp = (newStatus === 'Completed' ? new Date().toISOString() : null);
                if (newStatus === 'Pending') targetLog.notes = '';
                if (Array.isArray(targetLog.subtasks) && targetLog.subtasks.length > 0) {
                  var markAll = (newStatus === 'Completed');
                  targetLog.subtasks.forEach(function (s) { s.done = markAll; });
                }
                changed = true;
              }
            }
          }
          if (typeof window.AndroidBridge.clearPendingToggles === 'function') {
            window.AndroidBridge.clearPendingToggles();
          }
        }
      }

      // 2b. Ingest any individual subtask toggles clicked directly on home screen widget
      if (typeof window.AndroidBridge.getPendingSubtaskToggles === 'function') {
        var subTogglesStr = window.AndroidBridge.getPendingSubtaskToggles();
        if (subTogglesStr && subTogglesStr !== '{}') {
          var subToggles = JSON.parse(subTogglesStr);
          for (var skey in subToggles) {
            var sval = subToggles[skey];
            if (!sval) continue;
            var tLog = db.logs.find(function (l) {
              if (l.logId === sval.logId) return true;
              if (sval.taskId && l.date === today && l.taskId === sval.taskId) return true;
              if (sval.taskName && l.date === today && l.taskName === sval.taskName) return true;
              return false;
            });
            if (tLog && Array.isArray(tLog.subtasks)) {
              var subItem = tLog.subtasks.find(function (s) {
                return s.id === sval.subId || (sval.subName && s.name === sval.subName);
              });
              if (subItem && subItem.done !== !!sval.done) {
                subItem.done = !!sval.done;
                changed = true;
              }
              var allSubDone = tLog.subtasks.length > 0 && tLog.subtasks.every(function (s) { return s.done; });
              var desiredParentStatus = allSubDone ? 'Completed' : 'Pending';
              if (tLog.status !== desiredParentStatus) {
                tLog.status = desiredParentStatus;
                tLog.completionTimestamp = allSubDone ? new Date().toISOString() : null;
                changed = true;
              }
            }
          }
          if (typeof window.AndroidBridge.clearPendingSubtaskToggles === 'function') {
            window.AndroidBridge.clearPendingSubtaskToggles();
          }
        }
      }

      // 3. Ingest any expenses logged directly from widget
      if (typeof window.AndroidBridge.getPendingExpenses === 'function') {
        var expStr = window.AndroidBridge.getPendingExpenses();
        if (expStr && expStr !== '[]') {
          var pendingExpenses = JSON.parse(expStr);
          if (Array.isArray(pendingExpenses) && pendingExpenses.length > 0) {
            pendingExpenses.forEach(function (pe) {
              var exists = db.expenses.some(function (e) { return e.expenseId === pe.expenseId; });
              if (!exists) {
                db.expenses.unshift({
                  expenseId: pe.expenseId || ('E_' + Date.now()),
                  date: pe.date || todayStr(),
                  item: pe.item || 'Quick Spend',
                  amount: parseFloat(pe.amount) || 0,
                  timestamp: pe.timestamp || new Date().toISOString()
                });
                changed = true;
              }
            });
            if (typeof window.AndroidBridge.clearPendingExpenses === 'function') {
              window.AndroidBridge.clearPendingExpenses();
            }
          }
        }
      }

      if (changed) {
        db._saveAll();
        if (window.ui && typeof window.ui._render === 'function') {
          window.ui._render();
        }
      }
    } catch (err) {
      console.warn('Native widget sync error:', err);
    }
  };

  // ── BOOTSTRAP ─────────────────────────────────────────────
  function startApp() {
    try {
      db.init();
      ui.init();
      window.syncFromNativeWidget();
      excelBridge._notify('Habit_Expense_Tracker.xlsx ready');
      console.log('✅ HabitTrack loaded smoothly.');
    } catch (e) {
      console.error('Fatal boot error:', e);
      document.body.innerHTML = '<div style="color:#EF4444;padding:40px;font-family:sans-serif;">' +
        '<h2>Startup Error</h2><pre>' + e.message + '</pre></div>';
    }
  }

  // Expose for Android WebView & deep linking
  window.ui = ui;
  window.db = db;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startApp);
  } else {
    startApp();
  }

})();
