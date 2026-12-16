package com.yaspdf.board;

import android.app.Activity;
import android.content.Context;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Hands a PDF to Android's own print screen, which knows the printers and asks for copies and paper. */
final class Printer extends PrintDocumentAdapter {
    private final String name;
    private final File file;
    private final int pages;

    private Printer(String name, File file, int pages) {
        this.name = name;
        this.file = file;
        this.pages = pages;
    }

    static void print(Activity activity, String name, String path, int pages, boolean lying) {
        PrintAttributes.MediaSize a4 = PrintAttributes.MediaSize.ISO_A4;
        ((PrintManager) activity.getSystemService(Context.PRINT_SERVICE)).print(name, new Printer(name, new File(path), pages),
            new PrintAttributes.Builder().setMediaSize(lying ? a4.asLandscape() : a4.asPortrait()).build());
    }

    @Override
    public void onLayout(PrintAttributes old, PrintAttributes now, CancellationSignal cancel, LayoutResultCallback answer, Bundle extras) {
        if (cancel.isCanceled()) {
            answer.onLayoutCancelled();
            return;
        }
        // The pages are what they are: the print screen fits them to the paper.
        answer.onLayoutFinished(new PrintDocumentInfo.Builder(name)
            .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).setPageCount(pages).build(), old == null);
    }

    @Override
    public void onWrite(PageRange[] ranges, ParcelFileDescriptor to, CancellationSignal cancel, WriteResultCallback answer) {
        new Thread(() -> {
            try (InputStream in = new FileInputStream(file); OutputStream out = new FileOutputStream(to.getFileDescriptor())) {
                copy(in, out);
                answer.onWriteFinished(new PageRange[] { PageRange.ALL_PAGES });
            } catch (IOException error) {
                answer.onWriteFailed(null);
            }
        }).start();
    }

    static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] part = new byte[1 << 16];
        for (int got; (got = in.read(part)) > 0; ) out.write(part, 0, got);
    }
}
