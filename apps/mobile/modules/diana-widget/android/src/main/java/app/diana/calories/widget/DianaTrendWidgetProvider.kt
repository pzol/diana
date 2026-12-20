package app.diana.calories.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.net.Uri
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Second Home Screen Widget: displays today's Calories Logged (with adherence-neutral progress bar
 * and 7d avg / Dynamic TDEE) alongside the 7-day EMA Weight Trend & sparkline.
 */
class DianaTrendWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    for (appWidgetId in appWidgetIds) {
      updateWidget(context, appWidgetManager, appWidgetId)
    }
  }

  private data class TrendSnapshotData(
    val kcal: Int,
    val kcalTarget: Int,
    val kcalProgress: Float,
    val kcalAvg7d: Int?,
    val dynamicTdeeKcal: Int?,
    val weightScaleKg: Double?,
    val weightTrendKg: Double?,
    val weightDelta7dKg: Double?,
    val trendPoints: List<Double>,
    val scalePoints: List<Double>,
  )

  companion object {
    private const val PREFS_NAME = "diana_widget_prefs"
    private const val KEY_SNAPSHOT_JSON = "snapshot_json"

    private const val TRACK_COLOR = 0xFF1E293B.toInt()
    private const val EMERALD_COLOR = 0xFF10B981.toInt()
    private const val EMERALD_FILL_COLOR = 0x2910B981
    private const val AMBER_COLOR = 0xFFF5B841.toInt()
    private const val RED_COLOR = 0xFFF97066.toInt()
    private const val DOT_COLOR = 0xAA94A3B8.toInt()
    private const val GRID_COLOR = 0x44334155

    private const val SPARK_MAX_W_PX = 360
    private const val SPARK_MAX_H_PX = 120
    private const val REQ_DASHBOARD = 2001

    fun updateAllWidgets(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, DianaTrendWidgetProvider::class.java)
      val widgetIds = manager.getAppWidgetIds(component)
      for (id in widgetIds) {
        updateWidget(context, manager, id)
      }
    }

    private fun todayDateKey(): String {
      return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
    }

    private fun parseDoubleList(arr: JSONArray?): List<Double> {
      if (arr == null) return emptyList()
      val out = ArrayList<Double>(arr.length())
      for (i in 0 until arr.length()) {
        val v = arr.optDouble(i, Double.NaN)
        if (v.isFinite() && v > 0.0) out.add(v)
      }
      return out
    }

    private fun optNullableInt(obj: JSONObject, key: String): Int? {
      if (!obj.has(key) || obj.isNull(key)) return null
      val v = obj.optInt(key, -1)
      return if (v >= 0) v else null
    }

    private fun optNullableDouble(obj: JSONObject, key: String): Double? {
      if (!obj.has(key) || obj.isNull(key)) return null
      val v = obj.optDouble(key, Double.NaN)
      return if (v.isFinite()) v else null
    }

    private fun loadSnapshot(context: Context): TrendSnapshotData {
      val today = todayDateKey()
      val empty = TrendSnapshotData(
        kcal = 0,
        kcalTarget = 2000,
        kcalProgress = 0f,
        kcalAvg7d = null,
        dynamicTdeeKcal = null,
        weightScaleKg = null,
        weightTrendKg = null,
        weightDelta7dKg = null,
        trendPoints = emptyList(),
        scalePoints = emptyList(),
      )
      val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(KEY_SNAPSHOT_JSON, null) ?: return empty

      return try {
        val obj = JSONObject(raw)
        val dateKey = obj.optString("dateKey", "")
        val kcalTarget = max(0, obj.optInt("kcalTarget", 2000))
        val isToday = dateKey == today
        val kcal = if (isToday) max(0, obj.optInt("kcal", 0)) else 0
        val progress = if (isToday) min(1f, max(0f, obj.optDouble("kcalProgress", 0.0).toFloat())) else 0f

        // Weight trend & 7d average persist across midnight even when today's calories reset to 0.
        TrendSnapshotData(
          kcal = kcal,
          kcalTarget = kcalTarget,
          kcalProgress = progress,
          kcalAvg7d = optNullableInt(obj, "kcalAvg7d"),
          dynamicTdeeKcal = optNullableInt(obj, "dynamicTdeeKcal"),
          weightScaleKg = optNullableDouble(obj, "weightScaleKg"),
          weightTrendKg = optNullableDouble(obj, "weightTrendKg"),
          weightDelta7dKg = optNullableDouble(obj, "weightDelta7dKg"),
          trendPoints = parseDoubleList(obj.optJSONArray("weightTrendPoints")),
          scalePoints = parseDoubleList(obj.optJSONArray("weightScalePoints")),
        )
      } catch (_: Throwable) {
        empty
      }
    }

    private fun formatKcal(n: Int): String {
      return n.toString().reversed().chunked(3).joinToString(" ").reversed()
    }

    private fun renderCalorieBarBitmap(context: Context, kcal: Int, target: Int, progress: Float): Bitmap {
      val density = max(1f, context.resources.displayMetrics.density)
      val w = min(280, max(120, (130f * density).roundToInt()))
      val h = max(10, (7f * density).roundToInt())
      val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      canvas.drawColor(Color.TRANSPARENT)

      val radius = h / 2f
      val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = TRACK_COLOR
      }
      canvas.drawRoundRect(RectF(0f, 0f, w.toFloat(), h.toFloat()), radius, radius, trackPaint)

      val clamped = min(1f, max(0f, progress))
      if (clamped > 0f) {
        val barColor = when {
          target > 0 && kcal > (target * 1.05).roundToInt() -> RED_COLOR
          target > 0 && kcal > target -> AMBER_COLOR
          else -> EMERALD_COLOR
        }
        val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          style = Paint.Style.FILL
          color = barColor
        }
        val fillW = max(h.toFloat(), w * clamped)
        canvas.drawRoundRect(RectF(0f, 0f, min(w.toFloat(), fillW), h.toFloat()), radius, radius, fillPaint)
      }
      return bitmap
    }

    private fun renderSparklineBitmap(
      context: Context,
      trendPoints: List<Double>,
      scalePoints: List<Double>,
    ): Bitmap {
      val density = max(1f, context.resources.displayMetrics.density)
      val w = min(SPARK_MAX_W_PX, max(160, (148f * density).roundToInt()))
      val h = min(SPARK_MAX_H_PX, max(54, (48f * density).roundToInt()))
      val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      canvas.drawColor(Color.TRANSPARENT)

      val padX = 8f
      val padY = 8f
      val innerW = w - padX * 2f
      val innerH = h - padY * 2f

      val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = GRID_COLOR
        strokeWidth = 1.5f
      }
      canvas.drawLine(padX, padY, w - padX, padY, gridPaint)
      canvas.drawLine(padX, h - padY, w - padX, h - padY, gridPaint)

      if (trendPoints.size < 2) {
        // Subtle flat placeholder line when fewer than 2 weigh-ins exist.
        val flatPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          color = TRACK_COLOR
          strokeWidth = 3f
          strokeCap = Paint.Cap.ROUND
        }
        canvas.drawLine(padX, h / 2f, w - padX, h / 2f, flatPaint)
        return bitmap
      }

      val combined = trendPoints + scalePoints
      val rawMin = combined.minOrNull() ?: 0.0
      val rawMax = combined.maxOrNull() ?: 0.0
      val padKg = max(0.3, (rawMax - rawMin) * 0.15)
      val minKg = rawMin - padKg
      val spanKg = max(0.5, (rawMax + padKg) - minKg)

      fun toX(idx: Int, count: Int): Float =
        if (count <= 1) padX + innerW / 2f else padX + (idx.toFloat() / (count - 1).toFloat()) * innerW

      fun toY(kg: Double): Float =
        padY + (1f - ((kg - minKg) / spanKg).toFloat()) * innerH

      // Subtle emerald area fill under trend curve
      val fillPath = Path()
      val linePath = Path()
      for (i in trendPoints.indices) {
        val x = toX(i, trendPoints.size)
        val y = toY(trendPoints[i])
        if (i == 0) {
          linePath.moveTo(x, y)
          fillPath.moveTo(x, h - padY)
          fillPath.lineTo(x, y)
        } else {
          linePath.lineTo(x, y)
          fillPath.lineTo(x, y)
        }
      }
      fillPath.lineTo(toX(trendPoints.lastIndex, trendPoints.size), h - padY)
      fillPath.close()

      val areaPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = EMERALD_FILL_COLOR
      }
      canvas.drawPath(fillPath, areaPaint)

      // Muted scale dots
      val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = DOT_COLOR
      }
      val dotCount = min(scalePoints.size, trendPoints.size)
      for (i in 0 until dotCount) {
        canvas.drawCircle(toX(i, dotCount), toY(scalePoints[i]), 3.2f, dotPaint)
      }

      // Smooth emerald trend curve
      val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 4.2f
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        color = EMERALD_COLOR
      }
      canvas.drawPath(linePath, linePaint)

      // Highlight latest trend point
      val lastX = toX(trendPoints.lastIndex, trendPoints.size)
      val lastY = toY(trendPoints.last())
      val tipPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = EMERALD_COLOR
      }
      canvas.drawCircle(lastX, lastY, 5.5f, tipPaint)

      return bitmap
    }

    private fun buildDashboardIntent(context: Context): PendingIntent {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse("diana://")).apply {
        setPackage(context.packageName)
        addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_SINGLE_TOP,
        )
      }
      return PendingIntent.getActivity(
        context,
        REQ_DASHBOARD,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }

    private fun updateWidget(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int) {
      val data = loadSnapshot(context)
      val views = RemoteViews(context.packageName, R.layout.diana_trend_widget)

      views.setTextViewText(R.id.trend_kcal_value, formatKcal(data.kcal))
      views.setTextViewText(R.id.trend_kcal_target, "/ ${formatKcal(data.kcalTarget)} kcal")

      val kcalFooter = when {
        data.dynamicTdeeKcal != null -> "TDEE ${formatKcal(data.dynamicTdeeKcal)} kcal"
        data.kcalAvg7d != null -> "7d avg ${formatKcal(data.kcalAvg7d)}"
        else -> "Log food to track"
      }
      views.setTextViewText(R.id.trend_kcal_meta, kcalFooter)
      views.setImageViewBitmap(
        R.id.trend_kcal_bar,
        renderCalorieBarBitmap(context, data.kcal, data.kcalTarget, data.kcalProgress),
      )

      if (data.weightTrendKg != null) {
        views.setTextViewText(
          R.id.trend_weight_value,
          String.format(Locale.US, "%.1f kg", data.weightTrendKg),
        )
        val delta = data.weightDelta7dKg
        val deltaText = if (delta == null) {
          if (data.weightScaleKg != null) {
            String.format(Locale.US, "Scale %.1f kg", data.weightScaleKg)
          } else {
            "7d trend"
          }
        } else {
          val safe = if (abs(delta) < 0.05) 0.0 else delta
          val sign = if (safe > 0) "+" else ""
          String.format(Locale.US, "%s%.1f kg / 7d", sign, safe)
        }
        views.setTextViewText(R.id.trend_weight_delta, deltaText)
      } else {
        views.setTextViewText(R.id.trend_weight_value, "— kg")
        views.setTextViewText(R.id.trend_weight_delta, "Sync weight")
      }

      views.setImageViewBitmap(
        R.id.trend_sparkline,
        renderSparklineBitmap(context, data.trendPoints, data.scalePoints),
      )

      views.setOnClickPendingIntent(R.id.trend_widget_root, buildDashboardIntent(context))
      appWidgetManager.updateAppWidget(appWidgetId, views)
    }
  }
}
