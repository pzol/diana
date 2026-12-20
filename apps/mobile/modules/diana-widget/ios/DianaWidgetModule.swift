import ExpoModulesCore
import Foundation
import WidgetKit

private let dianaWidgetAppGroupId = "group.app.diana.calories"
private let dianaWidgetSnapshotKey = "diana_widget_snapshot_json"

public final class DianaWidgetModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DianaWidget")

    Function("syncWidgetSnapshot") { (json: String) -> Bool in
      guard let defaults = UserDefaults(suiteName: dianaWidgetAppGroupId) else {
        return false
      }
      defaults.set(json, forKey: dianaWidgetSnapshotKey)
      defaults.synchronize()
      if #available(iOS 14.0, *) {
        WidgetCenter.shared.reloadAllTimelines()
      }
      return true
    }

    Function("reloadWidgets") { () -> Bool in
      if #available(iOS 14.0, *) {
        WidgetCenter.shared.reloadAllTimelines()
      }
      return true
    }
  }
}
