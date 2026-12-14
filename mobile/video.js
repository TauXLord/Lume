// Android delivers raw RGBA directly to this WebView. Only the existing
// WebRTC senders can publish the resulting tracks to the room.
export function androidVideo(plugin) {
  const sessions = new Map();
  let serial = 0;
  window.addEventListener('message', event => {
    if (event.source || !(event.data instanceof ArrayBuffer) || event.data.byteLength < 20) return;
    const header = new DataView(event.data);
    if (header.getUint32(0, true) !== 0x454d554c) return;
    sessions.get(header.getUint32(4, true))?.frame(header);
  });
  const listener = plugin.addListener('ended', ({id, error}) => sessions.get(id)?.end(error));
  window.addEventListener('pagehide', () => {
    for (const s of sessions.values()) s.end();
  });
  async function open(kind, {height, fps, rear, signal, warn}) {
    await listener;
    signal?.throwIfAborted();
    const id = ++serial;
    return new Promise((resolve, reject) => {
      let track, stream, writer, canvas, source, timeout, finished = false, ready = false;
      const release = () => {
        if (finished) return;
        finished = true;
        sessions.delete(id);
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
        writer?.abort().catch(() => {});
        track?.stop();
        plugin.stop({id}).catch(() => {});
      };
      function end(message) {
        if (finished) return;
        release();
        if (!ready) reject(Error(message || 'Captura cancelada.'));
        else {
          if (message) warn?.(message);
          track.dispatchEvent(new Event('ended'));
        }
      }
      const abort = () => end('Captura cancelada.');
      function renderCanvas(bytes, width, h, rotation) {
        source ??= document.createElement('canvas');
        canvas ??= document.createElement('canvas');
        const portrait = rotation === 90 || rotation === 270;
        // Some cameras only expose larger sizes. Bound the published canvas
        // even when CameraX has to choose the next available sensor mode.
        const scale = kind === 'camera' ? Math.min(1,480/Math.min(width,h),854/Math.max(width,h)) : 1;
        const scaledW = Math.max(2,Math.floor(width*scale/2)*2);
        const scaledH = Math.max(2,Math.floor(h*scale/2)*2);
        const w = portrait ? scaledH : scaledW, outH = portrait ? scaledW : scaledH;
        if (canvas.width !== w || canvas.height !== outH) {
          canvas.width = w;
          canvas.height = outH;
        }
        const output = canvas.getContext('2d', {alpha:false});
        const image = new ImageData(bytes, width, h);
        if (!rotation && width === w && h === outH) output.putImageData(image,0,0);
        else {
          if (source.width !== width || source.height !== h) {
            source.width = width;
            source.height = h;
          }
          source.getContext('2d').putImageData(image,0,0);
          output.save();
          output.translate(w/2,outH/2);
          output.rotate(rotation*Math.PI/180);
          output.drawImage(source,-scaledW/2,-scaledH/2,scaledW,scaledH);
          output.restore();
        }
        if (!track) {
          track = canvas.captureStream(15).getVideoTracks()[0];
          if (!track) throw Error('Vídeo indisponível.');
        }
        track.requestFrame?.();
      }
      async function frame(header) {
        if (finished) return;
        const width = header.getUint32(8,true), h = header.getUint32(12,true);
        const rotation = header.getUint32(16,true);
        try {
          if (!width || !h || width*h > 1920*1080 || width*h*4 !== header.byteLength-20) throw Error();
          const bytes = new Uint8ClampedArray(header.buffer,20);
          if (!track && kind === 'screen' && window.MediaStreamTrackGenerator && window.VideoFrame) {
            try {
              track = new MediaStreamTrackGenerator({kind:'video'});
              writer = track.writable.getWriter();
            } catch { track?.stop(); track = null; }
          }
          if (writer) {
            let video;
            try {
              video = new VideoFrame(bytes,{format:'RGBA',codedWidth:width,codedHeight:h,
                timestamp:Math.round(performance.now()*1000)});
              await writer.write(video);
            } catch (error) {
              if (ready) throw error;
              writer.abort().catch(()=>{});
              writer = null;
              track.stop();
              track = null;
            } finally { video?.close(); }
          }
          if (finished) return;
          if (!writer) renderCanvas(bytes,width,h,rotation);
          if (!ready) {
            stream = new MediaStream([track]);
            stream.lumeRelease = release;
            ready = true;
            clearTimeout(timeout);
            resolve(stream);
          }
          await plugin.ack({id});
        } catch { end('Não foi possível receber o vídeo do Android. Atualize o Android System WebView.'); }
      }
      sessions.set(id,{frame,end});
      signal?.addEventListener('abort',abort,{once:true});
      plugin.start({id,kind,rear:!!rear,height,fps}).then(()=>{
        if (!finished && !ready) timeout = setTimeout(()=>end('O Android não enviou imagem. Confira as permissões.'),12000);
      }).catch(e=>end(e.message));
    });
  }
  return {
    requestCamera:()=>plugin.cameraPermission(),
    cameraSettings:()=>plugin.settings(),
    camera:options=>open('camera',options),
    screen:options=>open('screen',options)
  };
}
