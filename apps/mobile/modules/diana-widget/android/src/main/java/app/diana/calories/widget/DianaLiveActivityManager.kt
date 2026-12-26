package app.diana.calories.widget

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

object DianaLiveActivityManager {
  private const val PREFS_NAME = "diana_live_activity_prefs"
  private const val KEY_ACTIVE = "live_activity_active"

  private const val LEGACY_CHANNEL_ID = "diana_live_macros"
  private const val CHANNEL_ID = "diana_live_macros_v2"
  private const val CHANNEL_NAME = "Today's Calories & Macros"
  private const val NOTIFICATION_ID = 4201

  private const val REQ_OPEN_LOG = 4210
  private const val REQ_SCAN = 4211
  private const val REQ_ADD = 4212

  private const val COLOR_EMERALD = 0xFF059669.toInt()
  private const val COLOR_AMBER = 0xFFD97706.toInt()

  private data class LiveSnapshot(
    val kcal: Int,
    val kcalTarget: Int,
    val kcalProgressPct: Int,
    val protein: Int,
    val proteinTarget: Int,
    val proteinPct: Int,
    val fat: Int,
    val fatTarget: Int,
    val fatPct: Int,
    val carbs: Int,
    val carbsTarget: Int,
    val carbsPct: Int,
  )

  fun isSupported(@Suppress("UNUSED_PARAMETER") context: Context): Boolean = true

