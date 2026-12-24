#!/usr/bin/env bash
# Plays the VLC check pack (docs/vlc-check, made by `npm run vlc-pack`) through real VLC and checks
# what VLC draws: each subtitle appears with its beep and goes 2.5 s later, the hidden NOTE never shows,
# and the right-to-left marks change how VLC lays out Persian lines. VLC burns the subtitles into a copy
# of the video (transcode + soverlay); ffmpeg then reads the brightness of the subtitle area frame by frame.
# Needs cvlc and ffmpeg, and must not run as root (VLC refuses). Frames for a person to look at: $OUT/sheet.png
set -euo pipefail
PACK=${1:-docs/vlc-check}
OUT=${2:-$(mktemp -d)}
mkdir -p "$OUT"
cp "$PACK"/vlc-test.* "$OUT"/
cd "$OUT"
fail=0
render() { # $1 = subtitle file suffix
  cvlc -I dummy --no-audio --no-sub-autodetect-file vlc-test.mp4 --sub-file="vlc-test.$1" \
    --sout "#transcode{vcodec=h264,soverlay}:std{access=file,mux=mp4,dst=out-$1.mp4}" vlc://quit >"log-$1.txt" 2>&1
}
# on/off times of anything bright in the lower part of the frame (the video itself is dark blue)
edges() {
  ffmpeg -loglevel error -i "out-$1.mp4" -vf "crop=iw:ih*5/9:0:ih*4/9,format=gray,signalstats,metadata=print:key=lavfi.signalstats.YMAX:file=m-$1.txt" -f null - 2>/dev/null
  paste - - <"m-$1.txt" | awk '{split($3,a,":"); split($4,b,"="); on=(b[2]>150); if(on!=p){printf "%s %.2f\n", on?"on":"off", a[2]; p=on}}'
}
# expected: on at 1, 4, 7, 10; off at 3.5, 6.5, 9.5 (the last one lasts to the end of the video)
want="on 1 off 3.5 on 4 off 6.5 on 7 off 9.5 on 10"
for s in en.srt en.vtt en-note.vtt fa.srt fa.vtt; do
  # VLC's transcode, on a busy machine, shows a subtitle late now and then, a different one each run (seen up to
  # 0.76 s in CI), while the ends are exact to a frame. A wrong time in the file is late in EVERY run. So up to
  # 3 runs are made and each edge keeps its best (least late) time; it must be within 0.35 s.
  best=""
  for try in 1 2 3; do
    render "$s"
    got=$(edges "$s" | tr '\n' ' ')
    best=$(awk -v b="$best" -v g="$got" -v w="$want" 'BEGIN{n=split(w,W," "); m=split(g,G," "); k=split(b,B," ");
      if(m!=n){print (k==n?b:g); exit}  # a run with a missing or extra edge does not count
      out=""; for(i=1;i<=n;i+=2){ v=G[i+1]; if(k==n && (B[i+1]-W[i+1])^2 < (v-W[i+1])^2) v=B[i+1]; out=out G[i] " " v " " } print out }')
    if awk -v w="$want" -v g="$best" 'BEGIN{n=split(w,W," "); m=split(g,G," "); if(n!=m) exit 1; for(i=1;i<=n;i+=2){ if(W[i]!=G[i]) exit 1; d=G[i+1]-W[i+1]; if(d<-0.05||d>0.35) exit 1 } }'; then break; fi
    echo "  $s run $try: $got"
  done
  if awk -v w="$want" -v g="$best" 'BEGIN{n=split(w,W," "); m=split(g,G," "); if(n!=m) exit 1; for(i=1;i<=n;i+=2){ if(W[i]!=G[i]) exit 1; d=G[i+1]-W[i+1]; if(d<-0.05||d>0.35) exit 1 } }'; then
    echo "PASS $s timing (best of the runs): $best"
  else
    echo "FAIL $s timing: best [$best] want [$want]"; fail=1
  fi
done
render fa-no-marks.srt
for s in fa.srt fa-no-marks.srt fa.vtt; do
  for t in 2 5 8 11; do ffmpeg -loglevel error -y -ss $t -i "out-$s.mp4" -frames:v 1 -vf "crop=iw:ih*5/9:0:ih*4/9" "f$t-$s.png"; done
  ffmpeg -loglevel error -y -i "f2-$s.png" -i "f5-$s.png" -i "f8-$s.png" -i "f11-$s.png" -filter_complex vstack=4 "col-$s.png"
done
ffmpeg -loglevel error -y -i col-fa.srt.png -i col-fa-no-marks.srt.png -i col-fa.vtt.png -filter_complex hstack=3 sheet.png
# the marks must change what VLC draws (without them VLC puts the full stop on the right of a Persian line)
h() { ffmpeg -loglevel error -i "$1" -f md5 - 2>/dev/null; }
if [ "$(h f2-fa.srt.png)" = "$(h f2-fa-no-marks.srt.png)" ]; then
  echo "FAIL the right-to-left marks change nothing in VLC"; fail=1
else
  echo "PASS the right-to-left marks change how VLC lays out Persian (see $OUT/sheet.png: left column with marks, middle without, right VTT)"
fi
exit $fail
