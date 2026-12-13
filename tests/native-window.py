"""Exercise the instrumented WebView against a fresh, disposable profile."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

def run(tmp, mode):
    result = Path(tmp)/'native/result'
    result.unlink(missing_ok=True)
    env = dict(os.environ, LUME_DATA=tmp, LUME_QA_MODE=mode,
               WEBVIEW2_USER_DATA_FOLDER=str(Path(tmp)/mode))
    process = subprocess.Popen([str(Path(sys.argv[1]).resolve())], env=env)
    try:
        for _ in range(300):
            if result.exists() and result.stat().st_size:
                break
            if process.poll() is not None:
                raise SystemExit(f'Janela encerrou cedo ({process.returncode})')
            time.sleep(.2)
        stage, _, identity = (result.read_text() if result.exists() else 'sem resposta').partition(' ')
        print('WebView:', mode, stage, flush=True)
        if stage == 'chat-only' and sys.platform == 'linux':
            print('WebRTC indisponível no WebKitGTK. Somente texto validado na janela.')
        elif stage != 'pass' or len(identity) != 43:
            raise SystemExit('O teste da janela falhou')
        return identity
    finally:
        process.terminate()
        process.wait(timeout=15)

with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    if run(tmp,'register') != run(tmp,'login'):
        raise SystemExit('O identificador mudou após sair e reabrir')
    print('PASS cadastro, chat, saída e novo login com mesmo ID')
