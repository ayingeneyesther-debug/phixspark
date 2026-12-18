import json
import sys
import wave
from pathlib import Path


def main():
    if len(sys.argv) != 2:
        raise ValueError("Expected one JSON manifest path.")

    manifest_path = Path(sys.argv[1]).resolve()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    model_path = Path(manifest["modelPath"]).resolve()
    config_path = Path(manifest["configPath"]).resolve()
    jobs = manifest["jobs"]

    if not model_path.is_file():
        raise FileNotFoundError(f"Piper model not found: {model_path}")
    if not config_path.is_file():
        raise FileNotFoundError(f"Piper config not found: {config_path}")
    if not isinstance(jobs, list) or not jobs:
        raise ValueError("At least one narration job is required.")

    outputs = []
    seen_paths = set()

    for job in jobs:
        if not isinstance(job, dict):
            raise ValueError("Every job must be an object.")

        text = job.get("text")
        output_path = Path(job.get("outputPath", "")).resolve()

        if not isinstance(text, str) or not text.strip():
            raise ValueError("Narration text must not be empty.")
        if output_path.suffix.lower() != ".wav":
            raise ValueError("Every output path must end in .wav.")
        if output_path in seen_paths:
            raise ValueError(f"Duplicate output path: {output_path}")

        seen_paths.add(output_path)
        outputs.append(output_path)

    from piper_tts import PiperVoice

    # Load the voice exactly once for this entire batch.
    voice = PiperVoice.load(
        model_path=model_path,
        config_path=config_path,
    )

    completed = []

    try:
        for job, output_path in zip(jobs, outputs):
            output_path.parent.mkdir(parents=True, exist_ok=True)

            with wave.open(str(output_path), "wb") as wav_file:
                voice.synthesize_wav(job["text"], wav_file)

            with wave.open(str(output_path), "rb") as wav_file:
                if wav_file.getnframes() <= 0:
                    raise RuntimeError(
                        f"Piper generated an empty WAV: {output_path}"
                    )

            completed.append({
                "outputPath": str(output_path),
                "sizeBytes": output_path.stat().st_size,
            })

    except Exception:
        for output_path in outputs:
            output_path.unlink(missing_ok=True)
        raise

    print(json.dumps({
        "completed": len(completed),
        "outputs": completed,
    }))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Piper batch worker failed: {error}", file=sys.stderr)
        sys.exit(1)