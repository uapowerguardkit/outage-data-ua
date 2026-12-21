#!/usr/bin/env bash
set -euo pipefail

directory=${1:?Pass the directory of newly rendered PNGs}
command -v pngquant >/dev/null
export OMP_NUM_THREADS=1

# pngquant retains the original file when a smaller image (98) or the requested
# quality (99) is impossible. All other errors must stop the region's upload.
find "$directory" -type f -name '*.png' -print0 |
  xargs -0 -r -P 4 -n 1 bash -c '
    pngquant --force --ext .png --quality 65-80 --skip-if-larger -- "$1" || {
      case $? in
        98|99) exit 0 ;;
        *) exit 1 ;;
      esac
    }
  ' _
