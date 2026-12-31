package app.diana.calories.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.widget.RemoteViews

/**
 * Fifth Home Screen Widget ("Diana Calories & Steps"):
 * Matches Diana Calories (left 90dp ring, middle macro bars, right 3 quick-action tiles),
 * adding an inner sky-blue steps progress ring inside the emerald calorie ring and a compact
 * steps readout beneath the calorie target.
 */
class DianaCaloriesStepsWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    for (appWidgetId in appWidgetIds) {
      updateWidget(context, appWidgetManager, appWidgetId)
    }
  }

  companion object {
    private const val RING_SIZE_DP = 90f
    private const val REQ_SUMMARY = 5001
    private const val REQ_AI_SNAP = 5002
    private const val REQ_SCAN = 5003
    private const val REQ_SEARCH = 5004

    fun updateAllWidgets(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, DianaCaloriesStepsWidgetProvider::class.java)
      val widgetIds = manager.getAppWidgetIds(component)
      for (id in widgetIds) {
        updateWidget(context, manager, id)
      }
    }

    private fun updateWidget(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int) {
      val data = DianaWidgetProvider.loadSnapshot(context)
      val views = RemoteViews(context.packageName, R.layout.diana_calories_steps_widget)

      val ringBitmap = DianaWidgetProvider.renderConcentricRingsBitmap(
        context = context,
        sizeDp = RING_SIZE_DP,
        rings = listOf(
          DianaWidgetProvider.RingSpec(
            progress = data.kcalProgress,
            color = DianaWidgetProvider.RING_ACCENT_COLOR,
            strokeDp = 7.5f,
            gapAfterDp = 2.5f,
          ),
          DianaWidgetProvider.RingSpec(
            progress = data.stepsProgress,
            color = DianaWidgetProvider.RING_STEPS_COLOR,
            strokeDp = 5.5f,
          ),
        ),
      )
      views.setImageViewBitmap(R.id.widget_ring_image, ringBitmap)
      views.setTextViewText(R.id.widget_kcal_value, data.kcal.toString())
      views.setTextViewText(R.id.widget_kcal_target, "/ ${data.kcalTarget}")
      views.setTextViewText(R.id.widget_steps_value, DianaWidgetProvider.formatCompactSteps(data.todaySteps))

      DianaWidgetProvider.bindMacroBars(views, data)

      views.setOnClickPendingIntent(
        R.id.widget_summary_area,
        DianaWidgetProvider.buildDeepLinkIntent(context, "diana://food-log", REQ_SUMMARY),
      )
      DianaWidgetProvider.bindQuickActionTiles(context, views, REQ_AI_SNAP, REQ_SCAN, REQ_SEARCH)

      appWidgetManager.updateAppWidget(appWidgetId, views)
    }
  }
}
