"""Use the existing offline MLX environment only. Never download weights."""
import os, json, sys
from pathlib import Path
os.environ['HF_HUB_OFFLINE'] = '1'
import mlx_whisper

model = os.getenv('STUDIO_WHISPER_MODEL') or str(next(
    (Path.home()/'.cache/huggingface/hub/models--mlx-community--whisper-small-mlx/snapshots').glob('*')))
data = mlx_whisper.transcribe(sys.argv[1], path_or_hf_repo=model, language=sys.argv[2],
                              temperature=0.0, word_timestamps=True, verbose=None)
print(json.dumps([dict(start=float(s['start']), end=float(s['end']), text=s['text']) for s in data['segments']]))
