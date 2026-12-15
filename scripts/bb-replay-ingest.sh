#!/bin/bash
set -euo pipefail
KEY=/root/.ssh/bb_squad_ed25519
HOST=root@194.93.2.107
SSH=(ssh -i "$KEY" -p 2022 -o BatchMode=yes -o StrictHostKeyChecking=accept-new)
SCP=(scp -i "$KEY" -P 2022 -o BatchMode=yes -o StrictHostKeyChecking=accept-new)
REMOTE_DEMOS=/home/squad/servers/TR1/SquadGame/Saved/Demos
ARCH=/opt/bb-replay/archive
INBOX=/opt/bb-replay/inbox
LOG=/opt/bb-replay/log/ingest.log
BIN=/opt/bb-replay/squad-replay/target/release/squadreplay
mkdir -p "$ARCH" "$INBOX" /opt/bb-replay/log

log(){ echo "$(date -Is) $*" | tee -a "$LOG"; }

# pull recent bb_ demos only (skip overnight Jensen junk + 1-min stubs)
# NOTE: remote cmd is double-quoted for ssh — use single quotes inside Python strings
mapfile -t REMOTE < <("${SSH[@]}" "$HOST" "python3 - <<'PY'
import time
from pathlib import Path
root = Path('/home/squad/servers/TR1/SquadGame/Saved/Demos')
now = time.time()
for p in sorted(root.glob('bb_*.replay')):
    name = p.name.lower()
    if 'jensen' in name or 'unknown' in name or '_seed' in name:
        continue
    try:
        st = p.stat()
    except OSError:
        continue
    if st.st_size < 8_000_000:
        continue
    if now - st.st_mtime > 14 * 86400:
        continue
    print(p)
PY
" || true)
for path in "${REMOTE[@]:-}"; do
  [[ -z "$path" ]] && continue
  base=$(basename "$path")
  stem=${base%.replay}
  if [[ -d "$ARCH/$stem" ]]; then
    continue
  fi
  if [[ -f "$INBOX/$base" ]]; then
    continue
  fi
  log "pull $base"
  "${SCP[@]}" "$HOST:$path" "$INBOX/$base"
done

# also ingest kept/ inbox leftovers
for f in "$INBOX"/*.replay /opt/bb-replay/kept/*.replay; do
  [[ -e "$f" ]] || continue
  base=$(basename "$f")
  stem=${base%.replay}
  if [[ -d "$ARCH/$stem" ]]; then
    continue
  fi
  # if file only in kept, copy to inbox for uniform path
  if [[ "$f" == /opt/bb-replay/kept/* ]]; then
    cp -n "$f" "$INBOX/$base" || true
    f="$INBOX/$base"
  fi
  out="$ARCH/$stem"
  mkdir -p "$out"
  log "parse $base"
  if "$BIN" parse "$f" --format sqrj,sqrb --output "$out/match" >"$out/parse.log" 2>&1; then
    "$BIN" inspect "$f" >"$out/inspect.txt" 2>&1 || true
    # sidecar meta
    python3 - "$f" "$out" <<'PY'
import json, os, sys, hashlib, time
src, out = sys.argv[1], sys.argv[2]
h = hashlib.sha256()
with open(src, "rb") as fh:
    for chunk in iter(lambda: fh.read(1<<20), b""):
        h.update(chunk)
meta = {
  "file": os.path.basename(src),
  "sha256": h.hexdigest(),
  "size_bytes": os.path.getsize(src),
  "ingested_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
}
sqrj = os.path.join(out, "match.sqrj.json")
if os.path.exists(sqrj):
    with open(sqrj, encoding="utf-8") as fh:
        d = json.load(fh)
    r = d.get("replay") or {}
    meta.update({
      "map_name": r.get("map_name"),
      "layer_name": r.get("layer_name"),
      "duration_ms": r.get("duration_ms"),
      "squad_version": r.get("squad_version"),
      "players": len(d.get("players") or []),
      "tracks_players": len((d.get("tracks") or {}).get("players") or []),
      "tracks_vehicles": len((d.get("tracks") or {}).get("vehicles") or []),
      "kills": len(((d.get("events") or {}).get("kills") or [])),
    })
with open(os.path.join(out, "meta.json"), "w", encoding="utf-8") as fh:
    json.dump(meta, fh, indent=2)
print(json.dumps(meta, indent=2))
PY
    # keep original replay in archive
    cp -n "$f" "$out/$base" || true
    
    # slim viewer payload for bb-squad.ru
    python3 - "$f" "$out" "$stem" <<'VPY'
import json, os, sys, re
src, out, stem = sys.argv[1], sys.argv[2], sys.argv[3]
sqrj = os.path.join(out, "match.sqrj.json")
if not os.path.exists(sqrj):
    raise SystemExit(0)
with open(sqrj, encoding="utf-8") as fh:
    d = json.load(fh)
# layer prefer from filename bb_YYYYMMDD_HHMMSS_Layer
layer = stem
m = re.match(r"bb_\d{8}_\d{6}_(.+)$", stem)
if m:
    layer = m.group(1)
map_key = None
for cand in ("Narva", "Fallujah", "Mutaha", "Chora", "Sumari", "Skorpo", "Harju", "AlBasrah", "Lashkar", "Jensens", "Kamdesh", "Goose", "FoolsRoad", "Yehorivka", "BlackCoast", "Tallil", "Sanxian", "Anvil", "Gorodok", "Kohat"):
    if cand.lower() in layer.lower() or cand.lower() in (d.get("replay") or {}).get("map_name","").lower():
        map_key = "Al Basrah" if cand == "AlBasrah" else ("Jensens_Range" if cand == "Jensens" else cand)
        if cand == "AlBasrah":
            map_key = "AlBasrah"
        elif cand == "Jensens":
            map_key = "Jensens"
        elif cand == "Lashkar":
            map_key = "Lashkar"
        else:
            map_key = cand
        break
slim = {
  "id": stem,
  "title": f"TR1 · {layer.replace('_', ' ')}",
  "layer": layer,
  "mapKey": map_key,
  "map_name": (d.get("replay") or {}).get("map_name"),
  "duration_ms": (d.get("replay") or {}).get("duration_ms") or 0,
  "squad_version": (d.get("replay") or {}).get("squad_version"),
  "server": "TR1",
  "players": [],
  "tracks": {"players": [], "vehicles": []},
  "events": {
    "kills": (d.get("events") or {}).get("kills") or [],
    "deployments": (d.get("events") or {}).get("deployments") or [],
  },
  "teams": d.get("teams") or [],
}
for pl in d.get("players") or []:
    if not pl.get("name"):
        continue
    slim["players"].append({
        "name": pl.get("name"),
        "steam_id": pl.get("steam_id"),
        "eos_id": pl.get("eos_id"),
        "team_id": pl.get("team_id"),
        "faction": pl.get("faction"),
        "squad_id": pl.get("squad_id"),
    })
for t in ((d.get("tracks") or {}).get("players") or []):
    samples = t.get("samples") or []
    slim["tracks"]["players"].append({
        "key": t.get("key"),
        "samples": [{"t": s["t_ms"], "x": round(s["x"], 1), "y": round(s["y"], 1), "z": round(s.get("z", 0), 1)} for s in samples],
    })
for t in ((d.get("tracks") or {}).get("vehicles") or []):
    samples = t.get("samples") or []
    slim["tracks"]["vehicles"].append({
        "key": t.get("key"),
        "samples": [{"t": s["t_ms"], "x": round(s["x"], 1), "y": round(s["y"], 1), "z": round(s.get("z", 0), 1)} for s in samples],
    })
vout = os.path.join(out, "viewer.json")
with open(vout, "w", encoding="utf-8") as fh:
    json.dump(slim, fh, ensure_ascii=False, separators=(",", ":"))
print("viewer", vout, "tracks", len(slim["tracks"]["players"]))
VPY

    log "ok $stem"
    # enrich facing / FOB-HAB-rally / status / killfeed (same as manual night pipeline)
    if [[ -f /var/www/bb-squad-platform/scripts/replay_enrich_all.sh ]]; then
      log "enrich $stem"
      REPLAY_STEM="$stem" bash /var/www/bb-squad-platform/scripts/replay_enrich_all.sh \
        >>/opt/bb-replay/log/enrich.log 2>&1 || log "enrich fail $stem (viewer still published)"
    fi
    # publish slim viewer → site
    SITE=/var/www/bb-squad-platform/data/replays
    mkdir -p "$SITE"
    if [[ -f "$out/viewer.json" ]]; then
      cp -f "$out/viewer.json" "$SITE/$stem.json"
      python3 - "$SITE" <<'IDX'
import json, re, sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
site = Path(sys.argv[1])
MSK = timezone(timedelta(hours=3))
cutoff = datetime.now(MSK) - timedelta(days=3)
min_ms = 20 * 60 * 1000
min_players = 41

def recorded_dt(d, stem):
    raw = d.get("recordedAt")
    if raw:
        try:
            return datetime.fromisoformat(str(raw).replace("Z", "+00:00")).astimezone(MSK)
        except Exception:
            pass
    m = re.match(r"bb_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_", stem)
    if not m:
        return None
    try:
        return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)),
                        int(m.group(4)), int(m.group(5)), int(m.group(6)), tzinfo=MSK)
    except Exception:
        return None

matches = []
for f in sorted(site.glob("bb_*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
    try:
        d = json.loads(f.read_text(encoding="utf-8"))
    except Exception:
        continue
    name = f.name.lower()
    if "jensen" in name or "unknown" in name or "modloader" in name:
        continue
    stem = f.stem
    dt = recorded_dt(d, stem)
    tracks = len((d.get("tracks") or {}).get("players") or [])
    dur = int(d.get("duration_ms") or 0)
    if dt is None or dt < cutoff or dur <= min_ms or tracks < min_players:
        continue
    players = [str(pl.get("name") or "").strip() for pl in (d.get("players") or []) if pl.get("name")]
    matches.append({
        "id": d.get("id") or stem,
        "title": d.get("title") or stem,
        "layer": d.get("layer") or "",
        "mapKey": d.get("mapKey") or "Unknown",
        "duration_ms": dur,
        "server": d.get("server") or "TR1",
        "recordedAt": d.get("recordedAt"),
        "tracks_players": tracks,
        "players": players[:24],
    })
(site / "index.json").write_text(
    json.dumps({"version": 1, "matches": matches}, ensure_ascii=False, indent=2) + "\n",
    encoding="utf-8",
)
print("index", len(matches))
IDX
      log "published $stem → site"
    fi

  else
    log "FAIL parse $base — see $out/parse.log"
  fi
done
