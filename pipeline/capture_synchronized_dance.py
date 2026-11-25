import asyncio
import base64
import http.server
import json
import os
import shutil
import socketserver
import subprocess
import threading
import time
import urllib.request
import websockets
from PIL import Image, ImageDraw, ImageFont

PORT = 8999
CDP_PORT = 9222
ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT_DIR = os.path.join(ROOT_DIR, 'tests', 'visual_review', 'dance_sync')
ARTIFACT_DIR = r"C:\Users\rv941\.gemini\antigravity\brain\3bc88549-d3c8-46f5-aa22-f916bf21a53a"
os.makedirs(OUT_DIR, exist_ok=True)

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()
    def log_message(self, format, *args):
        pass


async def capture_all_cdp(timestamps):
    ws_url = None
    for _ in range(30):
        try:
            tabs = json.loads(urllib.request.urlopen(f'http://127.0.0.1:{CDP_PORT}/json').read())
            if tabs:
                ws_url = tabs[0]['webSocketDebuggerUrl']
                break
        except Exception:
            await asyncio.sleep(0.3)
    if not ws_url:
        raise RuntimeError("Failed to connect to Chrome CDP")

    print(f"Connected to Chrome CDP: {ws_url}")

    async with websockets.connect(ws_url, max_size=50 * 1024 * 1024) as ws:
        msg_id = 1

        async def send_cmd(method, params=None):
            nonlocal msg_id
            cur_id = msg_id
            msg_id += 1
            payload = {'id': cur_id, 'method': method}
            if params:
                payload['params'] = params
            await ws.send(json.dumps(payload))
            while True:
                resp = json.loads(await ws.recv())
                if resp.get('id') == cur_id:
                    return resp.get('result', {})

        await send_cmd('Page.enable')
        await send_cmd('Runtime.enable')

        # 1. Full-body synchronized comparisons
        model_timestamps = {
            'seraphina': [0.5, 2.5, 5.5, 6.8, 7.2, 7.5, 9.5],
            'gothic_red': [0.5, 2.5, 5.5, 7.62, 8.15, 8.64, 9.5]
        }
        for model in ['seraphina', 'gothic_red']:
            for ts in model_timestamps[model]:
                url = f"http://127.0.0.1:{PORT}/tests/reference-dance.html?model={model}&time={ts}"
                print(f"Navigating to {model} at {ts}s...")
                await send_cmd('Page.navigate', {'url': url})

                ready = False
                for _ in range(60):
                    await asyncio.sleep(0.2)
                    eval_res = await send_cmd('Runtime.evaluate', {'expression': 'document.title'})
                    title = eval_res.get('result', {}).get('value', '')
                    if title == 'SYNC_COMPLETE':
                        verify_js = '''(() => {
                            const sc = document.querySelector('#source');
                            const rc = document.querySelector('#rig');
                            if (!sc || !rc) return { s: 0, r: 0 };
                            const sCtx = sc.getContext('2d');
                            const sData = sCtx.getImageData(0, 0, sc.width, sc.height).data;
                            let sCount = 0;
                            for (let i = 3; i < sData.length; i += 4) {
                                if (sData[i] > 10) sCount++;
                            }
                            return { s: sCount, r: 1 };
                        })()'''
                        chk = await send_cmd('Runtime.evaluate', {'expression': verify_js, 'returnByValue': True})
                        counts = chk.get('result', {}).get('value', {})
                        if counts.get('s', 0) > 2000:
                            ready = True
                            print(f"  Canvas verified painted: 2D non-transparent pixels = {counts.get('s')}")
                            break
                        else:
                            print(f"  Waiting for 2D canvas pixels ({counts.get('s', 0)})...")

                if not ready:
                    print(f"  WARNING: Timeout waiting for {model} at {ts}s")

                await asyncio.sleep(0.15)

                # Get bounding box of <main> to capture uncropped
                box_js = '''(() => {
                    const m = document.querySelector('main');
                    if (!m) return null;
                    const r = m.getBoundingClientRect();
                    return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) };
                })()'''
                box_res = await send_cmd('Runtime.evaluate', {'expression': box_js, 'returnByValue': True})
                clip_box = box_res.get('result', {}).get('value')
                
                params = {'format': 'png'}
                if clip_box and clip_box['width'] > 0 and clip_box['height'] > 0:
                    params['clip'] = {
                        'x': clip_box['x'] - 8,
                        'y': clip_box['y'] - 8,
                        'width': clip_box['width'] + 16,
                        'height': clip_box['height'] + 16,
                        'scale': 1.0
                    }

                shot = await send_cmd('Page.captureScreenshot', params)
                img_data = base64.b64decode(shot['data'])
                out_fn = f"{model}_dance_{ts}s.png"
                out_path = os.path.join(OUT_DIR, out_fn)
                with open(out_path, 'wb') as f:
                    f.write(img_data)
                print(f"  Saved uncropped {out_fn} ({len(img_data)} bytes)")

        # 2. Facial close-ups during dancing (silent vs speaking with mouth=0.8)
        for model in ['seraphina', 'gothic_red']:
            for mode, mouth in [('silent', 0.0), ('speaking', 0.8)]:
                url = f"http://127.0.0.1:{PORT}/tests/reference-dance.html?model={model}&time=5.5&closeup=1&mouth={mouth}"
                print(f"Navigating to {model} closeup ({mode}, mouth={mouth})...")
                await send_cmd('Page.navigate', {'url': url})

                for _ in range(60):
                    await asyncio.sleep(0.2)
                    eval_res = await send_cmd('Runtime.evaluate', {'expression': 'document.title'})
                    if eval_res.get('result', {}).get('value', '') == 'SYNC_COMPLETE':
                        break

                await asyncio.sleep(0.15)
                rig_box_js = '''(() => {
                    const r = document.querySelector('#rig').getBoundingClientRect();
                    return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) };
                })()'''
                rig_box_res = await send_cmd('Runtime.evaluate', {'expression': rig_box_js, 'returnByValue': True})
                rig_clip = rig_box_res.get('result', {}).get('value')

                params = {'format': 'png'}
                if rig_clip:
                    params['clip'] = {
                        'x': rig_clip['x'], 'y': rig_clip['y'],
                        'width': rig_clip['width'], 'height': rig_clip['height'],
                        'scale': 1.0
                    }

                shot = await send_cmd('Page.captureScreenshot', params)
                img_data = base64.b64decode(shot['data'])
                out_fn = f"{model}_dance_closeup_{mode}.png"
                out_path = os.path.join(OUT_DIR, out_fn)
                with open(out_path, 'wb') as f:
                    f.write(img_data)
                print(f"  Saved closeup {out_fn} ({len(img_data)} bytes)")


