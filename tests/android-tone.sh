#!/usr/bin/env bash
# A different, disposable UID is essential: Lume excludes its own playback.
set -eu
test "${GITHUB_ACTIONS:-}" = true
work=$(mktemp -d)
cd "$work"
trap 'rm -rf "$work"' EXIT
tools="$(find "$ANDROID_HOME/build-tools" -maxdepth 1 -mindepth 1 -type d | sort -V |tail -1)"
jar="$(find "$ANDROID_HOME/platforms" -name android.jar |sort -V |tail -1)"
mkdir -p classes dex
cat >AndroidManifest.xml <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="test.lume.tone">
 <uses-sdk android:minSdkVersion="29" android:targetSdkVersion="35"/>
 <application android:label="Teste de mídia" android:allowAudioPlaybackCapture="true">
  <activity android:name=".Tone" android:exported="true"/>
 </application>
</manifest>
XML
cat >Tone.java <<'JAVA'
package test.lume.tone;
import android.app.Activity;
import android.media.*;
public final class Tone extends Activity {
    AudioTrack track;
    @Override public void onResume(){
        super.onResume();
        short[] samples=new short[48000];
        for(int i=0;i<samples.length;i++)samples[i]=(short)(Math.sin(2*Math.PI*440*i/48000)*8000);
        track=new AudioTrack.Builder().setAudioAttributes(new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .setAllowedCapturePolicy(AudioAttributes.ALLOW_CAPTURE_BY_ALL).build())
            .setAudioFormat(new AudioFormat.Builder().setSampleRate(48000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
            .setBufferSizeInBytes(96000).setTransferMode(AudioTrack.MODE_STATIC).build();
        track.write(samples,0,samples.length);
        track.setLoopPoints(0,48000,-1);
        track.play();
    }
    @Override public void onPause(){
        track.stop();
        track.release();
        super.onPause();
    }
}
JAVA
javac -source 8 -target 8 -classpath "$jar" -d classes Tone.java
"$tools/d8" --min-api 29 --lib "$jar" --output dex classes/test/lume/tone/Tone.class
"$tools/aapt" package -f -M AndroidManifest.xml -I "$jar" -F unsigned.apk
(cd dex && zip -q ../unsigned.apk classes.dex)
"$tools/zipalign" -f 4 unsigned.apk aligned.apk
keytool -genkeypair -keystore temp.jks -alias tone -keyalg RSA -keysize 2048 -validity 1 -storepass android -keypass android -dname CN=Emulator
"$tools/apksigner" sign --ks temp.jks --ks-pass pass:android --out helper.apk aligned.apk
adb -e install helper.apk
