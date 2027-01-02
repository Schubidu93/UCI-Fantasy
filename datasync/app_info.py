"""Name und Symbol dieser App – das Einzige, worin sich die gemeinsamen Python-Skripte (db, send_push, send_feedback) unterscheiden."""
import json
from pathlib import Path

_manifest = Path(__file__).resolve().parents[1] / "web" / "manifest.webmanifest"
APP_NAME = json.loads(_manifest.read_text(encoding="utf-8"))["name"]
APP_EMOJI = "🚴"
