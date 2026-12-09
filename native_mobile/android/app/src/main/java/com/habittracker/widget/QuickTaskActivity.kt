package com.habittracker.widget

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import com.habittracker.R
import com.habittracker.data.WidgetDataHelper

class QuickTaskActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
        setContentView(R.layout.activity_quick_task)

        // Full-screen translucent overlay so card takes ~94% screen width without title bar
        window?.let { win ->
            win.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            win.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }

        val backdrop = findViewById<View>(R.id.popup_backdrop)
        val inputName = findViewById<EditText>(R.id.input_task_name)
        val inputNotes = findViewById<EditText>(R.id.input_task_notes)
        val btnSave = findViewById<Button>(R.id.btn_save_task)
        val btnCancel = findViewById<Button>(R.id.btn_cancel_task)
        val btnClose = findViewById<TextView>(R.id.btn_dialog_close)

        inputName?.requestFocus()

        backdrop?.setOnClickListener { finishAndRemoveTask() }
        btnCancel?.setOnClickListener { finishAndRemoveTask() }
        btnClose?.setOnClickListener { finishAndRemoveTask() }

        btnSave?.setOnClickListener {
            val name = inputName.text.toString().trim()
            if (name.isBlank()) {
                Toast.makeText(this, "Please enter a task name", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }

            val notes = inputNotes.text.toString().trim()

            // Save directly to widget prefs and refresh widget immediately without opening main app
            WidgetDataHelper.addAdHocTask(this, name, notes)
            Toast.makeText(this, "Added '$name' for today!", Toast.LENGTH_SHORT).show()

            finishAndRemoveTask()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        finishAndRemoveTask()
    }
}
