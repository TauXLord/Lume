package app.lume.mobile;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.atomic.AtomicBoolean;

// One outstanding frame per source. No HTTP listener, files, Base64 or JS polling.
final class FramePort {
    private static final Uri ORIGIN = Uri.parse("https://localhost");
    private static final int HEADER = 20;
    final int id;
    final int height;
    private final int interval;
    private final WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AtomicBoolean busy = new AtomicBoolean();
    private final Runnable failure;
    private volatile boolean closed;
    private long next;

    FramePort(WebView web, int id, int height, int fps, Runnable failure) {
        this.web = web;
        this.id = id;
        this.height = Math.min(720, Math.max(240, height));
        this.interval = 1000 / Math.min(15, Math.max(5, fps));
        this.failure = failure;
    }

    static boolean supported() {
        return WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)
            && WebViewFeature.isFeatureSupported(WebViewFeature.POST_WEB_MESSAGE);
    }

    void close() {
        closed = true;
        main.removeCallbacks(failure);
    }

    void ack() {
        main.removeCallbacks(failure);
        busy.set(false);
    }

    void offer(int width, int height, int rotation, int stride, ByteBuffer pixels) {
        long now = SystemClock.elapsedRealtime();
        if (closed || now < next || !busy.compareAndSet(false, true)) return;
        next = now + interval;
        int row = width * 4;
        if (width <= 0 || height <= 0 || (long) width * height > 1920 * 1080
                || stride < row || pixels.remaining() < (height - 1L) * stride + row) {
            main.post(failure);
            return;
        }
        byte[] packet = new byte[HEADER + row * height];
        ByteBuffer.wrap(packet).order(ByteOrder.LITTLE_ENDIAN)
            .putInt(0x454d554c).putInt(id).putInt(width).putInt(height).putInt(rotation);
        int first = pixels.position();
        if (stride == row) {
            pixels.get(packet, HEADER, row * height);
        } else {
            for (int y = 0; y < height; y++) {
                pixels.position(first + y * stride);
                pixels.get(packet, HEADER + row * y, row);
            }
        }
        main.post(() -> {
            if (closed) return;
            try {
                main.postDelayed(failure, 12000);
                WebViewCompat.postWebMessage(web, new WebMessageCompat(packet), ORIGIN);
            } catch (RuntimeException e) {
                failure.run();
            }
        });
    }
}
