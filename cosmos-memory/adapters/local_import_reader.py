#!/usr/bin/env python3
"""Read only a native-picker-selected Cosmos SQLite; never execute its contents."""
import hashlib,json,os,sqlite3,sys
from pathlib import Path
FIELDS=('id','galaxy','kind','title','content','source','status','privacy','tags','created_at','updated_at')
def main():
 try:
  value=json.loads(sys.stdin.buffer.read(8193));assert set(value)=={'source_database'}
  p=Path(value['source_database']);assert p.is_absolute() and p.is_file()
  assert not any(x.is_symlink() for x in (p,*p.parents))
  s=p.stat();assert s.st_uid==os.getuid() and s.st_nlink==1 and s.st_size<=32*1024*1024
  assert not any(Path(str(p)+suffix).exists() for suffix in ('-journal','-wal','-shm'))
  before=hashlib.sha256(p.read_bytes()).hexdigest()
  with sqlite3.connect(p.as_uri()+'?mode=ro',uri=True) as con:
   con.row_factory=sqlite3.Row;con.execute('PRAGMA query_only=ON');con.execute('PRAGMA trusted_schema=OFF');con.execute('BEGIN')
   assert all(con.execute('SELECT type FROM sqlite_master WHERE name=?',(name,)).fetchone()[0]=='table' for name in ('memory','link'))
   rows=[dict(r) for r in con.execute('SELECT '+','.join(FIELDS)+' FROM memory ORDER BY id LIMIT 129')]
   links=[dict(r) for r in con.execute('SELECT from_id,to_id,relation,created_at FROM link ORDER BY from_id,to_id LIMIT 257')]
  assert len(rows)<=128 and len(links)<=256
  ids={r['id'] for r in rows}
  assert len(ids)==len(rows) and all(l['from_id'] in ids and l['to_id'] in ids and l['from_id']!=l['to_id'] and all(isinstance(l[k],str) for k in ('from_id','to_id','relation','created_at')) for l in links)
  for r in rows:
   assert all(isinstance(r[k],str) for k in FIELDS)
   assert 0<len(r['title'])<=160 and 0<len(r['content'])<=20000 and 0<len(r['source'])<=1000 and 0<len(r['galaxy'])<=160
   assert r['status'] in ('draft','confirmed') and r['privacy'] in ('private','internal','public')
  assert all(l['relation'] in ('supports','contradicts','supersedes','related','depends_on') for l in links),'UNSUPPORTED_RELATION'
  assert all(r['kind'] in ('fact','decision','task','hypothesis') for r in rows)
  assert all(isinstance(json.loads(r['tags']),list) and len(json.loads(r['tags']))<=20 and all(isinstance(t,str) and 0<len(t.strip())<=60 and not any(c in t for c in ',\r\n') for t in json.loads(r['tags'])) for r in rows)
  assert before==hashlib.sha256(p.read_bytes()).hexdigest()
  result={'ok':True,'format':'cosmos-local-import-v1','reader_pid':os.getpid(),'source_sha256':before,'rows':rows,'links':links}
  raw=(json.dumps(result,ensure_ascii=False)+'\n').encode();assert len(raw)<=4*1024*1024
  sys.stdout.buffer.write(raw);return 0
 except Exception as e:
  code='IMPORT_DATABASE_REJECTED'
  if str(e)=='UNSUPPORTED_RELATION':code='IMPORT_RELATION_NOT_SUPPORTED'
  print(json.dumps({'ok':False,'code':code}));return 10
if __name__=='__main__':raise SystemExit(main())
