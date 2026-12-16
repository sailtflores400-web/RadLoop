"""Regression tests with a localhost stub and disposable files. Python standard library only."""
import http.server
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest

ROOT=Path(__file__).resolve().parents[1]

class Stub(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def do_POST(self):
        q=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path!='/v1/chat/completions' or q.get('response_format',{}).get('type')!='json_schema':
            self.send_error(400)
            return
        positive='已对照4月右肺上叶结节' in q['messages'][-1]['content']
        quote='本次已对照4月右肺上叶结节。' if positive else '本次未评价4月右肺上叶结节。'
        mode=self.server.mode
        msg=dict(quote='其他目标' if mode=='quote' else quote,evaluated=positive if mode!='negate' else not positive)
        data=dict(model='other' if mode=='model' else q['model'],choices=[
            dict(finish_reason='length' if mode=='length' else 'stop',message=dict(content=json.dumps(msg)))])
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

class Kit(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server=http.server.HTTPServer(('127.0.0.1',0),Stub)
        cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(2)

    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path=Path(temp.name)
        for name in ['fixtures','scripts','checks']:
            shutil.copytree(ROOT/name,self.path/name)
        self.env={'PATH':os.environ.get('PATH','/usr/bin:/bin'),'LANG':'C.UTF-8',
                  'RADLOOP_PROBE_PORT':str(self.server.server_port)}

    def cmd(self,*args,ok=True):
        p=subprocess.run(args,cwd=self.path,env=self.env,capture_output=True,timeout=10)
        self.assertEqual(p.returncode==0,ok, str(args))
        if not ok:
            self.assertNotIn(b'Traceback',p.stderr)

    def test_init_twice(self):
        self.cmd('bash','scripts/db.sh','init')
        cfg=self.path/'.local/db.env'
        before=cfg.read_bytes()
        self.assertTrue(before)
        self.cmd('bash','scripts/db.sh','init')
        self.assertEqual(cfg.read_bytes(),before)

    def test_empty_config(self):
        (self.path/'.local').mkdir()
        (self.path/'.local/db.env').touch()
        self.cmd('bash','scripts/db.sh','init',ok=False)

    def test_host_query_stub(self):
        self.cmd('bash','scripts/db.sh','init')
        self.env['PATH']=str(self.path)+':'+self.env['PATH']
        fake=self.path/'psql'
        fake.write_text('#!/bin/sh\necho "radloop|radloop_app|f|f|f"\n')
        fake.chmod(0o700)
        self.cmd('bash','scripts/db.sh','host-check')
        fake.write_text('#!/bin/sh\necho "other|radloop_app|f|f|f"\n')
        self.cmd('bash','scripts/db.sh','host-check',ok=False)

    def test_missing_evidence(self):
        p=self.path/'fixtures/main/03.json'
        v=json.loads(p.read_text(encoding='utf8'))
        v['document']['text']='建议2027年3月复查胸部CT，重点对照右肺上叶结节。'
        p.write_text(json.dumps(v))
        self.cmd(sys.executable,'checks/check_fixtures.py',ok=False)

    def test_no_snapshot(self):
        p=self.path/'fixtures/main/02.json'
        v=json.loads(p.read_text(encoding='utf8'))
        v['task_register']=[]
        p.write_text(json.dumps(v))
        self.cmd(sys.executable,'checks/check_fixtures.py',ok=False)

    def probe(self,mode):
        self.server.mode=mode
        self.cmd(sys.executable,'scripts/probe.py',ok=mode=='ok')

    def test_valid(self): self.probe('ok')
    def test_wrong_identity(self): self.probe('model')
    def test_truncated(self): self.probe('length')
    def test_reversed(self): self.probe('negate')
    def test_wrong_quote(self): self.probe('quote')

if __name__=='__main__':
    unittest.main(verbosity=2)
