package com.vantalum.animebuddy;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.HashSet;
import java.util.Set;

/** Persists one account's local queue and wakes only for its next notification. */
public class BuddyReminderReceiver extends BroadcastReceiver {
    private static final String CHANNEL = "buddy-reminders";
    private static final String ACTION = "com.vantalum.animebuddy.DELIVER_REMINDER";
    private static final long MAX_LATE = 12 * 60 * 60 * 1000L;

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("buddy-reminders", Context.MODE_PRIVATE);
    }
    private static JSONArray queue(SharedPreferences prefs) {
        try { return new JSONArray(prefs.getString("queue", "[]")); }
        catch (Exception ignored) { return new JSONArray(); }
    }
    private static PendingIntent alarm(Context context) {
        return PendingIntent.getBroadcast(context, 712, new Intent(context, BuddyReminderReceiver.class).setAction(ACTION),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    static boolean permitted(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Buddy reminders", NotificationManager.IMPORTANCE_DEFAULT));
            if (manager.getNotificationChannel(CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
        }
        return manager.areNotificationsEnabled();
    }
    static synchronized void sync(Context context, String user, JSONArray incoming, boolean verifyOnly, String quietStart, String quietEnd) {
        SharedPreferences prefs = prefs(context);
        String prior = prefs.getString("user", "");
        if (!prior.equals(user)) {
            // Notification contents are private; remove messages belonging to the prior account.
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            for (android.service.notification.StatusBarNotification notice : manager.getActiveNotifications()) {
                if ("buddy-reminder".equals(notice.getTag())) manager.cancel(notice.getTag(), notice.getId());
            }
        }
        if (verifyOnly && prior.equals(user)) return;
        prefs.edit().putString("user",user).putString("queue",incoming.toString())
            .putString("quietStart",quietStart).putString("quietEnd",quietEnd).commit();
        schedule(context);
    }
    private static long quietUntil(SharedPreferences prefs, long timestamp) {
        try {
            java.time.LocalTime start = java.time.LocalTime.parse(prefs.getString("quietStart","22:00"));
            java.time.LocalTime end = java.time.LocalTime.parse(prefs.getString("quietEnd","08:00"));
            java.time.ZonedDateTime local = java.time.Instant.ofEpochMilli(timestamp).atZone(java.time.ZoneId.systemDefault());
            java.time.LocalTime current = local.toLocalTime();
            if (start.equals(end)) return timestamp;
            boolean wraps = start.isAfter(end);
            boolean quiet = wraps ? !current.isBefore(start) || current.isBefore(end) : !current.isBefore(start) && current.isBefore(end);
            if (!quiet) return timestamp;
            java.time.LocalDate date = local.toLocalDate();
            if (wraps && !current.isBefore(start)) date=date.plusDays(1);
            return date.atTime(end).atZone(local.getZone()).toInstant().toEpochMilli();
        } catch (RuntimeException ignored) { return timestamp; }
    }
    private static void schedule(Context context) {
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        PendingIntent pending = alarm(context);
        manager.cancel(pending);
        SharedPreferences prefs = prefs(context);
        String user = prefs.getString("user", "");
        if (user.isEmpty() || !permitted(context)) return;
        Set<String> seen = prefs.getStringSet("seen:" + user, new HashSet<>());
        JSONArray queue = queue(prefs);
        long next = Long.MAX_VALUE, now = System.currentTimeMillis();
        for (int i=0; i<queue.length(); i++) {
            JSONObject entry = queue.optJSONObject(i);
            if (entry == null || seen.contains(entry.optString("key"))) continue;
            long at = entry.optLong("at", 0);
            if (at >= now - MAX_LATE) next = Math.min(next,at);
        }
        if (next != Long.MAX_VALUE) manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, quietUntil(prefs,Math.max(now+1000,next)), pending);
    }
    @Override public void onReceive(Context context, Intent intent) {
        synchronized (BuddyReminderReceiver.class) {
            if (!ACTION.equals(intent.getAction())) { schedule(context); return; }
            SharedPreferences prefs = prefs(context);
            String user = prefs.getString("user", "");
            if (user.isEmpty() || !permitted(context)) return;
            Set<String> seen = new HashSet<>(prefs.getStringSet("seen:" + user, new HashSet<>()));
            JSONArray entries = queue(prefs);
            long now = System.currentTimeMillis();
            if (quietUntil(prefs,now)>now) {schedule(context);return;}
            for (int i=0; i<entries.length(); i++) {
                JSONObject entry = entries.optJSONObject(i);
                if (entry == null) continue;
                String key = entry.optString("key");
                long at = entry.optLong("at",0);
                if (key.isEmpty() || at>now || at<now-MAX_LATE || !seen.add(key)) continue;
                show(context, entry, key);
            }
            // Only identifiers, never message contents, are retained after delivery.
            if (seen.size()>512) {
                Set<String> active = new HashSet<>();
                for (int i=0; i<entries.length(); i++) {
                    JSONObject entry=entries.optJSONObject(i);
                    if (entry!=null && seen.contains(entry.optString("key"))) active.add(entry.optString("key"));
                }
                seen=active;
            }
            prefs.edit().putStringSet("seen:"+user,seen).commit();
            schedule(context);
        }
    }
    private static void show(Context context, JSONObject entry, String key) {
        String name = entry.optString("title", "Anime Buddy");
        String message = entry.optString("message", "");
        if (message.isEmpty()) return;
        Intent launch = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent open = PendingIntent.getActivity(context, 713, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(context, CHANNEL) : new Notification.Builder(context);
        Notification notification = builder.setSmallIcon(R.mipmap.ic_launcher).setContentTitle(name)
            .setContentText(message).setStyle(new Notification.BigTextStyle().bigText(message))
            .setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(open).build();
        context.getSystemService(NotificationManager.class).notify("buddy-reminder", key.hashCode(), notification);
    }
}
