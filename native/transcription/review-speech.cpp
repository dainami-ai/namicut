// One local model, one request at a time. No listening socket or audio files.
// Input is a little-endian byte count followed by mono 16 kHz signed PCM.
#include <whisper.h>
#include <ggml-backend.h>
#include <cstdint>
#include <cstdio>
#include <vector>

int main(int argc, char **argv) {
    if (argc != 4) return 1;
    ggml_backend_load_all();
    auto *ctx = whisper_init_from_file_with_params(argv[1], whisper_context_default_params());
    auto *vad = whisper_vad_init_from_file_with_params(argv[2], whisper_vad_default_context_params());
    if (!ctx || !vad) return 2;
    auto detection = whisper_vad_default_params();
    detection.min_speech_duration_ms = 80;
    detection.min_silence_duration_ms = 200;
    detection.speech_pad_ms = 30;
    auto p = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH);
    p.beam_search.beam_size = 5;
    p.n_threads = 4;
    p.language = argv[3];
    p.no_context = true;
    p.token_timestamps = p.split_on_word = true;
    p.max_len = 1;
    p.print_progress = p.print_realtime = p.print_timestamps = p.print_special = false;

    uint32_t bytes;
    while (fread(&bytes, sizeof(bytes), 1, stdin) == 1) {
        if (!bytes || bytes % 2 || bytes > 32000 * 16) return 3;
        std::vector<int16_t> input(bytes / 2);
        if (fread(input.data(), 1, bytes, stdin) != bytes) return 3;
        std::vector<float> pcm;
        pcm.reserve(input.size());
        for (int16_t sample : input) pcm.push_back(sample / 32768.f);
        auto *segments = whisper_vad_segments_from_samples(vad, detection, pcm.data(), pcm.size());
        if (!segments) return 4;
        const int count = whisper_vad_segments_n_segments(segments);
        for (int i = 0; i < count; ++i)
            printf("V %.3f %.3f\n", whisper_vad_segments_get_segment_t0(segments, i),
                   whisper_vad_segments_get_segment_t1(segments, i));
        whisper_vad_free_segments(segments);
        // Keep the original clock. The caller aligns words to these same regions.
        if (count) {
            if (whisper_full(ctx, p, pcm.data(), pcm.size())) return 5;
            for (int i = 0; i < whisper_full_n_segments(ctx); ++i) {
                printf("W %lld %lld ", (long long)whisper_full_get_segment_t0(ctx, i),
                       (long long)whisper_full_get_segment_t1(ctx, i));
                // Text may include newlines or partial UTF-8 sequences.
                for (auto *s = whisper_full_get_segment_text(ctx, i); *s; ++s)
                    printf("%02x", (unsigned char)*s);
                putchar('\n');
            }
        }
        puts("END");
        fflush(stdout);
    }
    whisper_vad_free(vad);
    whisper_free(ctx);
}
