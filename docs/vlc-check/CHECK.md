# VLC check (about 3 minutes, by hand)

This is the one item of the "Done when" list that only a person can tick: how the subtitle files look in **VLC**.
The files here were made with NationSub's own SRT/VTT writers (`npm run vlc-pack`).

## How

1. Put all the files of this folder in one folder on your computer (download the folder from GitHub with *Code → Download ZIP*).
2. Open `vlc-test.mp4` in VLC. It is a 12 second blue video with a short beep when each subtitle should appear.
3. Subtitle menu → *Sub Track* → pick `vlc-test.fa.srt` (VLC also finds the other files by name).

## What you should see (Persian, `vlc-test.fa.srt`)

| Time | Subtitle | Check |
| --- | --- | --- |
| 0:01 – 0:03.5 | سلام، خوش آمدید. | text reads right to left, the full stop `.` is at the **left end** |
| 0:04 – 0:06.5 | اسم شما چیست؟ | the question mark `؟` is at the **left end** (end of the sentence) |
| 0:07 – 0:09.5 | ساعت 10:30 شروع می‌شود? | `10:30` stays in the right order and the `?` is at the **left end** |
| 0:10 – 0:12 | two lines: قیمت: 250 هزار تومان / VLC و Chrome هر دو درست‌اند. | each line right to left, numbers and the English words stay readable |

Timing: each subtitle must appear together with its beep and disappear 2.5 seconds later (the last one at 0:12).

## Compare

- `vlc-test.fa-no-marks.srt` is the same text **without** the invisible right-to-left marks. If it shows punctuation on the wrong side while `vlc-test.fa.srt` is right, the marks are doing their job.
- `vlc-test.en.srt` is an English control: left to right, correct timing.
- `.vtt` files: drag one onto the VLC window to try the other format.

## Tell me

Write down (or screenshot) anything that looks wrong: which subtitle, and which side the punctuation or numbers are on. If `vlc-test.fa.srt` is wrong, the fix is in `src/lib/subtitles.ts` (`rtlLines`).
