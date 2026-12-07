/**
 * Writes docs/vlc-check/: a 12 second test video and subtitle files made with the app's own SRT/VTT writers,
 * so the right-to-left behaviour and the timing can be checked by eye in VLC. Run: npm run vlc-pack
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { toSrt, toVtt } from '../src/lib/subtitles.ts'

const fa = [
  { id: 1, start: 1, end: 3.5, text: 'سلام، خوش آمدید.' },
  { id: 2, start: 4, end: 6.5, text: 'اسم شما چیست؟' },
  { id: 3, start: 7, end: 9.5, text: 'ساعت 10:30 شروع می‌شود?' },
  { id: 4, start: 10, end: 12, text: 'قیمت: 250 هزار تومان\nVLC و Chrome هر دو درست‌اند.' },
]
const en = [
  { id: 1, start: 1, end: 3.5, text: 'Hello, welcome.' },
  { id: 2, start: 4, end: 6.5, text: 'What is your name?' },
  { id: 3, start: 7, end: 9.5, text: 'It starts at 10:30?' },
  { id: 4, start: 10, end: 12, text: 'The price: 250 thousand tomans\nVLC and Chrome both work.' },
]
const dir = new URL('../docs/vlc-check/', import.meta.url)
mkdirSync(dir, { recursive: true })
const w = (name: string, body: string) => writeFileSync(new URL(name, dir), body)
w('vlc-test.fa.srt', toSrt(fa, true))
w('vlc-test.fa.vtt', toVtt(fa, true))
w('vlc-test.en.srt', toSrt(en, false))
w('vlc-test.en.vtt', toVtt(en, false))
w('vlc-test.fa-no-marks.srt', toSrt(fa, false)) // for comparison only: what Persian looks like WITHOUT the RTL marks
// 12 s of dark blue with a short beep at the start of every subtitle, so timing can be judged by ear as well
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x1d2b4f:s=640x360:r=25:d=12', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=44100:duration=12', '-af', "volume='if(lt(mod(t,3),0.15)*gte(t,1),1,0)':eval=frame", '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', new URL('vlc-test.mp4', dir).pathname])
console.log('written to docs/vlc-check/')
