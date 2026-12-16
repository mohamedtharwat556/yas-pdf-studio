package com.yaspdf.board;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.MediaStore;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Keeps the day the trial began where uninstalling the app or clearing its data does not reach: a few small files in
 * Download/YAS PDF Studio. A reinstalled app may not read files an earlier one made, but Android still renames a new file
 * whose name is taken, so asking for a name tells whether that file is there. The day is written as 16 bits, one file for
 * each that is set, and one more file that says the day is there at all.
 */
final class Trial {
    private static final String PLACE = "Download/YAS PDF Studio/";
    private static final int BITS = 16;

    private Trial() {}

    /** Whether a file of this name is already there. One made only to ask is removed again unless it is to be kept. */
    private static boolean there(Context context, String name, boolean keep) throws IOException {
        ContentResolver files = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, PLACE);
        Uri file = files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (file == null) throw new IllegalStateException("no shared storage");
        String given = name;
        try (Cursor found = files.query(file, new String[] { MediaStore.MediaColumns.DISPLAY_NAME }, null, null, null)) {
            if (found != null && found.moveToFirst()) given = found.getString(0);
        }
        boolean taken = !name.equals(given);
        if (taken || !keep) {
            files.delete(file, null, null);
        } else {
            // Only what is written is on the disk. An entry without its file is gone when the device starts again.
            try (OutputStream out = files.openOutputStream(file)) {
                out.write('\n');
            }
        }
        return taken;
    }

    private static String name(String tag, String part) {
        return "yas2-" + tag + "-" + part + ".txt";
    }

    /** The day kept, or -1. */
    static int read(Context context, String tag) throws IOException {
        if (!there(context, name(tag, "s"), false)) return -1;
        int day = 0;
        for (int i = 0; i < BITS; i++) if (there(context, name(tag, "b" + i), false)) day |= 1 << i;
        return day;
    }

    /** Keeps this day, unless one is kept already. */
    static int write(Context context, String tag, int day) throws IOException {
        if (there(context, name(tag, "s"), false)) return day;
        for (int i = 0; i < BITS; i++) if ((day & 1 << i) != 0) there(context, name(tag, "b" + i), true);
        there(context, name(tag, "s"), true);
        return day;
    }
}
