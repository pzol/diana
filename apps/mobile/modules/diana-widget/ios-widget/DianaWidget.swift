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

private struct MacroRowView: View {
  let label: String
  let pct: Int
  let grams: Int

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(label)
        .font(.system(size: 12, weight: .regular))
        .foregroundColor(Color(hex: 0x9AA1AE))
      Text("\(pct)% \u{2022} \(grams) g")
        .font(.system(size: 14, weight: .bold))
        .foregroundColor(.white)
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.85)
    }
  }
}

private struct DianaWidgetView: View {
  let entry: DianaWidgetEntry

  private let trackColor = Color(hex: 0x2A2F3A)
  private let accentColor = Color(hex: 0x5B7CFF)
  private let pillColor = Color(hex: 0x1C2028)
  private let dividerColor = Color(hex: 0x2E333E)
  private let mutedColor = Color(hex: 0x9AA1AE)

  private let foodLogUrl = URL(string: "diana://food-log")!
  private let scanUrl = URL(string: "diana://add-food?scan=1")!
  private let searchUrl = URL(string: "diana://add-food")!

  var body: some View {
    HStack(spacing: 14) {
      // Left + Middle: Calorie progress ring & stacked macros (opens Food Log)
      Link(destination: foodLogUrl) {
        HStack(spacing: 14) {
          ZStack {
            Circle()
              .stroke(trackColor, lineWidth: 11)

            if entry.kcalProgress > 0 {
              Circle()
                .trim(from: 0, to: CGFloat(min(1.0, max(0.0, entry.kcalProgress))))
                .stroke(
                  accentColor,
                  style: StrokeStyle(lineWidth: 11, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
            }

            VStack(spacing: 1) {
              Text("\(entry.kcal)")
                .font(.system(size: 22, weight: .bold))
                .foregroundColor(.white)
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.75)
              Text("kcal")
                .font(.system(size: 12, weight: .regular))
                .foregroundColor(mutedColor)
            }
            .padding(.horizontal, 12)
          }
          .frame(width: 112, height: 112)

          VStack(alignment: .leading, spacing: 8) {
            MacroRowView(label: "Protein", pct: entry.proteinPct, grams: entry.protein)
            MacroRowView(label: "Fat", pct: entry.fatPct, grams: entry.fat)
            MacroRowView(label: "Carbs", pct: entry.carbsPct, grams: entry.carbs)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
      }

      // Right: Vertical rounded pill with 3 quick-action icon buttons
      VStack(spacing: 0) {
        Link(destination: foodLogUrl) {
          ZStack {
            Image(systemName: "house.fill")
              .font(.system(size: 18, weight: .semibold))
              .foregroundColor(.white)
            Image(systemName: "fork.knife")
              .font(.system(size: 9, weight: .bold))
              .foregroundColor(pillColor)
              .offset(y: 2)
          }
          .frame(maxWidth: .infinity, maxHeight: .infinity)
        }

        Rectangle()
          .fill(dividerColor)
          .frame(height: 1)
          .padding(.horizontal, 9)

        Link(destination: scanUrl) {
          Image(systemName: "barcode.viewfinder")
            .font(.system(size: 19, weight: .semibold))
            .foregroundColor(.white)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }

        Rectangle()
          .fill(dividerColor)
          .frame(height: 1)
          .padding(.horizontal, 9)

        Link(destination: searchUrl) {
          Image(systemName: "magnifyingglass")
            .font(.system(size: 18, weight: .semibold))
            .foregroundColor(.white)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
      }
      .frame(width: 46)
      .frame(maxHeight: .infinity)
      .background(
        RoundedRectangle(cornerRadius: 22, style: .continuous)
          .fill(pillColor)
      )
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 12)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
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
          .containerBackground(Color.black, for: .widget)
      } else {
        DianaWidgetView(entry: entry)
          .background(Color.black)
      }
    }
    .configurationDisplayName("Diana Calories")
    .description("Today's calories, protein, fat, and carbs with quick logging shortcuts.")
    .supportedFamilies([.systemMedium])
    .dianaContentMarginsDisabled()
  }
}
