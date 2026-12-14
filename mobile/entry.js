import { LocalNotifications } from '@capacitor/local-notifications';
import { App } from '@capacitor/app';
import { androidVideo } from "./video.js";
import { Capacitor, registerPlugin, CapacitorHttp } from '@capacitor/core';

const directory = ACCOUNT_ORIGIN;
const listeners = [];
let pending;
function receive({ url }) {
  if (!url || url.length > 700 || !url.startsWith('lume://join/')) return;
  pending = url;
  for (const fn of listeners) fn(url);
}
window.mobileLume = {
  ...(Capacitor.getPlatform()==='android'?androidVideo(registerPlugin('LumeCapture')):{}),
  directory,
  async enable() {
    return (
      (await LocalNotifications.requestPermissions()).display === 'granted'
    );
  },
  async notify() {
    await LocalNotifications.schedule({
      notifications: [
        { id: 1, title: 'Lume', body: 'Há uma nova mensagem na sala.' },
      ],
    });
  },
  onJoin(fn) {
    listeners.push(fn);
    if (pending) fn(pending);
  },
  async remote(data) {
    if (!directory) throw Error('Servidor não configurado.');
    const response = await CapacitorHttp.post({
      url: directory + '/account',
      headers: { 'Content-Type': 'application/json' },
      data,
      disableRedirects: true,
      connectTimeout: 10000,
      readTimeout: 12000,
    });
    if (response.status !== 200) throw Error('Diretório indisponível.');
    return response.data;
  },
};
await App.addListener('appUrlOpen', receive);
const launch = await App.getLaunchUrl();
if (launch) receive(launch);
await import('lume-client');
