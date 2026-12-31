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
import android.graphics.RectF
import android.net.Uri
import android.widget.RemoteViews
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

class DianaWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    for (appWidgetId in appWidgetIds) {
      updateWidget(context, appWidgetManager, appWidgetId)
    }
  }

  internal data class SnapshotData(
    val kcal: Int,
    val kcalTarget: Int,
    val kcalProgress: Float,
    val protein: Int,
    val proteinPct: Int,
    val fat: Int,
    val fatPct: Int,
    val carbs: Int,
    val carbsPct: Int,
    val todaySteps: Int?,
    val todayActiveKcal: Int?,
    val stepsTarget: Int,
    val activeKcalTarget: Int,
  ) {
    val stepsProgress: Float
      get() = if (todaySteps != null && stepsTarget > 0) {
        min(1f, max(0f, todaySteps.toFloat() / stepsTarget.toFloat()))
      } else {
        0f
      }

    val activeKcalProgress: Float
      get() = if (todayActiveKcal != null && activeKcalTarget > 0) {
        min(1f, max(0f, todayActiveKcal.toFloat() / activeKcalTarget.toFloat()))
      } else {
        0f
      }
  }

  internal data class RingSpec(
    val progress: Float,
    val color: Int,
    val strokeDp: Float,
    val gapAfterDp: Float = 0f,
  )

  companion object {
    internal const val PREFS_NAME = "diana_widget_prefs"
    internal const val KEY_SNAPSHOT_JSON = "snapshot_json"

    internal const val DEFAULT_STEPS_TARGET = 8000
    internal const val DEFAULT_ACTIVE_KCAL_TARGET = 400

    internal const val RING_TRACK_COLOR = 0xFF1E293B.toInt()
    internal const val RING_ACCENT_COLOR = 0xFF10B981.toInt()
    internal const val RING_STEPS_COLOR = 0xFF38BDF8.toInt()
    internal const val RING_ACTIVE_KCAL_COLOR = 0xFFF59E0B.toInt()
    internal const val RING_PROTEIN_COLOR = 0xFFF43F5E.toInt()
    internal const val RING_FAT_COLOR = 0xFFF59E0B.toInt()
    internal const val RING_CARBS_COLOR = 0xFF38BDF8.toInt()

    private const val RING_SIZE_DP = 90f
    private const val RING_STROKE_DP = 9.5f
    private const val MAX_RING_BITMAP_PX = 360

    private const val REQ_SUMMARY = 1001
    private const val REQ_AI_SNAP = 1002
    private const val REQ_SCAN = 1003
    private const val REQ_SEARCH = 1004

    fun saveSnapshotJson(context: Context, json: String) {
      context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_SNAPSHOT_JSON, json)
        .apply()
    }

    fun updateAllWidgets(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, DianaWidgetProvider::class.java)
      val widgetIds = manager.getAppWidgetIds(component)
      for (id in widgetIds) {
        updateWidget(context, manager, id)
      }
    }

    internal fun todayDateKey(): String {
      return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
    }

    internal fun loadSnapshot(context: Context): SnapshotData {
      val today = todayDateKey()
      val empty = SnapshotData(
        kcal = 0,
        kcalTarget = 2000,
        kcalProgress = 0f,
        protein = 0,
        proteinPct = 0,
        fat = 0,
        fatPct = 0,
        carbs = 0,
        carbsPct = 0,
        todaySteps = null,
        todayActiveKcal = null,
        stepsTarget = DEFAULT_STEPS_TARGET,
        activeKcalTarget = DEFAULT_ACTIVE_KCAL_TARGET,
      )
      val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(KEY_SNAPSHOT_JSON, null) ?: return empty

      return try {
        val obj = JSONObject(raw)
        val dateKey = obj.optString("dateKey", "")
        val kcalTarget = max(0, obj.optInt("kcalTarget", 2000))
        val rawStepsTarget = obj.optInt("stepsTarget", DEFAULT_STEPS_TARGET)
        val stepsTarget = if (rawStepsTarget > 0) rawStepsTarget else DEFAULT_STEPS_TARGET
        val rawActiveTarget = obj.optInt("activeKcalTarget", DEFAULT_ACTIVE_KCAL_TARGET)
        val activeKcalTarget = if (rawActiveTarget > 0) rawActiveTarget else DEFAULT_ACTIVE_KCAL_TARGET

        if (dateKey != today) {
          empty.copy(
            kcalTarget = kcalTarget,
            stepsTarget = stepsTarget,
            activeKcalTarget = activeKcalTarget,
          )
        } else {
          val progress = obj.optDouble("kcalProgress", 0.0).toFloat()
          val todaySteps = if (!obj.isNull("todaySteps")) {
            max(0, obj.optInt("todaySteps", 0))
          } else {
            null
          }
          val todayActiveKcal = if (!obj.isNull("todayActiveKcal")) {
            max(0, obj.optInt("todayActiveKcal", 0))
          } else {
            null
          }
          SnapshotData(
            kcal = max(0, obj.optInt("kcal", 0)),
            kcalTarget = kcalTarget,
            kcalProgress = min(1f, max(0f, progress)),
            protein = max(0, obj.optInt("protein", 0)),
            proteinPct = max(0, obj.optInt("proteinPct", 0)),
            fat = max(0, obj.optInt("fat", 0)),
            fatPct = max(0, obj.optInt("fatPct", 0)),
            carbs = max(0, obj.optInt("carbs", 0)),
            carbsPct = max(0, obj.optInt("carbsPct", 0)),
            todaySteps = todaySteps,
            todayActiveKcal = todayActiveKcal,
            stepsTarget = stepsTarget,
            activeKcalTarget = activeKcalTarget,
          )
        }
      } catch (_: Throwable) {
        empty
      }
    }

    internal fun renderConcentricRingsBitmap(
      context: Context,
      sizeDp: Float,
      rings: List<RingSpec>,
    ): Bitmap {
      val density = max(1f, context.resources.displayMetrics.density)
      val sizePx = min(MAX_RING_BITMAP_PX, max(92, (sizeDp * density).roundToInt()))
      val scale = sizePx / sizeDp

      val bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      canvas.drawColor(Color.TRANSPARENT)

      var outerEdgePx = 2f
      for (ring in rings) {
        val strokePx = ring.strokeDp * scale
        val centerInset = outerEdgePx + strokePx / 2f
        val bounds = RectF(centerInset, centerInset, sizePx - centerInset, sizePx - centerInset)
        if (bounds.width() <= 0f || bounds.height() <= 0f) break

        val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          style = Paint.Style.STROKE
          strokeWidth = strokePx
          color = RING_TRACK_COLOR
        }
        canvas.drawOval(bounds, trackPaint)

        val clamped = min(1f, max(0f, ring.progress))
        if (clamped > 0f) {
          val arcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = strokePx
            strokeCap = Paint.Cap.ROUND
            color = ring.color
          }
          val sweep = if (clamped >= 0.999f) 360f else max(2f, 360f * clamped)
          canvas.drawArc(bounds, -90f, sweep, false, arcPaint)
        }

        outerEdgePx += strokePx + ring.gapAfterDp * scale
      }

      return bitmap
    }

    internal fun formatCompactSteps(steps: Int?): String {
      if (steps == null) return "\u2014"
      val clamped = max(0, steps)
      if (clamped < 1000) return clamped.toString()
      val tenths = (clamped / 100.0).roundToInt()
      return if (tenths % 10 == 0) {
        "${tenths / 10}k"
      } else {
        "${tenths / 10}.${tenths % 10}k"
      }
    }

    internal fun formatExactSteps(steps: Int): String {
      val digits = max(0, steps).toString()
      if (digits.length <= 3) return digits
      val sb = StringBuilder()
      val firstGroup = digits.length % 3
      var idx = 0
      if (firstGroup > 0) {
        sb.append(digits.substring(0, firstGroup))
        idx = firstGroup
      }
      while (idx < digits.length) {
        if (sb.isNotEmpty()) sb.append(' ')
        sb.append(digits.substring(idx, idx + 3))
        idx += 3
      }
      return sb.toString()
    }

    internal fun bindMacroBars(views: RemoteViews, data: SnapshotData) {
      views.setTextViewText(R.id.widget_protein_value, "${data.protein}g \u00B7 ${data.proteinPct}%")
      views.setProgressBar(R.id.widget_protein_bar, 100, min(100, data.proteinPct), false)

      views.setTextViewText(R.id.widget_fat_value, "${data.fat}g \u00B7 ${data.fatPct}%")
      views.setProgressBar(R.id.widget_fat_bar, 100, min(100, data.fatPct), false)

      views.setTextViewText(R.id.widget_carbs_value, "${data.carbs}g \u00B7 ${data.carbsPct}%")
      views.setProgressBar(R.id.widget_carbs_bar, 100, min(100, data.carbsPct), false)
    }

    internal fun bindQuickActionTiles(
      context: Context,
      views: RemoteViews,
      reqAiSnap: Int,
      reqScan: Int,
      reqSearch: Int,
    ) {
      views.setOnClickPendingIntent(
        R.id.widget_action_ai_snap,
        buildDeepLinkIntent(context, "diana://add-food?aiSnap=1", reqAiSnap),
      )
      views.setOnClickPendingIntent(
        R.id.widget_action_scan,
        buildDeepLinkIntent(context, "diana://add-food?scan=1", reqScan),
      )
      views.setOnClickPendingIntent(
        R.id.widget_action_search,
        buildDeepLinkIntent(context, "diana://add-food", reqSearch),
      )
    }

    private fun renderProgressRingBitmap(context: Context, progress: Float): Bitmap {
      return renderConcentricRingsBitmap(
        context = context,
        sizeDp = RING_SIZE_DP,
        rings = listOf(RingSpec(progress = progress, color = RING_ACCENT_COLOR, strokeDp = RING_STROKE_DP)),
      )
    }

    internal fun buildDeepLinkIntent(context: Context, uriString: String, requestCode: Int): PendingIntent {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uriString)).apply {
        setPackage(context.packageName)
        addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        )
      }
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      return PendingIntent.getActivity(context, requestCode, intent, flags)
    }

    private fun updateWidget(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int) {
      val data = loadSnapshot(context)
      val views = RemoteViews(context.packageName, R.layout.diana_widget)

      val ringBitmap = renderProgressRingBitmap(context, data.kcalProgress)
      views.setImageViewBitmap(R.id.widget_ring_image, ringBitmap)
      views.setTextViewText(R.id.widget_kcal_value, data.kcal.toString())
      views.setTextViewText(R.id.widget_kcal_target, "/ ${data.kcalTarget}")

      bindMacroBars(views, data)

      views.setOnClickPendingIntent(
        R.id.widget_summary_area,
        buildDeepLinkIntent(context, "diana://food-log", REQ_SUMMARY),
      )
      bindQuickActionTiles(context, views, REQ_AI_SNAP, REQ_SCAN, REQ_SEARCH)

      appWidgetManager.updateAppWidget(appWidgetId, views)
    }
  }
}
