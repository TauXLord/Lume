package app.lume.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.provider.Settings;
import android.util.Size;
import androidx.activity.result.ActivityResult;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name="LumeCapture",permissions={
    @Permission(alias="playback",strings={Manifest.permission.RECORD_AUDIO}),
    @Permission(alias="camera",strings={Manifest.permission.CAMERA})
})
public class LumeCapture extends Plugin {
    FramePort screen;
    private FramePort camera;
    private boolean choosing;
    private boolean destroyed;
    private ProcessCameraProvider provider;
    private ImageAnalysis analysis;
    private final ExecutorService cameraWorker = Executors.newSingleThreadExecutor();

    @PluginMethod public void playbackPermission(PluginCall call) {
        if (android.os.Build.VERSION.SDK_INT<29) call.reject("O áudio interno exige Android 10 ou posterior.");
        else if (getPermissionState("playback")==PermissionState.GRANTED) call.resolve();
        else requestPermissionForAlias("playback",call,"playbackResult");
    }
    @PermissionCallback private void playbackResult(PluginCall call) {
        if (getPermissionState("playback")==PermissionState.GRANTED) call.resolve();
        else call.reject("Permita gravar áudio ou desative o som dos aplicativos.");
    }
    @PluginMethod public void fallback(PluginCall call) {
        getActivity().runOnUiThread(()->{
            if (screen!=null && screen.id==call.getInt("id",0)) ProjectionService.fallback(this);
            call.resolve();
        });
    }
    void notice(int id,String event,String text) {
        if (destroyed || screen==null || screen.id!=id) return;
        JSObject data=new JSObject();
        data.put("id",id);
        data.put("event",event);
        data.put("text",text);
        notifyListeners("notice",data);
    }

    @PluginMethod public void cameraPermission(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) call.resolve();
        else requestPermissionForAlias("camera",call,"cameraResult");
    }
    @PermissionCallback private void cameraResult(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) call.resolve();
        else call.reject("Permita o uso da câmera nas configurações do Lume.","CAMERA_DENIED");
    }

    @PluginMethod public void settings(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package",getContext().getPackageName(),null)));
            call.resolve();
        } catch (RuntimeException e) { call.reject("Abra Configurações → Apps → Lume → Permissões."); }
    }

    @PluginMethod public void start(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            int id = call.getInt("id",0);
            if (destroyed || id <= 0 || !FramePort.supported()) {
                call.reject("Atualize o Android System WebView para transmitir.");
                return;
            }
            FramePort port = new FramePort(bridge.getWebView(),id,call.getInt("height",540),
                call.getInt("fps",15),()-> endWithError(id,"O Android interrompeu o vídeo."));
            if ("camera".equals(call.getString("kind"))) {
                if (camera != null || getPermissionState("camera") != PermissionState.GRANTED) {
                    call.reject("Confira a permissão de câmera e feche outras prévias.");
                    return;
                }
                camera = port;
                startCamera(port,call.getBoolean("rear",false));
                call.resolve();
                return;
            }
            if (choosing || screen != null) {
                call.reject("Já existe uma captura em andamento.");
                return;
            }
            try {
                choosing = true;
                port.hardware=call.getBoolean("hardware",false);
                port.playback=call.getBoolean("audio",false) && android.os.Build.VERSION.SDK_INT>=29
                    && getPermissionState("playback")==PermissionState.GRANTED;
                screen = port;
                MediaProjectionManager manager = getContext().getSystemService(MediaProjectionManager.class);
                startActivityForResult(call,manager.createScreenCaptureIntent(),"screenResult");
            } catch (RuntimeException e) {
                choosing = false;
                ended(id,null);
                call.reject("Este aparelho não disponibilizou a captura de tela.");
            }
        });
    }

    @ActivityCallback private void screenResult(PluginCall call, ActivityResult result) {
        choosing = false;
        if (call == null) return;
        int id = call.getInt("id",0);
        if (destroyed || screen == null || screen.id != id || result.getResultCode()!= Activity.RESULT_OK
                || result.getData()==null) {
            call.reject("Compartilhamento cancelado.","CANCELLED");
            ended(id,null);
            return;
        }
        try {
            ProjectionService.start(this,getContext(),id,result.getData());
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("O Android impediu a captura da tela.");
            ended(id,null);
        }
    }

    // Explicit compatibility mode or fallback after Android granted camera access.
    private void startCamera(FramePort port, boolean rear) {
        var request = ProcessCameraProvider.getInstance(getContext());
        request.addListener(() -> {
            if (camera != port || destroyed) return;
            try {
                provider = request.get();
                int height = Math.min(port.height,480);
                // Use sensor dimensions. A portrait Activity can otherwise select
                // a 1024x768 stream for a requested 640x480 camera preview.
                ResolutionStrategy sizes = new ResolutionStrategy(new Size(height*4/3,height),
                    ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER);
                analysis = new ImageAnalysis.Builder()
                    .setResolutionSelector(new ResolutionSelector.Builder().setResolutionStrategy(sizes).build())
                    .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build();
                analysis.setAnalyzer(cameraWorker, frame -> {
                    try {
                        var plane = frame.getPlanes()[0];
                        port.offer(frame.getWidth(),frame.getHeight(),frame.getImageInfo().getRotationDegrees(),
                            plane.getRowStride(),plane.getBuffer());
                    } finally { frame.close(); }
                });
                provider.bindToLifecycle(getActivity(),rear?CameraSelector.DEFAULT_BACK_CAMERA:
                    CameraSelector.DEFAULT_FRONT_CAMERA,analysis);
            } catch (Exception e) {
                endWithError(port.id,"Não foi possível abrir a câmera. Feche outros apps que estejam usando a câmera.");
            }
        },ContextCompat.getMainExecutor(getContext()));
    }

    @PluginMethod public void ack(PluginCall call) {
        int id=call.getInt("id",0);
        getActivity().runOnUiThread(() -> {
            if (screen != null && screen.id==id) {
                if (call.getBoolean("audio",false)) screen.ackAudio();
                else if (call.getBoolean("avc",false)) screen.ackCompressed();
                else screen.ack();
            }
            if (camera != null && camera.id==id) camera.ack();
            call.resolve();
        });
    }

    @PluginMethod public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            endWithError(call.getInt("id",0), null);
            call.resolve();
        });
    }

    private void endWithError(int id, String message) {
        boolean projecting = screen != null && screen.id==id;
        ended(id,message);
        if (projecting) ProjectionService.stop(this);
    }

    void ended(int id, String message) {
        if (screen != null && screen.id==id) {
            screen.close();
            screen = null;
        } else if (camera != null && camera.id==id) {
            camera.close();
            camera = null;
            if (analysis != null) {
                analysis.clearAnalyzer();
                if (provider != null) provider.unbind(analysis);
                analysis = null;
            }
        } else return;
        if (destroyed) return;
        JSObject data=new JSObject();
        data.put("id",id);
        if (message != null) data.put("error",message);
        notifyListeners("ended",data);
    }

    @Override protected void handleOnDestroy() {
        destroyed=true;
        if (screen != null) endWithError(screen.id,null);
        if (camera != null) endWithError(camera.id,null);
        cameraWorker.shutdownNow();
    }
}
