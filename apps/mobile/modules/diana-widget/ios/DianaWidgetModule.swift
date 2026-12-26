import ExpoModulesCore
import Foundation
import WidgetKit
#if canImport(ActivityKit)
import ActivityKit
#endif

private let dianaWidgetAppGroupId = "group.app.diana.calories"
private let dianaWidgetSnapshotKey = "diana_widget_snapshot_json"

#if canImport(ActivityKit)
private func decodeLiveActivityState(from json: String) -> DianaLiveActivityAttributes.ContentState? {
  guard let data = json.data(using: .utf8),
        let decoded = try? JSONDecoder().decode(DianaLiveActivityAttributes.ContentState.self, from: data)
  else {
    return nil
  }
  return DianaLiveActivityAttributes.ContentState(
    dateKey: decoded.dateKey,
    kcal: max(0, decoded.kcal),
    kcalTarget: max(0, decoded.kcalTarget),
    kcalProgress: min(1.0, max(0.0, decoded.kcalProgress)),
    protein: max(0, decoded.protein),
    proteinTarget: max(0, decoded.proteinTarget),
    proteinPct: max(0, decoded.proteinPct),
    fat: max(0, decoded.fat),
    fatTarget: max(0, decoded.fatTarget),
    fatPct: max(0, decoded.fatPct),
    carbs: max(0, decoded.carbs),
    carbsTarget: max(0, decoded.carbsTarget),
    carbsPct: max(0, decoded.carbsPct)
  )
}

private func nextMidnightDate(from now: Date = Date()) -> Date {
  let calendar = Calendar.current
  let startOfToday = calendar.startOfDay(for: now)
  if let startOfTomorrow = calendar.date(byAdding: .day, value: 1, to: startOfToday) {
    return startOfTomorrow.addingTimeInterval(5)
  }
  return now.addingTimeInterval(3600 * 12)
}

private func activeLiveActivities() -> [Activity<DianaLiveActivityAttributes>] {
  Activity<DianaLiveActivityAttributes>.activities.filter {
    $0.activityState == .active || $0.activityState == .stale
  }
}

private actor DianaLiveActivityCoordinator {
  static let shared = DianaLiveActivityCoordinator()

  func start(json: String) async -> Bool {
    guard ActivityAuthorizationInfo().areActivitiesEnabled,
          let state = decodeLiveActivityState(from: json)
    else {
      return false
    }
    let content = ActivityContent(state: state, staleDate: nextMidnightDate())
    let live = activeLiveActivities()
    let ended = Activity<DianaLiveActivityAttributes>.activities.filter {
      $0.activityState != .active && $0.activityState != .stale
    }
    for leftover in ended {
      await leftover.end(nil, dismissalPolicy: .immediate)
    }
    if let first = live.first {
      await first.update(content)
      for extra in live.dropFirst() {
        await extra.end(nil, dismissalPolicy: .immediate)
      }
      return true
    }
    do {
      let attributes = DianaLiveActivityAttributes(title: "Today's Macros")
      _ = try Activity<DianaLiveActivityAttributes>.request(
        attributes: attributes,
        content: content,
        pushType: nil
      )
      return true
    } catch {
      return false
    }
  }

  func update(json: String) async -> Bool {
    let live = activeLiveActivities()
    guard !live.isEmpty,
          let state = decodeLiveActivityState(from: json)
    else {
      return false
    }
    let content = ActivityContent(state: state, staleDate: nextMidnightDate())
    for activity in live {
      await activity.update(content)
    }
    return true
  }

  func endAll() async -> Bool {
    for activity in Activity<DianaLiveActivityAttributes>.activities {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
    return true
  }
}
#endif

public final class DianaWidgetModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DianaWidget")

    Function("syncWidgetSnapshot") { (json: String) -> Bool in
      guard let defaults = UserDefaults(suiteName: dianaWidgetAppGroupId) else {
        return false
      }
      defaults.set(json, forKey: dianaWidgetSnapshotKey)
      WidgetCenter.shared.reloadAllTimelines()
      return true
    }

    Function("reloadWidgets") { () -> Bool in
      WidgetCenter.shared.reloadAllTimelines()
      return true
    }

    Function("isLiveActivitySupported") { () -> Bool in
      #if canImport(ActivityKit)
      return ActivityAuthorizationInfo().areActivitiesEnabled
      #else
      return false
      #endif
    }

    Function("isLiveActivityActive") { () -> Bool in
      #if canImport(ActivityKit)
      return !activeLiveActivities().isEmpty
      #else
      return false
      #endif
    }

    AsyncFunction("startLiveActivity") { (json: String) async -> Bool in
      #if canImport(ActivityKit)
      return await DianaLiveActivityCoordinator.shared.start(json: json)
      #else
      return false
      #endif
    }

    AsyncFunction("updateLiveActivity") { (json: String) async -> Bool in
      #if canImport(ActivityKit)
      return await DianaLiveActivityCoordinator.shared.update(json: json)
      #else
      return false
      #endif
    }

    AsyncFunction("endLiveActivity") { () async -> Bool in
      #if canImport(ActivityKit)
      return await DianaLiveActivityCoordinator.shared.endAll()
      #else
      return false
      #endif
    }
  }
}
