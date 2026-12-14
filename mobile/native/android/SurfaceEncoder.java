package app.lume.mobile;

import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaFormat;
import android.os.Handler;
import android.os.Looper;
import android.view.Surface;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

// Optional hardware path: avoid moving full RGBA frames across the WebView
// boundary. WebCodecs reconstructs frames for the existing WebRTC senders.
final class SurfaceEncoder implements AutoCloseable {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final MediaCodec codec;
    private final FramePort port;
    private final Runnable fallback;
    private Surface surface;
    private volatile boolean closed;
    private byte[] config;
    private boolean sync=true;
    private long nextSyncRequest;
    private final int width, height;
    private final Runnable watchdog;
    private final Handler worker;

    static SurfaceEncoder create(FramePort port, int w, int h, int rate, Handler worker, Runnable fallback) {
        for (MediaCodecInfo info : new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos()) {
            if (!info.isEncoder() || !info.isHardwareAccelerated() || info.isAlias()) continue;
            try {
                var caps = info.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC).getVideoCapabilities();
                if (!caps.areSizeAndRateSupported(w,h,rate)) continue;
                MediaCodec c=MediaCodec.createByCodecName(info.getName());
                SurfaceEncoder encoder=new SurfaceEncoder(c,port,w,h,worker,fallback);
                try {
                    encoder.start(rate);
                    return encoder;
                } catch (RuntimeException e) { encoder.close(); }
            } catch (Exception ignored) { /* codec unavailable for this source */ }
        }
        return null;
    }

    private SurfaceEncoder(MediaCodec c, FramePort port, int w, int h, Handler worker, Runnable fallback) {
        codec=c;
        this.port=port;
        width=w;
        height=h;
        this.worker=worker;
        this.fallback=fallback;
        watchdog=()->{if(!closed) fallback.run();};
    }
    Surface surface(){return surface;}

    private void start(int fps) {
        MediaFormat f=MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC,width,height);
        f.setInteger(MediaFormat.KEY_COLOR_FORMAT,MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        f.setInteger(MediaFormat.KEY_FRAME_RATE,fps);
        f.setFloat(MediaFormat.KEY_MAX_FPS_TO_ENCODER,(float)fps);
        f.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL,1);
        f.setInteger(MediaFormat.KEY_MAX_B_FRAMES,0);
        int bitrate=(int)Math.min(90000000L,Math.max(3000000L,(long)width*height*fps/4));
        f.setInteger(MediaFormat.KEY_BIT_RATE,bitrate);
        codec.setCallback(new MediaCodec.Callback() {
            @Override public void onInputBufferAvailable(MediaCodec c,int index) {}
            @Override public void onError(MediaCodec c,MediaCodec.CodecException error) { main.post(watchdog); }
            @Override public void onOutputFormatChanged(MediaCodec c,MediaFormat format) {}
            @Override public void onOutputBufferAvailable(MediaCodec c,int index,MediaCodec.BufferInfo info) {
                if (closed) return;
                try {
                    ByteBuffer data=c.getOutputBuffer(index);
                    if (data!=null && info.size>0) packet(data,info.flags);
                } catch (RuntimeException e) { main.post(watchdog); }
                finally { try { c.releaseOutputBuffer(index,false); } catch (RuntimeException ignored) {} }
            }
        },worker);
        codec.configure(f,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);
        surface=codec.createInputSurface();
        main.postDelayed(watchdog,5000);
        codec.start();
    }
    private void packet(ByteBuffer data,int flags) {
        if ((flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG)!=0) {
            config=new byte[data.remaining()];
            data.get(config);
            return;
        }
        boolean key=(flags & MediaCodec.BUFFER_FLAG_KEY_FRAME)!=0;
        if (!key && sync) return;
        if (!port.reserveVideo()) {
            // A skipped reference frame invalidates deltas until the next key.
            // Ask for an early key, at most four times a second under load.
            sync=true;
            long now=android.os.SystemClock.elapsedRealtime();
            if (now>=nextSyncRequest) {
                nextSyncRequest=now+250;
                android.os.Bundle params=new android.os.Bundle();
                params.putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME,0);
                try { codec.setParameters(params); }
                catch (RuntimeException ignored) { /* periodic key frame */ }
            }
            return;
        }
        sync=false;
        int extra=key && config!=null ? config.length:0;
        ByteBuffer out=ByteBuffer.allocate(20+extra+data.remaining()).order(ByteOrder.LITTLE_ENDIAN);
        out.putInt(0x31435641).putInt(port.id).putInt(width).putInt(height).putInt(key?1:0);
        if (extra>0) out.put(config);
        out.put(data);
        main.removeCallbacks(watchdog);
        port.postVideo(out.array());
    }
    @Override public void close() {
        closed=true;
        main.removeCallbacks(watchdog);
        if (surface!=null) surface.release();
        if (!worker.post(codec::release)) codec.release();
    }
}
