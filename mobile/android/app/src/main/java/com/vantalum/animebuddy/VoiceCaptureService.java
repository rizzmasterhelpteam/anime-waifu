package com.vantalum.animebuddy;

import android.app.*;
import android.content.Intent;
import android.os.IBinder;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.util.Base64;
import java.util.function.Consumer;
import androidx.core.app.NotificationCompat;

public class VoiceCaptureService extends Service {
    static volatile boolean active;
    private static volatile AudioRecord recorder;
    private static String owner;

    // Only a user-started microphone foreground service can host a floating call.
    static synchronized void capture(String id, Consumer<String> send) {
        if (!active) throw new IllegalStateException("Microphone service is not running");
        stopCapture(owner);
        int channel=AudioFormat.CHANNEL_IN_MONO, format=AudioFormat.ENCODING_PCM_16BIT;
        int buffer=Math.max(6400, AudioRecord.getMinBufferSize(16000,channel,format));
        AudioRecord mic=new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION,
            16000,channel,format,buffer);
        try {
            mic.startRecording();
            if(mic.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)
                throw new IllegalStateException("Microphone unavailable");
            recorder=mic;
            owner=id;
            new Thread(()->{
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO);
                byte[] frame=new byte[1600]; // 50 ms at 16 kHz, matching voice-capture.js
                try {
                    while(recorder==mic) {
                        int n=mic.read(frame,0,frame.length,AudioRecord.READ_BLOCKING);
                        if(n<=0 || recorder!=mic) break;
                        send.accept(Base64.encodeToString(frame,0,n,Base64.NO_WRAP));
                    }
                } finally {
                    if(recorder==mic) send.accept(null);
                    mic.release();
                }
            },"BuddyVoiceInput").start();
        } catch(RuntimeException e) {
            recorder=null;
            owner=null;
            mic.release();
            throw e;
        }
    }
    static synchronized void stopCapture(String id) {
        if(owner==null || !owner.equals(id)) return;
        AudioRecord mic=recorder;
        recorder=null;
        owner=null;
        try { mic.stop(); } catch(IllegalStateException ignored) {}
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && "STOP".equals(intent.getAction())) {
            FloatingCharacterService.signal("off");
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
        stopCapture(owner);
        FloatingCharacterService.captureStopped();
        super.onDestroy();
    }
}
