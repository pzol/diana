import ExpoModulesCore
import Foundation
import HealthKit
import UIKit

public class DianaHealthConnectModule: Module {
  private static let authRequestedKey = "diana.healthkit.authorizationRequested.v1"
  private static let authRequestedV2Key = "diana.healthkit.authorizationRequested.v2"
  private static let emptyPermissions: [String: Bool] = [
    "read": false,
    "write": false,
    "readBodyFat": false,
    "readLeanBodyMass": false,
    "readSteps": false,
    "readActiveCalories": false,
  ]
  private let healthStore = HKHealthStore()

  private var bodyMassType: HKQuantityType? {
    HKObjectType.quantityType(forIdentifier: .bodyMass)
  }

  private var bodyFatType: HKQuantityType? {
    HKObjectType.quantityType(forIdentifier: .bodyFatPercentage)
  }

  private var leanBodyMassType: HKQuantityType? {
    HKObjectType.quantityType(forIdentifier: .leanBodyMass)
  }

  private var stepCountType: HKQuantityType? {
    HKObjectType.quantityType(forIdentifier: .stepCount)
  }

  private var activeEnergyType: HKQuantityType? {
    HKObjectType.quantityType(forIdentifier: .activeEnergyBurned)
  }

  private var readTypes: Set<HKObjectType> {
    var types = Set<HKObjectType>()
    if let t = bodyMassType { types.insert(t) }
    if let t = bodyFatType { types.insert(t) }
    if let t = leanBodyMassType { types.insert(t) }
    if let t = stepCountType { types.insert(t) }
    if let t = activeEnergyType { types.insert(t) }
    return types
  }

  private var writeTypes: Set<HKSampleType> {
    var types = Set<HKSampleType>()
    if let t = bodyMassType { types.insert(t) }
    return types
  }

  private func formatLocalDateKey(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone.current
    formatter.dateFormat = "yyyy-MM-dd"
    return formatter.string(from: date)
  }

