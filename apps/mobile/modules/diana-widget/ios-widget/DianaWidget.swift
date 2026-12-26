import SwiftUI
import WidgetKit
#if canImport(ActivityKit)
import ActivityKit
#endif

private let dianaAppGroupId = "group.app.diana.calories"
private let dianaSnapshotKey = "diana_widget_snapshot_json"

private struct WidgetSnapshotPayload: Decodable {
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
  let kcalAvg7d: Int?
  let dynamicTdeeKcal: Int?
  let weightScaleKg: Double?
  let weightTrendKg: Double?
  let weightTargetKg: Double?
  let weightDelta7dKg: Double?
  let weightTrendPoints: [Double]?
  let weightScalePoints: [Double]?
  let updatedAt: String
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
  let kcalAvg7d: Int?
  let dynamicTdeeKcal: Int?
  let weightScaleKg: Double?
  let weightTrendKg: Double?
  let weightTargetKg: Double?
  let weightDelta7dKg: Double?
  let weightTrendPoints: [Double]
  let weightScalePoints: [Double]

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
    kcalAvg7d: 1910,
    dynamicTdeeKcal: 2420,
    weightScaleKg: 81.2,
    weightTrendKg: 81.4,
    weightTargetKg: 78.0,
    weightDelta7dKg: -0.4,
    weightTrendPoints: [82.1, 82.0, 81.9, 81.8, 81.7, 81.5, 81.4],
    weightScalePoints: [82.2, 81.9, 82.1, 81.6, 81.8, 81.4, 81.2]
  )

  static func empty(
    date: Date = Date(),
    kcalTarget: Int = 2000,
    kcalAvg7d: Int? = nil,
    dynamicTdeeKcal: Int? = nil,
    weightScaleKg: Double? = nil,
    weightTrendKg: Double? = nil,
    weightTargetKg: Double? = nil,
    weightDelta7dKg: Double? = nil,
    weightTrendPoints: [Double] = [],
    weightScalePoints: [Double] = []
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
      kcalAvg7d: kcalAvg7d,
      dynamicTdeeKcal: dynamicTdeeKcal,
      weightScaleKg: weightScaleKg,
      weightTrendKg: weightTrendKg,
      weightTargetKg: weightTargetKg,
      weightDelta7dKg: weightDelta7dKg,
      weightTrendPoints: weightTrendPoints,
      weightScalePoints: weightScalePoints
    )
  }
}

