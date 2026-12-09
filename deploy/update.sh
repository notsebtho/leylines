#!/usr/bin/env bash
set -euo pipefail

cd /opt/leylines
sudo -u leylines git pull --ff-only
sudo -u leylines npm ci
sudo -u leylines npm run build
sudo systemctl restart leylines
sudo systemctl status leylines --no-pager -n 10
