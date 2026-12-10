#!/usr/bin/env python3
"""Real HTTP/Typst test; requires a dedicated, disposable ESS test installation."""
import os,sys,pathlib,subprocess,socket,secrets,time,json,urllib.request,urllib.error
base=pathlib.Path(sys.argv[1]).resolve()
if not (base/'.ess-test-installation').is_file():raise SystemExit('Refusing to run without .ess-test-installation marker in isolated ESS installation.')
admin=secrets.token_hex(32)
with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
url='http://127.0.0.1:'+str(port)
env=dict(os.environ,API_TOKEN=admin,HOST='127.0.0.1',PORT=str(port))
proc=None
def req(p,key=admin,method='GET',data=None,expect=200,raw=False):
 h={'Authorization':'Bearer '+key,'X-Forwarded-Proto':'https'}
 body=None
 if data is not None:h['Content-Type']='application/json';body=json.dumps(data).encode()
 q=urllib.request.Request(url+p,data=body,headers=h,method=method)
 for attempt in range(10):
  try:
   with urllib.request.urlopen(q,timeout=90) as r:status,out=r.status,r.read()
  except urllib.error.HTTPError as e:status,out=e.code,e.read()
  if status==409 and expect!=409 and b'Dienst besch' in out:time.sleep(.4);continue
  break
 assert status==expect,(method,p,status,expect,out[:400])
 return out if raw else json.loads(out)
def main():
 global proc
 proc=subprocess.Popen(['node','--max-old-space-size=128',str(base/'backend/server.mjs')],env=env)
 for _ in range(100):
  try:assert req('/api/status')['version']=='0.5.2';break
  except (OSError,AssertionError):
   if proc.poll() is not None:raise RuntimeError('Testserver stopped')
   time.sleep(.15)
 else:raise RuntimeError('Testserver unavailable')
 a=req('/api/admin/accounts',method='POST',data={'type':'agent','name':'Editor 051 tests','workspace':'new','limitMiB':256},expect=201)['token']
 cat=req('/api/library',a);assert cat['numericSchema']['fields']['boxStroke']['step']=='any'
 for t in cat['templates']:
  if t['scope']!='builtin':continue
  for d in cat['designs']:
   if d['scope']!='builtin':continue
   ident='test-'+t['id']+'-'+d['id'];p='/api/projects/'+ident
   req('/api/projects',a,'POST',{'id':ident,'templateId':t['id'],'designId':d['id']},201)
   req(p+'/compile',a,'POST')
   assert req(p+'/pdf?mode=schueler',a,raw=True).startswith(b'%PDF-')
   req(p,a,'DELETE')
 print('28 real template/design compilation combinations passed')
 p='/api/projects/tree-test'
 req('/api/projects',a,'POST',{'id':'tree-test','templateId':'empty'},201)
 req(p+'/folder',a,'POST',{'path':'chapters'})
 req(p+'/file',a,'POST',{'path':'chapters/part.typ','source':'= Part'})
 req(p+'/file',a,'PUT',{'path':'main.typ','source':'#include "chapters/part.typ"'})
 refs=req(p+'/references?path=chapters',a);assert any(x['source']=='main.typ' and x['target']=='chapters/part.typ' for x in refs['references'])
 req(p+'/move',a,'POST',{'from':'main.typ','to':'renamed.typ'})
 assert req(p+'/tree',a)['main']=='renamed.typ'
 req(p+'/move',a,'POST',{'from':'renamed.typ','to':'renamed.txt'},400)
 req(p+'/copy',a,'POST',{'from':'chapters','to':'copy'})
 req(p+'/move',a,'POST',{'from':'chapters','to':'sections'})
 req(p+'/file',a,'PUT',{'path':'renamed.typ','source':'#include "sections/part.typ"'})
 req(p+'/compile',a,'POST')
 req(p+'/folder',a,'DELETE',{'path':'copy'})
 req(p+'/file',a,'DELETE',{'path':'renamed.typ'})
 assert all(e['path']!='renamed.typ' for e in req(p+'/tree',a)['files'])
 req(p,a,'DELETE')
 print('File references, rename, copy, move, deletion and MAIN checks passed')
try:main()
finally:
 if proc and proc.poll() is None:proc.terminate();proc.wait(timeout=10)
