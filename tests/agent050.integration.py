#!/usr/bin/env python3
"""Real HTTP/Typst integration test. Runs only on an explicitly isolated ESS installation."""
import os, sys, subprocess, socket, urllib.request, urllib.error, json, time, pathlib, secrets, tempfile
base=pathlib.Path(sys.argv[1]).resolve()
if not (base/'.ess-test-installation').is_file(): raise SystemExit('Refusing to run: create .ess-test-installation ONLY in an isolated ESS test directory.')
admin=secrets.token_hex(32)
with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
url='http://127.0.0.1:'+str(port)
env=dict(os.environ,API_TOKEN=admin,HOST='127.0.0.1',PORT=str(port))
proc=None
def req(p,key=None,method='GET',data=None,expect=200,raw=False):
 h={'X-Forwarded-Proto':'https'}
 if key:h['Authorization']='Bearer '+key
 body=None
 if data is not None:h['Content-Type']='application/json';body=json.dumps(data).encode()
 q=urllib.request.Request(url+p,data=body,headers=h,method=method)
 for attempt in range(10):
  try:
   with urllib.request.urlopen(q,timeout=90) as r:status,headers,out=r.status,r.headers,r.read()
  except urllib.error.HTTPError as e:status,headers,out=e.code,e.headers,e.read()
  if status==409 and expect!=409 and b'Dienst besch' in out:time.sleep(.4);continue
  break
 assert status==expect,(method,p,status,expect,out[:400])
 return (headers,out) if raw else json.loads(out)
def start():
 global proc
 proc=subprocess.Popen(['node','--max-old-space-size=128',str(base/'backend/server.mjs')],env=env)
 for _ in range(100):
  try:assert req('/api/status',admin)['version']=='0.5.2';return
  except (OSError,AssertionError):
   if proc.poll() is not None:raise RuntimeError('Testserver stopped')
   time.sleep(.15)
 raise RuntimeError('Testserver unavailable')
def stop():
 global proc
 if proc and proc.poll() is None:proc.terminate();proc.wait(timeout=10)
def pdf(p,key,data=None):
 headers,body=req(p,key,'POST' if data is not None else 'GET',data,raw=True)
 assert headers.get_content_type()=='application/pdf' and body.startswith(b'%PDF-')
 return headers,body
def extract(data):
 with tempfile.TemporaryDirectory() as td:
  p=pathlib.Path(td)/'test.pdf';p.write_bytes(data)
  return subprocess.check_output(['pdftotext',str(p),'-']).decode()
