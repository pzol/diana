import SwiftUI
import WidgetKit
#if canImport(ActivityKit)
import ActivityKit
#endif

private let dianaAppGroupId = "group.app.diana.calories"
private let dianaSnapshotKey = "diana_widget_snapshot_json"

private struct StreakRecentDayPayload: Decodable {
  let date: String
  let weekdayLabel: String
  let status: String
}

private struct LossyDecodableArray<Element: Decodable>: Decodable {
  let elements: [Element]

  private struct AnyDecodable: Decodable {}

  init(from decoder: Decoder) throws {
    var container = try decoder.unkeyedContainer()
    var result: [Element] = []
    while !container.isAtEnd {
      if let item = try? container.decode(Element.self) {
        result.append(item)
      } else {
        _ = try? container.decode(AnyDecodable.self)
      }
    }
    self.elements = result
  }
}

private struct StreakProjectionPayload: Decodable {
  let current: Int
  let longest: Int
  let todayStatus: String
  let recent7Days: [StreakRecentDayPayload]
  let recoverableGapDate: String?
  let statusLine: String

  private enum CodingKeys: String, CodingKey {
    case current, longest, todayStatus, recent7Days, recoverableGapDate, statusLine
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    self.current = max(0, (try? c.decode(Int.self, forKey: .current)) ?? 0)
    self.longest = max(self.current, (try? c.decode(Int.self, forKey: .longest)) ?? 0)
    self.todayStatus = (try? c.decode(String.self, forKey: .todayStatus)) ?? "pending"
    self.recent7Days = (try? c.decode(LossyDecodableArray<StreakRecentDayPayload>.self, forKey: .recent7Days))?.elements ?? []
    self.recoverableGapDate = try? c.decodeIfPresent(String.self, forKey: .recoverableGapDate)
    self.statusLine = (try? c.decode(String.self, forKey: .statusLine)) ?? "Start a streak today"
  }
}

private struct StreakRolloverPayload: Decodable {
  let plus1Day: StreakProjectionPayload?
  let plus2Days: StreakProjectionPayload?
  let stale: StreakProjectionPayload?

  private enum CodingKeys: String, CodingKey {
    case plus1Day, plus2Days, stale
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    self.plus1Day = try? c.decodeIfPresent(StreakProjectionPayload.self, forKey: .plus1Day)
    self.plus2Days = try? c.decodeIfPresent(StreakProjectionPayload.self, forKey: .plus2Days)
    self.stale = try? c.decodeIfPresent(StreakProjectionPayload.self, forKey: .stale)
  }
}

private struct WidgetSnapshotPayload: Decodable {
  let dateKey: String
  let kcal: Int
  let kcalTarget: Int
  let kcalProgress: Double
  let protein: Int
  let proteinPct: Int
  let fat: Int
  let fatPct: Int
  let carbs: Int
  let carbsPct: Int
  let weightScaleKg: Double?
  let weightTrendKg: Double?
  let weightTargetKg: Double?
  let weightDelta7dKg: Double?
  let weightTrendPoints: [Double]?
  let weightScalePoints: [Double]?
  let streakCurrent: Int?
  let streakLongest: Int?
  let streakTodayStatus: String?
  let streakRecent7Days: [StreakRecentDayPayload]?
  let streakRecoverableGapDate: String?
  let streakStatusLine: String?
  let streakRollover: StreakRolloverPayload?
  let todaySteps: Int?
  let todayActiveKcal: Int?
  let stepsTarget: Int?
  let activeKcalTarget: Int?

  private enum CodingKeys: String, CodingKey {
    case dateKey, kcal, kcalTarget, kcalProgress
    case protein, proteinPct, fat, fatPct, carbs, carbsPct
    case weightScaleKg, weightTrendKg, weightTargetKg, weightDelta7dKg
    case weightTrendPoints, weightScalePoints
    case streakCurrent, streakLongest, streakTodayStatus
    case streakRecent7Days, streakRecoverableGapDate, streakStatusLine, streakRollover
    case todaySteps, todayActiveKcal, stepsTarget, activeKcalTarget
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    self.dateKey = try c.decode(String.self, forKey: .dateKey)
    self.kcal = try c.decode(Int.self, forKey: .kcal)
    self.kcalTarget = try c.decode(Int.self, forKey: .kcalTarget)
    self.kcalProgress = try c.decode(Double.self, forKey: .kcalProgress)
    self.protein = try c.decode(Int.self, forKey: .protein)
    self.proteinPct = try c.decode(Int.self, forKey: .proteinPct)
    self.fat = try c.decode(Int.self, forKey: .fat)
    self.fatPct = try c.decode(Int.self, forKey: .fatPct)
    self.carbs = try c.decode(Int.self, forKey: .carbs)
    self.carbsPct = try c.decode(Int.self, forKey: .carbsPct)
    self.weightScaleKg = try? c.decodeIfPresent(Double.self, forKey: .weightScaleKg)
    self.weightTrendKg = try? c.decodeIfPresent(Double.self, forKey: .weightTrendKg)
    self.weightTargetKg = try? c.decodeIfPresent(Double.self, forKey: .weightTargetKg)
    self.weightDelta7dKg = try? c.decodeIfPresent(Double.self, forKey: .weightDelta7dKg)
    self.weightTrendPoints = try? c.decodeIfPresent([Double].self, forKey: .weightTrendPoints)
    self.weightScalePoints = try? c.decodeIfPresent([Double].self, forKey: .weightScalePoints)
    self.streakCurrent = try? c.decodeIfPresent(Int.self, forKey: .streakCurrent)
    self.streakLongest = try? c.decodeIfPresent(Int.self, forKey: .streakLongest)
    self.streakTodayStatus = try? c.decodeIfPresent(String.self, forKey: .streakTodayStatus)
    self.streakRecent7Days = (try? c.decodeIfPresent(LossyDecodableArray<StreakRecentDayPayload>.self, forKey: .streakRecent7Days))?.elements
    self.streakRecoverableGapDate = try? c.decodeIfPresent(String.self, forKey: .streakRecoverableGapDate)
    self.streakStatusLine = try? c.decodeIfPresent(String.self, forKey: .streakStatusLine)
    self.streakRollover = try? c.decodeIfPresent(StreakRolloverPayload.self, forKey: .streakRollover)
    self.todaySteps = try? c.decodeIfPresent(Int.self, forKey: .todaySteps)
    self.todayActiveKcal = try? c.decodeIfPresent(Int.self, forKey: .todayActiveKcal)
    self.stepsTarget = try? c.decodeIfPresent(Int.self, forKey: .stepsTarget)
    self.activeKcalTarget = try? c.decodeIfPresent(Int.self, forKey: .activeKcalTarget)
  }
}

