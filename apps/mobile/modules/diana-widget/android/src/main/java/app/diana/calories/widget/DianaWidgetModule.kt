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
      true
    }

    Function("reloadWidgets") {
      val context = appContext.reactContext ?: return@Function false
      DianaWidgetProvider.updateAllWidgets(context)
      DianaTrendWidgetProvider.updateAllWidgets(context)
      true
    }
  }
}
