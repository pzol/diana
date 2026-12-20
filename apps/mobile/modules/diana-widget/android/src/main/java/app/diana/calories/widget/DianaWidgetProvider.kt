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

  private data class SnapshotData(
    val dateKey: String,
    val kcal: Int,
    val kcalTarget: Int,
    val kcalProgress: Float,
    val protein: Int,
    val proteinPct: Int,
    val fat: Int,
    val fatPct: Int,
    val carbs: Int,
    val carbsPct: Int,
  )

  companion object {
    private const val PREFS_NAME = "diana_widget_prefs"
    private const val KEY_SNAPSHOT_JSON = "snapshot_json"

    private const val RING_TRACK_COLOR = 0xFF1E293B.toInt()
    private const val RING_ACCENT_COLOR = 0xFF10B981.toInt()
    private const val RING_SIZE_DP = 90f
    private const val RING_STROKE_DP = 9.5f
    private const val MAX_RING_BITMAP_PX = 280

    private const val REQ_SUMMARY = 1001
    private const val REQ_FOOD_LOG = 1002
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

    private fun todayDateKey(): String {
      return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
    }

    private fun loadSnapshot(context: Context): SnapshotData {
      val today = todayDateKey()
      val empty = SnapshotData(
        dateKey = today,
        kcal = 0,
        kcalTarget = 2000,
        kcalProgress = 0f,
        protein = 0,
        proteinPct = 0,
        fat = 0,
        fatPct = 0,
        carbs = 0,
        carbsPct = 0,
      )
      val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(KEY_SNAPSHOT_JSON, null) ?: return empty

      return try {
        val obj = JSONObject(raw)
        val dateKey = obj.optString("dateKey", "")
        val kcalTarget = max(0, obj.optInt("kcalTarget", 2000))
        if (dateKey != today) {
          empty.copy(kcalTarget = kcalTarget)
        } else {
          val progress = obj.optDouble("kcalProgress", 0.0).toFloat()
          SnapshotData(
            dateKey = dateKey,
            kcal = max(0, obj.optInt("kcal", 0)),
            kcalTarget = kcalTarget,
            kcalProgress = min(1f, max(0f, progress)),
            protein = max(0, obj.optInt("protein", 0)),
            proteinPct = max(0, obj.optInt("proteinPct", 0)),
            fat = max(0, obj.optInt("fat", 0)),
            fatPct = max(0, obj.optInt("fatPct", 0)),
            carbs = max(0, obj.optInt("carbs", 0)),
            carbsPct = max(0, obj.optInt("carbsPct", 0)),
          )
        }
      } catch (_: Throwable) {
        empty
      }
    }

    private fun renderProgressRingBitmap(context: Context, progress: Float): Bitmap {
      val density = max(1f, context.resources.displayMetrics.density)
      val sizePx = min(MAX_RING_BITMAP_PX, max(92, (RING_SIZE_DP * density).roundToInt()))
      val strokePx = sizePx * (RING_STROKE_DP / RING_SIZE_DP)
      val inset = strokePx / 2f + 2f

      val bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      canvas.drawColor(Color.TRANSPARENT)

      val bounds = RectF(inset, inset, sizePx - inset, sizePx - inset)

      val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = strokePx
        color = RING_TRACK_COLOR
      }
      canvas.drawOval(bounds, trackPaint)

      val clamped = min(1f, max(0f, progress))
      if (clamped > 0f) {
        val arcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          style = Paint.Style.STROKE
          strokeWidth = strokePx
          strokeCap = Paint.Cap.ROUND
          color = RING_ACCENT_COLOR
        }
        val sweep = if (clamped >= 0.999f) 360f else max(2f, 360f * clamped)
        canvas.drawArc(bounds, -90f, sweep, false, arcPaint)
      }

      return bitmap
    }

    private fun buildDeepLinkIntent(context: Context, uriString: String, requestCode: Int): PendingIntent {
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

      views.setTextViewText(R.id.widget_protein_value, "${data.protein}g \u00B7 ${data.proteinPct}%")
      views.setProgressBar(R.id.widget_protein_bar, 100, min(100, data.proteinPct), false)

      views.setTextViewText(R.id.widget_fat_value, "${data.fat}g \u00B7 ${data.fatPct}%")
      views.setProgressBar(R.id.widget_fat_bar, 100, min(100, data.fatPct), false)

      views.setTextViewText(R.id.widget_carbs_value, "${data.carbs}g \u00B7 ${data.carbsPct}%")
      views.setProgressBar(R.id.widget_carbs_bar, 100, min(100, data.carbsPct), false)

      views.setOnClickPendingIntent(
        R.id.widget_summary_area,
        buildDeepLinkIntent(context, "diana://food-log", REQ_SUMMARY),
      )
      views.setOnClickPendingIntent(
        R.id.widget_action_food_log,
        buildDeepLinkIntent(context, "diana://food-log", REQ_FOOD_LOG),
      )
      views.setOnClickPendingIntent(
        R.id.widget_action_scan,
        buildDeepLinkIntent(context, "diana://add-food?scan=1", REQ_SCAN),
      )
      views.setOnClickPendingIntent(
        R.id.widget_action_search,
        buildDeepLinkIntent(context, "diana://add-food", REQ_SEARCH),
      )

      appWidgetManager.updateAppWidget(appWidgetId, views)
    }
  }
}