private struct DianaWidgetEntry: TimelineEntry {
  let date: Date
  let kcal: Int
  let kcalTarget: Int
  let kcalProgress: Double
  let protein: Int
  let proteinPct: Int
  let fat: Int
  let fatPct: Int
  let carbs: Int
  let carbsPct: Int
  let weightScaleKg: Double?
  let weightTrendKg: Double?
  let weightTargetKg: Double?
  let weightDelta7dKg: Double?
  let weightTrendPoints: [Double]
  let weightScalePoints: [Double]
  let streakCurrent: Int
  let streakLongest: Int
  let streakTodayStatus: String
  let streakRecent7Days: [StreakRecentDayPayload]
  let streakRecoverableGapDate: String?
  let streakStatusLine: String
  let todaySteps: Int?
  let todayActiveKcal: Int?
  let stepsTarget: Int
  let activeKcalTarget: Int

  static let placeholder = DianaWidgetEntry(
    date: Date(),
    kcal: 1188,
    kcalTarget: 2000,
    kcalProgress: 0.594,
    protein: 120,
    proteinPct: 70,
    fat: 20,
    fatPct: 49,
    carbs: 137,
    carbsPct: 72,
    weightScaleKg: 81.2,
    weightTrendKg: 81.4,
    weightTargetKg: 78.0,
    weightDelta7dKg: -0.4,
    weightTrendPoints: [82.1, 82.0, 81.9, 81.8, 81.7, 81.5, 81.4],
    weightScalePoints: [82.2, 81.9, 82.1, 81.6, 81.8, 81.4, 81.2],
    streakCurrent: 12,
    streakLongest: 24,
    streakTodayStatus: "pending",
    streakRecent7Days: [
      StreakRecentDayPayload(date: "2026-12-21", weekdayLabel: "M", status: "logged"),
      StreakRecentDayPayload(date: "2026-12-22", weekdayLabel: "T", status: "logged"),
      StreakRecentDayPayload(date: "2026-12-23", weekdayLabel: "W", status: "exempt"),
      StreakRecentDayPayload(date: "2026-12-24", weekdayLabel: "T", status: "logged"),
      StreakRecentDayPayload(date: "2026-12-25", weekdayLabel: "F", status: "logged"),
      StreakRecentDayPayload(date: "2026-12-26", weekdayLabel: "S", status: "logged"),
      StreakRecentDayPayload(date: "2026-12-27", weekdayLabel: "S", status: "pending"),
    ],
    streakRecoverableGapDate: nil,
    streakStatusLine: "Log today to reach 13d",
    todaySteps: 6420,
    todayActiveKcal: 320,
    stepsTarget: 8000,
    activeKcalTarget: 400
  )

  static func empty(
    date: Date = Date(),
    kcalTarget: Int = 2000,
    weightScaleKg: Double? = nil,
    weightTrendKg: Double? = nil,
    weightTargetKg: Double? = nil,
    weightDelta7dKg: Double? = nil,
    weightTrendPoints: [Double] = [],
    weightScalePoints: [Double] = [],
    streakCurrent: Int = 0,
    streakLongest: Int = 0,
    streakTodayStatus: String = "pending",
    streakRecent7Days: [StreakRecentDayPayload] = [],
    streakRecoverableGapDate: String? = nil,
    streakStatusLine: String = "Start a streak today",
    stepsTarget: Int = 8000,
    activeKcalTarget: Int = 400
  ) -> DianaWidgetEntry {
    DianaWidgetEntry(
      date: date,
      kcal: 0,
      kcalTarget: kcalTarget,
      kcalProgress: 0,
      protein: 0,
      proteinPct: 0,
      fat: 0,
      fatPct: 0,
      carbs: 0,
      carbsPct: 0,
      weightScaleKg: weightScaleKg,
      weightTrendKg: weightTrendKg,
      weightTargetKg: weightTargetKg,
      weightDelta7dKg: weightDelta7dKg,
      weightTrendPoints: weightTrendPoints,
      weightScalePoints: weightScalePoints,
      streakCurrent: streakCurrent,
      streakLongest: streakLongest,
      streakTodayStatus: streakTodayStatus,
      streakRecent7Days: streakRecent7Days,
      streakRecoverableGapDate: streakRecoverableGapDate,
      streakStatusLine: streakStatusLine,
      todaySteps: nil,
      todayActiveKcal: nil,
      stepsTarget: stepsTarget,
      activeKcalTarget: activeKcalTarget
    )
  }
}

private func currentDateKey(for date: Date = Date()) -> String {
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.dateFormat = "yyyy-MM-dd"
  return formatter.string(from: date)
}

private func calendarDayDelta(from startKey: String, to endKey: String) -> Int? {
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.timeZone = TimeZone(secondsFromGMT: 0)
  formatter.dateFormat = "yyyy-MM-dd"
  guard let start = formatter.date(from: startKey), let end = formatter.date(from: endKey) else {
    return nil
  }
  return Int((end.timeIntervalSince(start) / 86400.0).rounded())
}

private func staleRecentDays(endingOn now: Date) -> [StreakRecentDayPayload] {
  let labels = ["S", "M", "T", "W", "T", "F", "S"]
  let calendar = Calendar.current
  return (-6...0).map { offset in
    let day = calendar.date(byAdding: .day, value: offset, to: now) ?? now
    let weekday = calendar.component(.weekday, from: day) // 1 = Sun ... 7 = Sat
    let label = labels[max(0, min(6, weekday - 1))]
    return StreakRecentDayPayload(
      date: currentDateKey(for: day),
      weekdayLabel: label,
      status: offset == 0 ? "pending" : "missed"
    )
  }
}

