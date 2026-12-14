import { copyFile, mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

const origin = process.env.LUME_DIRECTORY || '';
if (
  origin &&
  (!origin.startsWith('https://') || new URL(origin).origin !== origin)
)
  throw Error('Use somente uma origem HTTPS em LUME_DIRECTORY');
await mkdir('www', { recursive: true });
for (const asset of [
  'lago.png',
  'lume.woff2',
  'lume.svg',
  'lume.png',
  'lume.css',
  'pcm.js',
])
  await copyFile('../web/' + asset, 'www/' + asset);
const html = await readFile('../web/index.html', 'utf8');
await writeFile(
  'www/index.html',
  html.replace('src="/app.js"', 'src="/entry.js"'),
);
await build({
  stdin: {
    contents: await readFile('entry.js', 'utf8'),
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'www/entry.js',
  alias: { 'lume-client': '../web/app.js' },
  define: { ACCOUNT_ORIGIN: JSON.stringify(origin) },
});
const cap = (...args) =>
  execFileSync(
    process.execPath,
    ['node_modules/@capacitor/cli/bin/capacitor', ...args],
    { stdio: 'inherit' },
  );
for (const platform of ['android', 'ios']) {
  try {
    await access(platform);
  } catch {
    cap('add', platform);
  }
}
async function insert(path, marker, tag, text) {
  const content = await readFile(path, 'utf8');
  if (content.includes(tag)) return;
  if (!content.includes(marker)) throw Error('Revise o template ' + path);
  await writeFile(path, content.replace(marker, text + '\n' + marker));
}
const xml = 'android/app/src/main/AndroidManifest.xml';
await insert(
  xml,
  '</manifest>',
  'android.permission.RECORD_AUDIO',
  `
    <uses-permission android:name="android.permission.RECORD_AUDIO"/>
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS"/>
    <uses-permission android:name="android.permission.CAMERA"/>
    <uses-feature android:name="android.hardware.camera" android:required="false"/>
    <uses-feature android:name="android.hardware.microphone" android:required="false"/>`,
);
await insert(
  xml,
  '</activity>',
  'android:scheme="lume"',
  `
            <intent-filter>
                <action android:name="android.intent.action.VIEW"/>
                <category android:name="android.intent.category.DEFAULT"/>
                <category android:name="android.intent.category.BROWSABLE"/>
                <data android:scheme="lume" android:host="join"/>
            </intent-filter>`,
);
await insert(
  'ios/App/App/Info.plist',
  '</dict>\n</plist>',
  'CFBundleURLSchemes',
  `
    <key>NSCameraUsageDescription</key><string>Use a câmera para prévia e videochamadas.</string>
    <key>NSMicrophoneUsageDescription</key><string>Converse com as pessoas da sala.</string>
    <key>CFBundleURLTypes</key><array><dict>
        <key>CFBundleURLSchemes</key><array><string>lume</string></array>
    </dict></array>`,
);
async function edit(file, pattern, replacement) {
  const content = await readFile(file, 'utf8');
  await writeFile(file, content.replace(pattern, replacement));
}
await edit(xml, 'android:allowBackup="true"', 'android:allowBackup="false"');
await edit(
  'android/app/build.gradle',
  /versionCode (?:1|200010|200011|200012)\s+versionName "[^"]+"/,
  'versionCode 200012\n        versionName "2.0.0-beta.11"',
);
await edit(
  'ios/App/App.xcodeproj/project.pbxproj',
  /MARKETING_VERSION = 1.0;/g,
  'MARKETING_VERSION = 2.0.0;',
);
await edit(
  'ios/App/App.xcodeproj/project.pbxproj',
  /CURRENT_PROJECT_VERSION = (?:1|10);/g,
  'CURRENT_PROJECT_VERSION = 11;',
);
await edit(xml,'<manifest xmlns:android=', '<manifest xmlns:tools="http://schemas.android.com/tools" xmlns:android=');
await insert(xml,'</manifest>','android.permission.SCHEDULE_EXACT_ALARM','    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" tools:node="remove"/>');
const java = 'android/app/src/main/java/app/lume/mobile/';
for (const file of ['FramePort.java','SurfaceEncoder.java','Playback.java','LumeCapture.java','ProjectionService.java'])
  await copyFile('native/android/'+file, java+file);
const activity = java+'MainActivity.java';
await edit(activity,/extends BridgeActivity\s*\{\s*\}/, `extends BridgeActivity {
    @Override protected void onCreate(android.os.Bundle state) {
        registerPlugin(LumeCapture.class);
        super.onCreate(state);
    }
}`);
if (!(await readFile(activity,'utf8')).includes('registerPlugin(LumeCapture.class)'))
  throw Error('Registre LumeCapture na MainActivity personalizada.');
await insert(xml,'</manifest>','android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',`
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE"/>
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION"/>`);
await insert(xml,'</application>','.ProjectionService',`
        <service android:name=".ProjectionService" android:exported="false"
            android:stopWithTask="true" android:foregroundServiceType="mediaProjection"/>`);
const gradle = 'android/app/build.gradle';
await insert(gradle,'    implementation fileTree','androidx.camera:camera-camera2',`
    implementation "androidx.webkit:webkit:$androidxWebkitVersion"
    implementation "androidx.camera:camera-camera2:1.4.2"
    implementation "androidx.camera:camera-lifecycle:1.4.2"`);
// Test APKs have ephemeral signing keys. Keep the installed Beta 10 and its data intact.
await edit(gradle,'applicationIdSuffix ".video"','applicationIdSuffix ".beta11"');
await insert(gradle,'        release {','applicationIdSuffix ".beta11"',`
        debug {
            applicationIdSuffix ".beta11"
        }`);
await mkdir('android/app/src/debug/res/values',{recursive:true});
await writeFile('android/app/src/debug/res/values/strings.xml',`<resources>
    <string name="app_name">Lume Beta 11</string>
    <string name="title_activity_main">Lume Beta 11</string>
</resources>`);
cap('sync');
execFileSync(process.env.PYTHON || (process.platform==='win32'?'python':'python3'),
  ['../scripts/mobile-icons.py'], {stdio:'inherit'});
