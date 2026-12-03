#!/usr/bin/env python3
"""Root-owned deployment helper. Never execute scripts downloaded from GitHub as root."""
import os, sys, json, pathlib, re, subprocess, tempfile, shutil, stat, time, urllib.request
BASE=pathlib.Path('/mnt/HC_Volume_107558752/typst')
DIR=BASE/'update'; REQ=DIR/'inbox/request.json'; STATUS=DIR/'status.json'; SERVICE='typst-studio.service'
REPO='https://github.com/edudocck/typststudio.git'; RAW='https://raw.githubusercontent.com/edudocck/typststudio/'
FILES=['backend/server.mjs','backend/access.mjs','backend/fonts.mjs','backend/update.mjs','backend/ziptool.py','frontend/index.html','frontend/studio.js','frontend/studio.css','VERSION']
ENV={'PATH':'/usr/bin:/bin','HOME':'/root','LANG':'C.UTF-8','GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':'/dev/null','GIT_TERMINAL_PROMPT':'0'}
def run(args,**kw): return subprocess.run(args,check=True,env=ENV,timeout=kw.pop('timeout',60),**kw)
def status(state,msg):
    fd,p=tempfile.mkstemp(prefix='.status-',dir=DIR)
    with os.fdopen(fd,'w') as f: json.dump({'state':state,'message':msg},f)
    os.chmod(p,0o644);os.replace(p,STATUS)
def version(s):
    if not re.fullmatch(r'\d{1,4}\.\d{1,4}\.\d{1,4}(?:\.\d{1,4})?',s): raise ValueError('Ungültige Versionsnummer')
    return tuple(map(int,(s+'.0').split('.')[:4]))
def request():
    fd=os.open(REQ,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        s=os.fstat(fd)
        if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or s.st_size>1024: raise ValueError('Ungültiger Updateauftrag')
        with os.fdopen(fd,'rb') as f: fd=-1; d=json.loads(f.read(1025))
    finally:
        if fd!=-1: os.close(fd)
        REQ.unlink(missing_ok=True)
    return d
def api_check(expected):
    token=next(l.split('=',1)[1] for l in (BASE/'config/server.env').read_text().splitlines() if l.startswith('API_TOKEN='))
    for _ in range(20):
        try:
            with urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8095/api/status',headers={'Authorization':'Bearer '+token}),timeout=3) as r:
                if json.load(r)['version']==expected: return
        except Exception: pass
        time.sleep(1)
    raise RuntimeError('API-Funktionstest fehlgeschlagen')
def deploy():
    if not os.path.ismount(BASE.parent): raise RuntimeError('Hetzner-Volume fehlt')
    if not REQ.exists() and not REQ.is_symlink(): return
    d=request();sha=d['sha'];v=d['version'];old=(BASE/'VERSION').read_text().strip()
    if not re.fullmatch(r'[a-f0-9]{40}',sha) or version(v)<=version(old): raise ValueError('Kein zulässiges neueres Update')
    status('running','Prüfe GitHub-Commit '+sha)
    remote=run(['/usr/bin/git','ls-remote','--exit-code',REPO,'refs/heads/main'],capture_output=True,text=True).stdout.split()[0]
    if sha!=remote: raise RuntimeError('main hat sich geändert. Erneut auf Updates prüfen.')
    if shutil.disk_usage(BASE).free<320*1024**2: raise RuntimeError('Zu wenig freier Speicher')
    # root-owned staging, fixed file list and exact SHA; no shell, no remote root scripts.
    with tempfile.TemporaryDirectory(prefix='studio-update-',dir=DIR) as tmp:
        stage=pathlib.Path(tmp);stage.chmod(0o755)
        for f in FILES:
            dest=stage/f;dest.parent.mkdir(parents=True,exist_ok=True);dest.parent.chmod(0o755)
            run(['/usr/bin/curl','-fsS','--proto','=https','--max-time','25','--max-filesize','2097152','-o',str(dest),RAW+sha+'/'+f])
            if not dest.is_file() or dest.stat().st_size>2097152: raise RuntimeError('Ungültige Programmdatei '+f)
            dest.chmod(0o644)
        if (stage/'VERSION').read_text().strip()!=v: raise ValueError('VERSION stimmt nicht überein')
        for f in FILES:
            if f.endswith(('.mjs','.js')): run(['/usr/sbin/runuser','-u','typst','--','/usr/bin/node','--check',str(stage/f)])
        # No Python bytecode written by root from fetched source.
        run(['/usr/sbin/runuser','-u','typst','--','/usr/bin/python3','-c','import ast,sys; ast.parse(open(sys.argv[1]).read())',str(stage/'backend/ziptool.py')])
        backup=DIR/'previous'; newbackup=DIR/'backup-new';shutil.rmtree(newbackup,ignore_errors=True);newbackup.mkdir(mode=0o700)
        for f in FILES:
            dest=newbackup/f;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(BASE/f,dest)
        shutil.rmtree(backup,ignore_errors=True);newbackup.rename(backup)
        run(['/usr/bin/systemctl','stop',SERVICE]);
        try:
            for f in FILES:
                dest=BASE/f; temp=dest.with_name(dest.name+'.new');shutil.copyfile(stage/f,temp);os.chmod(temp,0o644);os.replace(temp,dest)
            run(['/usr/bin/systemctl','start',SERVICE]);api_check(v)
        except Exception:
            run(['/usr/bin/systemctl','stop',SERVICE]);
            for f in FILES: shutil.copy2(backup/f,BASE/f)
            run(['/usr/bin/systemctl','start',SERVICE]);api_check(old);raise
    status('success','Version '+v+' installiert · '+sha)
if __name__=='__main__':
    try: deploy()
    except Exception as e:
        try: REQ.unlink(missing_ok=True);status('failed',str(e)[:500])
        except Exception: pass
        print(str(e),file=sys.stderr);sys.exit(1)
