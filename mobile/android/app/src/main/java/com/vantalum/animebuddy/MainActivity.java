package com.vantalum.animebuddy;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;

public class MainActivity extends BridgeActivity {
    private static java.lang.ref.WeakReference<MainActivity> instance = new java.lang.ref.WeakReference<>(null);
    static boolean floatingVoiceRequested;
    static boolean hasVoiceHost() {
        MainActivity activity = instance.get();
        return activity != null && !activity.isDestroyed() && activity.getBridge() != null;
    }
    private boolean floatingRequestedOnLeave;
    private boolean activityStarted;

    static boolean shouldHideFloating() {
        MainActivity activity = instance.get();
        return activity != null && activity.activityStarted && !activity.floatingRequestedOnLeave;
    }

    static void sendOverlayEvent(String event) {
        MainActivity activity = instance.get();
        if (activity != null && !activity.isDestroyed()) activity.getBridge().triggerWindowJSEvent(event);
    }

    @Override public void onResume() {
        super.onResume();
        if (floatingRequestedOnLeave) FloatingCharacterService.hideRunning();
        floatingRequestedOnLeave = false;
        if (floatingVoiceRequested) {
            getWindow().getDecorView().post(() -> sendOverlayEvent("assistant-voice-start"));
        }
    }

    @Override public void onCreate(Bundle state) {
        registerPlugin(AssistantNativePlugin.class);
        super.onCreate(state);
        instance = new java.lang.ref.WeakReference<>(this);
        getWindow().setStatusBarColor(android.graphics.Color.rgb(20,21,25));
        getWindow().setNavigationBarColor(android.graphics.Color.rgb(20,21,25));
        androidx.core.view.WindowCompat.getInsetsController(getWindow(),getWindow().getDecorView()).setAppearanceLightStatusBars(false);
        androidx.core.view.WindowCompat.getInsetsController(getWindow(),getWindow().getDecorView()).setAppearanceLightNavigationBars(false);
    }
    @Override public void onDestroy() {
        stopService(new Intent(this, VoiceCaptureService.class));
        super.onDestroy();
    }
    @Override public void onStart() {
        super.onStart();
        activityStarted = true;
        floatingRequestedOnLeave = false;
        FloatingCharacterService.hideRunning();
    }
    @Override protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        // Request the foreground service while Android still considers the activity visible.
        floatingRequestedOnLeave = true;
        floatingRequestedOnLeave = startFloatingIfEnabled();
    }
    @Override public void onStop() {
        super.onStop();
        activityStarted = false;
        if (!isFinishing() && !floatingRequestedOnLeave) startFloatingIfEnabled();
    }
    private boolean startFloatingIfEnabled() {
        var prefs = getSharedPreferences("assistant-native", MODE_PRIVATE);
        if (!Settings.canDrawOverlays(this) || !prefs.getBoolean("overlay", false) ||
            prefs.getLong("overlayUntil", 0) <= System.currentTimeMillis()) return false;
        Intent intent = new Intent(this, FloatingCharacterService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(intent);
            else startService(intent);
            return true;
        } catch (RuntimeException error) {
            android.util.Log.w("AnimeAssistant", "Android prevented floating mode from starting", error);
            return false;
        }
    }
}
