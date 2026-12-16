package com.yaspdf.board;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;

/** The folder a teacher finds everything in: Documents/YAS PDF Studio. Writing there needs no permission from Android 10 on. */
final class Shelf {
    static final String PLACE = "Documents/YAS PDF Studio";

    private Shelf() {}

    static boolean available() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
    }

    /** A new file that nobody else sees until it is shown, in a folder of its own if one is named. Android numbers a name that is taken. */
    static Uri add(Context context, String name, String mime, String folder) {
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, folder.isEmpty() ? PLACE : PLACE + "/" + folder);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri file = context.getContentResolver().insert(MediaStore.Files.getContentUri("external"), values);
        if (file == null) throw new IllegalStateException("no shared storage");
        return file;
    }

    /** Returns the name it was given. */
    static String show(Context context, Uri file) {
        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.IS_PENDING, 0);
        resolver.update(file, values, null, null);
        try (Cursor found = resolver.query(file, new String[] { MediaStore.MediaColumns.DISPLAY_NAME }, null, null, null)) {
            return found != null && found.moveToFirst() ? found.getString(0) : "";
        }
    }

    static void remove(Context context, Uri file) {
        context.getContentResolver().delete(file, null, null);
    }
}
