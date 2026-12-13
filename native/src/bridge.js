// Injected by the native main window only. Never shipped to a guest.
(() => {
  if (window !== window.top || location.origin !== '__ORIGIN__') return;
  const key = new URLSearchParams(location.hash.slice(1)).get('h');
  if (!/^[a-f0-9]{48}$/.test(key || '')) return;
  async function post(route, data) {
    const response = await fetch('/desktop/' + route, {
      method: 'POST', redirect: 'error', credentials: 'omit',
      headers: { 'Content-Type':'application/json', 'X-Lume':key },
      body: JSON.stringify(data),
    });
    if (!response.ok) throw Error('Não foi possível acessar o perfil local.');
    return response.json();
  }
  let media;
  try {
    const bytes = Uint8Array.from(atob('__MEDIA_WASM__'), c => c.charCodeAt(0));
    const module = new WebAssembly.Module(bytes);
    const make = () => new WebAssembly.Instance(module).exports;
    media = { make, adapt: make().adapt };
  } catch {
    console.warn('WebAssembly indisponível. Usando o processamento de áudio compatível.');
  }
  const windows = '__PLATFORM__' === 'windows';
  const version = '__VERSION__';
  let writes = Promise.resolve();
  let probe;
  async function testRTC() {
    let pc, timer;
    try {
      pc = new RTCPeerConnection({iceServers:[]});
      pc.addTransceiver('audio');
      pc.addTransceiver('video');
      const offer = await Promise.race([pc.createOffer(), new Promise((_,reject)=>{
        timer=setTimeout(reject,7000);
      })]);
      return /^m=audio [1-9]/m.test(offer.sdp) && /^m=video [1-9]/m.test(offer.sdp);
    } catch { return false; }
    finally { clearTimeout(timer); pc?.close(); }
  }
  const bridge = {
    rtcReady: () => (probe ??= testRTC()),
    platform: '__PLATFORM__', nativeShell: true, version, media,
    load: () => writes.catch(() => {}).then(() => post('preferences', null)),
    save: data => {
      const next = structuredClone(data);
      writes = writes.catch(() => {}).then(() => post('preferences', next));
      return writes;
    },
    restart: () => location.replace('/restart'),
    indicator: async (screen, mic, video) => {
      document.title = ['Lume Native', screen && 'Tela', mic && 'Microfone', video && 'Câmera'].filter(Boolean).join(' • ');
    },
    metrics: async () => ({ os:'__PLATFORM__', arch:'__ARCH__', version,
      runtime:'Tauri 2', audioEngine:media ? 'Rust/WASM' : 'JS' }),
  };
  if (windows) bridge.vault = token => post('session',
    token === undefined ? {op:'read'} : token === null ? {op:'remove'} : {op:'write',token});
  Object.defineProperty(window, 'lume', { value: Object.freeze(bridge) });
})();
