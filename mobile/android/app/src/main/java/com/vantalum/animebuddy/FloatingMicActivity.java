package com.vantalum.animebuddy;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

/** Supplies Android's visible permission context without displaying the main app. */
public final class FloatingMicActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (!MainActivity.hasVoiceHost()) {
            fail("Open your character’s world once to start floating voice.");
        } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            if (state == null) requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 1);
        } else startCaptureService();
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(request, permissions, grants);
        if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) startCaptureService();
        else fail("Allow microphone access to talk.");
    }

    private void startCaptureService() {
        getWindow().getDecorView().post(() -> {
            if (isFinishing() || isDestroyed()) return;
            try { startForegroundService(new Intent(this, VoiceCaptureService.class)); }
            catch (RuntimeException error) { fail("Android could not start the microphone."); return; }
            awaitCaptureService(SystemClock.uptimeMillis()+2500);
        });
    }

    private void awaitCaptureService(long deadline) {
        if (VoiceCaptureService.active) {
            MainActivity.floatingVoiceRequested = true;
            MainActivity.sendOverlayEvent("assistant-voice-start");
            finish();
        } else if (SystemClock.uptimeMillis() >= deadline) fail("Android could not start the microphone.");
        else handler.postDelayed(() -> awaitCaptureService(deadline), 50);
    }

    private void fail(String message) {
        FloatingCharacterService.voiceNotice(message);
        finish();
    }

    @Override protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
