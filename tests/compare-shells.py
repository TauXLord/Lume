"""Disposable Windows CI checkout only. Compare the process trees on the same VM."""
import os
from pathlib import Path
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

import psutil

if sys.platform != 'win32' or os.environ.get('GITHUB_ACTIONS') != 'true':
    raise SystemExit('Use a máquina de teste descartável no Windows.')

old = Path('build/previous').resolve()
desktop = old/'desktop'
main = desktop/'main.cjs'
bin_dir = desktop/'runtime/bin'
bin_dir.mkdir(parents=True)
shutil.copyfile(old/'target/release/lume.exe', bin_dir/'lume.exe')
shutil.copyfile('tests/bench-electron.cjs', desktop/'bench-electron.cjs')
main.write_bytes(b"require('./bench-electron.cjs');\n" + main.read_bytes())

def trial(label, command):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        folder = Path(tmp)
        result = folder/'native/result'
        result.parent.mkdir()
        env = dict(os.environ, LUME_DATA=tmp, LUME_QA_DIR=tmp,
                   WEBVIEW2_USER_DATA_FOLDER=str(folder/'wv'))
        start = time.perf_counter()
        app = psutil.Popen(command,env=env)
        try:
            for _ in range(600):
                if result.exists() and result.stat().st_size:
                    break
                if app.poll() is not None:
                    raise RuntimeError(f'{label} encerrou antes do teste')
                time.sleep(.05)
            if not result.exists() or result.read_text() != 'pass':
                raise RuntimeError(f'{label} não confirmou a mensagem')
            ready = time.perf_counter()-start
            time.sleep(3)
            def sample():
                group = [app, *app.children(recursive=True)]
                if len(group) < 3:
                    raise RuntimeError('Árvore incompleta')
                data = {}
                for proc in group:
                    with proc.oneshot():
                        t = proc.cpu_times()
                        data[proc.pid] = (proc.memory_info().private, t.user+t.system)
                return data
            a = sample()
            stamp = time.perf_counter()
            samples = []
            for _ in range(10):
                time.sleep(.5)
                b = sample()
                samples.append(sum(x[0] for x in b.values())/2**20)
            elapsed = time.perf_counter()-stamp
            cpu = sum(b[p][1]-a[p][1] for p in a.keys() & b.keys())*100/elapsed
            print('MEASURE', label,'processos',len(b),'privado MiB',round(statistics.median(samples),1),
                  'CPU % de um núcleo',round(cpu,2) if a.keys()==b.keys() else 'n/d',
                  'até o chat s',round(ready,2),flush=True)
        finally:
            procs = app.children(recursive=True) if app.is_running() else []
            for p in [app,*procs]:
                try:
                    p.terminate()
                except psutil.NoSuchProcess:
                    pass
            psutil.wait_procs([app,*procs], timeout=5)

cases = [('Electron',[str(desktop/'node_modules/electron/dist/electron.exe'),str(desktop)]),
         ('Tauri',[str(Path('native/target/release/lume-native.exe').resolve())])]
for label,command in cases+cases[::-1]:
    trial(label,command)
