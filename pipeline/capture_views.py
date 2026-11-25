import http.server
import socketserver
import subprocess
import threading
import os
import sys

PORT = 8996
ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT_DIR = os.path.join(ROOT_DIR, 'tests', 'visual_review')
BEFORE_DIR = os.path.join(OUT_DIR, 'before')
os.makedirs(BEFORE_DIR, exist_ok=True)

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()
    def log_message(self, format, *args):
        pass

def capture(model, view, action, time_sec, out_filename):
    url = f"http://127.0.0.1:{PORT}/tests/capture_visual_review.html?model={model}&view={view}&action={action}&time={time_sec}"
    out_path = os.path.join(BEFORE_DIR, out_filename)
    chrome_cmd = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        "--headless=new",
        "--use-gl=angle",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        f"--screenshot={out_path}",
        "--window-size=600,800",
        "--virtual-time-budget=6000",
        url
    ]
    subprocess.run(chrome_cmd, capture_output=True, timeout=25)
    print(f"Captured {out_filename}: {os.path.exists(out_path)} ({os.path.getsize(out_path) if os.path.exists(out_path) else 0} bytes)")

def main():
    with socketserver.TCPServer(('127.0.0.1', PORT), Handler) as httpd:
        t = threading.Thread(target=httpd.serve_forever)
        t.daemon = True
        t.start()
        print("Server running on port", PORT)

        # Baseline Crimson views
        targets = [
            ('gothic_red', 'front', 'idle', 0.5, 'crimson_before_front.png'),
            ('gothic_red', 'three_quarter', 'idle', 0.5, 'crimson_before_three_quarter.png'),
            ('gothic_red', 'side', 'idle', 0.5, 'crimson_before_side.png'),
            ('gothic_red', 'back', 'idle', 0.5, 'crimson_before_back.png'),
            ('gothic_red', 'face_closeup', 'idle', 0.5, 'crimson_before_face_closeup.png'),
            ('gothic_red', 'outfit_closeup', 'idle', 0.5, 'crimson_before_outfit_closeup.png'),
            ('gothic_red', 'front', 'walk', 1.0, 'crimson_before_walk.png'),
            ('gothic_red', 'front', 'dance', 3.5, 'crimson_before_dance.png'),
            ('gothic_red', 'front', 'garden', 4.6, 'crimson_before_garden.png'),
            ('gothic_red', 'front', 'tea', 1.5, 'crimson_before_tea.png'),
            ('gothic_red', 'front', 'wave', 1.0, 'crimson_before_wave.png'),
            ('gothic_red', 'front', 'pout', 2.0, 'crimson_before_pout.png'),
            # Reference Seraphina views
            ('seraphina', 'front', 'idle', 0.5, 'seraphina_ref_front.png'),
            ('seraphina', 'face_closeup', 'idle', 0.5, 'seraphina_ref_face_closeup.png'),
            ('seraphina', 'outfit_closeup', 'idle', 0.5, 'seraphina_ref_outfit_closeup.png'),
            ('seraphina', 'front', 'dance', 3.5, 'seraphina_ref_dance.png'),
        ]

        for model, view, action, time_sec, filename in targets:
            capture(model, view, action, time_sec, filename)

        httpd.shutdown()
        print("All baseline captures complete.")

if __name__ == '__main__':
    main()

