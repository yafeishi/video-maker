"""Vertical composition. Preserve sync audio or build two clean dialogue tracks."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import hashlib, json, math, os, shutil, subprocess as sp, sys, tempfile, urllib.request

ROOT = Path(__file__).resolve().parents[2]
FILM = Path(sys.argv[1]).resolve()
OUT = FILM / 'out'
PLAN = json.loads((FILM / 'creator.json').read_text())
MODE = PLAN['mode']
brief_file = FILM / 'brief.json'
BRIEF = json.loads(brief_file.read_text()) if MODE == 'cards' and brief_file.exists() else {}
MAC = sys.platform == 'darwin'
FONT = os.getenv('STUDIO_FONT') or ('/System/Library/Fonts/Hiragino Sans GB.ttc' if MAC
        else str(ROOT / 'core/fonts/src/NotoSansSC[wght].ttf'))
EN_FONT = '/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf' if MAC else FONT
MCODE = Path(os.getenv('STUDIO_MCODE', Path.home() / '.minimax/bin/mcode-tools-cn'))
ASR = Path(os.getenv('STUDIO_ASR_PYTHON', ROOT / '.asr-venv/bin/python'))


def run(*args):
    return sp.check_output([str(x) for x in args], text=True).strip()


def ff(*args):
    run('ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-xerror', *args)


def probe(file):
    return json.loads(run('ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', file))


def audio_length(file):
    return float(probe(file)['format']['duration'])


def command(*args):
    # 不将连接器响应或带签名的 URL 写入任务日志。
    result = sp.run([MCODE, *args], capture_output=True, text=True, timeout=180)
    try:
        if result.returncode == 0:
            return json.loads(result.stdout[result.stdout.index('{'):])
    except ValueError:
        pass
    raise RuntimeError('MiniMax 调用失败，请检查 CLI 登录和额度')


def items(obj):
    if isinstance(obj, dict):
        if obj.get('node_id') or obj.get('file_id'):
            yield obj
        else:
            for val in obj.values():
                yield from items(val)
    elif isinstance(obj, list):
        for val in obj:
            yield from items(val)
    elif isinstance(obj, str) and obj.strip().startswith('{'):
        try:
            yield from items(json.loads(obj))
        except ValueError:
            pass


def voices(work, lang):
    cache = FILM / 'voices'
    cache.mkdir(exist_ok=True)
    pending, files = {}, []
    for i, s in enumerate(PLAN['shots']):
        voice = 'lovely_girl' if s['speaker'] == '泡芙' else ('English_FriendlyPerson' if lang == 'en' else 'male-qn-jingying')
        req = dict(text=s[lang], voice_id=voice, speed=1, pitch=0)
        if lang == 'en':
            req['language_boost'] = 'English'
        name = hashlib.sha256(json.dumps(req).encode()).hexdigest()[:24] + '.mp3'
        files.append(cache / name)
        if not files[-1].exists():
            pending[name] = dict(req, output_file=name)
    requests = list(pending.values())
    for i in range(0, len(requests), 10):
        group = requests[i:i+10]
        args = work / 'requests.json'
        args.write_text(json.dumps(dict(requests=group)))
        result = command('connector', 'call', 'connector__matrix__batch_text_to_audio', '--args-file', str(args))
        assets = list(items(result))
        for index, asset in enumerate(assets):
            name = Path(asset.get('output_file') or asset.get('file_name') or '').name
            # CLI 返回同名文件时，可能会在文件名后追加空格和序号。
            if ' (' in name:
                name = name.split(' (')[0] + '.mp3'
            if not name and len(assets) == len(group):
                name = group[index]['output_file']
            if name not in pending:
                continue
            url = command('get-asset-url', str(asset.get('node_id') or asset['file_id'])).get('download_url')
            if not url or not url.startswith('https://'):
                raise RuntimeError('MiniMax 未返回音频地址')
            try:
                urllib.request.urlretrieve(url, work / name)
            except Exception:
                raise RuntimeError('MiniMax 音频下载失败') from None
            audio_length(work / name)
            (work / name).replace(cache / name)
        if any(not (cache / req['output_file']).exists() for req in group):
            raise RuntimeError('MiniMax 返回音频文件名不完整，未混音')
    # 去掉 MiniMax 首尾的空白，保留句内表演停顿。
    trimmed = []
    for i, file in enumerate(files):
        dest = work / f'{lang}-{i}-trim.wav'
        start = 'silenceremove=start_periods=1:start_threshold=-48dB:start_duration=0.01:start_silence=0.04'
        ff('-i', file, '-af', f'{start},areverse,{start},areverse', dest)
        trimmed.append(dest)
    return trimmed


def narration(work):
    files = []
    if MAC:
        for i, shot in enumerate(PLAN['shots']):
            dest = work / f'{i}.aiff'
            sp.run(['say', '-v', 'Tingting', '-o', dest], input=shot['zh'], text=True, check=True)
            files.append(dest)
    else:
        run(sys.executable, ROOT / 'core/tts/tts_zh.py', FILM / 'lines.json', FILM / 'voices')
        files = [FILM / 'voices' / f's{i}.wav' for i in range(len(PLAN['shots']))]
    return files


def label(draw, text, y, size, color, lang, maxrows=2, stroke=6):
    for pt in range(size, 23, -3):
        font = ImageFont.truetype(EN_FONT if lang == 'en' else FONT, pt,
                                  index=2 if lang == 'zh' and FONT.endswith('GB.ttc') else 0)
        lines = ['']
        for word in (text.split() if lang == 'en' else text):
            candidate = (lines[-1] + (' ' if lang == 'en' else '') + word).strip()
            if draw.textlength(candidate, font=font) > 622:
                lines.append(word)
            else:
                lines[-1] = candidate
        if len(lines) > 1 and len(lines[-1]) < 3 and len(lines[-2]) > 4 and lang == 'zh':
            lines[-2], lines[-1] = lines[-2][:-3], lines[-2][-3:] + lines[-1]
        if len(lines) <= maxrows and all(draw.textlength(line, font=font) <= 622 for line in lines):
            draw.multiline_text((350, y), '\n'.join(lines), font=font, fill=color, anchor='mm',
                                align='center', stroke_width=stroke, stroke_fill='#211715', spacing=12)
            return
    raise ValueError('字幕过长，请拆句 ' + text[:15])


def graphic(file, lang, i):
    card = MODE == 'cards'
    s = PLAN['shots'][i]
    im = Image.new('RGBA', (720, 1280), '#10212a' if card else (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if card:
        for radius in range(100, 700, 65):
            d.ellipse((600-radius, 250-radius, 600+radius, 250+radius), outline='#1d3742', width=2)
        d.line((58, 360, 650, 360), fill='#90f9bd', width=3)
        label(d, f'{i+1:02}  /  {len(PLAN["shots"]):02}', 295, 38, '#90f9bd', lang, stroke=0)
        label(d, s[lang], 636, 75, '#f8f9f5', lang, 6, 0)
        watermark = (BRIEF.get('watermark') or '').strip()
        if watermark:
            label(d, watermark, 1040, 26, '#a9b9c5', lang, stroke=0)
    else:
        label(d, s[lang], 976, 48 if lang == 'zh' else 42,
              '#ffe577' if s['speaker'] == '泡芙' else '#fff9ed', lang, 3)
    if i == 0:
        label(d, PLAN['titleEn' if lang == 'en' else 'title'], 168, 52, '#fff5cc', lang, 3)
    im.save(file)


def stamp(t):
    sec, ms = divmod(round(t * 1000), 1000)
    return f'00:{sec//60:02}:{sec%60:02},{ms:03}'


def compose(work, lang, src):
    card = MODE == 'cards'
    files = narration(work) if card else voices(work, lang) if MODE == 'dub' else []
    audio = [audio_length(f) for f in files]
    durations = [s.get('enDuration', s['duration']) if lang == 'en' else s['duration'] for s in PLAN['shots']]
    if card:
        durations = [max(a+.2, d) for a, d in zip(audio, durations)]
    total = sum(durations)
    for i, (a, duration) in enumerate(zip(audio, durations)):
        if a > duration+.05:
            raise ValueError(f'{lang} 第 {i+1} 段配音 {a:.2f}s 超过 {duration:.2f}s，请退回改短或调整时长。录音已缓存。')
    args = ['-f', 'lavfi', '-i', 'color=c=black:s=720x1280:r=24:d=' + str(total)] if card else ['-i', src]
    filters = ['[0:v]fps=24,scale=720:1280,setsar=1,setpts=PTS-STARTPTS[v0]']
    t, cues, subs = 0, [], []
    for i, (s, duration) in enumerate(zip(PLAN['shots'], durations)):
        end = t + duration
        cues.append(dict(t0=t, t1=end, text=s[lang]))
        subs.append(f'{i+1}\n{stamp(t)} --> {stamp(end)}\n{s[lang]}\n')
        overlay = work / f'{lang}{i}.png'
        graphic(overlay, lang, i)
        args += ['-i', overlay]
        filters.append(f"[v{i}][{i+1}:v]overlay=enable='gte(t,{t:.3f})*lt(t,{end:.3f})'[v{i+1}]")
        t = end
    n = len(cues)
    if files:
        for i, (f, cue) in enumerate(zip(files, cues)):
            args += ['-i', f]
            filters.append(f'[{n+i+1}:a]aresample=48000,adelay={round(cue["t0"]*1000)}:all=1[a{i}]')
        filters.append(''.join(f'[a{i}]' for i in range(n)) + f'amix=inputs={n}:normalize=0,apad,alimiter=limit=0.83:level=0:latency=1[a]')
    else:
        filters.append('[0:a:0]aresample=48000,alimiter=limit=0.83:level=0:latency=1[a]')
    name = FILM.name + ('-en' if lang == 'en' else '')
    movie = work / (name + '.mp4')
    ff(*args, '-filter_complex', ';'.join(filters), '-map', f'[v{n}]', '-map', '[a]',
       '-t', str(total), '-c:v', 'libx264', '-crf', '17', '-preset', 'fast', '-pix_fmt', 'yuv420p',
       '-c:a', 'aac', '-ar', '48000', '-b:a', '192k', '-movflags', '+faststart', movie)
    (work / (name + '.srt')).write_text('\n'.join(subs))
    if lang == 'zh':
        (work / 'events.json').write_text(json.dumps(dict(dur=total, cues=cues, shots=cues)))
        ff('-i', movie, '-frames:v', '1', work / 'poster.jpg')
        ff('-i', movie, '-vf', 'crop=720:960:0:110', '-frames:v', '1', '-q:v', '2', work / 'cover-3x4.jpg')
    ff('-i', movie, '-f', 'null', '-')
    ff('-i', movie, '-vf', f'fps={8/total},scale=180:320,tile=4x2', '-frames:v', '1', work / f'{lang}-sheet.jpg')
    ff('-i', movie, '-vn', '-ac', '1', '-ar', '16000', work / f'{lang}.wav')
    import wave, numpy as np
    with wave.open(str(work / f'{lang}.wav')) as wav:
        samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype='<i2').astype(float)
    if samples.size < (total-.25)*16000 or np.max(np.abs(samples)) < 65:
        raise ValueError('音轨缺失、过短或近乎静音，请检查 ' + lang)
    report = dict(duration=round(float(probe(movie)['format']['duration']), 2), transcript=None,
                  peakDb=round(20*math.log10(np.max(np.abs(samples))/32768), 1))
    if ASR.is_file():
        try:
            result = sp.run([ASR, ROOT / 'studio/creator/transcribe.py', work / f'{lang}.wav', lang],
                            timeout=120, capture_output=True, text=True, check=True)
            report['transcript'] = json.loads(result.stdout.splitlines()[-1])
        except (sp.SubprocessError, ValueError, IndexError, OSError):
            print('本机转写不可用，请人工核对原声')
    return report


def main():
    if json.loads((FILM / 'status.json').read_text())['pipeline']['state'] != 'remix_approved':
        sys.exit('请先通过脚本审批 A')
    langs = ['zh', 'en'] if PLAN['puff'] else ['zh']
    if MODE == 'dub' and any(s.get('enDuration', s['duration']) != s['duration'] for s in PLAN['shots']):
        sys.exit('固定声线共用底片，每镜中英文时长必须相同')
    if '--check-voices' in sys.argv:
        if MODE != 'dub':
            sys.exit('仅固定配音可提前校验')
        with tempfile.TemporaryDirectory(dir=FILM) as d:
            for lang in langs:
                for i, file in enumerate(voices(Path(d), lang)):
                    if audio_length(file) > PLAN['shots'][i]['duration'] + .05:
                        sys.exit(f'VOICE_TOO_LONG {lang} {i + 1}')
        return
    sources = {}
    if MODE != 'cards':
        for lang in langs:
            src = FILM / 'raw' / ('zh.mp4' if MODE == 'dub' else lang + '.mp4')
            if not src.is_file():
                sys.exit('请导入原片 raw/' + src.name)
            info = probe(src)
            v = next(s for s in info['streams'] if s['codec_type'] == 'video')
            # Grok rounds portrait video to encoder block boundaries (e.g. 704 × 1280).
            if abs(v['width']/v['height'] - 9/16) > .014 or abs(float(v.get('duration', info['format']['duration'])) - PLAN['seconds']) > .25:
                sys.exit('原片需为对应时长的 9:16 竖屏，请检查 ' + src.name)
            if MODE != 'dub' and not any(s['codec_type'] == 'audio' for s in info['streams']):
                sys.exit('同期声原片没有音轨 ' + src.name)
            sources[lang] = src
    OUT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=FILM) as d:
        work = Path(d)
        qa = {}
        for lang in langs:
            print('制作并检查', lang)
            qa[lang] = compose(work, lang, sources.get(lang))
        (work / 'qa.json').write_text(json.dumps(qa, ensure_ascii=False, indent=2))
        (work / 'events.json').replace(FILM / 'events.json')
        for file in work.iterdir():
            if file.suffix in ['.mp4', '.srt', '.jpg'] or file.name in ('zh.wav','en.wav') or file.name == 'qa.json':
                file.replace(OUT / file.name)
        shutil.copyfile(OUT / 'poster.jpg', FILM / 'poster.jpg')
    print('完整解码通过，音轨有信号，请逐版听辨台词和检查口型。')


if __name__ == '__main__':
    main()
