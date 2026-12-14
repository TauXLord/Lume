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
import java.util.concurrent.atomic.AtomicInteger;

// One raw frame, up to four compressed frames and four audio packets per source. No HTTP listener, files, Base64 or JS polling.
final class FramePort {
    private static final Uri ORIGIN = Uri.parse("https://localhost");
    private static final int HEADER = 20;
    final int id;
    final int height;
    final int fps;
    volatile int interval;
    boolean playback, hardware;
    private final AtomicInteger audioPending = new AtomicInteger();
    private final AtomicInteger compressed = new AtomicInteger();
    private final WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AtomicInteger busy = new AtomicInteger();
    private final Runnable failure;
    private volatile boolean closed;
    private long next;

    FramePort(WebView web, int id, int height, int fps, Runnable failure) {
        this.web = web;
        this.id = id;
        this.height = height==0 ? 2160 : Math.min(2160, Math.max(240, height));
        this.fps = Math.min(120, Math.max(5, fps));
        setRate(this.fps);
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

    void setRate(int rate) { interval = Math.max(1, 1000 / rate - 1); }
    boolean reserveAudio() {
        if (closed || audioPending.get()>=4) return false;
        audioPending.incrementAndGet();
        return true;
    }
    void postAudio(byte[] bytes) {
        main.post(()->{
            if (closed) return;
            try { WebViewCompat.postWebMessage(web,new WebMessageCompat(bytes),ORIGIN); }
            catch (RuntimeException e) { ackAudio(); }
        });
    }
    void ackAudio() { audioPending.updateAndGet(n->Math.max(0,n-1)); }
    boolean reserveVideo() {
        if (closed || compressed.get()>=4) return false;
        compressed.incrementAndGet();
        return true;
    }
    void ackCompressed() {
        if (compressed.updateAndGet(n->Math.max(0,n-1))==0 && busy.get()==0) main.removeCallbacks(failure);
    }
    void ack() {
        main.removeCallbacks(failure);
        busy.set(0);
    }

    void offer(int width, int height, int rotation, int stride, ByteBuffer pixels) {
        long now = SystemClock.elapsedRealtime();
        if (closed || now < next || !busy.compareAndSet(0, 1)) return;
        next = now + interval;
        int row = width * 4;
        if (width <= 0 || height <= 0 || (long) width * height > 2304 * 1080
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
        postVideo(packet);
    }

    void postVideo(byte[] packet) {
        main.post(() -> {
            if (closed) return;
            try {
                main.removeCallbacks(failure);
                main.postDelayed(failure, 12000);
                WebViewCompat.postWebMessage(web, new WebMessageCompat(packet), ORIGIN);
            } catch (RuntimeException e) {
                failure.run();
            }
        });
    }
}