  private func formatIso(_ date: Date) -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.string(from: date)
  }

  private func parseIso(_ raw: String?) -> Date {
    guard let raw = raw, !raw.isEmpty else { return Date() }
    let withFrac = ISO8601DateFormatter()
    withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = withFrac.date(from: raw) { return d }
    let plain = ISO8601DateFormatter()
    plain.formatOptions = [.withInternetDateTime]
    return plain.date(from: raw) ?? Date()
  }

  private func isReadRequested(for type: HKObjectType?, completion: @escaping (Result<Bool, Error>) -> Void) {
    guard let type = type else {
      completion(.success(false))
      return
    }
    healthStore.getRequestStatusForAuthorization(toShare: [], read: Set([type])) { status, error in
      if let error = error {
        completion(.failure(error))
        return
      }
      completion(.success(status == .unnecessary))
    }
  }

  private func hasReadableSample(for type: HKQuantityType?, completion: @escaping (Bool) -> Void) {
    guard let type = type else {
      completion(false)
      return
    }
    let query = HKSampleQuery(
      sampleType: type,
      predicate: nil,
      limit: 1,
      sortDescriptors: nil
    ) { _, samples, error in
      if error != nil {
        completion(false)
        return
      }
      completion(!(samples?.isEmpty ?? true))
    }
    healthStore.execute(query)
  }

  private func currentPermissions(
    assumedRequested: Bool = false,
    completion: @escaping (Result<[String: Bool], Error>) -> Void
  ) {
    guard HKHealthStore.isHealthDataAvailable() else {
      completion(.success(Self.emptyPermissions))
      return
    }

    let canWrite: Bool
    if let bm = bodyMassType {
      canWrite = healthStore.authorizationStatus(for: bm) == .sharingAuthorized
    } else {
      canWrite = false
    }

    // Apple HealthKit hides read authorization status for privacy. Once requestAuthorization has
    // completed with success == true for all v2 read types, treat all read permissions as requested
    // so the UI never gets stuck showing "not granted" when HealthKit authorization succeeded.
    if assumedRequested || UserDefaults.standard.bool(forKey: Self.authRequestedV2Key) {
      completion(.success([
        "read": true,
        "write": canWrite,
        "readBodyFat": true,
        "readLeanBodyMass": true,
        "readSteps": true,
        "readActiveCalories": true,
      ]))
      return
    }

    // Keep v1 read permissions backward-compatible for users who already authorized before steps
    // and active calories were added, while probing the new v2 activity types independently.
    let v1Requested = UserDefaults.standard.bool(forKey: Self.authRequestedKey)

    // Check each read type independently (both request status and a 1-sample probe) so an
    // already-granted read permission is recognized even if write is off or request status lags.
    let group = DispatchGroup()
    let lock = NSLock()
    var readWeight = false
    var readBodyFat = false
    var readLeanBodyMass = false
    var readSteps = false
    var readActiveCalories = false
    var hasWeightSample = false
    var hasBodyFatSample = false
    var hasLeanMassSample = false
    var hasStepsSample = false
    var hasActiveCaloriesSample = false
    var weightError: Error?

    if !v1Requested {
      group.enter()
      isReadRequested(for: bodyMassType) { result in
        lock.lock()
        switch result {
        case .success(let requested):
          readWeight = requested
        case .failure(let error):
          weightError = error
        }
        lock.unlock()
        group.leave()
      }

      group.enter()
      hasReadableSample(for: bodyMassType) { hasSample in
        lock.lock()
        hasWeightSample = hasSample
        lock.unlock()
        group.leave()
      }

      group.enter()
      isReadRequested(for: bodyFatType) { result in
        lock.lock()
        if case .success(let requested) = result {
          readBodyFat = requested
        }
        lock.unlock()
        group.leave()
      }

      group.enter()
      hasReadableSample(for: bodyFatType) { hasSample in
        lock.lock()
        hasBodyFatSample = hasSample
        lock.unlock()
        group.leave()
      }

      group.enter()
      isReadRequested(for: leanBodyMassType) { result in
        lock.lock()
        if case .success(let requested) = result {
          readLeanBodyMass = requested
        }
        lock.unlock()
        group.leave()
      }

      group.enter()
      hasReadableSample(for: leanBodyMassType) { hasSample in
        lock.lock()
        hasLeanMassSample = hasSample
        lock.unlock()
        group.leave()
      }
    }

    group.enter()
    isReadRequested(for: stepCountType) { result in
      lock.lock()
      if case .success(let requested) = result {
        readSteps = requested
      }
      lock.unlock()
      group.leave()
    }

    group.enter()
    hasReadableSample(for: stepCountType) { hasSample in
      lock.lock()
      hasStepsSample = hasSample
      lock.unlock()
      group.leave()
    }

    group.enter()
    isReadRequested(for: activeEnergyType) { result in
      lock.lock()
      if case .success(let requested) = result {
        readActiveCalories = requested
      }
      lock.unlock()
      group.leave()
    }

    group.enter()
    hasReadableSample(for: activeEnergyType) { hasSample in
      lock.lock()
      hasActiveCaloriesSample = hasSample
      lock.unlock()
      group.leave()
    }

    group.notify(queue: .main) {
      let effectiveRead = v1Requested || readWeight || canWrite || hasWeightSample
      let effectiveBodyFat = v1Requested || readBodyFat || hasBodyFatSample
      let effectiveLeanMass = v1Requested || readLeanBodyMass || hasLeanMassSample
      let effectiveSteps = readSteps || hasStepsSample
      let effectiveActiveCalories = readActiveCalories || hasActiveCaloriesSample
      if let error = weightError, !effectiveRead {
        completion(.failure(error))
        return
      }
      completion(.success([
        "read": effectiveRead,
        "write": canWrite,
        "readBodyFat": effectiveBodyFat,
        "readLeanBodyMass": effectiveLeanMass,
        "readSteps": effectiveSteps,
        "readActiveCalories": effectiveActiveCalories,
      ]))
    }
  }

  private func queryDailyCumulativeSums(
    type: HKQuantityType,
    unit: HKUnit,
    days: Int,
    completion: @escaping (Result<[(date: String, value: Double)], Error>) -> Void
  ) {
    let clampedDays = max(1, min(days, 365))
    let calendar = Calendar.current
    let endDate = Date()
    let startOfToday = calendar.startOfDay(for: endDate)
    let startDate = calendar.date(byAdding: .day, value: -clampedDays, to: startOfToday) ?? startOfToday
    let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: [])
    var interval = DateComponents()
    interval.day = 1

    let query = HKStatisticsCollectionQuery(
      quantityType: type,
      quantitySamplePredicate: predicate,
      options: .cumulativeSum,
      anchorDate: startOfToday,
      intervalComponents: interval
    )
    query.initialResultsHandler = { _, collection, error in
      if let error = error {
        completion(.failure(error))
        return
      }
      guard let collection = collection else {
        completion(.success([]))
        return
      }
      var results: [(date: String, value: Double)] = []
      collection.enumerateStatistics(from: startDate, to: endDate) { stat, _ in
        guard let sum = stat.sumQuantity() else { return }
        let val = sum.doubleValue(for: unit)
        if val.isFinite && val > 0 {
          results.append((date: self.formatLocalDateKey(stat.startDate), value: val))
        }
      }
      completion(.success(results))
    }

    healthStore.execute(query)
  }

  private func queryQuantitySamples(
    type: HKQuantityType,
    days: Int,
    completion: @escaping (Result<[HKQuantitySample], Error>) -> Void
  ) {
    let clampedDays = max(1, min(days, 3650))
    let endDate = Date()
    let startDate = Calendar.current.date(byAdding: .day, value: -clampedDays, to: endDate) ?? endDate.addingTimeInterval(-Double(clampedDays) * 86400.0)
    let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: [])
    let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)

    let query = HKSampleQuery(
      sampleType: type,
      predicate: predicate,
      limit: HKObjectQueryNoLimit,
      sortDescriptors: [sort]
    ) { _, samples, error in
      if let error = error {
        completion(.failure(error))
        return
      }
      let quantitySamples = (samples as? [HKQuantitySample]) ?? []
      completion(.success(quantitySamples))
    }

    healthStore.execute(query)
  }

  public func definition() -> ModuleDefinition {
    Name("DianaHealthConnect")

    AsyncFunction("getSdkStatus") { () -> String in
      return HKHealthStore.isHealthDataAvailable() ? "available" : "unavailable"
    }

    AsyncFunction("hasWeightPermissions") { (promise: Promise) in
      self.currentPermissions { result in
        switch result {
        case .success(let perms):
          promise.resolve(perms)
        case .failure(let error):
          promise.reject("E_HEALTHKIT_STATUS", error.localizedDescription)
        }
      }
    }

    AsyncFunction("requestWeightPermissions") { (promise: Promise) in
      guard HKHealthStore.isHealthDataAvailable() else {
        promise.resolve(Self.emptyPermissions)
        return
      }

      DispatchQueue.main.async {
        self.healthStore.requestAuthorization(toShare: self.writeTypes, read: self.readTypes) { success, error in
          if !success {
            if let error = error {
              promise.reject("E_HEALTHKIT_AUTH", error.localizedDescription)
            } else {
              promise.resolve(Self.emptyPermissions)
            }
            return
          }
          UserDefaults.standard.set(true, forKey: Self.authRequestedKey)
          UserDefaults.standard.set(true, forKey: Self.authRequestedV2Key)
          self.currentPermissions(assumedRequested: true) { result in
            switch result {
            case .success(let perms):
              promise.resolve(perms)
            case .failure(let error):
              promise.reject("E_HEALTHKIT_STATUS", error.localizedDescription)
            }
          }
        }
      }
    }

    AsyncFunction("openHealthConnectSettings") { (promise: Promise) in
      DispatchQueue.main.async {
        let healthUrl = URL(string: "x-apple-health://")
        if let url = healthUrl, UIApplication.shared.canOpenURL(url) {
          UIApplication.shared.open(url, options: [:]) { opened in
            promise.resolve(opened)
          }
          return
        }
        if let settingsUrl = URL(string: UIApplication.openSettingsURLString) {
          UIApplication.shared.open(settingsUrl, options: [:]) { opened in
            promise.resolve(opened)
          }
          return
        }
        promise.resolve(false)
      }
    }

    AsyncFunction("readWeightRecords") { (days: Int, promise: Promise) in
      guard HKHealthStore.isHealthDataAvailable(), let type = self.bodyMassType else {
        promise.resolve([])
        return
      }
      self.queryQuantitySamples(type: type, days: days) { result in
        switch result {
        case .failure(let error):
          promise.reject("E_HEALTHKIT_READ", error.localizedDescription)
        case .success(let samples):
          let kgUnit = HKUnit.gramUnit(with: .kilo)
          let mapped: [[String: Any]] = samples.map { sample in
            [
              "id": sample.uuid.uuidString,
              "date": self.formatLocalDateKey(sample.startDate),
              "recordedAt": self.formatIso(sample.startDate),
              "weightKg": sample.quantity.doubleValue(for: kgUnit),
            ]
          }
          promise.resolve(mapped)
        }
      }
    }

    AsyncFunction("writeWeightRecord") { (weightKg: Double, recordedAtIso: String?, promise: Promise) in
      guard HKHealthStore.isHealthDataAvailable(), let type = self.bodyMassType else {
        promise.reject("E_HEALTHKIT_UNAVAILABLE", "Apple Health is not available on this device.")
        return
      }
      let when = self.parseIso(recordedAtIso)
      let quantity = HKQuantity(unit: HKUnit.gramUnit(with: .kilo), doubleValue: weightKg)
      let sample = HKQuantitySample(type: type, quantity: quantity, start: when, end: when)
      self.healthStore.save(sample) { success, error in
        if let error = error {
          promise.reject("E_HEALTHKIT_WRITE", error.localizedDescription)
          return
        }
        if !success {
          promise.reject("E_HEALTHKIT_WRITE", "Could not save weight sample to Apple Health.")
          return
        }
        promise.resolve([
          "id": sample.uuid.uuidString,
          "date": self.formatLocalDateKey(when),
          "recordedAt": self.formatIso(when),
          "weightKg": weightKg,
        ])
      }
    }

    AsyncFunction("readBodyFatRecords") { (days: Int, promise: Promise) in
      guard HKHealthStore.isHealthDataAvailable(), let type = self.bodyFatType else {
        promise.resolve([])
        return
      }
      self.queryQuantitySamples(type: type, days: days) { result in
        switch result {
        case .failure(let error):
          promise.reject("E_HEALTHKIT_READ", error.localizedDescription)
        case .success(let samples):
          let pctUnit = HKUnit.percent()
          let mapped: [[String: Any]] = samples.map { sample in
            // HealthKit stores bodyFatPercentage as a 0.0..1.0 fraction; convert to 0..100%.
            let pct = sample.quantity.doubleValue(for: pctUnit) * 100.0
            return [
              "id": sample.uuid.uuidString,
              "date": self.formatLocalDateKey(sample.startDate),
              "recordedAt": self.formatIso(sample.startDate),
              "percentage": pct,
            ]
          }
          promise.resolve(mapped)
        }
      }
    }

    AsyncFunction("readLeanBodyMassRecords") { (days: Int, promise: Promise) in
      guard HKHealthStore.isHealthDataAvailable(), let type = self.leanBodyMassType else {
        promise.resolve([])
        return
      }
      self.queryQuantitySamples(type: type, days: days) { result in
        switch result {
        case .failure(let error):
          promise.reject("E_HEALTHKIT_READ", error.localizedDescription)
        case .success(let samples):
          let kgUnit = HKUnit.gramUnit(with: .kilo)
          let mapped: [[String: Any]] = samples.map { sample in
            [
              "id": sample.uuid.uuidString,
              "date": self.formatLocalDateKey(sample.startDate),
              "recordedAt": self.formatIso(sample.startDate),
              "massKg": sample.quantity.doubleValue(for: kgUnit),
            ]
          }
          promise.resolve(mapped)
        }
      }
    }

    AsyncFunction("readDailyStepTotals") { (days: Int, promise: Promise) in
      guard HKHealthStore.isHealthDataAvailable(), let type = self.stepCountType else {
        promise.resolve([])
        return
      }
      self.queryDailyCumulativeSums(type: type, unit: HKUnit.count(), days: days) { result in
        switch result {
        case .failure(let error):
          promise.reject("E_HEALTHKIT_READ", error.localizedDescription)
        case .success(let rows):
          let mapped: [[String: Any]] = rows.compactMap { row in
            let steps = Int(round(row.value))
            guard steps > 0 else { return nil }
            return [
              "date": row.date,
              "steps": steps,
            ]
          }
          promise.resolve(mapped)
        }
      }
    }

    AsyncFunction("readDailyActiveCalories") { (days: Int, promise: Promise) in
      guard HKHealthStore.isHealthDataAvailable(), let type = self.activeEnergyType else {
        promise.resolve([])
        return
      }
      self.queryDailyCumulativeSums(type: type, unit: HKUnit.kilocalorie(), days: days) { result in
        switch result {
        case .failure(let error):
          promise.reject("E_HEALTHKIT_READ", error.localizedDescription)
        case .success(let rows):
          let mapped: [[String: Any]] = rows.compactMap { row in
            let activeKcal = round(row.value)
            guard activeKcal > 0 else { return nil }
            return [
              "date": row.date,
              "activeKcal": activeKcal,
            ]
          }
          promise.resolve(mapped)
        }
      }
    }
  }
}
