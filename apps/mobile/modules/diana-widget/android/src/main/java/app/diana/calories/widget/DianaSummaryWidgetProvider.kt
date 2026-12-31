package app.diana.calories.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.widget.RemoteViews
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Fourth Home Screen Widget ("Diana Daily Summary"):
 * Three equal donut columns — Total Calories, Steps & Activity (dual concentric ring),
 * and Macros (triple concentric ring) — paired with the right-hand 3 quick-action tiles.
 */
class DianaSummaryWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    for (appWidgetId in appWidgetIds) {
      updateWidget(context, appWidgetManager, appWidgetId)
    }
  }

  companion object {
    private const val DONUT_SIZE_DP = 84f
    private const val COLOR_SKY_LIGHT = 0xFF7DD3FC.toInt()
    private const val COLOR_AMBER_LIGHT = 0xFFFCD34D.toInt()
    private const val COLOR_MUTED = 0xFF64748B.toInt()

    private const val REQ_CALORIES = 4001
    private const val REQ_ACTIVITY = 4002
    private const val REQ_MACROS = 4003
    private const val REQ_AI_SNAP = 4004
    private const val REQ_SCAN = 4005
    private const val REQ_SEARCH = 4006

    fun updateAllWidgets(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, DianaSummaryWidgetProvider::class.java)
      val widgetIds = manager.getAppWidgetIds(component)
      for (id in widgetIds) {
        updateWidget(context, manager, id)
      }
    }

    private fun updateWidget(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int) {
      val data = DianaWidgetProvider.loadSnapshot(context)
      val views = RemoteViews(context.packageName, R.layout.diana_summary_widget)

      // 1. Calories donut
      val calRing = DianaWidgetProvider.renderConcentricRingsBitmap(
        context = context,
        sizeDp = DONUT_SIZE_DP,
        rings = listOf(
          DianaWidgetProvider.RingSpec(
            progress = data.kcalProgress,
            color = DianaWidgetProvider.RING_ACCENT_COLOR,
            strokeDp = 8.0f,
          ),
        ),
      )
      views.setImageViewBitmap(R.id.widget_summary_cal_ring, calRing)
      views.setTextViewText(R.id.widget_summary_cal_value, data.kcal.toString())
      views.setTextViewText(R.id.widget_summary_cal_target, "/ ${data.kcalTarget}")
      if (data.kcalTarget <= 0) {
        views.setTextViewText(R.id.widget_summary_cal_sub, "No target")
        views.setTextColor(R.id.widget_summary_cal_sub, COLOR_MUTED)
      } else if (data.kcal > data.kcalTarget) {
        views.setTextViewText(R.id.widget_summary_cal_sub, "${data.kcal - data.kcalTarget} over")
        views.setTextColor(R.id.widget_summary_cal_sub, DianaWidgetProvider.RING_ACTIVE_KCAL_COLOR)
      } else {
        views.setTextViewText(R.id.widget_summary_cal_sub, "${data.kcalTarget - data.kcal} left")
        views.setTextColor(R.id.widget_summary_cal_sub, DianaWidgetProvider.RING_ACCENT_COLOR)
      }

      // 2. Activity dual concentric donut (outer: steps, inner: active kcal)
      val actRing = DianaWidgetProvider.renderConcentricRingsBitmap(
        context = context,
        sizeDp = DONUT_SIZE_DP,
        rings = listOf(
          DianaWidgetProvider.RingSpec(
            progress = data.stepsProgress,
            color = DianaWidgetProvider.RING_STEPS_COLOR,
            strokeDp = 6.5f,
            gapAfterDp = 2.4f,
          ),
          DianaWidgetProvider.RingSpec(
            progress = data.activeKcalProgress,
            color = DianaWidgetProvider.RING_ACTIVE_KCAL_COLOR,
            strokeDp = 5.5f,
          ),
        ),
      )
      views.setImageViewBitmap(R.id.widget_summary_act_ring, actRing)
      views.setTextViewText(R.id.widget_summary_act_value, DianaWidgetProvider.formatCompactSteps(data.todaySteps))
      views.setTextViewText(
        R.id.widget_summary_act_sub_in,
        if (data.todayActiveKcal != null) "${data.todayActiveKcal} cal" else "steps",
      )
      when {
        data.todaySteps != null -> {
          views.setTextViewText(
            R.id.widget_summary_act_sub,
            "${DianaWidgetProvider.formatExactSteps(data.todaySteps)} steps",
          )
          views.setTextColor(R.id.widget_summary_act_sub, COLOR_SKY_LIGHT)
        }
        data.todayActiveKcal != null -> {
          views.setTextViewText(R.id.widget_summary_act_sub, "${data.todayActiveKcal} kcal")
          views.setTextColor(R.id.widget_summary_act_sub, COLOR_AMBER_LIGHT)
        }
        else -> {
          views.setTextViewText(R.id.widget_summary_act_sub, "\u2014")
          views.setTextColor(R.id.widget_summary_act_sub, COLOR_MUTED)
        }
      }

      // 3. Macros triple concentric donut (outer: Protein, middle: Carbs, inner: Fat)
      val proteinProgress = min(1f, data.proteinPct / 100f)
      val carbsProgress = min(1f, data.carbsPct / 100f)
      val fatProgress = min(1f, data.fatPct / 100f)
      val macroRing = DianaWidgetProvider.renderConcentricRingsBitmap(
        context = context,
        sizeDp = DONUT_SIZE_DP,
        rings = listOf(
          DianaWidgetProvider.RingSpec(
            progress = proteinProgress,
            color = DianaWidgetProvider.RING_PROTEIN_COLOR,
            strokeDp = 5.8f,
            gapAfterDp = 2.2f,
          ),
          DianaWidgetProvider.RingSpec(
            progress = carbsProgress,
            color = DianaWidgetProvider.RING_CARBS_COLOR,
            strokeDp = 5.8f,
            gapAfterDp = 2.2f,
          ),
          DianaWidgetProvider.RingSpec(
            progress = fatProgress,
            color = DianaWidgetProvider.RING_FAT_COLOR,
            strokeDp = 5.8f,
          ),
        ),
      )
      views.setImageViewBitmap(R.id.widget_summary_macro_ring, macroRing)
      val meanMacroPct = ((min(100, data.proteinPct) + min(100, data.fatPct) + min(100, data.carbsPct)) / 3f).roundToInt()
      views.setTextViewText(R.id.widget_summary_macro_pct, "${meanMacroPct}%")
      views.setTextViewText(R.id.widget_summary_macro_p, "P${data.protein}")
      views.setTextViewText(R.id.widget_summary_macro_f, "F${data.fat}")
      views.setTextViewText(R.id.widget_summary_macro_c, "C${data.carbs}")

      // Deep links
      views.setOnClickPendingIntent(
        R.id.widget_summary_col_calories,
        DianaWidgetProvider.buildDeepLinkIntent(context, "diana://food-log", REQ_CALORIES),
      )
      views.setOnClickPendingIntent(
        R.id.widget_summary_col_activity,
        DianaWidgetProvider.buildDeepLinkIntent(context, "diana://", REQ_ACTIVITY),
      )
      views.setOnClickPendingIntent(
        R.id.widget_summary_col_macros,
        DianaWidgetProvider.buildDeepLinkIntent(context, "diana://food-log", REQ_MACROS),
      )
      DianaWidgetProvider.bindQuickActionTiles(context, views, REQ_AI_SNAP, REQ_SCAN, REQ_SEARCH)

      appWidgetManager.updateAppWidget(appWidgetId, views)
    }
  }
}
