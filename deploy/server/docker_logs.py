#!/usr/bin/env python3
"""Включает ротацию журналов Docker в daemon.json, сохраняя остальные настройки.

Код выхода 0 — файл изменён и Docker нужно перезапустить, 1 — драйвер журналов уже задан.
Запускается из bootstrap.sh: python3 docker_logs.py /etc/docker/daemon.json
"""
import json
import sys
from pathlib import Path

path = Path(sys.argv[1])
text = path.read_text().strip() if path.exists() else ""
config = json.loads(text) if text else {}
if "log-driver" in config:
    sys.exit(1)
config["log-driver"] = "local"
config["log-opts"] = {"max-size": "20m", "max-file": "5"}
path.write_text(json.dumps(config, indent=2) + "\n")
