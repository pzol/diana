package app.diana.calories.healthconnect

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Lightweight standalone privacy rationale screen for Android Health Connect.
 * Uses standard launchMode (not MainActivity's singleTask) so tapping "Privacy policy"
 * inside the Health Connect permission dialog never dismisses the active permission sheet.
 */
class PermissionsRationaleActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    val density = resources.displayMetrics.density
    val pad = (24 * density).toInt()
    val gap = (16 * density).toInt()

    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(Color.parseColor("#0E1116"))
      setPadding(pad, (pad * 1.5f).toInt(), pad, pad)
    }

    val title = TextView(this).apply {
      text = "Diana & Health Connect Privacy"
      setTextColor(Color.parseColor("#F8FAFC"))
      textSize = 22f
      typeface = Typeface.DEFAULT_BOLD
    }

    val body = TextView(this).apply {
      text =
        "Diana reads your body weight, body fat percentage, lean body mass, daily steps, and active calories burned from Android Health Connect to display your 7-day EMA weight trend, track body composition, show your Dashboard Activity chart, calculate your Dynamic TDEE, and calibrate your Goal Plan Activity Level.\n\n" +
        "When you log a manual weight inside Diana and grant write access, Diana can also save that weight reading back to Health Connect.\n\n" +
        "Your weight, body composition, daily steps, active calories, and nutrition data stay locally on your device only. Diana does not sell, share, or upload your Health Connect data to third-party servers. You can revoke permissions at any time in Health Connect settings."
      setTextColor(Color.parseColor("#CBD5E1"))
      textSize = 15f
      setLineSpacing(6 * density, 1f)
      setPadding(0, gap, 0, gap * 2)
    }

    val closeBtn = Button(this).apply {
      text = "Close"
      setTextColor(Color.parseColor("#06211A"))
      setBackgroundColor(Color.parseColor("#10B981"))
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setOnClickListener { finish() }
    }

    root.addView(title)
    root.addView(body)
    root.addView(closeBtn)

    val scroll = ScrollView(this).apply {
      setBackgroundColor(Color.parseColor("#0E1116"))
      addView(root)
    }
    setContentView(scroll)
  }
}
