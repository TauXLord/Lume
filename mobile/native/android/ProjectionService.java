package app.lume.mobile;

import android.app.*;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.*;
import android.view.WindowManager;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

// A new consent result is required for every session. The grant is never persisted.
public final class ProjectionService extends Service {
    private static final String CHANNEL = "lume_screen";
    private static final String STOP = "app.lume.mobile.STOP_SCREEN";
    private static final int NOTIFICATION = 2204;
    private static LumeCapture owner;
    private static ProjectionService current;
    private final Handler main = new Handler(Looper.getMainLooper());
    private HandlerThread worker;
    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private FramePort port;
    private SurfaceEncoder encoder;
    private Playback audio;
    private int sourceWidth,sourceHeight,lastW,lastH,lastRate,revision;
    private boolean hot;
    private final Runnable heatCheck = new Runnable() {
        public void run() {
            if (ending || Build.VERSION.SDK_INT<29) return;
            int thermal = getSystemService(PowerManager.class).getCurrentThermalStatus();
            if (!hot && thermal>=PowerManager.THERMAL_STATUS_SEVERE) {
                hot=true;
                if (owner!=null) owner.notice(id,"thermal","Aparelho quente. A captura foi reduzida a até 720p e 15 FPS.");
                resize(sourceWidth,sourceHeight);
            }
            if (!ending && !hot) main.postDelayed(this,10000);
        }
    };
    static void fallback(LumeCapture plugin) {
        if (plugin==owner && current!=null) current.software();
    }
    private void software() {
        if (ending || !port.hardware) return;
        port.hardware=false;
        lastW=0;
        resize(sourceWidth,sourceHeight);
    }
    private int id;
    private boolean ending;
    private final MediaProjection.Callback callback = new MediaProjection.Callback() {
        @Override public void onStop() { finish(null); }
        @Override public void onCapturedContentResize(int w, int h) { resize(w,h); }
    };

    // Lifecycle and ownership changes run on the main thread.
    static void start(LumeCapture plugin, Context ctx, int id, Intent result) {
        if (owner != null) throw new IllegalStateException("capture busy");
        owner = plugin;
        try {
            Intent intent = new Intent(ctx, ProjectionService.class)
                .putExtra("id", id).putExtra("consent", result);
            ContextCompat.startForegroundService(ctx, intent);
        } catch (RuntimeException e) {
            owner = null;
            throw e;
        }
    }

    static void stop(LumeCapture plugin) {
        if (owner != plugin) return;
        if (current != null) current.finish(null);
        else owner = null;
    }