private func currentDateKey(for date: Date = Date()) -> String {
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.dateFormat = "yyyy-MM-dd"
  return formatter.string(from: date)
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
  if payload.dateKey != today {
    return .empty(
      date: now,
      kcalTarget: max(0, payload.kcalTarget),
      kcalAvg7d: payload.kcalAvg7d,
      dynamicTdeeKcal: payload.dynamicTdeeKcal,
      weightScaleKg: payload.weightScaleKg,
      weightTrendKg: payload.weightTrendKg,
      weightTargetKg: payload.weightTargetKg,
      weightDelta7dKg: payload.weightDelta7dKg,
      weightTrendPoints: trendPts,
      weightScalePoints: scalePts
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
    kcalAvg7d: payload.kcalAvg7d,
    dynamicTdeeKcal: payload.dynamicTdeeKcal,
    weightScaleKg: payload.weightScaleKg,
    weightTrendKg: payload.weightTrendKg,
    weightTargetKg: payload.weightTargetKg,
    weightDelta7dKg: payload.weightDelta7dKg,
    weightTrendPoints: trendPts,
    weightScalePoints: scalePts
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

private struct DianaWidgetView: View {
  let entry: DianaWidgetEntry

  private let cardBg = Color(hex: 0x10161F)
  private let trackColor = Color(hex: 0x1E293B)
  private let emeraldAccent = Color(hex: 0x10B981)
  private let tileBg = Color(hex: 0x1A2332)
  private let tileBorder = Color(hex: 0x273549)
  private let mutedColor = Color(hex: 0x64748B)

  private let foodLogUrl = URL(string: "diana://food-log")!
  private let scanUrl = URL(string: "diana://add-food?scan=1")!
  private let searchUrl = URL(string: "diana://add-food")!

  var body: some View {
    HStack(spacing: 12) {
      // Left + Middle: Emerald calorie ring & color-coded macro progress bars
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

      // Right: 3 Separate Rounded-Square Action Tiles (Emerald Camera Scan in Middle)
      VStack(spacing: 6) {
        Link(destination: foodLogUrl) {
          Image(systemName: "fork.knife")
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

        Link(destination: searchUrl) {
          Image(systemName: "magnifyingglass")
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
      .frame(width: 44)
      .frame(maxHeight: .infinity)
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
    return entry.weightTrendKg != nil ? "7d smoothed trend" : "Health Connect or manual"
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

#if canImport(ActivityKit)
@available(iOSApplicationExtension 16.2, *)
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

@available(iOSApplicationExtension 16.2, *)
private struct DianaLiveActivityLockScreenView: View {
  let state: DianaLiveActivityAttributes.ContentState
  let isStale: Bool

  private let emerald = Color(hex: 0x10B981)
  private let amber = Color(hex: 0xF59E0B)
  private let rose = Color(hex: 0xF43F5E)
  private let sky = Color(hex: 0x38BDF8)
  private let muted = Color(hex: 0x94A3B8)

  private var remaining: Int {
    state.kcalTarget - state.kcal
  }

  private var barColor: Color {
    if isStale { return muted }
    if state.kcalTarget <= 0 { return emerald }
    return remaining >= 0 ? emerald : amber
  }

  private var statusLabel: String {
    if isStale {
      return "Yesterday · open Diana"
    }
    if state.kcalTarget <= 0 {
      return "No target"
    }
    if remaining >= 0 {
      return "\(remaining) kcal left"
    }
    return "\(abs(remaining)) over"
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

      HStack(spacing: 10) {
        LiveActivityMacroPill(
          label: "P",
          grams: state.protein,
          target: state.proteinTarget,
          pct: state.proteinPct,
          accent: rose
        )
        LiveActivityMacroPill(
          label: "F",
          grams: state.fat,
          target: state.fatTarget,
          pct: state.fatPct,
          accent: amber
        )
        LiveActivityMacroPill(
          label: "C",
          grams: state.carbs,
          target: state.carbsTarget,
          pct: state.carbsPct,
          accent: sky
        )
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 14)
    .opacity(isStale ? 0.72 : 1.0)
    .widgetURL(URL(string: "diana://food-log"))
  }
}

@available(iOSApplicationExtension 16.2, *)
struct DianaCaloriesLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: DianaLiveActivityAttributes.self) { context in
      DianaLiveActivityLockScreenView(state: context.state, isStale: context.isStale)
        .activityBackgroundTint(Color(hex: 0x10161F))
        .activitySystemActionForegroundColor(Color(hex: 0x10B981))
    } dynamicIsland: { context in
      let remaining = context.state.kcalTarget - context.state.kcal
      let barColor: Color = context.isStale
        ? Color(hex: 0x94A3B8)
        : (context.state.kcalTarget <= 0 || remaining >= 0 ? Color(hex: 0x10B981) : Color(hex: 0xF59E0B))
      let trailingLabel: String = context.isStale
        ? "Stale"
        : (context.state.kcalTarget <= 0 ? "—" : (remaining >= 0 ? "\(remaining) left" : "\(abs(remaining)) over"))
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          VStack(alignment: .leading, spacing: 2) {
            Text("\(context.state.kcal) kcal")
              .font(.system(size: 16, weight: .heavy))
              .foregroundColor(Color(hex: 0xF8FAFC))
              .monospacedDigit()
            Text(context.state.kcalTarget > 0 ? "of \(context.state.kcalTarget)" : "No target")
              .font(.system(size: 11, weight: .semibold))
              .foregroundColor(Color(hex: 0x94A3B8))
              .monospacedDigit()
          }
        }
        DynamicIslandExpandedRegion(.trailing) {
          Text(trailingLabel)
            .font(.system(size: 12, weight: .bold))
            .foregroundColor(barColor)
            .monospacedDigit()
        }
        DynamicIslandExpandedRegion(.bottom) {
          HStack(spacing: 10) {
            LiveActivityMacroPill(
              label: "P",
              grams: context.state.protein,
              target: context.state.proteinTarget,
              pct: context.state.proteinPct,
              accent: Color(hex: 0xF43F5E)
            )
            LiveActivityMacroPill(
              label: "F",
              grams: context.state.fat,
              target: context.state.fatTarget,
              pct: context.state.fatPct,
              accent: Color(hex: 0xF59E0B)
            )
            LiveActivityMacroPill(
              label: "C",
              grams: context.state.carbs,
              target: context.state.carbsTarget,
              pct: context.state.carbsPct,
              accent: Color(hex: 0x38BDF8)
            )
          }
          .padding(.top, 4)
        }
      } compactLeading: {
        Text("\(context.state.kcal)")
          .font(.system(size: 12, weight: .bold))
          .foregroundColor(barColor)
          .monospacedDigit()
      } compactTrailing: {
        Text("P\(context.state.protein)g")
          .font(.system(size: 12, weight: .bold))
          .foregroundColor(Color(hex: 0xF43F5E))
          .monospacedDigit()
      } minimal: {
        Text("\(Int(round(min(1.0, max(0.0, context.state.kcalProgress)) * 100)))%")
          .font(.system(size: 10, weight: .bold))
          .foregroundColor(barColor)
          .monospacedDigit()
      }
      .widgetURL(URL(string: "diana://food-log"))
    }
  }
}
#endif

@main
struct DianaWidgetBundle: WidgetBundle {
  var body: some Widget {
    DianaWidget()
    DianaTrendWidget()
    #if canImport(ActivityKit)
    DianaCaloriesLiveActivity()
    #endif
  }
}
