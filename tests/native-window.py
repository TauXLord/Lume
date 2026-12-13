"""Exercise a disposable instrumented WebView. Never runs against real account data."""
import os, subprocess, sys, tempfile, time, pathlib
from pathlib import Path
with tempfile.TemporaryDirectory() as tmp:
    env = {**os.environ, 'LUME_DATA':tmp}
    process=subprocess.Popen([str(Path(sys.argv[1]).resolve())],env=env)
    try:
        result = Path(tmp)/'native'/'result'
        for _ in range(300):
            if result.exists() and result.stat().st_size:
                break
            if process.poll() is not None:
                raise SystemExit(f'Janela encerrou cedo ({process.returncode})')
            time.sleep(.2)
        stage=result.read_text() if result.exists() else 'sem resposta'
        print('WebView:',stage,flush=True)
        if stage!='pass':
            raise SystemExit('O teste da janela falhou')
    finally:
        process.terminate()
        process.wait(timeout=15)
