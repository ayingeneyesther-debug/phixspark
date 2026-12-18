import json
import time
import wave
import tempfile
from pathlib import Path

# Measure Piper import
start = time.perf_counter()
from piper_tts import PiperVoice
python_import_seconds = time.perf_counter() - start

model_path = Path("models/tts/piper/en_US-libritts-high/en_US-libritts-high.onnx")
config_path = Path(str(model_path) + ".json")

if not model_path.is_file():
    raise FileNotFoundError(f"Model not found: {model_path}")

if not config_path.is_file():
    raise FileNotFoundError(f"Config not found: {config_path}")

# Measure model loading
start = time.perf_counter()
voice = PiperVoice.load(str(model_path), config_path=str(config_path))
model_load_seconds = time.perf_counter() - start

texts = [
    f"Welcome to PHIXSPARK. This is narration performance test number {i}. "
    "Our creative engine transforms ideas into stories through imagination."
    for i in range(1, 25)
]

synthesis_times = []
valid_outputs = 0
total_audio_seconds = 0.0

with tempfile.TemporaryDirectory(prefix="phixspark-piper-profile-") as temp_dir:
    output_dir = Path(temp_dir)

    for index, text in enumerate(texts, start=1):
        output_path = output_dir / f"scene-{index:03d}.wav"

        start = time.perf_counter()
        with wave.open(str(output_path), "wb") as wav_file:
            voice.synthesize_wav(text, wav_file)
        elapsed = time.perf_counter() - start
        synthesis_times.append(elapsed)

        with wave.open(str(output_path), "rb") as wav_file:
            frames = wav_file.getnframes()
            rate = wav_file.getframerate()
            if frames > 0 and rate > 0:
                valid_outputs += 1
                total_audio_seconds += frames / rate

report = {
    "sceneCount": len(texts),
    "pythonImportSeconds": round(python_import_seconds, 3),
    "modelLoadSeconds": round(model_load_seconds, 3),
    "speechSynthesisSeconds": round(sum(synthesis_times), 3),
    "averageSynthesisPerSceneSeconds": round(
        sum(synthesis_times) / len(synthesis_times), 3
    ),
    "firstSceneSynthesisSeconds": round(synthesis_times[0], 3),
    "remainingScenesAverageSeconds": round(
        sum(synthesis_times[1:]) / (len(synthesis_times) - 1), 3
    ),
    "slowestSceneSeconds": round(max(synthesis_times), 3),
    "fastestSceneSeconds": round(min(synthesis_times), 3),
    "totalGeneratedAudioSeconds": round(total_audio_seconds, 3),
    "allOutputsValid": valid_outputs == len(texts),
}

print(json.dumps(report, indent=2))
