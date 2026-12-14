package app.lume.mobile;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.atomic.AtomicBoolean;

// API 29+. Separate from the microphone. Never include our own voice playback.
final class Playback extends Thread {
    private final FramePort port;
    private final MediaProjection projection;
    private final Runnable failed;
    private final AtomicBoolean stopped = new AtomicBoolean();
    private final Handler main = new Handler(Looper.getMainLooper());
    Playback(FramePort port, MediaProjection projection, Runnable failed) {
        super("Lume-Playback");
        this.port=port;
        this.projection=projection;
        this.failed=failed;
    }
    void close() { stopped.set(true); }
    @Override public void run() {
        AudioRecord recorder = null;
        try {
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO);
            AudioPlaybackCaptureConfiguration policy = new AudioPlaybackCaptureConfiguration.Builder(projection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .excludeUid(Process.myUid()).build();
            int min = AudioRecord.getMinBufferSize(48000, AudioFormat.CHANNEL_IN_STEREO,
                AudioFormat.ENCODING_PCM_16BIT);
            if (min <= 0) throw new IllegalStateException();
            recorder = new AudioRecord.Builder()
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(48000)
                    .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                .setBufferSizeInBytes(Math.max(min,15360))
                .setAudioPlaybackCaptureConfig(policy).build();
            if (stopped.get()) return;
            recorder.startRecording();
            if (recorder.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING) throw new IllegalStateException();
            byte[] pcm = new byte[3840]; // 20 ms stereo
            while (!stopped.get()) {
                int n=recorder.read(pcm,0,pcm.length,AudioRecord.READ_BLOCKING);
                if (n<=0) throw new IllegalStateException();
                if (!stopped.get() && port.reserveAudio()) {
                    byte[] packet=ByteBuffer.allocate(20+n).order(ByteOrder.LITTLE_ENDIAN)
                        .putInt(0x314d4350).putInt(port.id).putInt(n).putLong(0).put(pcm,0,n).array();
                    port.postAudio(packet);
                }
            }
        } catch (RuntimeException e) {
            if (!stopped.get()) main.post(failed);
        } finally {
            if (recorder!=null) recorder.release();
        }
    }
}
