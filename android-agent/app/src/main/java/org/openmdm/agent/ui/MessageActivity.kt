package org.openmdm.agent.ui

import android.app.Activity
import android.os.Bundle
import android.util.TypedValue
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/** Zeigt eine Nachricht der Verwaltung als Dialog an. */
class MessageActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 24f, resources.displayMetrics).toInt()
        title = intent.getStringExtra("title") ?: "Hinweis"
        setFinishOnTouchOutside(false)
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, pad / 2)
            addView(TextView(context).apply { text = intent.getStringExtra("text"); textSize = 18f; setPadding(0, 0, 0, pad) })
            addView(Button(context).apply { text = "OK"; setOnClickListener { finish() } })
        })
    }
}
