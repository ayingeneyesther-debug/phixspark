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

ROUNDS = [
    [0, 4],
    [4, 0],
    [0, 4],
    [4, 0],
]

if not MODEL.is_file() or not CONFIG.is_file():
    raise FileNotFoundError("Piper model or configuration is missing.")

with CONFIG.open("r", encoding="utf-8") as file:
    piper_config = PiperConfig.from_dict(json.load(file))

results = {0: [], 4: []}

def run_test(thread_count, round_number, temp_dir):
    options = ort.SessionOptions()
    options.intra_op_num_threads = thread_count
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

    session = ort.InferenceSession(
        str(MODEL),
        sess_options=options,
        providers=["CPUExecutionProvider"],
    )

    voice = PiperVoice(session=session, config=piper_config)

    warmup = temp_dir / f"warmup-{thread_count}-{round_number}.wav"
    with wave.open(str(warmup), "wb") as wav:
        voice.synthesize_wav(TEXTS[0], wav)

    timings = []
    audio_seconds = 0.0
    valid_count = 0

    for index, text in enumerate(TEXTS):
        output = temp_dir / f"r{round_number}-t{thread_count}-s{index}.wav"

        start = time.perf_counter()
        with wave.open(str(output), "wb") as wav:
            voice.synthesize_wav(text, wav)
        timings.append(time.perf_counter() - start)

        with wave.open(str(output), "rb") as wav:
            frames = wav.getnframes()
            rate = wav.getframerate()

            if frames > 0 and rate > 0:
                valid_count += 1
                audio_seconds += frames / rate

    result = {
        "round": round_number,
        "threads": thread_count,
        "synthesisSeconds": round(sum(timings), 3),
        "generatedAudioSeconds": round(audio_seconds, 3),
        "validOutputs": valid_count,
    }

    del voice
    del session

    return result

print("\n===== BALANCED PIPER THREAD CONFIRMATION =====")
print("Rounds:", len(ROUNDS))
print("Samples per test:", len(TEXTS))
print("Configurations: automatic (0) and 4 threads")

with tempfile.TemporaryDirectory(prefix="phixspark-thread-confirm-") as temp:
    temp_dir = Path(temp)

    for round_number, order in enumerate(ROUNDS, start=1):
        print(f"\n===== ROUND {round_number} =====")

        for thread_count in order:
            print(f"Testing {thread_count} threads...")
            result = run_test(thread_count, round_number, temp_dir)
            results[thread_count].append(result)
            print(json.dumps(result))

print("\n===== FINAL RESULTS =====")

summary = {}

for thread_count, measurements in results.items():
    times = [item["synthesisSeconds"] for item in measurements]
    summary[thread_count] = {
        "averageSeconds": round(sum(times) / len(times), 3),
        "rounds": times,
        "allOutputsValid": all(
            item["validOutputs"] == len(TEXTS)
            for item in measurements
        ),
    }

print(json.dumps(summary, indent=2))

if not all(item["allOutputsValid"] for item in summary.values()):
    raise RuntimeError("Audio validation failed.")

auto = summary[0]["averageSeconds"]
four = summary[4]["averageSeconds"]

if auto < four:
    winner = "AUTOMATIC THREADING (0)"
    improvement = (four - auto) / four * 100
else:
    winner = "FOUR THREADS"
    improvement = (auto - four) / auto * 100

print("\n===== WINNER =====")
print(winner)
print(f"Average improvement: {improvement:.2f}%")
print("All audio outputs valid: True")
