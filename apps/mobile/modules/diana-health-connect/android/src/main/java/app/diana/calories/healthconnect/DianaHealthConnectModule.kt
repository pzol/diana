package app.diana.calories.healthconnect

import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.LeanBodyMassRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.health.connect.client.units.Mass
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.Period
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.round

class DianaHealthConnectModule : Module() {
  companion object {
    private const val HEALTH_CONNECT_PACKAGE = "com.google.android.apps.healthdata"
    private const val PERMISSION_REQUEST_TIMEOUT_MS = 90_000L
    private val READ_WEIGHT_PERMISSION = HealthPermission.getReadPermission(WeightRecord::class)
    private val WRITE_WEIGHT_PERMISSION = HealthPermission.getWritePermission(WeightRecord::class)
    private val READ_BODY_FAT_PERMISSION = HealthPermission.getReadPermission(BodyFatRecord::class)
    private val READ_LEAN_BODY_MASS_PERMISSION = HealthPermission.getReadPermission(LeanBodyMassRecord::class)
    private val READ_STEPS_PERMISSION = HealthPermission.getReadPermission(StepsRecord::class)
    private val READ_ACTIVE_CALORIES_PERMISSION = HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class)
    private val WEIGHT_PERMISSIONS = setOf(
      READ_WEIGHT_PERMISSION,
      WRITE_WEIGHT_PERMISSION,
      READ_BODY_FAT_PERMISSION,
      READ_LEAN_BODY_MASS_PERMISSION,
      READ_STEPS_PERMISSION,
      READ_ACTIVE_CALORIES_PERMISSION,
    )
    private val EMPTY_PERMISSIONS = mapOf(
      "read" to false,
      "write" to false,
      "readBodyFat" to false,
      "readLeanBodyMass" to false,
      "readSteps" to false,
      "readActiveCalories" to false,
    )
  }

  private val permissionRequestInFlight = AtomicBoolean(false)
  @Volatile private var cancelPendingPermissionRequest: (() -> Unit)? = null

  override fun definition() = ModuleDefinition {
    Name("DianaHealthConnect")

    OnDestroy {
      cancelPendingPermissionRequest?.invoke()
    }

    AsyncFunction("getSdkStatus") {
      val context = appContext.reactContext ?: return@AsyncFunction "unavailable"
      when (HealthConnectClient.getSdkStatus(context)) {
        HealthConnectClient.SDK_AVAILABLE -> "available"
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update_required"
        else -> "unavailable"
      }
    }

    AsyncFunction("hasWeightPermissions") Coroutine { ->
      val context = appContext.reactContext ?: return@Coroutine EMPTY_PERMISSIONS
      if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
        return@Coroutine EMPTY_PERMISSIONS
      }
      val client = HealthConnectClient.getOrCreate(context)
      val granted = client.permissionController.getGrantedPermissions()
      mapOf(
        "read" to granted.contains(READ_WEIGHT_PERMISSION),
        "write" to granted.contains(WRITE_WEIGHT_PERMISSION),
        "readBodyFat" to granted.contains(READ_BODY_FAT_PERMISSION),
        "readLeanBodyMass" to granted.contains(READ_LEAN_BODY_MASS_PERMISSION),
        "readSteps" to granted.contains(READ_STEPS_PERMISSION),
        "readActiveCalories" to granted.contains(READ_ACTIVE_CALORIES_PERMISSION),
      )
    }

    AsyncFunction("requestWeightPermissions") { promise: Promise ->
      val context = appContext.reactContext
      if (context == null || HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
        promise.resolve(EMPTY_PERMISSIONS)
        return@AsyncFunction
      }

      val activity = appContext.currentActivity as? ComponentActivity
      if (activity == null || activity.isFinishing || activity.isDestroyed) {
        promise.resolve(EMPTY_PERMISSIONS)
        return@AsyncFunction
      }

      if (!permissionRequestInFlight.compareAndSet(false, true)) {
        promise.resolve(EMPTY_PERMISSIONS)
        return@AsyncFunction
      }

      val resolved = AtomicBoolean(false)
      val key = "diana_hc_weight_perms_${UUID.randomUUID()}"
      val mainHandler = Handler(Looper.getMainLooper())

      activity.runOnUiThread {
        var launcher: ActivityResultLauncher<Set<String>>? = null
        var lifecycleObserver: DefaultLifecycleObserver? = null
        var timeoutRunnable: Runnable? = null

        fun finish(
          read: Boolean,
          write: Boolean,
          readBodyFat: Boolean,
          readLeanBodyMass: Boolean,
          readSteps: Boolean,
          readActiveCalories: Boolean,
        ) {
          if (!resolved.compareAndSet(false, true)) return
          cancelPendingPermissionRequest = null
          permissionRequestInFlight.set(false)
          timeoutRunnable?.let { mainHandler.removeCallbacks(it) }
          lifecycleObserver?.let {
            try {
              activity.lifecycle.removeObserver(it)
            } catch (_: Throwable) {
              // Ignore observer removal errors on destroyed lifecycle.
            }
          }
          try {
            launcher?.unregister()
          } catch (_: Throwable) {
            // Ignore unregister errors if already released.
          }
          promise.resolve(
            mapOf(
              "read" to read,
              "write" to write,
              "readBodyFat" to readBodyFat,
              "readLeanBodyMass" to readLeanBodyMass,
              "readSteps" to readSteps,
              "readActiveCalories" to readActiveCalories,
            ),
          )
        }

        cancelPendingPermissionRequest = {
          mainHandler.post { finish(false, false, false, false, false, false) }
        }

        if (
          activity.isFinishing ||
          activity.isDestroyed ||
          activity.lifecycle.currentState == Lifecycle.State.DESTROYED
        ) {
          finish(false, false, false, false, false, false)
          return@runOnUiThread
        }

        val observer = object : DefaultLifecycleObserver {
          override fun onDestroy(owner: LifecycleOwner) {
            finish(false, false, false, false, false, false)
          }
        }
        lifecycleObserver = observer
        activity.lifecycle.addObserver(observer)

        val timeout = Runnable { finish(false, false, false, false, false, false) }
        timeoutRunnable = timeout
        mainHandler.postDelayed(timeout, PERMISSION_REQUEST_TIMEOUT_MS)

        try {
          val contract = PermissionController.createRequestPermissionResultContract()
          launcher = activity.activityResultRegistry.register(key, contract) { granted ->
            finish(
              granted.contains(READ_WEIGHT_PERMISSION),
              granted.contains(WRITE_WEIGHT_PERMISSION),
              granted.contains(READ_BODY_FAT_PERMISSION),
              granted.contains(READ_LEAN_BODY_MASS_PERMISSION),
              granted.contains(READ_STEPS_PERMISSION),
              granted.contains(READ_ACTIVE_CALORIES_PERMISSION),
            )
          }
          launcher.launch(WEIGHT_PERMISSIONS)
        } catch (_: Throwable) {
          finish(false, false, false, false, false, false)
        }
      }
    }

    AsyncFunction("openHealthConnectSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      val sdkStatus = HealthConnectClient.getSdkStatus(context)

      // When Health Connect needs an install/update, go directly to Play Store instead of old HC settings.
      if (sdkStatus != HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) {
        val settingsIntent = Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        try {
          context.startActivity(settingsIntent)
          return@AsyncFunction true
        } catch (_: Throwable) {
          // Fall through to Play Store listing for Health Connect.
        }
      }

      val marketIntent = Intent(
        Intent.ACTION_VIEW,
        Uri.parse("market://details?id=$HEALTH_CONNECT_PACKAGE"),
      ).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      try {
        context.startActivity(marketIntent)
        return@AsyncFunction true
      } catch (_: Throwable) {
        // Fall through to HTTPS Play Store link.
      }

      val webIntent = Intent(
        Intent.ACTION_VIEW,
        Uri.parse("https://play.google.com/store/apps/details?id=$HEALTH_CONNECT_PACKAGE"),
      ).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      try {
        context.startActivity(webIntent)
        true
      } catch (_: Throwable) {
        false
      }
    }

    AsyncFunction("readWeightRecords") Coroutine { days: Int ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("React context is unavailable")
      if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
        throw IllegalStateException("Health Connect is unavailable on this device")
      }

      val safeDays = days.coerceIn(1, 365)
      val endTime = Instant.now()
      // Pad startTime by 1 extra day so cross-timezone records whose zoneOffset-derived calendar date
      // falls inside the JS local replaceWindow are never missed due to UTC offset differences.
      val startTime = endTime.minus((safeDays + 1).toLong(), ChronoUnit.DAYS)
      val client = HealthConnectClient.getOrCreate(context)
      val results = mutableListOf<WeightRecord>()
      var pageToken: String? = null

      do {
        val response = client.readRecords(
          ReadRecordsRequest(
            recordType = WeightRecord::class,
            timeRangeFilter = TimeRangeFilter.between(startTime, endTime),
            pageToken = pageToken,
          ),
        )
        results.addAll(response.records)
        pageToken = response.pageToken
      } while (pageToken != null)

      val systemZone = ZoneId.systemDefault()
      results
        .sortedBy { it.time }
        .mapNotNull { record ->
          val kg = record.weight.inKilograms
          if (!kg.isFinite() || kg <= 0.0) return@mapNotNull null
          val zone = record.zoneOffset ?: systemZone
          val date = record.time.atZone(zone).toLocalDate().format(DateTimeFormatter.ISO_LOCAL_DATE)
          val id = record.metadata.id.ifBlank { "hc-${record.time.toEpochMilli()}" }
          mapOf<String, Any>(
            "id" to id,
            "date" to date,
            "recordedAt" to record.time.toString(),
            "weightKg" to (round(kg * 100.0) / 100.0),
          )
        }
    }

    AsyncFunction("writeWeightRecord") Coroutine { weightKg: Double, recordedAtIso: String? ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("React context is unavailable")
      if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
        throw IllegalStateException("Health Connect is unavailable on this device")
      }
      if (!weightKg.isFinite() || weightKg < 20.0 || weightKg > 400.0) {
        throw IllegalArgumentException("weightKg must be between 20 and 400")
      }

      val instant = if (!recordedAtIso.isNullOrBlank()) {
        try {
          Instant.parse(recordedAtIso)
        } catch (_: Throwable) {
          Instant.now()
        }
      } else {
        Instant.now()
      }

      val systemZone = ZoneId.systemDefault()
      val zoneOffset = systemZone.rules.getOffset(instant)
      val roundedKg = round(weightKg * 100.0) / 100.0
      val record = WeightRecord(
        time = instant,
        zoneOffset = zoneOffset,
        weight = Mass.kilograms(roundedKg),
        metadata = Metadata.manualEntry(),
      )

      val client = HealthConnectClient.getOrCreate(context)
      val response = client.insertRecords(listOf(record))
      val recordId = response.recordIdsList.firstOrNull()?.ifBlank { null }
        ?: "hc-${instant.toEpochMilli()}"
      val date = instant.atZone(zoneOffset).toLocalDate().format(DateTimeFormatter.ISO_LOCAL_DATE)

      mapOf<String, Any>(
        "id" to recordId,
        "date" to date,
        "recordedAt" to instant.toString(),
        "weightKg" to roundedKg,
      )
    }

    AsyncFunction("readBodyFatRecords") Coroutine { days: Int ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("React context is unavailable")
      if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
        throw IllegalStateException("Health Connect is unavailable on this device")
      }

      val safeDays = days.coerceIn(1, 365)
      val endTime = Instant.now()
      val startTime = endTime.minus((safeDays + 1).toLong(), ChronoUnit.DAYS)
      val client = HealthConnectClient.getOrCreate(context)
      val results = mutableListOf<BodyFatRecord>()
      var pageToken: String? = null

      do {
        val response = client.readRecords(
          ReadRecordsRequest(
            recordType = BodyFatRecord::class,
            timeRangeFilter = TimeRangeFilter.between(startTime, endTime),
            pageToken = pageToken,
          ),
        )
        results.addAll(response.records)
        pageToken = response.pageToken
      } while (pageToken != null)

      val systemZone = ZoneId.systemDefault()
      results
        .sortedBy { it.time }
        .mapNotNull { record ->
          val pct = record.percentage.value
          if (!pct.isFinite() || pct < 1.0 || pct > 75.0) return@mapNotNull null
          val zone = record.zoneOffset ?: systemZone
          val date = record.time.atZone(zone).toLocalDate().format(DateTimeFormatter.ISO_LOCAL_DATE)
          val id = record.metadata.id.ifBlank { "hc-bf-${record.time.toEpochMilli()}" }
          mapOf<String, Any>(
            "id" to id,
            "date" to date,
            "recordedAt" to record.time.toString(),
            "percentage" to (round(pct * 10.0) / 10.0),
          )
        }
    }

    AsyncFunction("readLeanBodyMassRecords") Coroutine { days: Int ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("React context is unavailable")
      if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
        throw IllegalStateException("Health Connect is unavailable on this device")
      }

      val safeDays = days.coerceIn(1, 365)
      val endTime = Instant.now()
      val startTime = endTime.minus((safeDays + 1).toLong(), ChronoUnit.DAYS)
      val client = HealthConnectClient.getOrCreate(context)
      val results = mutableListOf<LeanBodyMassRecord>()
      var pageToken: String? = null

      do {
        val response = client.readRecords(
          ReadRecordsRequest(
            recordType = LeanBodyMassRecord::class,
            timeRangeFilter = TimeRangeFilter.between(startTime, endTime),
            pageToken = pageToken,
          ),
        )
        results.addAll(response.records)
        pageToken = response.pageToken
      } while (pageToken != null)

      val systemZone = ZoneId.systemDefault()
      results
        .sortedBy { it.time }
        .mapNotNull { record ->
          val kg = record.mass.inKilograms
          if (!kg.isFinite() || kg < 10.0 || kg > 250.0) return@mapNotNull null
          val zone = record.zoneOffset ?: systemZone
          val date = record.time.atZone(zone).toLocalDate().format(DateTimeFormatter.ISO_LOCAL_DATE)
          val id = record.metadata.id.ifBlank { "hc-lbm-${record.time.toEpochMilli()}" }
          mapOf<String, Any>(
            "id" to id,
            "date" to date,
            "recordedAt" to record.time.toString(),
            "massKg" to (round(kg * 100.0) / 100.0),
          )
        }
    }

    AsyncFunction("readDailyStepTotals") Coroutine { days: Int ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("React context is unavailable")
      if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
        throw IllegalStateException("Health Connect is unavailable on this device")
      }

      val safeDays = days.coerceIn(1, 365)
      val zone = ZoneId.systemDefault()
      val startLocalDateTime = LocalDate.now(zone).minusDays(safeDays.toLong()).atStartOfDay()
      val endLocalDateTime = LocalDateTime.now(zone)
      val client = HealthConnectClient.getOrCreate(context)
      val buckets = client.aggregateGroupByPeriod(
        AggregateGroupByPeriodRequest(
          metrics = setOf(StepsRecord.COUNT_TOTAL),
          timeRangeFilter = TimeRangeFilter.between(startLocalDateTime, endLocalDateTime),
          timeRangeSlicer = Period.ofDays(1),
        ),
      )

      buckets
        .sortedBy { it.startTime }
        .mapNotNull { bucket ->
          val steps = bucket.result[StepsRecord.COUNT_TOTAL] ?: return@mapNotNull null
          if (steps <= 0L) return@mapNotNull null
          val date = bucket.startTime.toLocalDate().format(DateTimeFormatter.ISO_LOCAL_DATE)
          mapOf<String, Any>(
            "date" to date,
            "steps" to steps.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
          )
        }
    }

    AsyncFunction("readDailyActiveCalories") Coroutine { days: Int ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("React context is unavailable")
      if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
        throw IllegalStateException("Health Connect is unavailable on this device")
      }

      val safeDays = days.coerceIn(1, 365)
      val zone = ZoneId.systemDefault()
      val startLocalDateTime = LocalDate.now(zone).minusDays(safeDays.toLong()).atStartOfDay()
      val endLocalDateTime = LocalDateTime.now(zone)
      val client = HealthConnectClient.getOrCreate(context)
      val buckets = client.aggregateGroupByPeriod(
        AggregateGroupByPeriodRequest(
          metrics = setOf(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL),
          timeRangeFilter = TimeRangeFilter.between(startLocalDateTime, endLocalDateTime),
          timeRangeSlicer = Period.ofDays(1),
        ),
      )

      buckets
        .sortedBy { it.startTime }
        .mapNotNull { bucket ->
          val kcal = bucket.result[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories
            ?: return@mapNotNull null
          if (!kcal.isFinite() || kcal <= 0.0) return@mapNotNull null
          val roundedKcal = round(kcal)
          if (roundedKcal <= 0.0) return@mapNotNull null
          val date = bucket.startTime.toLocalDate().format(DateTimeFormatter.ISO_LOCAL_DATE)
          mapOf<String, Any>(
            "date" to date,
            "activeKcal" to roundedKcal,
          )
        }
    }
  }
}