def build_board(model, timestamps, out_filename, title):
    panels = []
    descriptions = {
        0.5: "Intro step & arms (0.5s): Coordinated limb path and stable foot support",
        2.5: "Phrase entrance (2.5s): Bounded turn entry, natural knee hinge plane",
        5.5: "Waist phrase (5.5s): Crimson symmetric hands-on-hips (akimbo) / Seraphina raised-arm phrase",
        6.8: "Turn phrase entry (6.8s): 3Q torso profile, arms lowered beside body",
        7.2: "Turn resolution checkpoint (7.2s): Front-facing torso, arms resting straight down beside hips",
        7.5: "Turn phrase exit (7.5s): Front-facing torso, gentle low opening from hips",
        7.62: "Turn phrase entry (7.62s): Front-facing torso, arms lowered straight down beside body",
        8.15: "Turn apex (8.15s): 3Q turn, left arm down beside hip, right arm tucked across torso",
        8.64: "Signature gesture (8.64s): Left hand on waist/hip, right arm raised pointing forward/upward",
        9.5: "Waist gesture & finish (9.5s): Seraphina wrist against waist surface / Crimson gesture"
    }

    for t in timestamps:
        fn = f"{model}_dance_{t}s.png"
        path = os.path.join(OUT_DIR, fn)
        if os.path.exists(path):
            panel_im = Image.open(path)
            header_h = 36
            card = Image.new("RGBA", (panel_im.width, panel_im.height + header_h), (25, 27, 34, 255))
            draw = ImageDraw.Draw(card)
            draw.rectangle([0, 0, card.width, header_h], fill=(18, 20, 26, 255))
            desc = descriptions.get(t, f"Timestamp: {t}s (Synchronized 2D vs 3D)")
            draw.text((12, 10), desc, fill=(240, 240, 240, 255))
            card.paste(panel_im, (0, header_h))
            panels.append(card)

    if not panels:
        print("No panels for", model)
        return

    card_w = panels[0].width
    total_h = sum(p.height + 12 for p in panels) + 55
    board = Image.new("RGBA", (card_w, total_h), (20, 22, 28, 255))
    draw = ImageDraw.Draw(board)
    draw.text((16, 16), title, fill=(230, 235, 245, 255))
    
    y_off = 55
    for p in panels:
        board.paste(p, (0, y_off))
        y_off += p.height + 12
        
    final_path = os.path.join(ROOT_DIR, 'tests', 'visual_review', out_filename)
    board.save(final_path)
    print(f"Saved comparison board: {final_path} ({board.size})")
    
    if os.path.exists(ARTIFACT_DIR):
        artifact_path = os.path.join(ARTIFACT_DIR, out_filename)
        shutil.copy2(final_path, artifact_path)
        print(f"Copied to artifact dir: {artifact_path}")


