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
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import android.net.Uri
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Second Home Screen Widget: displays the user's 7-day EMA Weight Trend, 7-day delta,
 * latest scale & target weight, and a full-width weight progress sparkline chart.
 */
class DianaTrendWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    for (appWidgetId in appWidgetIds) {
      updateWidget(context, appWidgetManager, appWidgetId)
    }
  }

  private data class WeightTrendData(
    val weightScaleKg: Double?,
    val weightTrendKg: Double?,
    val weightTargetKg: Double?,
    val weightDelta7dKg: Double?,
    val trendPoints: List<Double>,
    val scalePoints: List<Double?>,
  )

  companion object {
    private const val TRACK_COLOR = 0xFF1E293B.toInt()
    private const val EMERALD_COLOR = 0xFF10B981.toInt()
    private const val EMERALD_TOP_FILL = 0x4410B981
    private const val EMERALD_BOT_FILL = 0x0510B981
    private const val AMBER_COLOR = 0xFFF5B841.toInt()
    private const val DOT_COLOR = 0xAA94A3B8.toInt()
    private const val LABEL_COLOR = 0xFF64748B.toInt()
    private const val GRID_COLOR = 0x44334155
    private const val GOAL_LINE_COLOR = 0x8838BDF8.toInt()
    private const val CARD_BG_COLOR = 0xFF10161F.toInt()

    private const val SPARK_MAX_W_PX = 560
    private const val SPARK_MAX_H_PX = 180
    private const val REQ_DASHBOARD = 2001

    fun updateAllWidgets(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, DianaTrendWidgetProvider::class.java)
      val widgetIds = manager.getAppWidgetIds(component)
      for (id in widgetIds) {
        updateWidget(context, manager, id)
      }
    }

    private fun parseAlignedPoints(
      trendArr: JSONArray?,
      scaleArr: JSONArray?,
    ): Pair<List<Double>, List<Double?>> {
      if (trendArr == null) return emptyList<Double>() to emptyList()
      val trendOut = ArrayList<Double>(trendArr.length())
      val scaleOut = ArrayList<Double?>(trendArr.length())
      for (i in 0 until trendArr.length()) {
        val trendVal = trendArr.optDouble(i, Double.NaN)
        if (!trendVal.isFinite() || trendVal <= 0.0) continue
        trendOut.add(trendVal)
        val scaleVal = if (scaleArr != null && i < scaleArr.length()) {
          scaleArr.optDouble(i, Double.NaN).takeIf { it.isFinite() && it > 0.0 }
        } else {
          null
        }
        scaleOut.add(scaleVal)
      }
      return trendOut to scaleOut
    }

    private fun optNullableDouble(obj: JSONObject, key: String): Double? {
      if (!obj.has(key) || obj.isNull(key)) return null
      val v = obj.optDouble(key, Double.NaN)
      return if (v.isFinite()) v else null
    }

    private fun loadSnapshot(context: Context): WeightTrendData {
      val empty = WeightTrendData(
        weightScaleKg = null,
        weightTrendKg = null,
        weightTargetKg = null,
        weightDelta7dKg = null,
        trendPoints = emptyList(),
        scalePoints = emptyList(),
      )
      val raw = context.getSharedPreferences(DianaWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
        .getString(DianaWidgetProvider.KEY_SNAPSHOT_JSON, null) ?: return empty

      return try {
        val obj = JSONObject(raw)
        val (trendPoints, scalePoints) = parseAlignedPoints(
          obj.optJSONArray("weightTrendPoints"),
          obj.optJSONArray("weightScalePoints"),
        )
        WeightTrendData(
          weightScaleKg = optNullableDouble(obj, "weightScaleKg"),
          weightTrendKg = optNullableDouble(obj, "weightTrendKg"),
          weightTargetKg = optNullableDouble(obj, "weightTargetKg"),
          weightDelta7dKg = optNullableDouble(obj, "weightDelta7dKg"),
          trendPoints = trendPoints,
          scalePoints = scalePoints,
        )
      } catch (_: Throwable) {
        empty
      }
    }

    private fun renderSparklineBitmap(
      context: Context,
      trendPoints: List<Double>,
      scalePoints: List<Double?>,
      targetKg: Double?,
    ): Bitmap {
      val density = max(1f, context.resources.displayMetrics.density)
      val w = min(SPARK_MAX_W_PX, max(280, (290f * density).roundToInt()))
      val h = min(SPARK_MAX_H_PX, max(96, (78f * density).roundToInt()))
      val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      canvas.drawColor(Color.TRANSPARENT)

      val labelTextSize = max(16f, h * 0.135f)
      val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = LABEL_COLOR
        textSize = labelTextSize
        textAlign = Paint.Align.LEFT
      }

      val leftAxisW = if (trendPoints.size >= 2) labelPaint.measureText("999.9") + 10f else 10f
      val padRight = 12f
      val padTop = 12f
      val padBottom = 12f
      val innerW = max(10f, w - leftAxisW - padRight)
      val innerH = max(10f, h - padTop - padBottom)

      val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = GRID_COLOR
        strokeWidth = 1.5f
      }
      val midY = padTop + innerH / 2f
      canvas.drawLine(leftAxisW, padTop, w - padRight, padTop, gridPaint)
      canvas.drawLine(leftAxisW, midY, w - padRight, midY, gridPaint)
      canvas.drawLine(leftAxisW, h - padBottom, w - padRight, h - padBottom, gridPaint)

      if (trendPoints.size < 2) {
        val flatPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          color = TRACK_COLOR
          strokeWidth = 4f
          strokeCap = Paint.Cap.ROUND
        }
        canvas.drawLine(leftAxisW, midY, w - padRight, midY, flatPaint)
        return bitmap
      }

      val combined = trendPoints + scalePoints.filterNotNull()
      val rawMin = combined.minOrNull() ?: 0.0
      val rawMax = combined.maxOrNull() ?: 0.0
      val padKg = max(0.3, (rawMax - rawMin) * 0.16)
      val minKg = rawMin - padKg
      val maxKg = rawMax + padKg
      val spanKg = max(0.6, maxKg - minKg)

      val topLabel = String.format(Locale.US, "%.1f", maxKg)
      val botLabel = String.format(Locale.US, "%.1f", minKg)
      canvas.drawText(topLabel, 0f, padTop + labelTextSize * 0.35f, labelPaint)
      canvas.drawText(botLabel, 0f, h - padBottom + labelTextSize * 0.25f, labelPaint)

      fun toX(idx: Int, count: Int): Float =
        if (count <= 1) leftAxisW + innerW / 2f else leftAxisW + (idx.toFloat() / (count - 1).toFloat()) * innerW

      fun toY(kg: Double): Float =
        padTop + (1f - ((kg - minKg) / spanKg).toFloat()) * innerH

      if (targetKg != null && targetKg >= minKg && targetKg <= maxKg) {
        val goalY = toY(targetKg)
        val goalPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          color = GOAL_LINE_COLOR
          strokeWidth = 2f
          style = Paint.Style.STROKE
          pathEffect = DashPathEffect(floatArrayOf(8f, 6f), 0f)
        }
        val goalPath = Path().apply {
          moveTo(leftAxisW, goalY)
          lineTo(w - padRight, goalY)
        }
        canvas.drawPath(goalPath, goalPaint)
      }

      val fillPath = Path()
      val linePath = Path()
      for (i in trendPoints.indices) {
        val x = toX(i, trendPoints.size)
        val y = toY(trendPoints[i])
        if (i == 0) {
          linePath.moveTo(x, y)
          fillPath.moveTo(x, h - padBottom)
          fillPath.lineTo(x, y)
        } else {
          linePath.lineTo(x, y)
          fillPath.lineTo(x, y)
        }
      }
      fillPath.lineTo(toX(trendPoints.lastIndex, trendPoints.size), h - padBottom)
      fillPath.close()

      val areaPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        shader = LinearGradient(
          0f,
          padTop,
          0f,
          h - padBottom,
          EMERALD_TOP_FILL,
          EMERALD_BOT_FILL,
          Shader.TileMode.CLAMP,
        )
      }
      canvas.drawPath(fillPath, areaPaint)

      val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = DOT_COLOR
      }
      val dotCount = min(scalePoints.size, trendPoints.size)
      for (i in 0 until dotCount) {
        val scaleKg = scalePoints[i] ?: continue
        canvas.drawCircle(toX(i, trendPoints.size), toY(scaleKg), 3.5f, dotPaint)
      }

      val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 4.8f
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        color = EMERALD_COLOR
      }
      canvas.drawPath(linePath, linePaint)

      val lastX = toX(trendPoints.lastIndex, trendPoints.size)
      val lastY = toY(trendPoints.last())
      val haloPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = CARD_BG_COLOR
      }
      val tipPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = EMERALD_COLOR
      }
      canvas.drawCircle(lastX, lastY, 7.5f, haloPaint)
      canvas.drawCircle(lastX, lastY, 5.2f, tipPaint)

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
      try {
        val data = loadSnapshot(context)
        val views = RemoteViews(context.packageName, R.layout.diana_trend_widget)

        if (data.weightTrendKg != null) {
          views.setTextViewText(
            R.id.trend_weight_value,
            String.format(Locale.US, "%.1f kg", data.weightTrendKg),
          )

          val delta = data.weightDelta7dKg
          if (delta != null) {
            val safe = if (abs(delta) < 0.05) 0.0 else delta
            val sign = if (safe > 0) "+" else ""
            views.setTextViewText(
              R.id.trend_weight_delta,
              String.format(Locale.US, "%s%.1f kg / 7d", sign, safe),
            )
            views.setTextColor(
              R.id.trend_weight_delta,
              if (safe <= 0.0) EMERALD_COLOR else AMBER_COLOR,
            )
          } else {
            views.setTextViewText(R.id.trend_weight_delta, "7d trend")
            views.setTextColor(R.id.trend_weight_delta, 0xFFF8FAFC.toInt())
          }

          val subParts = mutableListOf<String>()
          if (data.weightScaleKg != null) {
            subParts.add(String.format(Locale.US, "Scale %.1f", data.weightScaleKg))
          }
          if (data.weightTargetKg != null) {
            subParts.add(String.format(Locale.US, "Goal %.1f kg", data.weightTargetKg))
          }
          views.setTextViewText(
            R.id.trend_weight_sub,
            if (subParts.isNotEmpty()) subParts.joinToString(" · ") else "7d smoothed trend",
          )
        } else {
          views.setTextViewText(R.id.trend_weight_value, "— kg")
          views.setTextViewText(R.id.trend_weight_delta, "Sync weight")
          views.setTextColor(R.id.trend_weight_delta, 0xFFF8FAFC.toInt())
          views.setTextViewText(R.id.trend_weight_sub, "Health Connect or manual")
        }

        views.setImageViewBitmap(
          R.id.trend_sparkline,
          renderSparklineBitmap(context, data.trendPoints, data.scalePoints, data.weightTargetKg),
        )

        views.setOnClickPendingIntent(R.id.trend_widget_root, buildDashboardIntent(context))
        appWidgetManager.updateAppWidget(appWidgetId, views)
      } catch (_: Throwable) {
        // Never crash the widget provider on malformed preferences or launcher quirks.
      }
    }
  }
}
