import os,sys,subprocess,socket,urllib.request,urllib.error,json,time,pathlib,base64,zipfile,io,secrets
base=pathlib.Path(sys.argv[1]); mock='--mock' in sys.argv
admin=secrets.token_hex(32)
with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
url=f'http://127.0.0.1:{port}'; env=dict(os.environ,API_TOKEN=admin,HOST='127.0.0.1',PORT=str(port))
proc=None

def start():
 global proc
 proc=subprocess.Popen(['node','--max-old-space-size=128',str(base/'backend/server.mjs')],env=env,stdout=subprocess.DEVNULL)
 for i in range(80):
  try: request('/api/status',admin);return
  except (OSError,AssertionError):
   if proc.poll() is not None:raise RuntimeError('Testserver beendet')
   time.sleep(.15)
 raise RuntimeError('Testserver nicht erreichbar')
def stop():
 global proc
 if proc and proc.poll() is None:proc.terminate();proc.wait(timeout=10)

def request(p,token=None,method='GET',data=None,expect=200,raw=False,extra=None):
 h=dict(extra or {}); b=None
 if token:h['Authorization']='Bearer '+token
 if data is not None:h['Content-Type']='application/json';b=json.dumps(data).encode()
 req=urllib.request.Request(url+p,data=b,headers=h,method=method)
 try:
  with urllib.request.urlopen(req,timeout=80) as r:status=r.status;out=r.read()
 except urllib.error.HTTPError as e:status=e.code;out=e.read()
 assert status==expect,(method,p,status,expect,out[:400])
 return out if raw else json.loads(out)

def post(p,k,d=None,expect=200):return request(p,k,'POST',d,expect)

