import json, os, sys
from faster_whisper import WhisperModel
model = WhisperModel(os.environ.get('NAMI_WHISPER_MODEL','base.en'), device='cpu', compute_type='int8', local_files_only=True)
segments, info = model.transcribe(sys.argv[1], word_timestamps=True, vad_filter=True)
words = [{'text':w.word.strip(),'start':w.start,'end':w.end} for segment in segments for w in (segment.words or []) if w.end>w.start]
print(json.dumps(words))
