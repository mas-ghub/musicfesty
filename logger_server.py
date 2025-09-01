from flask import Flask, send_from_directory, request, make_response
from datetime import datetime
import os

BASE_DIR = os.path.abspath(r"C:\Users\mark\Documents\MusicFesty")

app = Flask(__name__, static_folder=None)

@app.before_request
def trace_request():
    print(f"[TRACE] {request.method} {request.path} | {request.remote_addr} | Headers: {dict(request.headers)}")

# 🔹 Capture full asset list from SW for timeline alignment
@app.route('/log_asset_list')
def log_asset_list():
    asset_list = request.args.get('list', '[]')
    print(f"[ASSET LIST] {datetime.now().isoformat()} | {request.remote_addr} | {asset_list}")
    return '', 204

@app.route('/log_sw')
def log_sw():
    msg = request.args.get('msg', '')
    print(msg)
    return '', 204

# 🔹 Serve files with logging and iOS‑friendly headers
@app.route('/', defaults={'path': 'index.html'})
@app.route('/<path:path>')
def serve_file(path):
    safe_path = os.path.normpath(path).lstrip(os.sep)
    full_path = os.path.join(BASE_DIR, safe_path)

    if os.path.isfile(full_path):
        start_time = datetime.now()
        print(f"[START] {safe_path} | {request.remote_addr} | {request.method} | {start_time.isoformat()}")

        resp = make_response(send_from_directory(os.path.dirname(full_path), os.path.basename(full_path)))
        # Set Content-Length if possible
        try:
            resp.headers['Content-Length'] = os.path.getsize(full_path)
        except OSError:
            pass
        resp.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
        resp.headers['Connection'] = 'keep-alive'

        end_time = datetime.now()
        elapsed_ms = (end_time - start_time).total_seconds() * 1000
        print(f"[END]   {safe_path} | {end_time.isoformat()} | {elapsed_ms:.1f} ms")

        return resp
    else:
        print(f"[404]   {safe_path} | {request.remote_addr} | {datetime.now().isoformat()}")
        return f"File not found: {safe_path}", 404

# 🔹 Always‑fresh manifest route
@app.route('/asset-manifest.json')
def asset_manifest():
    path = os.path.join(BASE_DIR, 'asset-manifest.json')
    if os.path.isfile(path):
        resp = make_response(send_from_directory(BASE_DIR, 'asset-manifest.json'))
        try:
            resp.headers['Content-Length'] = os.path.getsize(path)
        except OSError:
            pass
        resp.headers['Cache-Control'] = 'no-store'
        resp.headers['Connection'] = 'keep-alive'
        return resp
    else:
        return "Manifest not found", 404

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=8000, threaded=True, use_reloader=False)
