package app.diana.calories.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Third Home Screen Widget: displays the user's consecutive logging streak,
 * all-time best badge, 7-day status dot strip (logged / exempt / pending / missed),
 * and a 1-line status or recovery cue.
 */
class DianaStreakWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    for (appWidgetId in appWidgetIds) {
      updateWidget(context, appWidgetManager, appWidgetId)
    }
  }

  private data class RecentDay(
    val weekdayLabel: String,
    val status: String,
  )

  private data class StreakData(
    val currentStreak: Int,
    val longestStreak: Int,
    val todayStatus: String,
    val recent7Days: List<RecentDay>,
    val recoverableGapDate: String?,
    val statusLine: String,
  )

  companion object {
    private const val EMERALD_COLOR = 0xFF10B981.toInt()
    private const val EMERALD_SOFT = 0x2E10B981
    private const val AMBER_COLOR = 0xFFF5B841.toInt()
    private const val AMBER_SOFT = 0x2EF5B841
    private const val MUTED_TRACK = 0xFF1E293B.toInt()
    private const val TEXT_LIGHT = 0xFFF8FAFC.toInt()
    private const val TEXT_MUTED = 0xFF94A3B8.toInt()
    private const val TEXT_SUBTLE = 0xFF64748B.toInt()

    private const val STRIP_MAX_W_PX = 560
    private const val STRIP_MAX_H_PX = 120
    private const val REQ_STREAK = 3001
    private const val MS_PER_DAY = 86_400_000L

    private val WEEKDAY_LABELS = listOf("S", "M", "T", "W", "T", "F", "S")

    fun updateAllWidgets(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, DianaStreakWidgetProvider::class.java)
      val widgetIds = manager.getAppWidgetIds(component)
      for (id in widgetIds) {
        updateWidget(context, manager, id)
      }
    }

    private fun staleRecentDays(): List<RecentDay> {
      val cal = Calendar.getInstance()
      cal.add(Calendar.DAY_OF_YEAR, -6)
      val out = ArrayList<RecentDay>(7)
      for (i in 0..6) {
        val dayOfWeek = cal.get(Calendar.DAY_OF_WEEK) // 1 = Sun ... 7 = Sat
        val label = WEEKDAY_LABELS[max(0, min(6, dayOfWeek - 1))]
        out.add(RecentDay(label, if (i == 6) "pending" else "missed"))
        cal.add(Calendar.DAY_OF_YEAR, 1)
      }
      return out
    }

    private fun calendarDayDelta(startKey: String, endKey: String): Int? {
      return try {
        val fmt = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
          timeZone = TimeZone.getTimeZone("UTC")
          isLenient = false
        }
        val start = fmt.parse(startKey) ?: return null
        val end = fmt.parse(endKey) ?: return null
        ((end.time - start.time).toDouble() / MS_PER_DAY.toDouble()).roundToInt()
      } catch (_: Throwable) {
        null
      }
    }

    private fun parseRecentDays(arr: JSONArray?): List<RecentDay> {
      if (arr == null || arr.length() == 0) return staleRecentDays()
      val out = ArrayList<RecentDay>(min(7, arr.length()))
      val start = max(0, arr.length() - 7)
      for (i in start until arr.length()) {
        val item = arr.optJSONObject(i) ?: continue
        val label = item.optString("weekdayLabel", "")
        val status = item.optString("status", "missed")
        out.add(RecentDay(label, status))
      }
      return if (out.isEmpty()) staleRecentDays() else out
    }

    private fun optNullableString(obj: JSONObject, key: String): String? {
      if (!obj.has(key) || obj.isNull(key)) return null
      return obj.optString(key, "").takeIf { it.isNotEmpty() }
    }

    private fun parseProjection(
      proj: JSONObject?,
      fallbackLongest: Int,
      useLiveStaleDays: Boolean,
    ): StreakData {
      if (proj == null) {
        return StreakData(
          currentStreak = 0,
          longestStreak = fallbackLongest,
          todayStatus = "pending",
          recent7Days = staleRecentDays(),
          recoverableGapDate = null,
          statusLine = "Start a streak today",
        )
      }
      val current = max(0, proj.optInt("current", 0))
      val longest = max(current, proj.optInt("longest", fallbackLongest))
      val todayStatus = proj.optString("todayStatus", "pending")
      val days = if (useLiveStaleDays) staleRecentDays() else parseRecentDays(proj.optJSONArray("recent7Days"))
      val gap = optNullableString(proj, "recoverableGapDate")
      val line = proj.optString("statusLine", "").ifEmpty { "Start a streak today" }
      return StreakData(
        currentStreak = current,
        longestStreak = longest,
        todayStatus = todayStatus,
        recent7Days = days,
        recoverableGapDate = gap,
        statusLine = line,
      )
    }

    private fun loadSnapshot(context: Context): StreakData {
      val empty = StreakData(
        currentStreak = 0,
        longestStreak = 0,
        todayStatus = "pending",
        recent7Days = staleRecentDays(),
        recoverableGapDate = null,
        statusLine = "Start a streak today",
      )
      val raw = context.getSharedPreferences(DianaWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
        .getString(DianaWidgetProvider.KEY_SNAPSHOT_JSON, null) ?: return empty

      return try {
        val obj = JSONObject(raw)
        val today = DianaWidgetProvider.todayDateKey()
        val dateKey = obj.optString("dateKey", "")
        val currentStreak = max(0, obj.optInt("streakCurrent", 0))
        val longestStreak = max(currentStreak, obj.optInt("streakLongest", 0))

        if (dateKey != today) {
          val dayDelta = calendarDayDelta(dateKey, today) ?: 3
          val rollover = obj.optJSONObject("streakRollover")
          when {
            dayDelta == 1 -> parseProjection(rollover?.optJSONObject("plus1Day"), longestStreak, false)
            dayDelta == 2 -> parseProjection(rollover?.optJSONObject("plus2Days"), longestStreak, false)
            else -> parseProjection(rollover?.optJSONObject("stale"), longestStreak, true)
          }
        } else {
          StreakData(
            currentStreak = currentStreak,
            longestStreak = longestStreak,
            todayStatus = obj.optString("streakTodayStatus", "pending"),
            recent7Days = parseRecentDays(obj.optJSONArray("streakRecent7Days")),
            recoverableGapDate = optNullableString(obj, "streakRecoverableGapDate"),
            statusLine = obj.optString("streakStatusLine", "").ifEmpty { "Start a streak today" },
          )
        }
      } catch (_: Throwable) {
        empty
      }
    }

    private fun render7DayStripBitmap(context: Context, days: List<RecentDay>): Bitmap {
      val density = max(1f, context.resources.displayMetrics.density)
      val w = min(STRIP_MAX_W_PX, max(260, (240f * density).roundToInt()))
      val h = min(STRIP_MAX_H_PX, max(64, (44f * density).roundToInt()))
      val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      canvas.drawColor(Color.TRANSPARENT)

      val count = max(1, days.size)
      val cellW = w.toFloat() / count.toFloat()
      val radius = min(cellW * 0.28f, h * 0.24f)
      val strokeW = max(2.2f, radius * 0.24f)
      val dotCy = radius + strokeW + 2f
      val labelSize = max(16f, h * 0.26f)
      val labelY = h - 4f

      val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
      val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = strokeW
      }
      val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = labelSize
        textAlign = Paint.Align.CENTER
      }

      days.forEachIndexed { idx, day ->
        val cx = cellW * idx + cellW / 2f
        when (day.status) {
          "logged" -> {
            fillPaint.color = EMERALD_COLOR
            canvas.drawCircle(cx, dotCy, radius, fillPaint)
          }
          "exempt" -> {
            fillPaint.color = EMERALD_SOFT
            canvas.drawCircle(cx, dotCy, radius, fillPaint)
            strokePaint.color = EMERALD_COLOR
            canvas.drawCircle(cx, dotCy, radius - strokeW / 2f, strokePaint)
          }
          "pending" -> {
            fillPaint.color = AMBER_SOFT
            canvas.drawCircle(cx, dotCy, radius, fillPaint)
            strokePaint.color = AMBER_COLOR
            canvas.drawCircle(cx, dotCy, radius - strokeW / 2f, strokePaint)
          }
          else -> {
            fillPaint.color = MUTED_TRACK
            canvas.drawCircle(cx, dotCy, radius, fillPaint)
          }
        }

        val isToday = idx == days.lastIndex
        labelPaint.color = if (isToday) TEXT_LIGHT else TEXT_SUBTLE
        labelPaint.isFakeBoldText = isToday
        canvas.drawText(day.weekdayLabel, cx, labelY, labelPaint)
      }

      return bitmap
    }

    private fun updateWidget(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int) {
      try {
        val data = loadSnapshot(context)
        val views = RemoteViews(context.packageName, R.layout.diana_streak_widget)

        views.setTextViewText(R.id.streak_best_badge, "Best ${data.longestStreak}d")

        val unit = if (data.currentStreak == 1) "day" else "days"
        views.setTextViewText(R.id.streak_count_value, "${data.currentStreak} $unit")
        val countColor = when {
          data.todayStatus == "logged" || data.todayStatus == "exempt" -> EMERALD_COLOR
          data.currentStreak > 0 -> AMBER_COLOR
          else -> TEXT_LIGHT
        }
        views.setTextColor(R.id.streak_count_value, countColor)

        views.setImageViewBitmap(
          R.id.streak_days_strip,
          render7DayStripBitmap(context, data.recent7Days),
        )

        views.setTextViewText(R.id.streak_status_line, data.statusLine)
        views.setTextColor(
          R.id.streak_status_line,
          if (data.recoverableGapDate != null) AMBER_COLOR else TEXT_MUTED,
        )

        val deepLinkUri = if (data.recoverableGapDate != null) {
          "diana://food-log?date=${data.recoverableGapDate}"
        } else {
          "diana://food-log"
        }
        views.setOnClickPendingIntent(
          R.id.streak_widget_root,
          DianaWidgetProvider.buildDeepLinkIntent(context, deepLinkUri, REQ_STREAK),
        )

        appWidgetManager.updateAppWidget(appWidgetId, views)
      } catch (_: Throwable) {
        // Never crash the widget provider on malformed preferences or launcher quirks.
      }
    }
  }
}