  fun isActive(context: Context): Boolean {
    val prefsActive = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getBoolean(KEY_ACTIVE, false)
    if (!prefsActive) return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      if (nm != null) {
        return nm.activeNotifications.any { it.id == NOTIFICATION_ID }
      }
    }
    return true
  }

  @Synchronized
  fun start(context: Context, json: String): Boolean {
    if (!hasNotificationPermission(context)) return false
    val snapshot = parseSnapshot(json) ?: return false
    postNotification(context, snapshot)
    setActivePref(context, true)
    return true
  }

  @Synchronized
  fun update(context: Context, json: String): Boolean {
    if (!isActive(context)) return false
    if (!hasNotificationPermission(context)) return false
    val snapshot = parseSnapshot(json) ?: return false
    postNotification(context, snapshot)
    return true
  }

  @Synchronized
  fun end(context: Context): Boolean {
    NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
    setActivePref(context, false)
    return true
  }

  private fun setActivePref(context: Context, active: Boolean) {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(KEY_ACTIVE, active)
      .apply()
  }

  private fun hasNotificationPermission(context: Context): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val granted = ContextCompat.checkSelfPermission(
        context,
        Manifest.permission.POST_NOTIFICATIONS,
      ) == PackageManager.PERMISSION_GRANTED
      if (!granted) return false
    }
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      val channel = nm?.getNotificationChannel(CHANNEL_ID)
      if (channel != null && channel.importance == NotificationManager.IMPORTANCE_NONE) {
        return false
      }
    }
    return true
  }

  private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    nm.deleteNotificationChannel(LEGACY_CHANNEL_ID)
    if (nm.getNotificationChannel(CHANNEL_ID) != null) return
    // IMPORTANCE_DEFAULT with sound=null keeps the card visible on Android 11+ lock screens while staying silent.
    val channel = NotificationChannel(
      CHANNEL_ID,
      CHANNEL_NAME,
      NotificationManager.IMPORTANCE_DEFAULT,
    ).apply {
      description = "Live daily calorie and macro progress on your lock screen and notification shade."
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      setSound(null, null)
      setShowBadge(false)
      enableLights(false)
      enableVibration(false)
    }
    nm.createNotificationChannel(channel)
  }

  private fun todayDateKey(): String {
    return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
  }

  private fun msUntilNextLocalMidnight(): Long {
    val now = Calendar.getInstance()
    val nextMidnight = Calendar.getInstance().apply {
      add(Calendar.DAY_OF_YEAR, 1)
      set(Calendar.HOUR_OF_DAY, 0)
      set(Calendar.MINUTE, 0)
      set(Calendar.SECOND, 5)
      set(Calendar.MILLISECOND, 0)
    }
    return max(60_000L, nextMidnight.timeInMillis - now.timeInMillis)
  }

  private fun optRoundedInt(obj: JSONObject, key: String, fallback: Int): Int {
    val v = obj.optDouble(key, Double.NaN)
    if (v.isNaN() || v.isInfinite()) return fallback
    return max(0, v.roundToInt())
  }

  private fun parseSnapshot(json: String): LiveSnapshot? {
    return try {
      val obj = JSONObject(json)
      val today = todayDateKey()
      val dateKey = obj.optString("dateKey", "")
      val kcalTarget = optRoundedInt(obj, "kcalTarget", 2000)
      val proteinTarget = optRoundedInt(obj, "proteinTarget", 160)
      val fatTarget = optRoundedInt(obj, "fatTarget", 70)
      val carbsTarget = optRoundedInt(obj, "carbsTarget", 230)
      if (dateKey != today) {
        LiveSnapshot(
          kcal = 0,
          kcalTarget = kcalTarget,
          kcalProgressPct = 0,
          protein = 0,
          proteinTarget = proteinTarget,
          proteinPct = 0,
          fat = 0,
          fatTarget = fatTarget,
          fatPct = 0,
          carbs = 0,
          carbsTarget = carbsTarget,
          carbsPct = 0,
        )
      } else {
        val progress = obj.optDouble("kcalProgress", 0.0)
        LiveSnapshot(
          kcal = optRoundedInt(obj, "kcal", 0),
          kcalTarget = kcalTarget,
          kcalProgressPct = min(100, max(0, if (progress.isNaN()) 0 else (progress * 100.0).roundToInt())),
          protein = optRoundedInt(obj, "protein", 0),
          proteinTarget = proteinTarget,
          proteinPct = min(100, optRoundedInt(obj, "proteinPct", 0)),
          fat = optRoundedInt(obj, "fat", 0),
          fatTarget = fatTarget,
          fatPct = min(100, optRoundedInt(obj, "fatPct", 0)),
          carbs = optRoundedInt(obj, "carbs", 0),
          carbsTarget = carbsTarget,
          carbsPct = min(100, optRoundedInt(obj, "carbsPct", 0)),
        )
      }
    } catch (_: Throwable) {
      null
    }
  }

  private fun buildDeepLinkIntent(context: Context, uriString: String, requestCode: Int): PendingIntent {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uriString)).apply {
      setPackage(context.packageName)
      addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP or
          Intent.FLAG_ACTIVITY_SINGLE_TOP,
      )
    }
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    return PendingIntent.getActivity(context, requestCode, intent, flags)
  }

  private fun postNotification(context: Context, snap: LiveSnapshot) {
    ensureChannel(context)

    val remaining = snap.kcalTarget - snap.kcal
    val accentColor = if (snap.kcalTarget <= 0 || remaining >= 0) COLOR_EMERALD else COLOR_AMBER
    val compactRemainingText =
      if (snap.kcalTarget <= 0) "No target" else if (remaining >= 0) "$remaining left" else "${abs(remaining)} over"
    val expandedRemainingText =
      if (snap.kcalTarget <= 0) "No target" else if (remaining >= 0) "$remaining kcal left" else "${abs(remaining)} kcal over"
    val kcalText = if (snap.kcalTarget > 0) "${snap.kcal} / ${snap.kcalTarget} kcal" else "${snap.kcal} kcal"
    val macrosSummary =
      "P ${snap.protein}/${snap.proteinTarget}g \u00B7 F ${snap.fat}/${snap.fatTarget}g \u00B7 C ${snap.carbs}/${snap.carbsTarget}g"

    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_live_activity_stat)
      .setColor(accentColor)
      .setContentTitle(kcalText)
      .setContentText("$macrosSummary ($compactRemainingText)")
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setShowWhen(false)
      .setTimeoutAfter(msUntilNextLocalMidnight())
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setContentIntent(buildDeepLinkIntent(context, "diana://food-log", REQ_OPEN_LOG))
      .addAction(0, "Scan", buildDeepLinkIntent(context, "diana://add-food?scan=1", REQ_SCAN))
      .addAction(0, "Add Food", buildDeepLinkIntent(context, "diana://add-food", REQ_ADD))

    if (Build.VERSION.SDK_INT >= 36) {
      // Android 16 Live Updates require a standard style (ProgressStyle) with no custom RemoteViews.
      val progressStyle = NotificationCompat.ProgressStyle()
        .setProgress(snap.kcalProgressPct)
        .setStyledByProgress(true)
      builder
        .setStyle(progressStyle)
        .setRequestPromotedOngoing(true)
        .setShortCriticalText(compactRemainingText)
    } else {
      val compactViews = RemoteViews(context.packageName, R.layout.diana_live_activity_compact).apply {
        setTextViewText(R.id.live_compact_kcal, kcalText)
        setTextViewText(R.id.live_compact_remaining, compactRemainingText)
        setTextColor(R.id.live_compact_remaining, accentColor)
        setProgressBar(R.id.live_compact_kcal_bar, 100, snap.kcalProgressPct, false)
      }

      val expandedViews = RemoteViews(context.packageName, R.layout.diana_live_activity_expanded).apply {
        setTextViewText(R.id.live_expanded_kcal, kcalText)
        setTextViewText(R.id.live_expanded_remaining, expandedRemainingText)
        setTextColor(R.id.live_expanded_remaining, accentColor)
        setProgressBar(R.id.live_expanded_kcal_bar, 100, snap.kcalProgressPct, false)
        setTextViewText(R.id.live_expanded_protein, "${snap.protein}/${snap.proteinTarget}g")
        setProgressBar(R.id.live_expanded_protein_bar, 100, snap.proteinPct, false)
        setTextViewText(R.id.live_expanded_fat, "${snap.fat}/${snap.fatTarget}g")
        setProgressBar(R.id.live_expanded_fat_bar, 100, snap.fatPct, false)
        setTextViewText(R.id.live_expanded_carbs, "${snap.carbs}/${snap.carbsTarget}g")
        setProgressBar(R.id.live_expanded_carbs_bar, 100, snap.carbsPct, false)
      }

      builder
        .setStyle(NotificationCompat.DecoratedCustomViewStyle())
        .setCustomContentView(compactViews)
        .setCustomBigContentView(expandedViews)
    }

    try {
      NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build())
    } catch (_: SecurityException) {
      // Permission revoked concurrently; keep silent.
    }
  }
}