private func loadCurrentEntry(now: Date = Date()) -> DianaWidgetEntry {
  guard
    let defaults = UserDefaults(suiteName: dianaAppGroupId),
    let raw = defaults.string(forKey: dianaSnapshotKey),
    let data = raw.data(using: .utf8),
    let payload = try? JSONDecoder().decode(WidgetSnapshotPayload.self, from: data)
  else {
    return .empty(date: now)
  }

  let today = currentDateKey(for: now)
  let trendPts = (payload.weightTrendPoints ?? []).filter { $0.isFinite && $0 > 0 }
  let scalePts = (payload.weightScalePoints ?? []).filter { $0.isFinite && $0 > 0 }
  let streakCurrent = max(0, payload.streakCurrent ?? 0)
  let streakLongest = max(streakCurrent, payload.streakLongest ?? 0)
  let streakDays = payload.streakRecent7Days ?? []
  let resolvedStepsTarget = (payload.stepsTarget ?? 0) > 0 ? (payload.stepsTarget ?? 8000) : 8000
  let resolvedActiveKcalTarget = (payload.activeKcalTarget ?? 0) > 0 ? (payload.activeKcalTarget ?? 400) : 400
  if payload.dateKey != today {
    let dayDelta = calendarDayDelta(from: payload.dateKey, to: today) ?? 3
    let projection: StreakProjectionPayload?
    if dayDelta == 1 {
      projection = payload.streakRollover?.plus1Day
    } else if dayDelta == 2 {
      projection = payload.streakRollover?.plus2Days
    } else {
      projection = payload.streakRollover?.stale
    }

    let resolvedCurrent = projection?.current ?? 0
    let resolvedLongest = max(resolvedCurrent, projection?.longest ?? streakLongest)
    let resolvedTodayStatus = projection?.todayStatus ?? "pending"
    let resolvedDays = (dayDelta >= 3 || (projection?.recent7Days.isEmpty ?? true))
      ? staleRecentDays(endingOn: now)
      : (projection?.recent7Days ?? staleRecentDays(endingOn: now))
    let resolvedGap = projection?.recoverableGapDate
    let resolvedStatusLine = projection?.statusLine ?? "Start a streak today"

    return .empty(
      date: now,
      kcalTarget: max(0, payload.kcalTarget),
      weightScaleKg: payload.weightScaleKg,
      weightTrendKg: payload.weightTrendKg,
      weightTargetKg: payload.weightTargetKg,
      weightDelta7dKg: payload.weightDelta7dKg,
      weightTrendPoints: trendPts,
      weightScalePoints: scalePts,
      streakCurrent: resolvedCurrent,
      streakLongest: resolvedLongest,
      streakTodayStatus: resolvedTodayStatus,
      streakRecent7Days: resolvedDays,
      streakRecoverableGapDate: resolvedGap,
      streakStatusLine: resolvedStatusLine,
      stepsTarget: resolvedStepsTarget,
      activeKcalTarget: resolvedActiveKcalTarget
    )
  }

  return DianaWidgetEntry(
    date: now,
    kcal: max(0, payload.kcal),
    kcalTarget: max(0, payload.kcalTarget),
    kcalProgress: min(1.0, max(0.0, payload.kcalProgress)),
    protein: max(0, payload.protein),
    proteinPct: max(0, payload.proteinPct),
    fat: max(0, payload.fat),
    fatPct: max(0, payload.fatPct),
    carbs: max(0, payload.carbs),
    carbsPct: max(0, payload.carbsPct),
    weightScaleKg: payload.weightScaleKg,
    weightTrendKg: payload.weightTrendKg,
    weightTargetKg: payload.weightTargetKg,
    weightDelta7dKg: payload.weightDelta7dKg,
    weightTrendPoints: trendPts,
    weightScalePoints: scalePts,
    streakCurrent: streakCurrent,
    streakLongest: streakLongest,
    streakTodayStatus: payload.streakTodayStatus ?? "pending",
    streakRecent7Days: streakDays,
    streakRecoverableGapDate: payload.streakRecoverableGapDate,
    streakStatusLine: payload.streakStatusLine ?? "Start a streak today",
    todaySteps: payload.todaySteps.map { max(0, $0) },
    todayActiveKcal: payload.todayActiveKcal.map { max(0, $0) },
    stepsTarget: resolvedStepsTarget,
    activeKcalTarget: resolvedActiveKcalTarget
  )
}

private struct DianaWidgetProvider: TimelineProvider {
  func placeholder(in context: Context) -> DianaWidgetEntry {
    .placeholder
  }

  func getSnapshot(in context: Context, completion: @escaping (DianaWidgetEntry) -> Void) {
    if context.isPreview {
      completion(.placeholder)
    } else {
      completion(loadCurrentEntry())
    }
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<DianaWidgetEntry>) -> Void) {
    let now = Date()
    let entry = loadCurrentEntry(now: now)
    let calendar = Calendar.current
    let nextMidnight = calendar.nextDate(
      after: now,
      matching: DateComponents(hour: 0, minute: 0, second: 5),
      matchingPolicy: .nextTime
    ) ?? now.addingTimeInterval(3600)

    let timeline = Timeline(entries: [entry], policy: .after(nextMidnight))
    completion(timeline)
  }
}

private extension Color {
  init(hex: UInt32) {
    let r = Double((hex >> 16) & 0xFF) / 255.0
    let g = Double((hex >> 8) & 0xFF) / 255.0
    let b = Double(hex & 0xFF) / 255.0
    self.init(red: r, green: g, blue: b)
  }
}

private struct MacroBarRowView: View {
  let label: String
  let grams: Int
  let pct: Int
  let labelColor: Color
  let barColor: Color

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      HStack {
        Text(label)
          .font(.system(size: 11, weight: .bold))
          .foregroundColor(labelColor)
        Spacer(minLength: 4)
        Text("\(grams)g \u{00B7} \(pct)%")
          .font(.system(size: 11, weight: .bold))
          .foregroundColor(Color(hex: 0xF8FAFC))
          .monospacedDigit()
          .lineLimit(1)
          .minimumScaleFactor(0.85)
      }
      GeometryReader { geo in
        ZStack(alignment: .leading) {
          Capsule()
            .fill(Color(hex: 0x1E293B))
          Capsule()
            .fill(barColor)
            .frame(width: max(0, geo.size.width * CGFloat(min(100, max(0, pct))) / 100.0))
        }
      }
      .frame(height: 5)
    }
  }
}

private func formatCompactSteps(_ steps: Int) -> String {
  let clamped = max(0, steps)
  if clamped < 1000 {
    return "\(clamped)"
  }
  let tenths = Int((Double(clamped) / 100.0).rounded())
  if tenths % 10 == 0 {
    return "\(tenths / 10)k"
  }
  return "\(tenths / 10).\(tenths % 10)k"
}

private func formatExactSteps(_ steps: Int) -> String {
  let clamped = max(0, steps)
  let formatter = NumberFormatter()
  formatter.numberStyle = .decimal
  formatter.groupingSeparator = " "
  return formatter.string(from: NSNumber(value: clamped)) ?? "\(clamped)"
}

