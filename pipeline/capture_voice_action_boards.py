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
OUT_DIR = os.path.join(ROOT_DIR, 'tests', 'visual_review', 'voice_actions')
ARTIFACT_DIR = r"C:\Users\rv941\.gemini\antigravity\brain\3bc88549-d3c8-46f5-aa22-f916bf21a53a"
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(ARTIFACT_DIR, exist_ok=True)


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)

    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, format, *args):
        pass


async def capture_all_cdp(tasks):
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

        for task in tasks:
            url = f"http://127.0.0.1:{PORT}/tests/capture_voice_actions.html?{task['query']}"
            print(f"Loading {task['name']}...")
            await send_cmd('Page.navigate', {'url': url})

            ready = False
            for _ in range(40):
                await asyncio.sleep(0.25)
                res = await send_cmd('Runtime.evaluate', {'expression': 'Boolean(window.__captureReady)'})
                if res.get('result', {}).get('value') is True:
                    ready = True
                    break

            if not ready:
                err = await send_cmd('Runtime.evaluate', {'expression': 'window.__captureError'})
                print(f"Warning: captureReady timeout for {task['name']}, err: {err}")

            selector = '#stage2d' if 'mode=2d' in task['query'] else '#stage'
            node_res = await send_cmd('DOM.getDocument')
            root_node_id = node_res['root']['nodeId']
            node_id_res = await send_cmd('DOM.querySelector', {'nodeId': root_node_id, 'selector': selector})
            node_id = node_id_res.get('nodeId')

            clip = None
            if node_id:
                box = await send_cmd('DOM.getBoxModel', {'nodeId': node_id})
                if 'model' in box:
                    content = box['model']['content']
                    x = min(content[0], content[6])
                    y = min(content[1], content[3])
                    w = max(content[2], content[4]) - x
                    h = max(content[5], content[7]) - y
                    clip = {'x': x, 'y': y, 'width': w, 'height': h, 'scale': 1}

            shot_params = {'format': 'png'}
            if clip:
                shot_params['clip'] = clip
            shot = await send_cmd('Page.captureScreenshot', shot_params)
            img_data = base64.b64decode(shot['data'])
            out_path = os.path.join(OUT_DIR, task['filename'])
            with open(out_path, 'wb') as f:
                f.write(img_data)
            print(f"Saved {out_path} ({len(img_data)} bytes)")


def build_comparison_board(title, panels, output_path):
    card_w = 260
    card_h = 340
    cols = len(panels[0])
    rows = len(panels)
    pad = 16
    header_h = 60

    total_w = cols * card_w + (cols + 1) * pad
    total_h = header_h + rows * card_h + (rows + 1) * pad

    board = Image.new('RGB', (total_w, total_h), (24, 25, 34))
    draw = ImageDraw.Draw(board)

    try:
        font_title = ImageFont.truetype("arial.ttf", 26)
        font_label = ImageFont.truetype("arial.ttf", 16)
        font_sub = ImageFont.truetype("arial.ttf", 12)
    except Exception:
        font_title = ImageFont.load_default()
        font_label = ImageFont.load_default()
        font_sub = ImageFont.load_default()

    draw.text((pad, 16), title, fill=(245, 245, 250), font=font_title)

    for r_idx, row in enumerate(panels):
        for c_idx, cell in enumerate(row):
            x = pad + c_idx * (card_w + pad)
            y = header_h + pad + r_idx * (card_h + pad)

            draw.rectangle([x, y, x + card_w, y + card_h], fill=(36, 38, 50), outline=(56, 58, 76), width=1)

            img_path = cell.get('path')
            if img_path and os.path.exists(img_path):
                img = Image.open(img_path)
                aspect = img.width / img.height
                target_h = card_h - 52
                target_w = int(target_h * aspect)
                if target_w > card_w - 12:
                    target_w = card_w - 12
                    target_h = int(target_w / aspect)
                img_res = img.resize((target_w, target_h), Image.Resampling.LANCZOS)
                ox = x + (card_w - target_w) // 2
                oy = y + 8 + (card_h - 52 - target_h) // 2
                board.paste(img_res, (ox, oy))

            lbl = cell.get('label', '')
            sub = cell.get('sub', '')
            draw.text((x + 10, y + card_h - 40), lbl, fill=(235, 235, 240), font=font_label)
            if sub:
                draw.text((x + 10, y + card_h - 20), sub, fill=(160, 165, 185), font=font_sub)

    board.save(output_path, 'PNG')
    print(f"Generated comparison board: {output_path} ({os.path.getsize(output_path)} bytes)")


