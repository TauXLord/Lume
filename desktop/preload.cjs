'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const receivers=new Map();
ipcRenderer.on('pcm',(_event,group,id,data)=>receivers.get(group)?.(id,data));
const call=key=>(...args)=>ipcRenderer.invoke('lume:'+key,...args);
contextBridge.exposeInMainWorld('lume',{
 pending:call('pending'),onJoin(fn){ipcRenderer.on('join',(_,url)=>fn(url))},
 directory:call('directory'),remote:call('remote'),vault:call('vault'),
 check:call('check'),download:call('download'),install:call('install'),call:call('call'),
 onUpdate(fn){ipcRenderer.on('updates',(_,data)=>fn(data))},
 metrics:call('metrics'),platform:process.platform,processAudio:process.argv.includes('--lume-process-audio'),load:call('load'),save:call('save'),restart:call('restart'),
 interfaces:call('interfaces'),pin:call('pin'),sessions:call('sessions'),sources:call('sources'),
 arm:call('arm'),audio:call('audio'),stop:call('stop'),indicator:call('indicator'),
 stopMix:call('stopMix'),
 pcm(group,fn){if(fn)receivers.set(group,fn);else receivers.delete(group)}
});
