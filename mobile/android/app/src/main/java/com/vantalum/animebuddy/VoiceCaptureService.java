package com.vantalum.animebuddy;

import android.app.*;
import android.content.Intent;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;

public class VoiceCaptureService extends Service {
    static boolean active;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && "STOP".equals(intent.getAction())) {
            MainActivity.sendOverlayEvent("assistant-voice-stop");
            stopSelf();
            return START_NOT_STICKY;
        }
        String channel = "assistant-voice";
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(channel, "Live voice", NotificationManager.IMPORTANCE_LOW));
        PendingIntent stop = PendingIntent.getService(this, 0,
            new Intent(this, VoiceCaptureService.class).setAction("STOP"), PendingIntent.FLAG_IMMUTABLE);
        try {
            startForeground(43, new NotificationCompat.Builder(this, channel)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setLargeIcon(android.graphics.BitmapFactory.decodeResource(getResources(),R.drawable.assistant_icon))
                .setContentTitle("Anime Buddy microphone is on")
                .setOngoing(true)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "End voice", stop)
                .build());
            active = true;
        } catch (SecurityException error) {
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        active = false;
        super.onDestroy();
    }
}
