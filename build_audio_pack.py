#!/usr/bin/env python3
"""
VOXIFY // Offline Studio Audio Pack Generator (0 € · 20 kbps Opus)
Erzeugt hochkomprimierte Offline-Audio-Packs für:
  - Hochdeutsch (de-DE: Katja ♀ / Conrad ♂)
  - US-Englisch (en-US: Jenny ♀ / Guy ♂)
  - UK-Englisch (en-GB: Sonia ♀ / Ryan ♂)
  - Kolumbianisch (es-CO: Salomé ♀ / Gonzalo ♂)
  - Spanien (es-ES: Elvira ♀ / Álvaro ♂)

Installation (einmalig am PC):
  pip install edge-tts
  # plus ffmpeg im PATH (Windows: winget install Gyan.FFmpeg | Mac: brew install ffmpeg)

Nutzung:
  python build_audio_pack.py --scope slang --accents es-CO de-DE en-US en-GB
  python build_audio_pack.py --scope top1000 --accents es-CO --genders f m
  python build_audio_pack.py --scope colombia --accents es-CO --genders f m
  python build_audio_pack.py --scope all --accents es-CO de-DE en-US
"""

import argparse, asyncio, hashlib, json, os, re, subprocess, sys
from pathlib import Path

VOICES = {
    "de-DE": {"f": "de-DE-KatjaNeural", "m": "de-DE-ConradNeural"},
    "en-US": {"f": "en-US-JennyNeural", "m": "en-US-GuyNeural"},
    "en-GB": {"f": "en-GB-SoniaNeural", "m": "en-GB-RyanNeural"},
    "es-CO": {"f": "es-CO-SalomeNeural", "m": "es-CO-GonzaloNeural"},
    "es-ES": {"f": "es-ES-ElviraNeural", "m": "es-ES-AlvaroNeural"},
}

SLANG_TTS_OVERRIDES = {
    "de": {
        "wyld": "wild", "cringe": "krindsch", "rizz": "riss", "AFK": "A F K",
        "RNG": "R N G", "OP": "O P", "GOAT": "Gout", "POV": "P O V", "NPC": "N P C",
        "FOMO": "Fomo", "JOMO": "Jomo", "YOLO": "Yolo", "TL;DR": "T L D R", "IYKYK": "I Y K Y K",
        "SMH": "S M H", "TBH": "T B H", "IRL": "I R L", "HODL": "Hodel", "FUD": "Fadd"
    },
    "en": {"TL;DR": "T L D R", "IYKYK": "if you know you know", "SMH": "S M H", "AFK": "A F K", "NPC": "N P C"},
    "es": {"TL;DR": "T L D R", "AFK": "A F K", "NPC": "N P C", "POV": "P O V", "GOAT": "Gout", "EPS": "E P S", "TRM": "T R M", "COP": "pesos colombianos", "quiubo": "kiubo", "sumercé": "su mercé"}
}

def sanitize_tts(text: str, lang: str) -> str:
    s = re.sub(r"\([^)]*\)", "", text or "")
    s = s.split("/")[0].strip()
    s = re.sub(r"\s+", " ", s)
    for k, v in SLANG_TTS_OVERRIDES.get(lang, {}).items():
        s = re.sub(rf"\b{re.escape(k)}\b", v, s, flags=re.I)
    return s.strip()

def audio_hash(text: str, accent: str, gender: str) -> str:
    key = f"{accent}|{gender}|{text.strip().lower()}"
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:14]

