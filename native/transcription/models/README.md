# Local speech detector

ggml-silero-v6.2.0.bin is the MIT-licensed Silero VAD model distributed by
ggml-org for whisper.cpp. It runs locally; it does not send audio to a service.

Source: https://huggingface.co/ggml-org/whisper-vad
Pinned revision: 9ffd54a1e1ee413ddf265af9913beaf518d1639b
File: ggml-silero-v6.2.0.bin
SHA-256: 2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987

LICENSE is the upstream Silero MIT license:
https://github.com/snakers4/silero-vad/blob/master/LICENSE

The model is tracked so a clean clone can build without an extra model download.
scripts/bundle-whisper.mjs verifies its hash and includes it, the license,
whisper-cli and whisper-vad-speech-segments in the desktop transcription resources.
The CLI detector parser is tested against whisper.cpp 1.8.6; its text segment
values are centiseconds, unlike the word JSON offsets (milliseconds).
