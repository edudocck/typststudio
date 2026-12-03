import sys, pathlib, zipfile, stat, shutil, json
mode,root,archive=sys.argv[1:]; root=pathlib.Path(root)
def valid(p):
 return bool(p) and len(p)<=500 and len(p.split('/'))<=16 and all(s and len(s)<=120 and not s.startswith('.') and not any(ord(c)<32 or ord(c)==127 or c in '\\:' for c in s) for s in p.split('/'))
if mode=='import':
 with zipfile.ZipFile(archive) as z:
  entries=z.infolist()
  if len(entries)>3000 or sum(e.file_size for e in entries)>64*1024**2: raise ValueError('ZIP zu groß')
  for e in entries:
   name=e.filename.rstrip('/')
   if name=='.studio.json':
    if e.file_size>4096 or stat.S_ISLNK(e.external_attr>>16): raise ValueError('Ungültige Metadaten')
    data=json.loads(z.read(e)); main=data.get('main');
    if main is not None and (not isinstance(main,str) or not valid(main) or not main.endswith('.typ')): raise ValueError('Ungültige Hauptdatei')
    (root/name).write_text(json.dumps({'main':main})); continue
   if not valid(name) or stat.S_ISLNK(e.external_attr>>16) or e.file_size>16*1024**2: raise ValueError('Ungültiger ZIP-Eintrag')
   dst=root/name
   if e.is_dir(): dst.mkdir(parents=True,exist_ok=True)
   else:
    dst.parent.mkdir(parents=True,exist_ok=True)
    with z.open(e) as src,dst.open('xb') as out: shutil.copyfileobj(src,out)
else:
 with zipfile.ZipFile(archive,'x',zipfile.ZIP_DEFLATED) as z:
  for p in root.rglob('*'):
   name=p.relative_to(root).as_posix()
   if (valid(name) or name=='.studio.json') and not p.is_symlink(): z.write(p,name)