async def render_item(edge_tts, text: str, accent: str, gender: str, out_dir: Path, use_opus: bool, sem: asyncio.Semaphore):
    h = audio_hash(text, accent, gender)
    ext = "opus" if use_opus else "mp3"
    out_file = out_dir / accent / gender / f"{h}.{ext}"
    if out_file.exists() and out_file.stat().st_size > 200:
        return h, str(out_file.relative_to(out_dir.parent)).replace("\\", "/")

    out_file.parent.mkdir(parents=True, exist_ok=True)
    tmp_mp3 = out_file.with_suffix(".tmp.mp3")
    voice = VOICES[accent][gender]

    async with sem:
        try:
            comm = edge_tts.Communicate(text, voice)
            await comm.save(str(tmp_mp3))
            if use_opus:
                subprocess.run(
                    ["ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp_mp3), "-c:a", "libopus", "-b:a", "20k", "-vbr", "on", "-application", "voip", str(out_file)],
                    check=True
                )
                tmp_mp3.unlink(missing_ok=True)
            else:
                tmp_mp3.rename(out_file)
            return h, str(out_file.relative_to(out_dir.parent)).replace("\\", "/")
        except Exception as e:
            tmp_mp3.unlink(missing_ok=True)
            print(f"  [WARN] Failed '{text[:30]}' ({accent}/{gender}): {e}")
            return None, None

def collect_texts(data_dir: Path, scope: str, accent: str):
    lang = accent.split("-")[0]
    texts = set()

    slang_p = data_dir / "slang_memes_v2.json"
    if slang_p.exists():
        slang = json.load(open(slang_p, encoding="utf-8"))
        for w in slang["words"]:
            t = sanitize_tts(w.get(lang, ""), lang)
            if t: texts.add(t)
            if w.get("ex") and w.get("exLang") == lang:
                texts.add(w["ex"].strip())

    stories_p = data_dir / "offline_stories_dialogues_v2.json"
    if stories_p.exists():
        st = json.load(open(stories_p, encoding="utf-8"))
        for sh in st.get("shadowing", {}).get(lang, []):
            texts.add(sh["t"].strip())
        for story in st.get("stories", {}).get(lang, []):
            for sent in story["sentences"]:
                texts.add(sent["t"].strip())

    if scope == "colombia" and lang == "es":
        ffd_p = data_dir / "false_friends_dialects.json"
        if ffd_p.exists():
            ffd = json.load(open(ffd_p, encoding="utf-8"))
            for item in ffd.get("dialects", {}).get("es_CO_ES", []):
                t = sanitize_tts(item.get("co", ""), "es")
                if t: texts.add(t)
        fp = data_dir / "spanish_top5000_v3.json"
        if fp.exists():
            d = json.load(open(fp, encoding="utf-8"))
            for w in d["words"][:500]:
                t = sanitize_tts(w.get("es", ""), "es")
                if t: texts.add(t)
                if w.get("ex") and w.get("exLang") == "es":
                    texts.add(w["ex"].strip())

    if scope in ("top1000", "all"):
        fn_map = {"de": "german_top5000_v3.json", "es": "spanish_top5000_v3.json", "en": "english_top5000_v3.json"}
        fp = data_dir / fn_map[lang]
        if fp.exists():
            d = json.load(open(fp, encoding="utf-8"))
            limit = 1000 if scope == "top1000" else 5000
            for w in d["words"][:limit]:
                t = sanitize_tts(w.get(lang, ""), lang)
                if t: texts.add(t)
                if w.get("ex") and w.get("exLang") == lang:
                    texts.add(w["ex"].strip())

    return sorted(texts)

async def main():
    parser = argparse.ArgumentParser(description="VOXIFY Offline Studio Audio Pack Builder")
    parser.add_argument("--scope", choices=["slang", "colombia", "top1000", "all"], default="slang")
    parser.add_argument("--accents", nargs="+", default=["es-CO", "de-DE", "en-US", "en-GB"], choices=list(VOICES.keys()))
    parser.add_argument("--genders", nargs="+", default=["f", "m"], choices=["f", "m"])
    parser.add_argument("--concurrency", type=int, default=6)
    args = parser.parse_args()

    try:
        import edge_tts
    except ImportError:
        print("Bitte zuerst installieren: pip install edge-tts")
        sys.exit(1)

    use_opus = subprocess.run(["ffmpeg", "-version"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
    print(f"Format: {'Opus 20 kbps (kleinste Größe)' if use_opus else 'MP3 (ffmpeg nicht gefunden)'}")

    root = Path(__file__).parent
    data_dir = root / "data"
    audio_dir = root / "audio"
    manifest_path = audio_dir / "manifest.json"
    manifest = json.load(open(manifest_path, encoding="utf-8")) if manifest_path.exists() else {"format": "opus" if use_opus else "mp3", "files": {}}

    sem = asyncio.Semaphore(args.concurrency)
    for accent in args.accents:
        texts = collect_texts(data_dir, args.scope, accent)
        print(f"\n[{accent}] {len(texts)} Einträge x {len(args.genders)} Stimmen...")
        for g in args.genders:
            tasks = [render_item(edge_tts, t, accent, g, audio_dir, use_opus, sem) for t in texts]
            done = 0
            for fut in asyncio.as_completed(tasks):
                h, rel = await fut
                if h and rel:
                    manifest["files"][h] = rel
                done += 1
                if done % 100 == 0 or done == len(tasks):
                    print(f"  {accent}/{g}: {done}/{len(tasks)}")

    audio_dir.mkdir(parents=True, exist_ok=True)
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, separators=(",", ":"))
    print(f"\nFERTIG! {len(manifest['files'])} Audio-Dateien in audio/manifest.json registriert.")

if __name__ == "__main__":
    asyncio.run(main())
