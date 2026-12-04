import os, subprocess, sys, tempfile, time, json, urllib.request, urllib.error, socket
from pathlib import Path
with tempfile.TemporaryDirectory() as d:
    with socket.socket() as s:
        s.bind(("127.0.0.1",0)); port=s.getsockname()[1]
    token="test-notification-"+"x"*40
    general="test-general-"+"y"*40
    env=dict(os.environ,PORT=str(port),LINJIAN_HOST="127.0.0.1",LINJIAN_TOKEN=general,LINJIAN_NOTIFICATION_TOKEN=token,LINJIAN_NOTIFICATION_DEVICE="test-phone",LINJIAN_DATA_DIR=d)
    p=subprocess.Popen([sys.executable,"server/linjian_server.py"],env=env)
    def request(path, body=None, headers=None):
        req=urllib.request.Request(f"http://127.0.0.1:{port}"+path,data=None if body is None else json.dumps(body).encode(),headers={"Content-Type":"application/json",**(headers or {})})
        try:
            with urllib.request.urlopen(req,timeout=3) as r: return r.status,json.load(r)
        except urllib.error.HTTPError as e: return e.code,json.load(e)
    try:
        for _ in range(50):
            try:
                if request("/health")[0]==200: break
            except OSError: time.sleep(.1)
        else: raise RuntimeError("server startup failed")
        h={"X-Notification-Token":token}
        path="/api/notifications/send"
        body={"title":"Test","message":"Ordinary notification"}
        assert request(path,body)[0]==403
        assert request(path,{**body,"device_id":"other"},h)[0]==400
        assert request(path,body,h)[0]==200
        assert request(path,body,h)[0]==429
        assert request("/api/poll?device_id=other",headers={"X-Auth-Token":general})[1]["command"] is None
        cmd=request("/api/poll?device_id=test-phone",headers={"X-Auth-Token":general})[1]["command"]
        assert cmd["action"]=="send_notification" and cmd["payload"]==body
        assert request("/api/command",{"action":"noop"},h)[0]==403
        print("Notification queue integration passed; no real phone used.")
    finally:
        p.terminate(); p.wait(timeout=5)