private extension DianaWidgetEntry {
  var stepsProgress: Double {
    guard let steps = todaySteps, stepsTarget > 0 else { return 0.0 }
    return min(1.0, max(0.0, Double(steps) / Double(stepsTarget)))
  }

  var activeKcalProgress: Double {
    guard let active = todayActiveKcal, activeKcalTarget > 0 else { return 0.0 }
    return min(1.0, max(0.0, Double(active) / Double(activeKcalTarget)))
  }

  var meanMacroPct: Int {
    let p = min(100, max(0, proteinPct))
    let f = min(100, max(0, fatPct))
    let c = min(100, max(0, carbsPct))
    return Int((Double(p + f + c) / 3.0).rounded())
  }
}

private struct DianaRingArcView: View {
  let progress: Double
  let color: Color
  let lineWidth: CGFloat
  let inset: CGFloat
  let trackColor: Color

  init(
    progress: Double,
    color: Color,
    lineWidth: CGFloat,
    inset: CGFloat = 0,
    trackColor: Color = Color(hex: 0x1E293B)
  ) {
    self.progress = progress
    self.color = color
    self.lineWidth = lineWidth
    self.inset = inset
    self.trackColor = trackColor
  }

  var body: some View {
    let strokePadding = inset + lineWidth / 2
    ZStack {
      Circle()
        .stroke(trackColor, lineWidth: lineWidth)

      if progress > 0 {
        Circle()
          .trim(from: 0, to: CGFloat(min(1.0, max(0.0, progress))))
          .stroke(color, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
          .rotationEffect(.degrees(-90))
      }
    }
    .padding(strokePadding)
  }
}

private struct DianaActionColumnView: View {
  private let emeraldAccent = Color(hex: 0x10B981)
  private let tileBg = Color(hex: 0x1A2332)
  private let tileBorder = Color(hex: 0x273549)

  private let aiSnapUrl = URL(string: "diana://add-food?aiSnap=1")!
  private let scanUrl = URL(string: "diana://add-food?scan=1")!
  private let searchUrl = URL(string: "diana://add-food")!

  private func secondaryActionTile(destination: URL, systemName: String) -> some View {
    Link(destination: destination) {
      Image(systemName: systemName)
        .font(.system(size: 15, weight: .semibold))
        .foregroundColor(Color(hex: 0xF8FAFC))
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(
          RoundedRectangle(cornerRadius: 12, style: .continuous)
            .fill(tileBg)
            .overlay(
              RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(tileBorder, lineWidth: 1)
            )
        )
    }
  }

  var body: some View {
    VStack(spacing: 6) {
      secondaryActionTile(destination: aiSnapUrl, systemName: "sparkles")

      Link(destination: scanUrl) {
        Image(systemName: "barcode.viewfinder")
          .font(.system(size: 18, weight: .bold))
          .foregroundColor(Color(hex: 0x071510))
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
              .fill(emeraldAccent)
          )
      }

      secondaryActionTile(destination: searchUrl, systemName: "magnifyingglass")
    }
    .frame(width: 44)
    .frame(maxHeight: .infinity)
  }
}

private struct DianaMacroBarsColumnView: View {
  let entry: DianaWidgetEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      MacroBarRowView(
        label: "Protein",
        grams: entry.protein,
        pct: entry.proteinPct,
        labelColor: Color(hex: 0xFDA4AF),
        barColor: Color(hex: 0xF43F5E)
      )
      MacroBarRowView(
        label: "Fat",
        grams: entry.fat,
        pct: entry.fatPct,
        labelColor: Color(hex: 0xFCD34D),
        barColor: Color(hex: 0xF59E0B)
      )
      MacroBarRowView(
        label: "Carbs",
        grams: entry.carbs,
        pct: entry.carbsPct,
        labelColor: Color(hex: 0x7DD3FC),
        barColor: Color(hex: 0x38BDF8)
      )
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

private struct DianaWidgetView: View {
  let entry: DianaWidgetEntry

  private let cardBg = Color(hex: 0x10161F)
  private let trackColor = Color(hex: 0x1E293B)
  private let emeraldAccent = Color(hex: 0x10B981)
  private let mutedColor = Color(hex: 0x64748B)

  private let foodLogUrl = URL(string: "diana://food-log")!

  var body: some View {
    HStack(spacing: 12) {
      Link(destination: foodLogUrl) {
        HStack(spacing: 12) {
          ZStack {
            Circle()
              .stroke(trackColor, lineWidth: 10)

            if entry.kcalProgress > 0 {
              Circle()
                .trim(from: 0, to: CGFloat(min(1.0, max(0.0, entry.kcalProgress))))
                .stroke(
                  emeraldAccent,
                  style: StrokeStyle(lineWidth: 10, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
            }

            VStack(spacing: 1) {
              Text("\(entry.kcal)")
                .font(.system(size: 20, weight: .bold))
                .foregroundColor(Color(hex: 0xF8FAFC))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.75)
              Text("/ \(entry.kcalTarget)")
                .font(.system(size: 10, weight: .medium))
                .foregroundColor(mutedColor)
                .monospacedDigit()
            }
            .padding(.horizontal, 10)
          }
          .frame(width: 96, height: 96)

          DianaMacroBarsColumnView(entry: entry)
        }
      }

      DianaActionColumnView()
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 10)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(cardBg)
    .widgetURL(foodLogUrl)
  }
}

private struct DianaSummaryWidgetView: View {
  let entry: DianaWidgetEntry

  private let cardBg = Color(hex: 0x10161F)
  private let emeraldAccent = Color(hex: 0x10B981)
  private let skyAccent = Color(hex: 0x38BDF8)
  private let amberAccent = Color(hex: 0xF59E0B)
  private let roseAccent = Color(hex: 0xF43F5E)
  private let mutedColor = Color(hex: 0x64748B)
  private let primaryText = Color(hex: 0xF8FAFC)

  private let foodLogUrl = URL(string: "diana://food-log")!
  private let dashboardUrl = URL(string: "diana://")!

  private var caloriesSubcaptionText: String {
    if entry.kcalTarget <= 0 {
      return "No target"
    }
    let remaining = entry.kcalTarget - entry.kcal
    if remaining >= 0 {
      return "\(remaining) left"
    }
    return "\(abs(remaining)) over"
  }

