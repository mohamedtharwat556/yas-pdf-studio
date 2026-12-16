package com.yaspdf.board;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.util.DisplayMetrics;
import android.view.WindowManager;

/** Films the screen with the teacher's voice. A foreground service, because Android films for nothing less. */
public class Recorder extends Service {
    interface Listener {
        void started(boolean ok);

        /** Ended by Android or by the teacher from outside the app. */
        void ended(String name);
    }

    static Listener listener;
    static Recorder now;

    private static final int WIDEST = 1920, RATE = 20, BITS = 2_500_000;
    private MediaProjection projection;
    private VirtualDisplay display;
    private MediaRecorder recorder;
    private ParcelFileDescriptor out;
    private Uri file;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        boolean voice = intent.getBooleanExtra("voice", false);
        try {
            stand(voice);
            MediaProjectionManager manager = (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
            projection = manager.getMediaProjection(intent.getIntExtra("code", 0), (Intent) intent.getParcelableExtra("consent"));
            projection.registerCallback(new MediaProjection.Callback() {
                @Override
                public void onStop() {
                    if (recorder == null) return;
                    String name = finish();
                    if (listener != null) listener.ended(name);
                }
            }, new Handler(Looper.getMainLooper()));
            film(intent.getStringExtra("name"), voice);
            now = this;
            listener.started(true);
        } catch (Exception error) {
            android.util.Log.e("yas_board", "recording did not start", error);
            finish();
            listener.started(false);
        }
        return START_NOT_STICKY;
    }

    private void stand(boolean voice) {
        String channel = "recording";
        Notification.Builder note = new Notification.Builder(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(channel, "تسجيل الحصة", NotificationManager.IMPORTANCE_LOW));
            note = new Notification.Builder(this, channel);
        }
        Notification shown = note.setContentTitle("بيسجّل الحصة").setSmallIcon(android.R.drawable.presence_video_online).build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            int kind = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
            startForeground(1, shown, voice ? kind | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : kind);
        } else {
            startForeground(1, shown);
        }
    }

    @SuppressWarnings("deprecation")
    private void film(String name, boolean voice) throws Exception {
        DisplayMetrics screen = new DisplayMetrics();
        ((WindowManager) getSystemService(WINDOW_SERVICE)).getDefaultDisplay().getRealMetrics(screen);
        double scale = Math.min(1, (double) WIDEST / Math.max(screen.widthPixels, screen.heightPixels));
        int wide = (int) (screen.widthPixels * scale) & ~1, high = (int) (screen.heightPixels * scale) & ~1;

        file = Shelf.add(this, name, "video/mp4", "");
        out = getContentResolver().openFileDescriptor(file, "rw");
        recorder = new MediaRecorder();
        if (voice) recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
        recorder.setVideoSource(MediaRecorder.VideoSource.SURFACE);
        recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
        recorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264);
        recorder.setVideoSize(wide, high);
        recorder.setVideoFrameRate(RATE);
        recorder.setVideoEncodingBitRate(BITS);
        if (voice) {
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            recorder.setAudioSamplingRate(44100);
            recorder.setAudioEncodingBitRate(96_000);
        }
        recorder.setOutputFile(out.getFileDescriptor());
        recorder.prepare();
        display = projection.createVirtualDisplay("lesson", wide, high, screen.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, recorder.getSurface(), null, null);
        recorder.start();
    }

    /** Returns the name of the film, or nothing when there is none worth keeping. */
    String finish() {
        boolean filmed = false;
        MediaRecorder was = recorder;
        recorder = null;
        now = null;
        if (was != null) {
            try {
                was.stop();
                filmed = true;
            } catch (RuntimeException tooShort) {
                // Stopped before its first picture: there is nothing to keep.
            }
            was.release();
        }
        if (display != null) display.release();
        if (projection != null) projection.stop();
        try {
            if (out != null) out.close();
        } catch (java.io.IOException ignored) {
            // The film is complete: stop() wrote its last byte.
        }
        String name = filmed ? Shelf.show(this, file) : "";
        if (file != null && !filmed) Shelf.remove(this, file);
        file = null;
        stopForeground(true);
        stopSelf();
        return name;
    }

    /** The app was swiped away while filming. What was filmed so far is kept. */
    @Override
    public void onTaskRemoved(Intent root) {
        if (recorder != null) finish();
    }
}
