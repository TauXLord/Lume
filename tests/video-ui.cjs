// Standalone Electron QA. Generated canvas tracks, no camera or screen access.
const { app, BrowserWindow } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const assert = require('node:assert/strict');
let proc;
const open = async (url, mobile = false) => {
  const win = new BrowserWindow({
    width: mobile ? 390 : 1220,
    height: mobile ? 844 : 810,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  const wc = win.webContents;
  wc.session.setPermissionRequestHandler((_webContents, _permission, done) =>
    done(false),
  );
  win.setSize(mobile ? 390 : 1220, mobile ? 844 : 810);
  wc.on('console-message', (e) => {
    if (e.level === 'error') console.log('error', e.message.slice(0, 130));
  });
  await win.loadURL(url);
  const read = (fn) => wc.executeJavaScript('(' + String(fn) + ')()', true);
  const wait = async (fn) => {
    for (let i = 0; i < 120; i++) {
      if (await read(fn)) return;
      await delay(100);
    }
    console.log(
      await read(() => [
        document.visibilityState,
        document.querySelector('.signal')?.textContent,
        document.querySelector('.member video')?.videoWidth,
        document.querySelector('#grid video')?.videoWidth,
        document.querySelector('#toast')?.textContent,
      ]),
    );
    throw Error('Timeout ' + fn);
  };
  await wait(() => !document.querySelector('#start').hidden);

  return { read, wait };
};
async function test() {
  proc = spawn(path.resolve(process.argv[2]), ['--no-open']);
  let output = '';
  proc.stdout.on('data', (b) => (output += b));
  while (!output.includes('#h=')) await delay(30);
  const host = await open(output.match(/http:\/\/127[^\s]+/)[0]);
  await host.read(() => {
    document.querySelector('#name').value = 'Azul';
    document.querySelector('#route').value = 'local';
    document.querySelector('#online').click();
  });
  await host.wait(() => document.querySelector('#link').value.includes('#i='));
  const url = await host.read(() => document.querySelector('#link').value);
  const guest = await open(url, true);
  await delay(550);
  await guest.read(() => {
    document.querySelector('#name').value = 'Amiga';
    document.querySelector('#online').click();
  });
  await host.wait(() => !!document.querySelector('#queue button.primary'));
  await host.read(() =>
    document.querySelector('#queue button.primary').click(),
  );
  await guest.wait(() => document.querySelectorAll('.member').length === 2);
  await host.read(() => {
    window.testSources = [];
    function source(width, height, color) {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const ctx = c.getContext('2d');
      setInterval(() => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = 'white';
        ctx.fillRect(Math.floor(performance.now() / 10) % width, 50, 20, 20);
      }, 70);
      const stream = c.captureStream(15);
      window.testSources.push(stream);
      return stream;
    }
    navigator.mediaDevices.enumerateDevices = async () => [];
    navigator.mediaDevices.getUserMedia = async () => source(320, 240, 'green');
    let n = 0;
    navigator.mediaDevices.getDisplayMedia = async () =>
      ++n === 1
        ? source(1280, 720, 'blue')
        : n === 2
          ? source(960, 540, 'orange')
          : Promise.reject(new DOMException('Cancelled', 'NotAllowedError'));
    document.querySelector('#camera').click();
  });
  await host.wait(
    () => document.querySelector('#videoInput').options.length > 1,
  );
  await host.read(() => document.querySelector('#testVideo').click());
  await host.wait(() => !document.querySelector('#publishVideo').disabled);
  await host.read(() => document.querySelector('#publishVideo').click());
  await guest.wait(
    () => document.querySelector('.member video')?.videoWidth === 320,
  );
  const start = async (swap) => {
    if (swap) await host.read(() => document.querySelector('#swap').click());
    else await host.read(() => document.querySelector('#share').click());
    await host.wait(
      () =>
        document.querySelector('#dialog').open &&
        !document.querySelector('#go').disabled,
    );
    await host.read(() => document.querySelector('#go').click());
  };
  await start(false);
  await guest.wait(() => !!document.querySelector('.watch'));
  await guest.read(() => document.querySelector('.watch').click());
  await guest.wait(
    () => document.querySelector('#grid video')?.videoWidth >= 640,
  );
  await guest.read(
    () =>
      (window.firstTrack = document
        .querySelector('#grid video')
        .srcObject.getVideoTracks()[0].id),
  );
  await start(true);
  await host.wait(
    () => window.testSources[1].getVideoTracks()[0].readyState === 'ended',
  );
  await guest.wait(
    () => document.querySelector('#grid video')?.videoWidth === 960,
  );
  await start(true);
  await delay(1500);
  assert.equal(
    await host.read(() => window.testSources[2].getVideoTracks()[0].readyState),
    'live',
  );
  assert.equal(
    await guest.read(
      () =>
        document.querySelector('#grid video').srcObject.getVideoTracks()[0]
          .id === window.firstTrack &&
        document.querySelector('.member video')?.videoWidth === 320,
    ),
    true,
  );

  console.log(
    'PASS real WebRTC rendering in Electron, 390px guest, simultaneous synthetic camera and screen, source change, cancellation, receiver track retained',
  );
  await host.read(() => document.querySelectorAll('.member .who')[1].click());
  await host.wait(() => !document.querySelector('#details').hidden);
  await host.read(() =>
    Array.from(document.querySelectorAll('#details button'))
      .find((b) => b.textContent.includes('Restringir microfone'))
      .click(),
  );
  await guest.wait(() => document.querySelector('#mic').disabled);
  console.log('PASS room moderation applied to guest controls');
}
setTimeout(() => {
  proc?.kill();
  app.exit(1);
}, 65000);
app
  .whenReady()
  .then(test)
  .then(() => {
    proc?.kill();
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    proc?.kill();
    app.exit(1);
  });
