#!/usr/bin/env python3
"""Root-owned helper for an optional, explicit compiler update. Never extracts arbitrary archive paths."""
import hashlib, json, os, pathlib, platform, re, shutil, stat, subprocess, sys, tarfile, tempfile, time, urllib.request
BASE=pathlib.Path('/mnt/HC_Volume_107558752/typst')
DIR=BASE/'update'; REQ=DIR/'inbox/compiler-request.json'; STATUS=DIR/'compiler-status.json'
BIN=BASE/'bin/typst'; SERVICE='typst-studio.service'
API='https://api.github.com/repos/typst/typst/releases/latest'
ENV={'PATH':'/usr/bin:/bin','HOME':'/root','LANG':'C.UTF-8'}
def run(args,**kw): return subprocess.run(args,check=True,env=ENV,timeout=kw.pop('timeout',60),**kw)
def status(state,msg):
    fd,p=tempfile.mkstemp(prefix='.compiler-status-',dir=DIR)
    with os.fdopen(fd,'w') as f: json.dump({'state':state,'message':str(msg)[:1000]},f)
    os.chmod(p,0o644);os.replace(p,STATUS)
def version(v):
    if not isinstance(v,str) or not re.fullmatch(r'\d{1,4}\.\d{1,4}\.\d{1,4}',v): raise ValueError('Ungültige Compiler-Version')
    return tuple(map(int,v.split('.')))
def request():
    fd=os.open(REQ,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        s=os.fstat(fd)
        if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or s.st_size>1024: raise ValueError('Ungültiger Auftrag')
        with os.fdopen(fd,'rb') as f: fd=-1;d=json.loads(f.read(1025))
    finally:
        if fd!=-1: os.close(fd)
        REQ.unlink(missing_ok=True)
    return d['version']
def as_typst(args,**kw):
    return run(['/usr/sbin/runuser','-u','typst','--',*map(str,args)],**kw)
def test_version(executable,expected):
    out=as_typst([executable,'--version'],capture_output=True,text=True).stdout
    match=re.search(r'\b(\d+\.\d+\.\d+)\b',out)
    if not match or match[1]!=expected: raise RuntimeError('Compiler-Version stimmt nicht')
def api_check(expected):
    token=next(l.split('=',1)[1] for l in (BASE/'config/server.env').read_text().splitlines() if l.startswith('API_TOKEN='))
    for _ in range(20):
        try:
            q=urllib.request.Request('http://127.0.0.1:8095/api/status',headers={'Authorization':'Bearer '+token})
            with urllib.request.urlopen(q,timeout=3) as r:
                if re.search(r'\b'+re.escape(expected)+r'\b',json.load(r)['typst']): return
        except Exception: pass
        time.sleep(1)
    raise RuntimeError('API-Funktionstest fehlgeschlagen')
def deploy():
    if not os.path.ismount(BASE.parent): raise RuntimeError('Hetzner-Volume fehlt')
    if not REQ.exists() and not REQ.is_symlink(): return
    status('running','Prüfe Compiler-Updateauftrag')
    requested=request();version(requested)
    if (DIR/'inbox/request.json').exists(): raise RuntimeError('Anwendungsupdate läuft')
    if (DIR/'status.json').exists() and json.loads((DIR/'status.json').read_text()).get('state')=='running': raise RuntimeError('Anwendungsupdate läuft')
    current=re.search(r'\b(\d+\.\d+\.\d+)\b',as_typst([BIN,'--version'],capture_output=True,text=True).stdout)[1]
    if version(requested)<=version(current): raise ValueError('Keine neuere Version')
    status('running','Prüfe offizielles Typst-Release '+requested)
    raw=run(['/usr/bin/curl','-fsS','--proto','=https','--max-time','20','--max-filesize','1048576','-H','Accept: application/vnd.github+json',API],capture_output=True,text=True).stdout
    release=json.loads(raw)
    if release.get('tag_name')!='v'+requested or release.get('draft') or release.get('prerelease'): raise RuntimeError('Release hat sich geändert; erneut prüfen')
    machine={'x86_64':'x86_64','aarch64':'aarch64'}.get(platform.machine())
    if not machine: raise RuntimeError('Nicht unterstützte Architektur')
    target='typst-'+machine+'-unknown-linux-musl'
    name=target+'.tar.xz';asset=next((x for x in release.get('assets',[]) if x.get('name')==name),None)
    digest=asset.get('digest','') if asset else ''
    if not re.fullmatch(r'sha256:[a-f0-9]{64}',digest): raise RuntimeError('Kein offizieller SHA-256-Digest vorhanden')
    if shutil.disk_usage(BASE).free<400*1024**2: raise RuntimeError('Zu wenig freier Speicher')
    url='https://github.com/typst/typst/releases/download/v'+requested+'/'+name
    with tempfile.TemporaryDirectory(prefix='typst-compiler-') as tmp:
        stage=pathlib.Path(tmp);stage.chmod(0o755)
        archive=stage/name;candidate=stage/'typst'
        run(['/usr/bin/curl','-fLsS','--proto','=https','--proto-redir','=https','--max-time','120','--max-filesize','100000000','-o',str(archive),url],timeout=150)
        with archive.open('rb') as f: actual=hashlib.file_digest(f,'sha256').hexdigest()
        if 'sha256:'+actual!=digest: raise RuntimeError('SHA-256-Prüfung fehlgeschlagen')
        with tarfile.open(archive,'r:xz') as t:
            members=[m for m in t if m.name==target+'/typst']
            if len(members)!=1 or not members[0].isreg() or not 1<=members[0].size<=160*1024**2: raise RuntimeError('Ungültiges Compiler-Archiv')
            with t.extractfile(members[0]) as src,candidate.open('xb') as dst: shutil.copyfileobj(src,dst)
        candidate.chmod(0o755);test_version(candidate,requested)
        sample=stage/'sample';sample.mkdir(mode=0o755)
        (sample/'test.typ').write_text('= Compiler-Test\n\n#strong[EduScriptStudio]\n');shutil.chown(sample,user='typst',group='typst')
        as_typst([candidate,'compile','--root',sample,sample/'test.typ',sample/'test.pdf'],timeout=60)
        fd=os.open(sample/'test.pdf',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode) or os.read(fd,5)!=b'%PDF-': raise RuntimeError('Testkompilierung fehlgeschlagen')
        finally: os.close(fd)
        # root-owned destination, backup kept for manual rollback; candidate ran only as typst.
        backup=BIN.with_name('typst.previous');new=BIN.with_name('typst.new')
        shutil.copy2(BIN,backup);shutil.copyfile(candidate,new);os.chmod(new,0o755)
        run(['/usr/bin/systemctl','stop',SERVICE])
        try:
            os.replace(new,BIN);run(['/usr/bin/systemctl','start',SERVICE]);api_check(requested)
        except Exception:
            run(['/usr/bin/systemctl','stop',SERVICE]);shutil.copy2(backup,new);os.replace(new,BIN)
            run(['/usr/bin/systemctl','start',SERVICE]);api_check(current);raise
    status('success','Typst '+requested+' installiert; vorherige Version '+current+' als typst.previous gesichert')
if __name__=='__main__':
    try: deploy()
    except Exception as e:
        try: REQ.unlink(missing_ok=True);status('failed',e)
        except Exception: pass
        print(str(e),file=sys.stderr);sys.exit(1)
