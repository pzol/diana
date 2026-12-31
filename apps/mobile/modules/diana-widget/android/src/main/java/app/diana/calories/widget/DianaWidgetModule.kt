package app.diana.calories.widget

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DianaWidgetModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DianaWidget")

    Function("syncWidgetSnapshot") { json: String ->
      val context = appContext.reactContext ?: return@Function false
      DianaWidgetProvider.saveSnapshotJson(context, json)
      DianaWidgetProvider.updateAllWidgets(context)
      DianaTrendWidgetProvider.updateAllWidgets(context)
      DianaStreakWidgetProvider.updateAllWidgets(context)
      DianaSummaryWidgetProvider.updateAllWidgets(context)
      DianaCaloriesStepsWidgetProvider.updateAllWidgets(context)
      true
    }

    Function("reloadWidgets") {
      val context = appContext.reactContext ?: return@Function false
      DianaWidgetProvider.updateAllWidgets(context)
      DianaTrendWidgetProvider.updateAllWidgets(context)
      DianaStreakWidgetProvider.updateAllWidgets(context)
      DianaSummaryWidgetProvider.updateAllWidgets(context)
      DianaCaloriesStepsWidgetProvider.updateAllWidgets(context)
      true
    }

    Function("isLiveActivitySupported") {
      val context = appContext.reactContext ?: return@Function false
      DianaLiveActivityManager.isSupported(context)
    }

    Function("isLiveActivityActive") {
      val context = appContext.reactContext ?: return@Function false
      DianaLiveActivityManager.isActive(context)
    }

    AsyncFunction("startLiveActivity") { json: String ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      DianaLiveActivityManager.start(context, json)
    }

    AsyncFunction("updateLiveActivity") { json: String ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      DianaLiveActivityManager.update(context, json)
    }

    AsyncFunction("endLiveActivity") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      DianaLiveActivityManager.end(context)
    }
  }
}
