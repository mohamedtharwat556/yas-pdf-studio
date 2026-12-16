package com.yaspdf.board;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.provider.DocumentsContract;
import android.provider.Settings;
import androidx.annotation.NonNull;
import io.flutter.embedding.engine.plugins.FlutterPlugin;
import io.flutter.embedding.engine.plugins.activity.ActivityAware;
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding;
import io.flutter.plugin.common.MethodCall;
import io.flutter.plugin.common.MethodChannel;
import io.flutter.plugin.common.PluginRegistry;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/** What the app asks of the board itself: a sound, a file kept where the teacher finds it, and a film of the lesson. */
public class DevicePlugin implements FlutterPlugin, MethodChannel.MethodCallHandler, ActivityAware,
        PluginRegistry.ActivityResultListener, PluginRegistry.RequestPermissionsResultListener, Recorder.Listener {
    private static final int VOICE = 7301, SCREEN = 7302, FILE = 7303;
    private final Handler main = new Handler(Looper.getMainLooper());
    private Context context;
    private Activity activity;
    private ActivityPluginBinding binding;
    private MethodChannel channel;
    private MethodChannel.Result waiting; // for the recording to begin
    private String film;
    private MethodChannel.Result picking; // for a file to be chosen
    private String picked; // where its copy goes

    @Override
    public void onMethodCall(@NonNull MethodCall call, @NonNull MethodChannel.Result result) {
        switch (call.method) {
            case "beep":
                beep();
                result.success(null);
                break;
            case "quit":
                result.success(null);
                quit();
                break;
            case "identity":
                result.success("android:" + Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ANDROID_ID));
                break;
            case "first_day":
                firstDay(call.argument("tag"), call.argument("day"), result);
                break;
            case "keep":
                keep(call, result);
                break;
            case "pick":
                pick(call.argument("path"), call.argument("mimes"), result);
                break;
            case "print":
                if (activity == null) {
                    result.success(false);
                    break;
                }
                Printer.print(activity, call.argument("name"), call.argument("path"), call.argument("pages"), call.argument("lying"));
                result.success(true);
                break;
            case "record":
                record(call.argument("name"), result);
                break;
            case "stop":
                result.success(Recorder.now == null ? "" : Recorder.now.finish());
                break;
            default:
                result.notImplemented();
        }
    }

    private void beep() {
        ToneGenerator tone = new ToneGenerator(AudioManager.STREAM_MUSIC, ToneGenerator.MAX_VOLUME);
        tone.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 600);
        main.postDelayed(tone::release, 900);
    }

    /** The window goes first. The process follows it, so that the next start is a clean one. */
    private void quit() {
        if (activity != null) activity.finishAndRemoveTask();
        main.postDelayed(() -> Process.killProcess(Process.myPid()), 500);
    }

    /** Answers with the folder, or with nothing on an Android too old to write there without asking. */
    private void keep(MethodCall call, MethodChannel.Result result) {
        if (!Shelf.available()) {
            result.success("");
            return;
        }
        String name = call.argument("name"), mime = call.argument("mime"), folder = call.argument("folder"), path = call.argument("path");
        new Thread(() -> {
            Uri file = null;
            try {
                file = Shelf.add(context, name, mime, folder);
                try (InputStream in = new FileInputStream(path); OutputStream out = context.getContentResolver().openOutputStream(file)) {
                    Printer.copy(in, out);
                }
                Shelf.show(context, file);
                main.post(() -> result.success(Shelf.PLACE));
            } catch (Exception error) {
                if (file != null) Shelf.remove(context, file);
                main.post(() -> result.success(""));
            }
        }).start();
    }

    /** Android's own screen for choosing a file, open on the folder that everything is kept in. */
    private void pick(String path, java.util.List<String> mimes, MethodChannel.Result result) {
        Intent ask = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ask.putExtra(DocumentsContract.EXTRA_INITIAL_URI,
                DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:" + Shelf.PLACE));
        }
        try {
            if (activity == null || picking != null) throw new ActivityNotFoundException();
            activity.startActivityForResult(ask, FILE);
            picking = result;
            picked = path;
        } catch (ActivityNotFoundException error) {
            result.success(null);
        }
    }

    private void chosen(Uri file) {
        MethodChannel.Result result = picking;
        picking = null;
        if (result == null) return;
        if (file == null) {
            result.success(false);
            return;
        }
        new Thread(() -> {
            try (InputStream in = context.getContentResolver().openInputStream(file); OutputStream out = new FileOutputStream(picked)) {
                Printer.copy(in, out);
                main.post(() -> result.success(true));
            } catch (Exception error) {
                main.post(() -> result.error("unread", String.valueOf(error), null));
            }
        }).start();
    }

    private void firstDay(String tag, int day, MethodChannel.Result result) {
        new Thread(() -> {
            int kept = -1;
            try {
                if (Shelf.available()) kept = day < 0 ? Trial.read(context, tag) : Trial.write(context, tag, day);
            } catch (Exception error) {
                // No shared storage: the app's own copy still holds the trial.
            }
            int found = kept;
            main.post(() -> result.success(found));
        }).start();
    }

    // ---- filming the lesson: first the microphone is asked for, then the screen ----------------------------

    private boolean voice() {
        return context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private void record(String name, MethodChannel.Result result) {
        if (!Shelf.available() || activity == null || waiting != null || Recorder.now != null) {
            result.success("");
            return;
        }
        waiting = result;
        film = name;
        if (voice()) askForScreen();
        else activity.requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, VOICE);
    }

    @Override
    public boolean onRequestPermissionsResult(int code, @NonNull String[] permissions, @NonNull int[] answers) {
        if (code != VOICE) return false;
        askForScreen(); // refused, the lesson is filmed without a voice
        return true;
    }

    private void askForScreen() {
        MediaProjectionManager manager = (MediaProjectionManager) context.getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        Intent ask = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
            ? manager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
            : manager.createScreenCaptureIntent();
        activity.startActivityForResult(ask, SCREEN);
    }

    @Override
    public boolean onActivityResult(int code, int answer, Intent consent) {
        if (code == FILE) {
            chosen(answer == Activity.RESULT_OK && consent != null ? consent.getData() : null);
            return true;
        }
        if (code != SCREEN) return false;
        if (answer != Activity.RESULT_OK || consent == null) {
            started(false);
            return true;
        }
        Recorder.listener = this;
        Intent job = new Intent(context, Recorder.class)
            .putExtra("code", answer).putExtra("consent", consent).putExtra("name", film).putExtra("voice", voice());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(job);
        else context.startService(job);
        return true;
    }

    @Override
    public void started(boolean ok) {
        MethodChannel.Result result = waiting;
        waiting = null;
        if (result != null) result.success(!ok ? "" : voice() ? "voice" : "silent");
    }

    @Override
    public void ended(String name) {
        if (channel != null) channel.invokeMethod("ended", name);
    }

    // ---- coming and going ----------------------------------------------------------------------------------

    @Override
    public void onAttachedToEngine(@NonNull FlutterPluginBinding engine) {
        context = engine.getApplicationContext();
        channel = new MethodChannel(engine.getBinaryMessenger(), "yas_board/device");
        channel.setMethodCallHandler(this);
    }

    @Override
    public void onDetachedFromEngine(@NonNull FlutterPluginBinding engine) {
        channel.setMethodCallHandler(null);
        channel = null;
    }

    @Override
    public void onAttachedToActivity(@NonNull ActivityPluginBinding to) {
        binding = to;
        activity = to.getActivity();
        to.addActivityResultListener(this);
        to.addRequestPermissionsResultListener(this);
    }

    @Override
    public void onDetachedFromActivity() {
        binding.removeActivityResultListener(this);
        binding.removeRequestPermissionsResultListener(this);
        activity = null;
    }

    @Override
    public void onReattachedToActivityForConfigChanges(@NonNull ActivityPluginBinding to) {
        onAttachedToActivity(to);
    }

    @Override
    public void onDetachedFromActivityForConfigChanges() {
        onDetachedFromActivity();
    }
}