def build_face_board():
    cards = []
    for model, name in [('seraphina', 'Seraphina'), ('gothic_red', 'Crimson (Gothic Red)')]:
        for mode, label in [('silent', 'Silent Dance (Neutral mouth, blinking/winking)'),
                            ('speaking', 'Speaking Dance (Speech Lip Sync, mouthOpenWeight=0.8)')]:
            fn = f"{model}_dance_closeup_{mode}.png"
            path = os.path.join(OUT_DIR, fn)
            if os.path.exists(path):
                im = Image.open(path)
                header_h = 32
                card = Image.new("RGBA", (im.width, im.height + header_h), (25, 27, 34, 255))
                draw = ImageDraw.Draw(card)
                draw.rectangle([0, 0, card.width, header_h], fill=(18, 20, 26, 255))
                draw.text((10, 8), f"{name} • {label}", fill=(240, 240, 240, 255))
                card.paste(im, (0, header_h))
                cards.append(card)

    if not cards:
        return

    w = cards[0].width * 2 + 16
    h = cards[0].height * 2 + 75
    board = Image.new("RGBA", (w, h), (20, 22, 28, 255))
    draw = ImageDraw.Draw(board)
    draw.text((16, 16), "Dance Facial Expression & Speech Lip Sync Validation (Silent vs Speaking)", fill=(230, 235, 245, 255))

    positions = [
        (0, 0), (cards[0].width + 16, 0),
        (0, cards[0].height + 16), (cards[0].width + 16, cards[0].height + 16)
    ]
    for card, (x, y) in zip(cards, positions):
        board.paste(card, (x, 55 + y))

    out_name = 'dance_facial_lipsync_comparison.png'
    final_path = os.path.join(ROOT_DIR, 'tests', 'visual_review', out_name)
    board.save(final_path)
    print(f"Saved facial comparison board: {final_path} ({board.size})")

    if os.path.exists(ARTIFACT_DIR):
        artifact_path = os.path.join(ARTIFACT_DIR, out_name)
        shutil.copy2(final_path, artifact_path)
        print(f"Copied facial comparison board to artifact dir: {artifact_path}")


def main():
    httpd = socketserver.TCPServer(('127.0.0.1', PORT), Handler)
    srv_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    srv_thread.start()
    print("HTTP server running on port", PORT)

    chrome_cmd = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        "--headless=new",
        "--use-gl=angle",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        f"--remote-debugging-port={CDP_PORT}",
        "--window-size=1024,800",
        "about:blank"
    ]
    proc = subprocess.Popen(chrome_cmd)
    seraphina_ts = [0.5, 2.5, 5.5, 6.8, 7.2, 7.5, 9.5]
    crimson_ts = [0.5, 2.5, 5.5, 7.62, 8.15, 8.64, 9.5]

    try:
        asyncio.run(capture_all_cdp(None))
    finally:
        proc.terminate()
        httpd.shutdown()

    build_board('seraphina', seraphina_ts, 'seraphina_dance_synchronized_comparison.png',
                'Seraphina: Synchronized 2D Reference vs Authored 3D Choreography (Turn 6.8s/7.2s/7.5s, Waist 9.5s)')
    build_board('gothic_red', crimson_ts, 'gothic_red_dance_synchronized_comparison.png',
                'Crimson (Gothic Red): Synchronized 2D Reference vs Authored 3D Choreography (Akimbo 5.5s, Turn 7.62s/8.15s/8.64s)')
    build_face_board()


if __name__ == '__main__':
    main()
