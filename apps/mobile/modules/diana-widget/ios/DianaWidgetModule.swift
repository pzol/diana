import ExpoModulesCore
import Foundation
import WidgetKit
#if canImport(ActivityKit)
import ActivityKit
#endif

private let dianaWidgetAppGroupId = "group.app.diana.calories"
private let dianaWidgetSnapshotKey = "diana_widget_snapshot_json"

private struct LiveActivitySnapshotDTO: Decodable {
  let dateKey: String
  let kcal: Int
  let kcalTarget: Int
  let kcalProgress: Double
  let protein: Int
  let proteinTarget: Int
  let proteinPct: Int
  let fat: Int
  let fatTarget: Int
  let fatPct: Int
  let carbs: Int
  let carbsTarget: Int
  let carbsPct: Int
}

#if canImport(ActivityKit)
@available(iOS 16.2, *)
private func decodeLiveActivityState(from json: String) -> DianaLiveActivityAttributes.ContentState? {
  guard let data = json.data(using: .utf8),
        let dto = try? JSONDecoder().decode(LiveActivitySnapshotDTO.self, from: data)
  else {
    return nil
  }
  return DianaLiveActivityAttributes.ContentState(
    dateKey: dto.dateKey,
    kcal: max(0, dto.kcal),
    kcalTarget: max(0, dto.kcalTarget),
    kcalProgress: min(1.0, max(0.0, dto.kcalProgress)),
    protein: max(0, dto.protein),
    proteinTarget: max(0, dto.proteinTarget),
    proteinPct: max(0, dto.proteinPct),
    fat: max(0, dto.fat),
    fatTarget: max(0, dto.fatTarget),
    fatPct: max(0, dto.fatPct),
    carbs: max(0, dto.carbs),
    carbsTarget: max(0, dto.carbsTarget),
    carbsPct: max(0, dto.carbsPct)
  )
}

private func nextMidnightDate(from now: Date = Date()) -> Date {
  let calendar = Calendar.current
  return calendar.nextDate(
    after: now,
    matching: DateComponents(hour: 0, minute: 0, second: 5),
    matchingPolicy: .nextTime
  ) ?? now.addingTimeInterval(3600 * 12)
}

@available(iOS 16.2, *)
private func activeLiveActivities() -> [Activity<DianaLiveActivityAttributes>] {
  Activity<DianaLiveActivityAttributes>.activities.filter {
    $0.activityState == .active || $0.activityState == .stale
  }
}

@available(iOS 16.2, *)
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

    Function("isLiveActivitySupported") { () -> Bool in
      #if canImport(ActivityKit)
      if #available(iOS 16.2, *) {
        return ActivityAuthorizationInfo().areActivitiesEnabled
      }
      #endif
      return false
    }

    Function("isLiveActivityActive") { () -> Bool in
      #if canImport(ActivityKit)
      if #available(iOS 16.2, *) {
        return !activeLiveActivities().isEmpty
      }
      #endif
      return false
    }

    AsyncFunction("startLiveActivity") { (json: String) async -> Bool in
      #if canImport(ActivityKit)
      if #available(iOS 16.2, *) {
        return await DianaLiveActivityCoordinator.shared.start(json: json)
      }
      #endif
      return false
    }

    AsyncFunction("updateLiveActivity") { (json: String) async -> Bool in
      #if canImport(ActivityKit)
      if #available(iOS 16.2, *) {
        return await DianaLiveActivityCoordinator.shared.update(json: json)
      }
      #endif
      return false
    }

    AsyncFunction("endLiveActivity") { () async -> Bool in
      #if canImport(ActivityKit)
      if #available(iOS 16.2, *) {
        return await DianaLiveActivityCoordinator.shared.endAll()
      }
      #endif
      return false
    }
  }
}
