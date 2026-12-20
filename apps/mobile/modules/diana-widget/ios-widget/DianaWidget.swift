import SwiftUI
import WidgetKit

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
  private let dividerColor = Color(hex: 0x1E293B)
  private let mutedColor = Color(hex: 0x94A3B8)
  private let subtleColor = Color(hex: 0x64748B)
  private let emerald = Color(hex: 0x10B981)
  private let amber = Color(hex: 0xF5B841)
  private let red = Color(hex: 0xF97066)
  private let dashboardUrl = URL(string: "diana://")!

  private var barColor: Color {
    guard entry.kcalTarget > 0 else { return emerald }
    if Double(entry.kcal) > Double(entry.kcalTarget) * 1.05 { return red }
    if entry.kcal > entry.kcalTarget { return amber }
    return emerald
  }

  private var kcalFooter: String {
    if let tdee = entry.dynamicTdeeKcal { return "TDEE \(tdee) kcal" }
    if let avg = entry.kcalAvg7d { return "7d avg \(avg)" }
    return "Log food to track"
  }

  private var weightDeltaText: String {
    if let delta = entry.weightDelta7dKg {
      let safe = abs(delta) < 0.05 ? 0.0 : delta
      let sign = safe > 0 ? "+" : ""
      return String(format: "%@%.1f kg / 7d", sign, safe)
    }
    if let scale = entry.weightScaleKg {
      return String(format: "Scale %.1f kg", scale)
    }
    return "Sync weight"
  }

  var body: some View {
    HStack(spacing: 12) {
      VStack(alignment: .leading, spacing: 3) {
        Text("CALORIES LOGGED")
          .font(.system(size: 9, weight: .bold))
          .foregroundColor(mutedColor)
        Text("\(entry.kcal)")
          .font(.system(size: 24, weight: .bold))
          .foregroundColor(Color(hex: 0xF8FAFC))
          .monospacedDigit()
          .lineLimit(1)
        Text("/ \(entry.kcalTarget) kcal")
          .font(.system(size: 11, weight: .medium))
          .foregroundColor(mutedColor)
          .monospacedDigit()

        GeometryReader { geo in
          ZStack(alignment: .leading) {
            Capsule().fill(dividerColor)
            Capsule()
              .fill(barColor)
              .frame(width: max(0, geo.size.width * CGFloat(min(1.0, max(0.0, entry.kcalProgress)))))
          }
        }
        .frame(height: 6)
        .padding(.top, 4)

        Text(kcalFooter)
          .font(.system(size: 10, weight: .medium))
          .foregroundColor(subtleColor)
          .lineLimit(1)
          .padding(.top, 2)
      }
      .frame(maxWidth: .infinity, alignment: .leading)

      Rectangle()
        .fill(dividerColor)
        .frame(width: 1)
        .padding(.vertical, 4)

      VStack(alignment: .leading, spacing: 2) {
        Text("WEIGHT TREND")
          .font(.system(size: 9, weight: .bold))
          .foregroundColor(mutedColor)
        Text(entry.weightTrendKg.map { String(format: "%.1f kg", $0) } ?? "— kg")
          .font(.system(size: 20, weight: .bold))
          .foregroundColor(emerald)
          .monospacedDigit()
          .lineLimit(1)
        Text(weightDeltaText)
          .font(.system(size: 10, weight: .medium))
          .foregroundColor(mutedColor)
          .lineLimit(1)
        WeightSparklineView(trendPoints: entry.weightTrendPoints, scalePoints: entry.weightScalePoints)
          .frame(height: 44)
          .padding(.top, 2)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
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
    .configurationDisplayName("Diana Calories & Weight")
    .description("Today's calories logged alongside your 7-day EMA weight trend sparkline.")
    .supportedFamilies([.systemMedium])
    .dianaContentMarginsDisabled()
  }
}

@main
struct DianaWidgetBundle: WidgetBundle {
  var body: some Widget {
    DianaWidget()
    DianaTrendWidget()
  }
}