  private var caloriesSubcaptionColor: Color {
    if entry.kcalTarget <= 0 {
      return mutedColor
    }
    return entry.kcal <= entry.kcalTarget ? emeraldAccent : amberAccent
  }

  private var activitySubcaptionText: String {
    if let steps = entry.todaySteps {
      return "\(formatExactSteps(steps)) steps"
    }
    if let active = entry.todayActiveKcal {
      return "\(active) kcal"
    }
    return "\u{2014}"
  }

  private var activitySubcaptionColor: Color {
    if entry.todaySteps != nil {
      return Color(hex: 0x7DD3FC)
    }
    if entry.todayActiveKcal != nil {
      return Color(hex: 0xFCD34D)
    }
    return mutedColor
  }

  var body: some View {
    HStack(spacing: 10) {
      GeometryReader { geo in
        let donutSize = min(84, max(68, floor((geo.size.width - 12) / 3)))
        HStack(spacing: 6) {
          // Column 1: Steps & Activity (concentric dual ring)
          Link(destination: dashboardUrl) {
            VStack(spacing: 5) {
              ZStack {
                DianaRingArcView(progress: entry.stepsProgress, color: skyAccent, lineWidth: 6.5)
                DianaRingArcView(progress: entry.activeKcalProgress, color: amberAccent, lineWidth: 5.5, inset: 8.0)

                VStack(spacing: 0) {
                  Text(entry.todaySteps.map { formatCompactSteps($0) } ?? "\u{2014}")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundColor(primaryText)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.65)
                  if let active = entry.todayActiveKcal {
                    Text("\(active) cal")
                      .font(.system(size: 8.5, weight: .semibold))
                      .foregroundColor(amberAccent)
                      .monospacedDigit()
                      .lineLimit(1)
                      .minimumScaleFactor(0.7)
                  } else {
                    Text("steps")
                      .font(.system(size: 8.5, weight: .medium))
                      .foregroundColor(mutedColor)
                      .lineLimit(1)
                  }
                }
                .padding(.horizontal, 12)
              }
              .frame(width: donutSize, height: donutSize)

              VStack(spacing: 1) {
                Text("Activity")
                  .font(.system(size: 10.5, weight: .semibold))
                  .foregroundColor(primaryText)
                  .lineLimit(1)
                Text(activitySubcaptionText)
                  .font(.system(size: 9.5, weight: .semibold))
                  .foregroundColor(activitySubcaptionColor)
                  .monospacedDigit()
                  .lineLimit(1)
                  .minimumScaleFactor(0.75)
              }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
          }

          // Column 2: Total Calories
          Link(destination: foodLogUrl) {
            VStack(spacing: 5) {
              ZStack {
                DianaRingArcView(progress: entry.kcalProgress, color: emeraldAccent, lineWidth: 7.5)

                VStack(spacing: 0) {
                  Text("\(entry.kcal)")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundColor(primaryText)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.65)
                  Text("/ \(entry.kcalTarget)")
                    .font(.system(size: 9, weight: .medium))
                    .foregroundColor(mutedColor)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                }
                .padding(.horizontal, 8)
              }
              .frame(width: donutSize, height: donutSize)

              VStack(spacing: 1) {
                Text("Calories")
                  .font(.system(size: 10.5, weight: .semibold))
                  .foregroundColor(primaryText)
                  .lineLimit(1)
                Text(caloriesSubcaptionText)
                  .font(.system(size: 9.5, weight: .semibold))
                  .foregroundColor(caloriesSubcaptionColor)
                  .monospacedDigit()
                  .lineLimit(1)
                  .minimumScaleFactor(0.75)
              }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
          }

          // Column 3: Macros (3 concentric rings: outer Protein, middle Carbs, inner Fat)
          Link(destination: foodLogUrl) {
            VStack(spacing: 5) {
              ZStack {
                DianaRingArcView(progress: Double(entry.proteinPct) / 100.0, color: roseAccent, lineWidth: 5.5)
                DianaRingArcView(progress: Double(entry.carbsPct) / 100.0, color: skyAccent, lineWidth: 5.5, inset: 7.0)
                DianaRingArcView(progress: Double(entry.fatPct) / 100.0, color: amberAccent, lineWidth: 5.5, inset: 14.0)

                Text("\(entry.meanMacroPct)%")
                  .font(.system(size: 13, weight: .bold))
                  .foregroundColor(primaryText)
                  .monospacedDigit()
                  .lineLimit(1)
                  .minimumScaleFactor(0.7)
              }
              .frame(width: donutSize, height: donutSize)

              VStack(spacing: 1) {
                Text("Macros")
                  .font(.system(size: 10.5, weight: .semibold))
                  .foregroundColor(primaryText)
                  .lineLimit(1)
                HStack(spacing: 3) {
                  Text("P\(entry.protein)")
                    .foregroundColor(Color(hex: 0xFDA4AF))
                  Text("F\(entry.fat)")
                    .foregroundColor(Color(hex: 0xFCD34D))
                  Text("C\(entry.carbs)")
                    .foregroundColor(Color(hex: 0x7DD3FC))
                }
                .font(.system(size: 9, weight: .semibold))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.7)
              }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
          }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)

      DianaActionColumnView()
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 10)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(cardBg)
    .widgetURL(foodLogUrl)
  }
}

private struct DianaCaloriesStepsWidgetView: View {
  let entry: DianaWidgetEntry

  private let cardBg = Color(hex: 0x10161F)
  private let emeraldAccent = Color(hex: 0x10B981)
  private let skyAccent = Color(hex: 0x38BDF8)
  private let mutedColor = Color(hex: 0x64748B)

  private let foodLogUrl = URL(string: "diana://food-log")!

  var body: some View {
    HStack(spacing: 12) {
      Link(destination: foodLogUrl) {
        HStack(spacing: 12) {
          ZStack {
            DianaRingArcView(progress: entry.kcalProgress, color: emeraldAccent, lineWidth: 8.0)
            DianaRingArcView(progress: entry.stepsProgress, color: skyAccent, lineWidth: 5.5, inset: 10.0)

            VStack(spacing: 0) {
              Text("\(entry.kcal)")
                .font(.system(size: 16, weight: .bold))
                .foregroundColor(Color(hex: 0xF8FAFC))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.7)
              Text("/ \(entry.kcalTarget)")
                .font(.system(size: 9, weight: .medium))
                .foregroundColor(mutedColor)
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.75)
              Text(entry.todaySteps.map { formatCompactSteps($0) } ?? "\u{2014}")
                .font(.system(size: 9.5, weight: .bold))
                .foregroundColor(Color(hex: 0x7DD3FC))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.75)
            }
            .padding(.horizontal, 16)
          }
          .frame(width: 96, height: 96)

          DianaMacroBarsColumnView(entry: entry)
        }
      }

