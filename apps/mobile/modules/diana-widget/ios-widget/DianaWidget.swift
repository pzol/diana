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
    carbsPct: 72
  )

  static func empty(date: Date = Date(), kcalTarget: Int = 2000) -> DianaWidgetEntry {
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
      carbsPct: 0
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
  if payload.dateKey != today {
    return .empty(date: now, kcalTarget: max(0, payload.kcalTarget))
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
    carbsPct: max(0, payload.carbsPct)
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

@main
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