def main():
    server = socketserver.TCPServer(('127.0.0.1', PORT), Handler)
    st = threading.Thread(target=server.serve_forever, daemon=True)
    st.start()
    print(f"HTTP server running on port {PORT}")

    chrome_proc = None
    chrome_path = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
    if not os.path.exists(chrome_path):
        chrome_path = r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
    if not os.path.exists(chrome_path):
        chrome_path = "chrome"

    user_data = os.path.join(ROOT_DIR, 'work', 'chrome_cdp_profile')
    os.makedirs(user_data, exist_ok=True)
    cmd = [
        chrome_path,
        f'--remote-debugging-port={CDP_PORT}',
        f'--user-data-dir={user_data}',
        '--no-first-run',
        '--no-default-browser-check',
        '--headless=new',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--window-size=1200,900',
        'about:blank'
    ]
    print("Launching Chrome...")
    chrome_proc = subprocess.Popen(cmd)

    try:
        tasks = [
            # Seraphina Facial Emotions
            {'name': 'Seraphina Neutral', 'query': 'model=seraphina&view=face&expr=neutral', 'filename': 'seraphina_face_neutral.png'},
            {'name': 'Seraphina Smile', 'query': 'model=seraphina&view=face&expr=smile', 'filename': 'seraphina_face_smile.png'},
            {'name': 'Seraphina Blush', 'query': 'model=seraphina&view=face&expr=blush', 'filename': 'seraphina_face_blush.png'},
            {'name': 'Seraphina Shy', 'query': 'model=seraphina&view=face&expr=shy', 'filename': 'seraphina_face_shy.png'},
            {'name': 'Seraphina Wink', 'query': 'model=seraphina&view=face&expr=wink', 'filename': 'seraphina_face_wink.png'},
            {'name': 'Seraphina Surprised', 'query': 'model=seraphina&view=face&expr=surprised', 'filename': 'seraphina_face_surprised.png'},
            {'name': 'Seraphina Pout', 'query': 'model=seraphina&view=face&expr=pout', 'filename': 'seraphina_face_pout.png'},
            {'name': 'Seraphina Lip Sync', 'query': 'model=seraphina&view=face&expr=smile&mouth=0.8', 'filename': 'seraphina_face_lipsync.png'},

            # Crimson Facial Emotions
            {'name': 'Crimson Neutral', 'query': 'model=gothic_red&view=face&expr=neutral', 'filename': 'crimson_face_neutral.png'},
            {'name': 'Crimson Smile', 'query': 'model=gothic_red&view=face&expr=smile', 'filename': 'crimson_face_smile.png'},
            {'name': 'Crimson Blush', 'query': 'model=gothic_red&view=face&expr=blush', 'filename': 'crimson_face_blush.png'},
            {'name': 'Crimson Shy', 'query': 'model=gothic_red&view=face&expr=shy', 'filename': 'crimson_face_shy.png'},
            {'name': 'Crimson Wink', 'query': 'model=gothic_red&view=face&expr=wink', 'filename': 'crimson_face_wink.png'},
            {'name': 'Crimson Surprised', 'query': 'model=gothic_red&view=face&expr=surprised', 'filename': 'crimson_face_surprised.png'},
            {'name': 'Crimson Pout', 'query': 'model=gothic_red&view=face&expr=pout', 'filename': 'crimson_face_pout.png'},
            {'name': 'Crimson Lip Sync', 'query': 'model=gothic_red&view=face&expr=smile&mouth=0.8', 'filename': 'crimson_face_lipsync.png'},

            # Seraphina Gestures & Movements
            {'name': 'Seraphina Bow', 'query': 'model=seraphina&view=front&action=bow&time=1.8', 'filename': 'seraphina_action_bow.png'},
            {'name': 'Seraphina Stretch', 'query': 'model=seraphina&view=front&action=stretch&time=1.5', 'filename': 'seraphina_action_stretch.png'},
            {'name': 'Seraphina Heart', 'query': 'model=seraphina&view=front&action=heart_pose&time=1.5', 'filename': 'seraphina_action_heart.png'},
            {'name': 'Seraphina Turn Away', 'query': 'model=seraphina&view=front&action=turn_away&time=1.4', 'filename': 'seraphina_action_turnaway.png'},
            {'name': 'Seraphina Look Back', 'query': 'model=seraphina&view=front&action=look_back&time=1.5', 'filename': 'seraphina_action_lookback.png'},
            {'name': 'Seraphina Victory', 'query': 'model=seraphina&view=front&action=victory&time=1.2', 'filename': 'seraphina_action_victory.png'},
            {'name': 'Seraphina Jump', 'query': 'model=seraphina&view=front&action=jump&time=1.2', 'filename': 'seraphina_action_jump.png'},
            {'name': 'Seraphina Pushup', 'query': 'model=seraphina&view=front&action=pushup&time=3.5', 'filename': 'seraphina_action_pushup.png'},

            # Crimson Gestures & Movements
            {'name': 'Crimson Bow', 'query': 'model=gothic_red&view=front&action=bow&time=1.8', 'filename': 'crimson_action_bow.png'},
            {'name': 'Crimson Stretch', 'query': 'model=gothic_red&view=front&action=stretch&time=1.5', 'filename': 'crimson_action_stretch.png'},
            {'name': 'Crimson Heart', 'query': 'model=gothic_red&view=front&action=heart_pose&time=1.5', 'filename': 'crimson_action_heart.png'},
            {'name': 'Crimson Turn Away', 'query': 'model=gothic_red&view=front&action=turn_away&time=1.4', 'filename': 'crimson_action_turnaway.png'},
            {'name': 'Crimson Look Back', 'query': 'model=gothic_red&view=front&action=look_back&time=1.5', 'filename': 'crimson_action_lookback.png'},
            {'name': 'Crimson Victory', 'query': 'model=gothic_red&view=front&action=victory&time=1.2', 'filename': 'crimson_action_victory.png'},
            {'name': 'Crimson Jump', 'query': 'model=gothic_red&view=front&action=jump&time=1.2', 'filename': 'crimson_action_jump.png'},
            {'name': 'Crimson Pushup', 'query': 'model=gothic_red&view=front&action=pushup&time=3.5', 'filename': 'crimson_action_pushup.png'},

            # 2D Renders
            {'name': '2D Seraphina Idle', 'query': 'mode=2d&model=seraphina&expr=blush', 'filename': 'seraphina_2d_blush.png'},
            {'name': '2D Crimson Idle', 'query': 'mode=2d&model=gothic_red&expr=blush', 'filename': 'crimson_2d_blush.png'},
            {'name': '2D Seraphina Speech', 'query': 'mode=2d&model=seraphina&mouth=0.8', 'filename': 'seraphina_2d_speech.png'},
            {'name': '2D Crimson Speech', 'query': 'mode=2d&model=gothic_red&mouth=0.8', 'filename': 'crimson_2d_speech.png'}
        ]

        asyncio.run(capture_all_cdp(tasks))

        # Build Composite Boards
        # 1. Voice Emotions & Lip Sync Matrix
        emotion_panels = [
            [
                {'path': os.path.join(OUT_DIR, 'seraphina_face_neutral.png'), 'label': 'Seraphina: Neutral', 'sub': 'Resting calm expression'},
                {'path': os.path.join(OUT_DIR, 'seraphina_face_smile.png'), 'label': 'Seraphina: Smile', 'sub': 'Mature warm smile'},
                {'path': os.path.join(OUT_DIR, 'seraphina_face_blush.png'), 'label': 'Seraphina: Blush', 'sub': 'Attached cheek blush shading'},
                {'path': os.path.join(OUT_DIR, 'seraphina_face_wink.png'), 'label': 'Seraphina: Wink', 'sub': 'Asymmetric left eye wink'}
            ],
            [
                {'path': os.path.join(OUT_DIR, 'seraphina_face_surprised.png'), 'label': 'Seraphina: Surprised', 'sub': 'Wide eyes & arched brows'},
                {'path': os.path.join(OUT_DIR, 'seraphina_face_pout.png'), 'label': 'Seraphina: Pout', 'sub': 'Teasing mock pout'},
                {'path': os.path.join(OUT_DIR, 'seraphina_face_lipsync.png'), 'label': 'Seraphina: Lip Sync', 'sub': 'Active speech mouthOpen 0.8'},
                {'path': os.path.join(OUT_DIR, 'seraphina_2d_blush.png'), 'label': 'Seraphina 2D: Blush', 'sub': 'Registered 2D face blush overlay'}
            ],
            [
                {'path': os.path.join(OUT_DIR, 'crimson_face_neutral.png'), 'label': 'Crimson: Neutral', 'sub': 'Poised gothic companion'},
                {'path': os.path.join(OUT_DIR, 'crimson_face_smile.png'), 'label': 'Crimson: Smile', 'sub': 'Lively energetic smile'},
                {'path': os.path.join(OUT_DIR, 'crimson_face_blush.png'), 'label': 'Crimson: Blush', 'sub': 'Attached cheek blush shading'},
                {'path': os.path.join(OUT_DIR, 'crimson_face_wink.png'), 'label': 'Crimson: Wink', 'sub': 'Asymmetric left eye wink'}
            ],
            [
                {'path': os.path.join(OUT_DIR, 'crimson_face_surprised.png'), 'label': 'Crimson: Surprised', 'sub': 'Expressive dramatic surprise'},
                {'path': os.path.join(OUT_DIR, 'crimson_face_pout.png'), 'label': 'Crimson: Pout', 'sub': 'Playful theatrical pout'},
                {'path': os.path.join(OUT_DIR, 'crimson_face_lipsync.png'), 'label': 'Crimson: Lip Sync', 'sub': 'Active speech mouthOpen 0.8'},
                {'path': os.path.join(OUT_DIR, 'crimson_2d_blush.png'), 'label': 'Crimson 2D: Blush', 'sub': 'Registered 2D face blush overlay'}
            ]
        ]
        board1 = os.path.join(OUT_DIR, 'voice_emotions_lipsync_matrix.png')
        build_comparison_board('VOICE EMOTIONS & LIP-SYNC MATRIX (SERAPHINA & CRIMSON)', emotion_panels, board1)

        # 2. Seraphina Gestures & Physical Actions
        seraphina_panels = [
            [
                {'path': os.path.join(OUT_DIR, 'seraphina_action_bow.png'), 'label': 'Bow', 'sub': 'Controlled torso incline (t=1.8s)'},
                {'path': os.path.join(OUT_DIR, 'seraphina_action_stretch.png'), 'label': 'Stretch', 'sub': 'Overhead reach & side lean'},
                {'path': os.path.join(OUT_DIR, 'seraphina_action_heart.png'), 'label': 'Heart Pose', 'sub': 'Hands at chest forming heart'},
                {'path': os.path.join(OUT_DIR, 'seraphina_action_victory.png'), 'label': 'Victory', 'sub': 'Celebratory fist pump'}
            ],
            [
                {'path': os.path.join(OUT_DIR, 'seraphina_action_turnaway.png'), 'label': 'Turn Away', 'sub': 'Folded arms turn-away (ignore)'},
                {'path': os.path.join(OUT_DIR, 'seraphina_action_lookback.png'), 'label': 'Look Back', 'sub': 'Head twist over shoulder'},
                {'path': os.path.join(OUT_DIR, 'seraphina_action_jump.png'), 'label': 'Jump', 'sub': 'Airborne apex arc & recovery'},
                {'path': os.path.join(OUT_DIR, 'seraphina_action_pushup.png'), 'label': 'Push-up', 'sub': 'Floor plank & controlled press'}
            ]
        ]
        board2 = os.path.join(OUT_DIR, 'seraphina_voice_actions_comparison.png')
        build_comparison_board('SERAPHINA — VOICE GESTURES & PHYSICAL ROUTINES', seraphina_panels, board2)

        # 3. Crimson Gestures & Physical Actions
        crimson_panels = [
            [
                {'path': os.path.join(OUT_DIR, 'crimson_action_bow.png'), 'label': 'Bow', 'sub': 'Controlled torso incline (t=1.8s)'},
                {'path': os.path.join(OUT_DIR, 'crimson_action_stretch.png'), 'label': 'Stretch', 'sub': 'Overhead reach & side lean'},
                {'path': os.path.join(OUT_DIR, 'crimson_action_heart.png'), 'label': 'Heart Pose', 'sub': 'Hands at chest forming heart'},
                {'path': os.path.join(OUT_DIR, 'crimson_action_victory.png'), 'label': 'Victory', 'sub': 'Celebratory fist pump'}
            ],
            [
                {'path': os.path.join(OUT_DIR, 'crimson_action_turnaway.png'), 'label': 'Turn Away', 'sub': 'Folded arms turn-away (ignore)'},
                {'path': os.path.join(OUT_DIR, 'crimson_action_lookback.png'), 'label': 'Look Back', 'sub': 'Head twist over shoulder'},
                {'path': os.path.join(OUT_DIR, 'crimson_action_jump.png'), 'label': 'Jump', 'sub': 'Airborne apex arc & recovery'},
                {'path': os.path.join(OUT_DIR, 'crimson_action_pushup.png'), 'label': 'Push-up', 'sub': 'Floor plank & controlled press'}
            ]
        ]
        board3 = os.path.join(OUT_DIR, 'crimson_voice_actions_comparison.png')
        build_comparison_board('CRIMSON — VOICE GESTURES & PHYSICAL ROUTINES', crimson_panels, board3)

        # Copy to artifact directory
        for b in [board1, board2, board3]:
            dest = os.path.join(ARTIFACT_DIR, os.path.basename(b))
            shutil.copy2(b, dest)
            print(f"Copied {os.path.basename(b)} to artifact directory: {dest}")

        print("\nAll review comparison boards captured and generated successfully!")

    finally:
        if chrome_proc:
            chrome_proc.terminate()
            chrome_proc.wait()
        server.shutdown()


if __name__ == '__main__':
    main()