      DianaActionColumnView()
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 10)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(cardBg)
    .widgetURL(foodLogUrl)
  }
}

private extension WidgetConfiguration {
  func dianaContentMarginsDisabled() -> some WidgetConfiguration {
    if #available(iOSApplicationExtension 17.0, *) {
      return self.contentMarginsDisabled()
    }
    return self
  }
}

private struct WeightSparklineView: View {
  let trendPoints: [Double]
  let scalePoints: [Double]

  var body: some View {
    GeometryReader { geo in
      let w = max(1, geo.size.width)
      let h = max(1, geo.size.height)
      let padX: CGFloat = 4
      let padY: CGFloat = 4
      let innerW = max(1, w - padX * 2)
      let innerH = max(1, h - padY * 2)

      if trendPoints.count >= 2 {
        let allVals = trendPoints + scalePoints
        let rawMin = allVals.min() ?? 0
        let rawMax = allVals.max() ?? 0
        let padKg = max(0.3, (rawMax - rawMin) * 0.15)
        let minKg = rawMin - padKg
        let spanKg = max(0.5, (rawMax + padKg) - minKg)

        ZStack {
          Path { path in
            for idx in trendPoints.indices {
              let x = padX + (CGFloat(idx) / CGFloat(trendPoints.count - 1)) * innerW
              let y = padY + (1 - CGFloat((trendPoints[idx] - minKg) / spanKg)) * innerH
              if idx == 0 {
                path.move(to: CGPoint(x: x, y: h - padY))
                path.addLine(to: CGPoint(x: x, y: y))
              } else {
                path.addLine(to: CGPoint(x: x, y: y))
              }
            }
            path.addLine(to: CGPoint(x: padX + innerW, y: h - padY))
            path.closeSubpath()
          }
          .fill(Color(hex: 0x10B981).opacity(0.16))

          ForEach(Array(scalePoints.prefix(trendPoints.count).enumerated()), id: \.offset) { idx, kg in
            let count = min(scalePoints.count, trendPoints.count)
            let x = count <= 1 ? w / 2 : padX + (CGFloat(idx) / CGFloat(count - 1)) * innerW
            let y = padY + (1 - CGFloat((kg - minKg) / spanKg)) * innerH
            Circle()
              .fill(Color(hex: 0x94A3B8).opacity(0.65))
              .frame(width: 4, height: 4)
              .position(x: x, y: y)
          }

          Path { path in
            for idx in trendPoints.indices {
              let x = padX + (CGFloat(idx) / CGFloat(trendPoints.count - 1)) * innerW
              let y = padY + (1 - CGFloat((trendPoints[idx] - minKg) / spanKg)) * innerH
              if idx == 0 {
                path.move(to: CGPoint(x: x, y: y))
              } else {
                path.addLine(to: CGPoint(x: x, y: y))
              }
            }
          }
          .stroke(Color(hex: 0x10B981), style: StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round))
        }
      } else {
        Path { path in
          path.move(to: CGPoint(x: padX, y: h / 2))
          path.addLine(to: CGPoint(x: w - padX, y: h / 2))
        }
        .stroke(Color(hex: 0x1E293B), style: StrokeStyle(lineWidth: 2, lineCap: .round))
      }
    }
  }
}

private struct DianaTrendWidgetView: View {
  let entry: DianaWidgetEntry

  private let cardBg = Color(hex: 0x10161F)
  private let mutedColor = Color(hex: 0x94A3B8)
  private let emerald = Color(hex: 0x10B981)
  private let amber = Color(hex: 0xF5B841)
  private let dashboardUrl = URL(string: "diana://")!

  private var weightDeltaText: String {
    if let delta = entry.weightDelta7dKg {
      let safe = abs(delta) < 0.05 ? 0.0 : delta
      let sign = safe > 0 ? "+" : ""
      return String(format: "%@%.1f kg / 7d", sign, safe)
    }
    return entry.weightTrendKg != nil ? "7d trend" : "Sync weight"
  }

  private var weightDeltaColor: Color {
    guard let delta = entry.weightDelta7dKg else { return Color(hex: 0xF8FAFC) }
    let safe = abs(delta) < 0.05 ? 0.0 : delta
    return safe <= 0 ? emerald : amber
  }

  private var weightSubText: String {
    var parts: [String] = []
    if let scale = entry.weightScaleKg {
      parts.append(String(format: "Scale %.1f", scale))
    }
    if let target = entry.weightTargetKg {
      parts.append(String(format: "Goal %.1f kg", target))
    }
    if !parts.isEmpty { return parts.joined(separator: " · ") }
    return entry.weightTrendKg != nil ? "7d smoothed trend" : "Apple Health or manual"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .bottom) {
        VStack(alignment: .leading, spacing: 1) {
          Text("WEIGHT TREND")
            .font(.system(size: 9, weight: .bold))
            .foregroundColor(mutedColor)
          Text(entry.weightTrendKg.map { String(format: "%.1f kg", $0) } ?? "— kg")
            .font(.system(size: 24, weight: .bold))
            .foregroundColor(emerald)
            .monospacedDigit()
            .lineLimit(1)
        }

        Spacer(minLength: 8)

        VStack(alignment: .trailing, spacing: 1) {
          Text(weightDeltaText)
            .font(.system(size: 12, weight: .bold))
            .foregroundColor(weightDeltaColor)
            .monospacedDigit()
            .lineLimit(1)
          Text(weightSubText)
            .font(.system(size: 10, weight: .medium))
            .foregroundColor(mutedColor)
            .monospacedDigit()
            .lineLimit(1)
        }
      }

      WeightSparklineView(trendPoints: entry.weightTrendPoints, scalePoints: entry.weightScalePoints)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 10)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(cardBg)
    .widgetURL(dashboardUrl)
  }
}

struct DianaWidget: Widget {
  let kind: String = "DianaCaloriesWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: DianaWidgetProvider()) { entry in
      if #available(iOSApplicationExtension 17.0, *) {
        DianaWidgetView(entry: entry)
          .containerBackground(Color(hex: 0x10161F), for: .widget)
      } else {
        DianaWidgetView(entry: entry)
          .background(Color(hex: 0x10161F))
      }
    }
    .configurationDisplayName("Diana Calories")
    .description("Today's calories, protein, fat, and carbs with quick logging shortcuts.")
    .supportedFamilies([.systemMedium])
    .dianaContentMarginsDisabled()
  }
}

