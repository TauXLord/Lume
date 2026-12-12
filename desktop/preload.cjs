'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const call=key=>(...args)=>ipcRenderer.invoke('lume:'+key,...args);
contextBridge.exposeInMainWorld('lume',{
 pending:call('pending'),onJoin(fn){ipcRenderer.on('join',(_,url)=>fn(url))},
 directory:call('directory'),remote:call('remote'),vault:call('vault'),
 platform:process.platform,processAudio:process.argv.includes('--lume-process-audio'),load:call('load'),save:call('save'),restart:call('restart'),
 interfaces:call('interfaces'),pin:call('pin'),sessions:call('sessions'),sources:call('sources'),
 arm:call('arm'),audio:call('audio'),stop:call('stop'),indicator:call('indicator'),
 pcm(fn){
  ipcRenderer.removeAllListeners('pcm');
  if(fn)ipcRenderer.on('pcm',(_event,id,data)=>fn(id,data));
 }
});
