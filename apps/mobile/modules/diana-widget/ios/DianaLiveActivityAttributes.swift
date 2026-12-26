import Foundation

#if canImport(ActivityKit)
import ActivityKit

@available(iOS 16.1, *)
public struct DianaLiveActivityAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    public var dateKey: String
    public var kcal: Int
    public var kcalTarget: Int
    public var kcalProgress: Double
    public var protein: Int
    public var proteinTarget: Int
    public var proteinPct: Int
    public var fat: Int
    public var fatTarget: Int
    public var fatPct: Int
    public var carbs: Int
    public var carbsTarget: Int
    public var carbsPct: Int

    public init(
      dateKey: String,
      kcal: Int,
      kcalTarget: Int,
      kcalProgress: Double,
      protein: Int,
      proteinTarget: Int,
      proteinPct: Int,
      fat: Int,
      fatTarget: Int,
      fatPct: Int,
      carbs: Int,
      carbsTarget: Int,
      carbsPct: Int
    ) {
      self.dateKey = dateKey
      self.kcal = kcal
      self.kcalTarget = kcalTarget
      self.kcalProgress = kcalProgress
      self.protein = protein
      self.proteinTarget = proteinTarget
      self.proteinPct = proteinPct
      self.fat = fat
      self.fatTarget = fatTarget
      self.fatPct = fatPct
      self.carbs = carbs
      self.carbsTarget = carbsTarget
      self.carbsPct = carbsPct
    }
  }

  public var title: String

  public init(title: String = "Today's Macros") {
    self.title = title
  }
}
#endif