struct DianaSummaryWidget: Widget {
  let kind: String = "DianaDailySummaryWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: DianaWidgetProvider()) { entry in
      if #available(iOSApplicationExtension 17.0, *) {
        DianaSummaryWidgetView(entry: entry)
          .containerBackground(Color(hex: 0x10161F), for: .widget)
      } else {
        DianaSummaryWidgetView(entry: entry)
          .background(Color(hex: 0x10161F))
      }
    }
    .configurationDisplayName("Diana Daily Summary")
    .description("Today's calories, steps & active burn, and macros in three donuts with quick logging shortcuts.")
    .supportedFamilies([.systemMedium])
    .dianaContentMarginsDisabled()
  }
}

struct DianaCaloriesStepsWidget: Widget {
  let kind: String = "DianaCaloriesStepsWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: DianaWidgetProvider()) { entry in
      if #available(iOSApplicationExtension 17.0, *) {
        DianaCaloriesStepsWidgetView(entry: entry)
          .containerBackground(Color(hex: 0x10161F), for: .widget)
      } else {
        DianaCaloriesStepsWidgetView(entry: entry)
          .background(Color(hex: 0x10161F))
      }
    }
    .configurationDisplayName("Diana Calories & Steps")
    .description("Today's calories with an inner steps ring, macros, and quick logging shortcuts.")
    .supportedFamilies([.systemMedium])
    .dianaContentMarginsDisabled()
  }
}

struct DianaTrendWidget: Widget {
  let kind: String = "DianaCaloriesWeightWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: DianaWidgetProvider()) { entry in
      if #available(iOSApplicationExtension 17.0, *) {
        DianaTrendWidgetView(entry: entry)
          .containerBackground(Color(hex: 0x10161F), for: .widget)
      } else {
        DianaTrendWidgetView(entry: entry)
          .background(Color(hex: 0x10161F))
      }
    }
    .configurationDisplayName("Diana Weight Trend")
    .description("Your 7-day EMA weight trend and recent weigh-in progress chart.")
    .supportedFamilies([.systemMedium])
    .dianaContentMarginsDisabled()
  }
}

private struct StreakDayDotView: View {
  let status: String
  let size: CGFloat

  private let emerald = Color(hex: 0x10B981)
  private let amber = Color(hex: 0xF5B841)
  private let mutedTrack = Color(hex: 0x1E293B)

  var body: some View {
    switch status {
    case "logged":
      Circle()
        .fill(emerald)
        .frame(width: size, height: size)
    case "exempt":
      Circle()
        .fill(emerald.opacity(0.18))
        .overlay(Circle().stroke(emerald, lineWidth: 1.8))
        .frame(width: size, height: size)
    case "pending":
      Circle()
        .fill(amber.opacity(0.18))
        .overlay(Circle().stroke(amber, lineWidth: 1.8))
        .frame(width: size, height: size)
    default:
      Circle()
        .fill(mutedTrack)
        .frame(width: size, height: size)
    }
  }
}

private struct DianaStreakWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: DianaWidgetEntry

  private let cardBg = Color(hex: 0x10161F)
  private let mutedColor = Color(hex: 0x94A3B8)
  private let subtleColor = Color(hex: 0x64748B)
  private let emerald = Color(hex: 0x10B981)
  private let amber = Color(hex: 0xF5B841)

  private var destinationUrl: URL {
    if let gap = entry.streakRecoverableGapDate, !gap.isEmpty,
       let url = URL(string: "diana://food-log?date=\(gap)") {
      return url
    }
    return URL(string: "diana://food-log")!
  }

  private var accentColor: Color {
    if entry.streakTodayStatus == "logged" || entry.streakTodayStatus == "exempt" {
      return emerald
    }
    return entry.streakCurrent > 0 ? amber : Color(hex: 0xF8FAFC)
  }

  private var daysStrip: [StreakRecentDayPayload] {
    if !entry.streakRecent7Days.isEmpty {
      return Array(entry.streakRecent7Days.suffix(7))
    }
    let labels = ["M", "T", "W", "T", "F", "S", "S"]
    return labels.enumerated().map { idx, label in
      StreakRecentDayPayload(
        date: "d-\(idx)",
        weekdayLabel: label,
        status: idx == 6 ? "pending" : "missed"
      )
    }
  }

  var body: some View {
    let isSmall = family == .systemSmall
    let dotSize: CGFloat = isSmall ? 12 : 16

    VStack(alignment: .leading, spacing: isSmall ? 6 : 8) {
      HStack(alignment: .center, spacing: 4) {
        Text(isSmall ? "STREAK" : "DIANA STREAK")
          .font(.system(size: 9, weight: .bold))
          .foregroundColor(mutedColor)
          .lineLimit(1)

        Spacer(minLength: 4)

        Text("Best \(entry.streakLongest)d")
          .font(.system(size: 10, weight: .semibold))
          .foregroundColor(mutedColor)
          .monospacedDigit()
          .lineLimit(1)
      }

      HStack(alignment: .firstTextBaseline, spacing: 5) {
        Text("\(entry.streakCurrent)")
          .font(.system(size: isSmall ? 28 : 30, weight: .bold))
          .foregroundColor(accentColor)
          .monospacedDigit()
          .lineLimit(1)
        Text(entry.streakCurrent == 1 ? "day" : "days")
          .font(.system(size: isSmall ? 13 : 15, weight: .semibold))
          .foregroundColor(Color(hex: 0xF8FAFC))
          .lineLimit(1)
      }

      Spacer(minLength: 0)

      HStack(spacing: 0) {
        ForEach(Array(daysStrip.enumerated()), id: \.offset) { idx, day in
          VStack(spacing: 3) {
            StreakDayDotView(status: day.status, size: dotSize)
            Text(day.weekdayLabel)
              .font(.system(size: 9, weight: idx == daysStrip.count - 1 ? .bold : .medium))
              .foregroundColor(idx == daysStrip.count - 1 ? Color(hex: 0xF8FAFC) : subtleColor)
          }
          .frame(maxWidth: .infinity)
        }
      }

      Text(entry.streakStatusLine)
        .font(.system(size: 10, weight: .semibold))
        .foregroundColor(entry.streakRecoverableGapDate != nil ? amber : mutedColor)
        .lineLimit(1)
        .minimumScaleFactor(0.85)
    }
    .padding(.horizontal, isSmall ? 12 : 14)
    .padding(.vertical, 10)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .background(cardBg)
    .widgetURL(destinationUrl)
  }
}