def main():
 start(); assert request('/api/status',admin)['version']=='0.5.2';request('/api/status',expect=401)
 assert request('/api/me',admin)['workspace']['id']=='privat'
 for p in ['/','/studio.js','/studio.css']:
  assert request(p,raw=True)
 wa=post('/api/admin/workspaces',admin,{'name':'Lehrkraft A','limitMiB':16},201);wb=post('/api/admin/workspaces',admin,{'name':'Lehrkraft B'},201)
 def key(w,name):return post('/api/admin/keys',admin,{'name':name,'workspace':w['id']},201)
 ka=key(wa,'A');kb=key(wb,'B');kc=key(wa,'Agent A');a,b,c=[x['token'] for x in [ka,kb,kc]]
 # New font and administrator update endpoints.
 assert request('/api/admin/update/status',admin)['current']=='0.5.2'
 request('/api/admin/update/status',a,expect=403)
 request('/api/admin/update/check',a,expect=403)
 request('/api/admin/update',a,'POST',{},403)
 request('/api/admin/update',admin,'POST',{'sha':'wrong'},400)
 request('/api/status',a,extra={'X-Forwarded-Prefix':'/typst'})
 request('/api/status',admin,extra={'X-Forwarded-Prefix':'/typst'})
 font=pathlib.Path(subprocess.check_output(['fc-match','-f','%{file}','Liberation Sans']).decode())
 raw=base64.b64encode(font.read_bytes()).decode(); name='studio-test.'+font.suffix.lstrip('.')
 payload={'scope':'global','name':name,'base64':raw,'license':'test','source':'local test font'}
 assert post('/api/font-files',a,payload,201)['faces']
 assert any(f['name']==name and f['scope']=='global' for f in request('/api/font-files',b)['files'])
 assert post('/api/font-files',b,{**payload,'scope':'personal'},201)['duplicate']
 post('/api/font-files',a,{**payload,'name':'../x.ttf'},400)
 post('/api/font-files',a,{**payload,'name':'bad.ttf','base64':base64.b64encode(b'not a font file').decode()},400)
 request('/api/font-files',b,'DELETE',{'scope':'global','name':name},403)
 request('/api/font-category',b,'PUT',{'name':'Liberation Sans','category':'sans'},403)
 request('/api/font-migrate',b,'POST',{},403)
 request('/api/admin/compiler/status',a,expect=403)
 assert 'enabled' in request('/api/admin/compiler/status',admin)
 if not mock:
  assert request('/api/fonts',a)['fonts']
  assert any(x['name']=='Liberation Sans' for x in request('/api/font-catalog',a)['fonts'])
  assert request('/api/font-thumbnail?font=Liberation%20Sans',a,raw=True).startswith(b'\x89PNG')
  assert request('/api/font-sample?font=Liberation%20Sans&text=Test%20%23%5B%5D',a,raw=True).startswith(b'\x89PNG')
 request('/api/font-files',admin,'DELETE',{'scope':'global','name':name})
 assert request('/api/me',a)['role']=='user'; request('/api/admin/access',a,expect=403);request('/api/admin/keys',b,'POST',{},403)
 assert request('/api/projects',a)['projects']==[]
 for k in [admin,a,b]:post('/api/projects',k,{'id':'gleich'},201)
 post('/api/projects',a,{'id':'nur-a'},201)
 P='/api/projects/gleich';Q='/api/projects/nur-a'
 catalog=request('/api/library',a);assert len(catalog['designs'])==4 and len(catalog['templates'])==7
 cfg=request(P+'/design',a)['configuration'];assert cfg['design']['paper']=='a4' and len(cfg['design']['headings'])==4
 before=request(P+'/file?path=variablen.typ',a)['source']
 request(P+'/design',a,'PUT',{'variables':{'titel':'Undo-Test'}})
 assert request(P+'/history',a)['undo'] and not request(P+'/history',b)['undo']
 after=request(P+'/file?path=variablen.typ',a)['source'];assert before!=after
 post(P+'/history',a,{'direction':'undo'});assert request(P+'/file?path=variablen.typ',a)['source']==before
 post(P+'/history',a,{'direction':'redo'});assert request(P+'/file?path=variablen.typ',a)['source']==after
 post(P+'/history',a,{'direction':'undo'})
 assert '#show: dokument-layout' in request(P+'/file?path=main.typ',a)['source']
 personal=post('/api/library/designs',a,{'name':'Testdesign','design':{'primary':'#123456'}},201)
 assert any(x['id']==personal['id'] for x in request('/api/library',a)['designs']);assert not any(x['id']==personal['id'] for x in request('/api/library',b)['designs'])
 post('/api/library/designs',a,{'name':'Global','scope':'global','design':{}},403)
 request('/api/library/designs/'+personal['id'],b,'DELETE',expect=404)
 saved=post('/api/library/templates',a,{'name':'Testvorlage','project':'gleich'},201)
 assert not any(x['id']==saved['id'] for x in request('/api/library',b)['templates'])
 request('/api/library/templates/'+saved['id']+'/zip',b,expect=404)
 request('/api/library/templates/'+saved['id']+'/zip',a,raw=True)
 if not mock:
  post(P+'/compile',a)
  assert request('/api/library/preview',a,'POST',{'templateId':'info','designId':'sachlich'},raw=True).startswith(b'\x89PNG')
 request('/api/library/templates/'+saved['id'],a,'DELETE');request('/api/library/designs/'+personal['id'],a,'DELETE')
 assert '#import "stile.typ": *' in request(P+'/file?path=main.typ',a)['source']
 assert len(request(P+'/styles',a)['styles'])==40
 assert '#let merksatz(' in request(P+'/file?path=stile.typ',a)['source']
 assert not any(x['path']=='stile.json' for x in request(P+'/media',a)['files'])
 for k in [admin,b]:
  for endpoint in ['/tree','/file?path=main.typ','/file?path=main.typ&raw=1','/pdf','/preview','/zip']:request(Q+endpoint,k,expect=404)
  request(Q,k,'DELETE',expect=404);post(Q+'/compile',k,expect=404)
 assert {x['id'] for x in request('/api/projects',c)['projects']}=={'gleich','nur-a'}
 assert [x['id'] for x in request('/api/projects',b)['projects']]==['gleich']
 post(P+'/folder',a,{'path':'kapitel'});request(P+'/file',a,'PUT',{'path':'layout.typ','source':'#let titel = [Import erfolgreich]'});post(P+'/file',a,{'path':'kapitel/teil.typ','source':'= Include erfolgreich'})
 source='#import "layout.typ": titel\n#titel\n#include "kapitel/teil.typ"'
 request(P+'/file',a,'PUT',{'path':'main.typ','source':source});assert request(P+'/file?path=main.typ',c)['source']==source;assert request(P+'/file?path=main.typ',b)['source']!=source
 # Media API: content duplicates, reference audit and workspace isolation.
 asset=base64.b64encode(b'name,price\nApfel,1.20\n').decode()
 assert post(P+'/media',a,{'path':'preise.csv','base64':asset})['saved']
 duplicate=post(P+'/media',a,{'path':'kopie.csv','base64':asset});assert duplicate['duplicate'] and duplicate['paths']==['preise.csv']
 assert not any(x['path']=='kopie.csv' for x in request(P+'/tree',a)['files'])
 assert post(P+'/media',a,{'path':'kopie.csv','base64':asset,'allowDuplicate':True})['saved']
 post(P+'/file',a,{'path':'daten.md','source':'[Daten](preise.csv)'})
 media=request(P+'/media',a);assert media['projectBytes']>0 and media['workspaceLimit']==16*1024**2
 item=next(x for x in media['files'] if x['path']=='preise.csv');assert item['duplicateCount']==1 and item['references'][0]['file']=='daten.md'
 assert post(Q+'/media',a,{'path':'preise.csv','fromProject':'gleich','fromPath':'preise.csv'})['saved']
 assert not any(x['path']=='preise.csv' for x in request(P+'/media',b)['files'])
 request(Q+'/media',b,expect=404);post(P+'/media',b,{'path':'stolen.csv','fromProject':'nur-a','fromPath':'preise.csv'},404)
 for bad in ['https://127.1/a','https://169.254.169.254/a','https://[::1]/','http://example.org','https://example.org:8443/a']:
  post(P+'/media',a,{'path':'remote.png','url':bad},400)
 request(P+'/file?path=../main.typ',a,expect=400);request(P+'/pdf',b,expect=404);request('/api/status',b)
 post(P+'/compile',a);pdf=request(P+'/pdf',a,raw=True);assert pdf.startswith(b'%PDF-');png=request(P+'/preview',a,raw=True);assert png.startswith(b'\x89PNG\r\n\x1a\n');request(P+'/pdf',b,expect=404)
 if not mock:
  f=base/'cache'/'test.pdf';f.write_bytes(pdf);text=subprocess.check_output(['pdftotext',str(f),'-']).decode();assert 'Import erfolgreich' in text and 'Include erfolgreich' in text
 z=request(P+'/zip',a,raw=True);assert 'kapitel/teil.typ' in zipfile.ZipFile(io.BytesIO(z)).namelist();post('/api/projects',a,{'id':'zipkopie','zip':base64.b64encode(z).decode()},201)
 post('/api/projects/zipkopie/compile',a)
 # Test direct cross-project access with actual compiler and a planted symlink.
 if not mock:
  request(Q+'/file',a,'PUT',{'path':'main.typ','source':'#read("../gleich/main.typ")'});post(Q+'/compile',a,expect=422)
 symlink=base/'workspaces'/wa['id']/'projects'/'nur-a'/'link.typ';symlink.symlink_to(base/'workspaces'/wb['id']/'projects'/'gleich'/'main.typ')
 try:post(Q+'/compile',a,expect=400);request(Q+'/file?path=link.typ',a,expect=400);request(Q+'/zip',a,expect=400)
 finally:symlink.unlink()
 # Workspace quota includes generated PDFs; separate workspaces remain unaffected.
 payload=base64.b64encode(b'x'*(9*1024**2)).decode();post(Q+'/file',a,{'path':'big.bin','base64':payload});post(Q+'/file',a,{'path':'big2.bin','base64':payload},413);post(P+'/file',b,{'path':'big.bin','base64':payload})
 data=request('/api/admin/access',admin);assert all('hash' not in k and 'token' not in k for k in data['keys']);state=(base/'access'/'keys.json').read_text();assert a not in state and b not in state and c not in state
 u='/api/admin/keys/'+ka['key']['id'];request(u,admin,'PATCH',{'active':False});request('/api/status',a,expect=401);request('/api/status',c);request(u,admin,'PATCH',{'active':True});request('/api/status',a)
 new=post(u+'/rotate',admin)['token'];request('/api/status',a,expect=401);request('/api/status',new);request(u,admin,'DELETE');request('/api/status',new,expect=401);assert request(Q+'/tree',c)['id']=='nur-a'
 request('/api/admin/keys/bootstrap',admin,'DELETE',expect=403)
 expired=post('/api/admin/keys',admin,{'name':'expired','workspace':wa['id'],'expires':'2000-01-01T00:00:00.000Z'},400)
 stop();start();assert request('/api/me',c)['workspace']['id']==wa['id'];request('/api/status',new,expect=401);assert request(P+'/file?path=main.typ',c)['source']==source
 print('OK: Authentifizierung, Arbeitsbereichstrennung, gleiche Projekt-IDs, Include/Import, PDF/PNG, ZIP, Links, Quota, Key-Sperre/Rotation/Löschung, Neustart.')
try:main()
finally:stop()
