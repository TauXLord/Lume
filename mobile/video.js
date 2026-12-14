// Android delivers RGBA, H.264 and PCM directly to this WebView. Only the existing
// WebRTC senders can publish the resulting tracks to the room.
export function androidVideo(plugin) {
  const sessions = new Map();
  let serial = 0;
  window.addEventListener('message', event => {
    if (event.source || !(event.data instanceof ArrayBuffer) || event.data.byteLength < 20) return;
    const header = new DataView(event.data);
    const id = header.getUint32(4,true), target=sessions.get(id);
    if (!target) return;
    switch (header.getUint32(0,true)) {
      case 0x454d554c: target.frame(header); break;
      case 0x31435641: target.avc(header); break;
      case 0x314d4350: target.pcm(header); break;
    }
  });
  const notices=plugin.addListener('notice',({id,event,text})=>sessions.get(id)?.notice(event,text));
  const listener = plugin.addListener('ended', ({id, error}) => sessions.get(id)?.end(error));
  window.addEventListener('pagehide', () => {
    for (const s of sessions.values()) s.end();
  });
  async function open(kind, {height, fps, rear, signal, warn, audio=false, format}) {
    await Promise.all([listener,notices]);
    signal?.throwIfAborted();
    let context, sink, player;
    const stopAudio = () => {
      sink?.stream.getTracks().forEach(t=>t.stop());
      player?.disconnect();
      context?.close().catch(()=>{});
      context=null;
    };
    if (audio) {
      try {
        await plugin.playbackPermission();
        signal?.throwIfAborted();
        context=new AudioContext({sampleRate:48000,latencyHint:'interactive'});
        await context.audioWorklet.addModule('/pcm.js');
        await context.resume();
        player=new AudioWorkletNode(context,'lume-pcm',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});
        sink=context.createMediaStreamDestination();
        player.connect(sink);
        signal?.throwIfAborted();
      } catch(e) { stopAudio(); throw e; }
    }
    signal?.throwIfAborted();
    const id = ++serial;
    return new Promise((resolve, reject) => {
      let track, stream, writer, canvas, source, timeout, finished = false, ready = false;
      let decoder, shape, fallback=false, decodingTimeout, audioFailed=false;
      const hardware=kind==='screen' && !!(window.MediaStreamTrackGenerator && window.VideoDecoder && window.EncodedVideoChunk);
      const release = () => {
        if (finished) return;
        finished = true;
        sessions.delete(id);
        stopAudio();
        clearTimeout(decodingTimeout);
        if (decoder && decoder.state!=='closed') decoder.close();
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
          track = canvas.captureStream(kind==="camera"?15:Math.min(fps,60)).getVideoTracks()[0];
          if (!track) throw Error('Vídeo indisponível.');
        }
        track.requestFrame?.();
      }
      function notice(event,text) {
        if (event==='format') { format?.(text);return; }
        if (event==='audio') {
          audioFailed=true;
          const t=sink?.stream.getAudioTracks()[0];
          stopAudio();
          if (ready && t) t.dispatchEvent(new Event('ended'));
        }
        warn?.(text);
      }
      function pcm(header) {
        try {
          if (!context || audioFailed || header.getUint32(8,true)!==header.byteLength-20) return;
          const samples=new Int16Array(header.buffer,20);
          const out=new Float32Array(samples.length);
          for(let i=0;i<out.length;i++)out[i]=samples[i]/32768;
          player.port.postMessage(out,[out.buffer]);
        } finally { plugin.ack({id,audio:true}).catch(()=>{}); }
      }
      function publish() {
        if (ready || finished) return;
        stream=new MediaStream([track,...(sink&&!audioFailed?sink.stream.getAudioTracks():[])]);
        stream.lumeRelease=release;
        ready=true;
        clearTimeout(timeout);
        resolve(stream);
      }
      function software(){
        if(finished||fallback)return;
        fallback=true;
        clearTimeout(decodingTimeout);
        if(decoder && decoder.state!=='closed')decoder.close();
        plugin.fallback({id}).catch(()=>end('Falha ao mudar o modo de captura.'));
      }
      function avc(header){
        try {
          if(finished||fallback)return;
          const key=header.getUint32(16,true)===1;
          const width=header.getUint32(8,true),h=header.getUint32(12,true);
          if(!hardware||!width||!h||width*h>8294400) return software();
          if(!track){
            track=new MediaStreamTrackGenerator({kind:'video'});
            writer=track.writable.getWriter();
          }
          const bytes=new Uint8Array(header.buffer,20);
          if(!decoder||shape!==width+'x'+h){
            if(!key)return;
            if(decoder && decoder.state!=='closed')decoder.close();
            shape=width+'x'+h;
            let codec='avc1.42E01F';
            for(let i=0;i<Math.min(bytes.length-6,128);i++){
              if(!bytes[i]&&!bytes[i+1]&&bytes[i+2]===1&&(bytes[i+3]&31)===7){
                codec='avc1.'+Array.from(bytes.subarray(i+4,i+7),n=>n.toString(16).padStart(2,'0')).join('');
                break;
              }
            }
            decoder=new VideoDecoder({error:software,output:async video=>{
              try {
                if(finished||fallback||writer.desiredSize<=0)return;
                await writer.write(video);
                clearTimeout(decodingTimeout);
                publish();
              } catch {software()} finally {video.close()}
            }});
            decoder.configure({codec,codedWidth:width,codedHeight:h,hardwareAcceleration:'prefer-hardware',optimizeForLatency:true});
            clearTimeout(decodingTimeout);
            decodingTimeout=setTimeout(software,3200);
          }
          if(decoder.decodeQueueSize>6)return software();
          decoder.decode(new EncodedVideoChunk({type:key?'key':'delta',timestamp:Math.round(performance.now()*1000),data:bytes}));
        } catch {software()} finally {plugin.ack({id,avc:true}).catch(()=>{})}
      }
      async function frame(header) {
        if (finished) return;
        const width = header.getUint32(8,true), h = header.getUint32(12,true);
        const rotation = header.getUint32(16,true);
        try {
          if (!width || !h || width*h > 2304*1080 || width*h*4 !== header.byteLength-20) throw Error();
          if (decoder && decoder.state!=='closed') {decoder.close();decoder=null;clearTimeout(decodingTimeout)}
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
          publish();
          await plugin.ack({id});
        } catch { end('Não foi possível receber o vídeo do Android. Atualize o Android System WebView.'); }
      }
      sessions.set(id,{frame,avc,pcm,notice,end});
      signal?.addEventListener('abort',abort,{once:true});
      plugin.start({id,kind,rear:!!rear,height,fps,hardware,audio}).then(()=>{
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