struct DianaStreakWidget: Widget {
  let kind: String = "DianaLoggingStreakWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: DianaWidgetProvider()) { entry in
      if #available(iOSApplicationExtension 17.0, *) {
        DianaStreakWidgetView(entry: entry)
          .containerBackground(Color(hex: 0x10161F), for: .widget)
      } else {
        DianaStreakWidgetView(entry: entry)
          .background(Color(hex: 0x10161F))
      }
    }
    .configurationDisplayName("Diana Logging Streak")
    .description("Your consecutive logging streak with fasting/partial exemptions and 7-day history.")
    .supportedFamilies([.systemSmall, .systemMedium])
    .dianaContentMarginsDisabled()
  }
}

#if canImport(ActivityKit)
private extension DianaLiveActivityAttributes.ContentState {
  var remainingKcal: Int {
    kcalTarget - kcal
  }

  func statusColor(isStale: Bool) -> Color {
    if isStale { return Color(hex: 0x94A3B8) }
    if kcalTarget <= 0 || remainingKcal >= 0 { return Color(hex: 0x10B981) }
    return Color(hex: 0xF59E0B)
  }

  func statusLabel(isStale: Bool) -> String {
    if isStale {
      return "Yesterday · open Diana"
    }
    if kcalTarget <= 0 {
      return "No target"
    }
    if remainingKcal >= 0 {
      return "\(remainingKcal) kcal left"
    }
    return "\(abs(remainingKcal)) over"
  }
}

private struct LiveActivityMacroPill: View {
  let label: String
  let grams: Int
  let target: Int
  let pct: Int
  let accent: Color

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      HStack(spacing: 4) {
        Text(label)
          .font(.system(size: 11, weight: .bold))
          .foregroundColor(accent)
        Spacer(minLength: 2)
        Text(target > 0 ? "\(grams)/\(target)g" : "\(grams)g")
          .font(.system(size: 11, weight: .semibold))
          .foregroundColor(Color(hex: 0xF8FAFC))
          .monospacedDigit()
          .lineLimit(1)
          .minimumScaleFactor(0.8)
      }
      GeometryReader { geo in
        ZStack(alignment: .leading) {
          Capsule().fill(Color(hex: 0x1E293B))
          Capsule()
            .fill(accent)
            .frame(width: max(0, geo.size.width * CGFloat(min(100, max(0, pct))) / 100.0))
        }
      }
      .frame(height: 5)
    }
  }
}

private struct LiveActivityMacroRow: View {
  let state: DianaLiveActivityAttributes.ContentState

  var body: some View {
    HStack(spacing: 10) {
      LiveActivityMacroPill(
        label: "P",
        grams: state.protein,
        target: state.proteinTarget,
        pct: state.proteinPct,
        accent: Color(hex: 0xF43F5E)
      )
      LiveActivityMacroPill(
        label: "F",
        grams: state.fat,
        target: state.fatTarget,
        pct: state.fatPct,
        accent: Color(hex: 0xF59E0B)
      )
      LiveActivityMacroPill(
        label: "C",
        grams: state.carbs,
        target: state.carbsTarget,
        pct: state.carbsPct,
        accent: Color(hex: 0x38BDF8)
      )
    }
  }
}

private struct DianaLiveActivityLockScreenView: View {
  let state: DianaLiveActivityAttributes.ContentState
  let isStale: Bool

  private let muted = Color(hex: 0x94A3B8)

  private var barColor: Color {
    state.statusColor(isStale: isStale)
  }

  private var statusLabel: String {
    state.statusLabel(isStale: isStale)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        HStack(spacing: 6) {
          Circle()
            .fill(barColor)
            .frame(width: 8, height: 8)
          Text("\(state.kcal)")
            .font(.system(size: 20, weight: .heavy))
            .foregroundColor(Color(hex: 0xF8FAFC))
            .monospacedDigit()
          Text(state.kcalTarget > 0 ? "/ \(state.kcalTarget) kcal" : "kcal")
            .font(.system(size: 12, weight: .semibold))
            .foregroundColor(muted)
            .monospacedDigit()
        }

        Spacer(minLength: 6)

        Text(statusLabel)
          .font(.system(size: 11, weight: .bold))
          .foregroundColor(barColor)
          .monospacedDigit()
          .lineLimit(1)
          .minimumScaleFactor(0.85)
          .padding(.horizontal, 8)
          .padding(.vertical, 3)
          .background(barColor.opacity(0.16))
          .clipShape(Capsule())
      }

      GeometryReader { geo in
        ZStack(alignment: .leading) {
          Capsule().fill(Color(hex: 0x1E293B))
          Capsule()
            .fill(barColor)
            .frame(width: max(0, geo.size.width * CGFloat(min(1.0, max(0.0, state.kcalProgress)))))
        }
      }
      .frame(height: 6)

      LiveActivityMacroRow(state: state)
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 14)
    .opacity(isStale ? 0.72 : 1.0)
    .widgetURL(URL(string: "diana://food-log"))
  }
}

struct DianaCaloriesLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: DianaLiveActivityAttributes.self) { context in
      DianaLiveActivityLockScreenView(state: context.state, isStale: context.isStale)
        .activityBackgroundTint(Color(hex: 0x10161F))
        .activitySystemActionForegroundColor(Color(hex: 0x10B981))
    } dynamicIsland: { _ in
      // ActivityConfiguration requires a dynamicIsland closure; return EmptyView()
      // across all regions so the Live Activity stays Lock Screen-only without
      // showing calories or macros in the Dynamic Island.
      DynamicIsland {
        DynamicIslandExpandedRegion(.center) {
          EmptyView()
        }
      } compactLeading: {
        EmptyView()
      } compactTrailing: {
        EmptyView()
      } minimal: {
        EmptyView()
      }
      .keylineTint(.clear)
      .widgetURL(URL(string: "diana://food-log"))
    }
  }
}
#endif

@main
struct DianaWidgetBundle: WidgetBundle {
  var body: some Widget {
    DianaWidget()
    DianaSummaryWidget()
    DianaCaloriesStepsWidget()
    DianaTrendWidget()
    DianaStreakWidget()
    #if canImport(ActivityKit)
    DianaCaloriesLiveActivity()
    #endif
  }
}
