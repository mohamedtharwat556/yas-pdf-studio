package com.yaspdf.studio;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Keeps the day the trial started where uninstalling the app or clearing its data does not reach: a few
// empty files in Download/YAS PDF Studio. A reinstalled app may not read files an earlier install made,
// but MediaStore still renames a new file whose name is taken ("x (1).txt"), so asking for a name tells
// whether that file is there. The day is written as 16 bits, one file per set bit, plus a sentinel file.
@CapacitorPlugin(name = "TrialMark")
public class TrialMarkPlugin extends Plugin {
    private static final String DIR = "Download/YAS PDF Studio/";
    private static final int BITS = 16;

    private boolean supported() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
    }

    // True when a file of this name is already there. A file made just to ask is removed again unless keep.
    private boolean probe(String name, boolean keep) {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, DIR);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IllegalStateException("insert failed");
        String actual = null;
        try (Cursor cursor = resolver.query(uri, new String[] { MediaStore.MediaColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) actual = cursor.getString(0);
        }
        boolean existed = actual != null && !actual.equals(name);
        if (existed || !keep) resolver.delete(uri, null, null);
        return existed;
    }

    private static String name(String tag, String part) {
        return "yas-" + tag + "-" + part + ".txt";
    }

    @PluginMethod
    public void read(PluginCall call) {
        JSObject result = new JSObject();
        String tag = call.getString("tag", "x");
        try {
            if (supported() && probe(name(tag, "s"), false)) {
                int day = 0;
                for (int i = 0; i < BITS; i++) if (probe(name(tag, "b" + i), false)) day |= 1 << i;
                result.put("day", day);
            }
        } catch (Exception error) {
            result.put("error", String.valueOf(error.getMessage()));
        }
        call.resolve(result);
    }

    @PluginMethod
    public void write(PluginCall call) {
        String tag = call.getString("tag", "x");
        int day = call.getInt("day", 0);
        try {
            if (supported()) {
                for (int i = 0; i < BITS; i++) if ((day & (1 << i)) != 0) probe(name(tag, "b" + i), true);
                probe(name(tag, "s"), true);
            }
        } catch (Exception error) {
            // No shared storage: the in-app copies still hold the trial.
        }
        call.resolve();
    }
}
