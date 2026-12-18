import json
import time
import wave
import tempfile
from pathlib import Path

import onnxruntime as ort
from piper_tts import PiperVoice
from piper_tts.config import PiperConfig

MODEL = Path("models/tts/piper/en_US-libritts-high/en_US-libritts-high.onnx")
CONFIG = Path(str(MODEL) + ".json")

THREAD_COUNTS = [0, 1, 2, 4, 8]

TEXTS = [
    "Every extraordinary journey begins with a simple idea and the courage to explore it.",
    "Curiosity encourages us to discover new possibilities and understand the world around us.",
    "Technology gives creative ideas new ways to become useful solutions for everyday challenges.",
    "Innovation grows when imagination meets knowledge, experimentation, and continuous learning.",
    "Every challenge offers an opportunity to improve our skills and develop creative thinking.",
    "Collaboration brings different perspectives together and helps transform ambitious ideas into reality.",
    "The future becomes brighter when people use their knowledge to create meaningful change.",
    "And every extraordinary achievement begins with imagination, determination, and a single spark.",
]

if not MODEL.is_file() or not CONFIG.is_file():
    raise FileNotFoundError("Piper model or configuration file is missing.")

with CONFIG.open("r", encoding="utf-8") as file:
    piper_config = PiperConfig.from_dict(json.load(file))

results = []

print("\n===== PIPER CPU THREAD BENCHMARK =====")
print("Configurations:", THREAD_COUNTS)
print("Measured samples per configuration:", len(TEXTS))
print("One warm-up sample per configuration.")
print("Execution mode: sequential")
print("Graph optimization: all enabled")

with tempfile.TemporaryDirectory(prefix="phixspark-thread-benchmark-") as temp:
    temp_dir = Path(temp)

    for thread_count in THREAD_COUNTS:
        print(f"\nTesting intra-op threads: {thread_count} ...")

        options = ort.SessionOptions()
        options.intra_op_num_threads = thread_count
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

        load_start = time.perf_counter()

        session = ort.InferenceSession(
            str(MODEL),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )

        voice = PiperVoice(session=session, config=piper_config)
        load_seconds = time.perf_counter() - load_start

        # Warm-up: excluded from measured synthesis time.
        warmup_path = temp_dir / f"warmup-{thread_count}.wav"
        with wave.open(str(warmup_path), "wb") as wav_file:
            voice.synthesize_wav(TEXTS[0], wav_file)

        timings = []
        audio_seconds = 0.0
        valid_outputs = 0

        for index, text in enumerate(TEXTS):
            output_path = temp_dir / f"threads-{thread_count}-scene-{index}.wav"

            start = time.perf_counter()
            with wave.open(str(output_path), "wb") as wav_file:
                voice.synthesize_wav(text, wav_file)
            timings.append(time.perf_counter() - start)

            with wave.open(str(output_path), "rb") as wav_file:
                frames = wav_file.getnframes()
                rate = wav_file.getframerate()

                if frames > 0 and rate > 0:
                    valid_outputs += 1
                    audio_seconds += frames / rate

        result = {
            "intraOpThreads": thread_count,
            "modelLoadSeconds": round(load_seconds, 3),
            "synthesisSeconds": round(sum(timings), 3),
            "averageSceneSeconds": round(sum(timings) / len(timings), 3),
            "generatedAudioSeconds": round(audio_seconds, 3),
            "slowestSceneSeconds": round(max(timings), 3),
            "allOutputsValid": valid_outputs == len(TEXTS),
        }

        results.append(result)
        print(json.dumps(result))

        del voice
        del session

print("\n===== FINAL COMPARISON =====")
print(json.dumps(results, indent=2))

valid = all(item["allOutputsValid"] for item in results)
print("\nAll configurations produced valid audio:", valid)

if not valid:
    raise RuntimeError("At least one configuration produced invalid audio.")
