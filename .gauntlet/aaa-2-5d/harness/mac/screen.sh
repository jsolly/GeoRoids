#!/usr/bin/env bash
# What a Mac runner lets a job record of its own screen, and with which hardware encoder.
set -uo pipefail
out="${1:?output folder}"
sw_vers
sysctl -n machdep.cpu.brand_string hw.ncpu hw.memsize
system_profiler SPDisplaysDataType
command -v ffmpeg >/dev/null || exit 1
echo '--- avfoundation devices'
ffmpeg -hide_banner -f avfoundation -list_devices true -i '' 2>&1 | grep -v '^\[in#'
echo '--- avfoundation screen, 5 s asked at 60'
ffmpeg -hide_banner -v info -f avfoundation -framerate 60 -capture_cursor 0 -t 5 \
  -i 'Capture screen 0:none' -c:v h264_videotoolbox -b:v 20M -y "$out/screen.mp4" </dev/null 2>&1 &
pid=$!
for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
kill "$pid" 2>/dev/null && echo 'avfoundation hung for 30 s: killed'
wait "$pid"
echo '--- screencapture, 5 s'
screencapture -v -V 5 "$out/screencapture.mov" 2>&1 &
pid=$!
for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
kill "$pid" 2>/dev/null && echo 'screencapture hung for 30 s: killed'
for file in "$out/screen.mp4" "$out/screencapture.mov"; do
  [[ -s "$file" ]] && ffprobe -v error -count_frames -select_streams v:0 \
    -show_entries stream=codec_name,width,height,avg_frame_rate,nb_read_frames -of csv "$file"
done
echo '--- encoders'
for codec in h264_videotoolbox hevc_videotoolbox; do
  ffmpeg -hide_banner -v error -benchmark -f lavfi -i testsrc2=s=1440x900:r=60:d=5 \
    -c:v "$codec" -b:v 20M -f null - 2>&1 | tail -3 | sed "s/^/$codec: /"
done
exit 0