def main():
 start()
 req('/api/agent/context',expect=401);req('/api/agent/context','0'*64,expect=401)
 page=req('/',raw=True)[1].decode();assert 'id="accountType050"' in page and 'API-Key (Agent)' in page
 a=req('/api/admin/accounts',admin,'POST',{'type':'agent','name':'ESS Test A','workspace':'new','limitMiB':128},201)
 b=req('/api/admin/accounts',admin,'POST',{'type':'agent','name':'ESS Test B','workspace':'new'},201)
 ka,kb=a['token'],b['token'];assert len(ka)==64 and a['key']['workspace']!=b['key']['workspace']
 req('/api/admin/accounts',ka,'POST',{'type':'agent','name':'forbidden'},403)
 req('/api/admin/accounts',admin,'POST',{'type':'agent','name':'bad','expires':'2000-01-01T00:00:00.000Z'},400)
 req('/api/admin/accounts',admin,'POST',{'type':'agent','name':'bad','bootstrap':True},400)
 overview=req('/api/admin/accounts',admin);assert any(u['id']==a['key']['id'] and u['type']=='agent' for u in overview['users'])
 assert ka not in json.dumps(overview) and 'hash' not in a['key']
 shared=req('/api/admin/accounts',admin,'POST',{'type':'agent','name':'Shared','workspace':a['workspace']['id']},201)
 assert shared['key']['workspace']==a['workspace']['id']
 c=req('/api/agent/context',ka);assert any(x['id']=='worksheet' for x in c['templates'])
 t=req('/api/agent/templates/worksheet',ka);assert t['main']=='main.typ' and t['supportsContent'] and any(x['id']=='musterloesung' and x['teacher'] for x in t['styles'])
 spec=req('/api/agent/openapi.json',ka);assert spec['openapi']=='3.0.3'
 assert req('/api/agent/skill',ka,raw=True)[1].startswith(b'---')
 personal=req('/api/library/designs',ka,'POST',{'name':'Personal','design':{'primary':'#123456'}},201)
 assert any(x['id']==personal['id'] for x in req('/api/agent/context',ka)['designs'])
 assert not any(x['id']==personal['id'] for x in req('/api/agent/context',kb)['designs'])
 ident='agent-'+secrets.token_hex(5);render='/api/agent/render';path='/api/projects/'+ident;agent='/api/agent/projects/'+ident
 body='= ESS-Test\n\n#arbeitsauftrag[Aufgabe sichtbar]\n#musterloesung[SECRETTEACHERONLY]'
 payload={'id':ident,'templateId':'worksheet','designId':personal['id'],'variables':{'titel':'ESS Test'},'content':body,'mode':'schueler'}
 hs,student=pdf(render,ka,payload)
 assert hs['X-ESS-Mode']=='schueler' and hs['X-ESS-Project']==ident
 assert 'Aufgabe sichtbar' in extract(student) and 'SECRETTEACHERONLY' not in extract(student)
 req(agent+'/pdf?mode=lehrkraft',ka,expect=404)
 ht,teacher=pdf(render,ka,{'id':ident,'existing':True,'mode':'lehrkraft'})
 assert 'SECRETTEACHERONLY' in extract(teacher)
 assert pdf(agent+'/pdf?mode=schueler',ka)[1]==student
 assert pdf(agent+'/pdf?mode=lehrkraft',ka)[1]==teacher
 req(agent+'/pdf?mode=schueler',kb,expect=404)
 req(agent+'/source',kb,expect=404);req(agent+'/zip',kb,expect=404)
 assert pdf(agent+'/pdf?mode=schueler',shared['token'])[1]==student
 req(render,ka,'POST',payload,409)
 saved=req('/api/library/templates',ka,'POST',{'name':'Saved','project':ident},201)
 assert req('/api/agent/templates/'+saved['id'],ka)['main']=='main.typ'
 req('/api/agent/templates/'+saved['id'],kb,expect=404)
 root_project='global-'+secrets.token_hex(5)
 req('/api/projects',admin,'POST',{'id':root_project,'templateId':'info'},201)
 global_template=req('/api/library/templates',admin,'POST',{'name':'Global','scope':'global','project':root_project},201)
 assert req('/api/agent/templates/'+global_template['id'],ka)['main']=='main.typ'
 assert req('/api/agent/templates/'+global_template['id'],kb)['main']=='main.typ'
 source=req(path+'/file?path=main.typ',ka)['source']
 req(path+'/file',ka,'PUT',{'path':'main.typ','source':source+'\n\nErgänzung'})
 for mode in ('schueler','lehrkraft'):req(agent+'/pdf?mode='+mode,ka,expect=404)
 pdf(render,ka,{'id':ident,'existing':True})
 bad='bad-'+secrets.token_hex(5)
 result=req(render,ka,'POST',{'id':bad,'source':'#this-function-does-not-exist()'},422)
 assert result['retained'] and result['id']==bad
 req('/api/projects/'+bad+'/file',ka,'PUT',{'path':'main.typ','source':'= Repariert'})
 pdf(render,ka,{'id':bad,'existing':True})
 req('/api/admin/keys/'+a['key']['id'],admin,'PATCH',{'active':False})
 req('/api/agent/context',ka,expect=401)
 req('/api/admin/keys/'+a['key']['id'],admin,'PATCH',{'active':True})
 new=req('/api/admin/keys/'+a['key']['id']+'/rotate',admin,'POST')['token']
 req('/api/agent/context',ka,expect=401);req('/api/agent/context',new)
 stop();start();req('/api/agent/context',new)
 pdf(agent+'/pdf?mode=schueler',new)
 req('/api/admin/keys/'+a['key']['id'],admin,'DELETE');req('/api/agent/context',new,expect=401)
 assert req(path+'/tree',shared['token'])['id']==ident
 print('ESS 0.5.0 real HTTP/Typst integration checks passed')
try:main()
finally:stop()