    private void foreground() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(
                CHANNEL, "Compartilhamento de tela", NotificationManager.IMPORTANCE_LOW));
        }
        Intent stop = new Intent(this, ProjectionService.class).setAction(STOP).putExtra("id",id);
        PendingIntent action = PendingIntent.getService(this, id, stop,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentTitle("Lume • Compartilhando a tela")
            .setContentText("Sua tela está visível na sala.")
            .setOngoing(true).setOnlyAlertOnce(true)
            .addAction(android.R.drawable.ic_media_pause, "Parar transmissão", action)
            .build();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else startForeground(NOTIFICATION, n);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || STOP.equals(intent.getAction())) {
            if (projection == null || intent == null || intent.getIntExtra("id",0) == id) finish(null);
            return START_NOT_STICKY;
        }
        if (projection != null) return START_NOT_STICKY;
        id = intent.getIntExtra("id",0);
        current = this;
        try {
            foreground();
            FramePort session = owner == null ? null : owner.screen;
            if (session == null || session.id != id) {
                finish(null);
                return START_NOT_STICKY;
            }
            port = session;
            Intent consent = intent.getParcelableExtra("consent");
            projection = getSystemService(MediaProjectionManager.class)
                .getMediaProjection(Activity.RESULT_OK, consent);
            projection.registerCallback(callback, main);
            worker = new HandlerThread("Lume-Projection");
            worker.start();
            if (port.playback && Build.VERSION.SDK_INT>=29) {
                audio = new Playback(port,projection,()->{
                    if (!ending && owner!=null) owner.notice(id,"audio","O Android interrompeu o áudio dos aplicativos.");
                });
                audio.start();
            }
            heatCheck.run();
            resizeToScreen();
        } catch (RuntimeException e) {
            finish("O Android não iniciou a captura. Confirme a permissão e tente novamente.");
        }
        return START_NOT_STICKY;
    }

    private void resizeToScreen() {
        WindowManager wm = getSystemService(WindowManager.class);
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Rect bounds = wm.getMaximumWindowMetrics().getBounds();
            resize(bounds.width(), bounds.height());
        } else {
            Point size = new Point();
            wm.getDefaultDisplay().getRealSize(size);
            resize(size.x,size.y);
        }
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if (Build.VERSION.SDK_INT < 34 && projection != null) resizeToScreen();
    }

    private void resize(int w, int h) {
        if (ending || w <= 0 || h <= 0 || projection == null) return;
        sourceWidth=w;
        sourceHeight=h;
        float refresh = getSystemService(WindowManager.class).getDefaultDisplay().getRefreshRate();
        int fps = Math.min(port.fps,Math.max(15,Math.round(refresh)));
        int target = hot ? Math.min(720,port.height) : port.height;
        if (hot) fps=Math.min(fps,15);
        double factor = Math.min(1.0, Math.min(target / (double)Math.min(w,h),3840.0 / Math.max(w,h)));
        factor=Math.min(factor,Math.sqrt(8294400.0/w/h));
        int width = Math.max(2, (int)(w * factor) & ~1);
        int height = Math.max(2, (int)(h * factor) & ~1);
        if (lastW==width && lastH==height && lastRate==fps) return;
        lastW=width;lastH=height;lastRate=fps;
        int generation=++revision;
        int dpi = getResources().getDisplayMetrics().densityDpi;
        ImageReader previous = reader;
        SurfaceEncoder previousEncoder=encoder;
        Handler background = new Handler(worker.getLooper());
        reader=null;
        encoder=null;
        try {
            if (Build.VERSION.SDK_INT>=29 && port.hardware && !hot &&
                    ((long)width*height*fps>30000000L || fps>60 || target>1080)) {
                encoder=SurfaceEncoder.create(port,width,height,fps,background,
                    ()->{if (generation==revision) software();});
            }
            android.view.Surface surface;
            if (encoder!=null) surface=encoder.surface();
            else {
                // Bound raw traffic when this codec/size is unavailable.
                double safe=Math.min(1.0,Math.min(1080.0/Math.min(width,height),2304.0/Math.max(width,height)));
                width=Math.max(2,(int)(width*safe)&~1);
                height=Math.max(2,(int)(height*safe)&~1);
                fps=Math.min(fps,(long)width*height>1100000L?30:60);
                if (getSystemService(ActivityManager.class).isLowRamDevice()) {
                    double low=Math.min(1.0,960.0/Math.max(width,height));
                    width=Math.max(2,(int)(width*low)&~1);
                    height=Math.max(2,(int)(height*low)&~1);
                    fps=Math.min(fps,24);
                }
                port.setRate(fps);
                reader=ImageReader.newInstance(width,height,PixelFormat.RGBA_8888,3);
                attach(reader,port,width,height,background);
                surface=reader.getSurface();
            }
            if (display==null) {
                display=projection.createVirtualDisplay("Lume",width,height,dpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,surface,null,main);
                if (display==null) throw new IllegalStateException();
            } else {
                display.resize(width,height,dpi);
                display.setSurface(surface);
            }
            if (owner!=null) owner.notice(id,"format",width+" × "+height+" · até "+fps+" FPS"+
                (encoder==null?"":" · H.264 local"));
        } catch (RuntimeException e) {
            finish("Não foi possível preparar a imagem da tela.");
        } finally {
            if (previous!=null) releaseReader(previous);
            if (previousEncoder!=null) previousEncoder.close();
        }
    }

    private void attach(ImageReader reader,FramePort dest,int width,int height,Handler background) {
            reader.setOnImageAvailableListener(source -> {
                try (Image image = source.acquireLatestImage()) {
                    if (image == null) return;
                    Image.Plane plane = image.getPlanes()[0];
                    dest.offer(width, height, 0, plane.getRowStride(), plane.getBuffer());
                } catch (IllegalStateException ignored) {
                    // An old reader can still have a queued callback after a rotation.
                } catch (RuntimeException e) {
                    main.post(() -> finish("A captura da tela foi interrompida."));
                }
            },background);
    }

    private void releaseReader(ImageReader r) {
        r.setOnImageAvailableListener(null, null);
        Looper loop = worker == null ? null : worker.getLooper();
        if (loop == null || !new Handler(loop).post(r::close)) r.close();
    }

    private void finish(String reason) {
        if (ending) return;
        ending = true;
        main.removeCallbacks(heatCheck);
        if (audio!=null) audio.close();
        if (encoder!=null) encoder.close();
        if (current == this) {
            LumeCapture plugin = owner;
            current = null;
            owner = null;
            if (plugin != null) plugin.ended(id,reason);
        }
        if (display != null) display.release();
        if (reader != null) releaseReader(reader);
        if (projection != null) {
            projection.unregisterCallback(callback);
            projection.stop();
        }
        if (worker != null) worker.quitSafely();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override public void onTaskRemoved(Intent intent) { finish(null); }
    @Override public void onDestroy() { finish(null); super.onDestroy(); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
