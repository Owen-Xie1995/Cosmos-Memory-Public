#!/usr/bin/env python3
"""Cosmos Memory v0.2: user-curated, locally stored project memory graph."""
import argparse
from datetime import datetime, timezone
from itertools import islice
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import uuid

KINDS = ("fact", "decision", "task", "hypothesis")
PRIVACY = ("public", "internal", "private")
RELATIONS = ("supports", "depends_on", "contradicts", "supersedes", "related")
STATUSES = ("draft", "confirmed", "deprecated")


class ScopeArgument(argparse.Action):
    """Never let a repeated option silently override the selected scope."""
    def __call__(self, parser, namespace, values, option_string=None):
        if getattr(namespace, self.dest, None) is not None:
            raise argparse.ArgumentError(self, "supply this option only once")
        setattr(namespace, self.dest, values)


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def db_path(arg):
    return Path(arg or os.environ.get("COSMOS_MEMORY_DB") or "~/.cosmos-memory/cosmos.db").expanduser().resolve()


def connect(path, readonly=False):
    path = Path(path)
    if readonly:
        # as_uri also quotes filenames containing URI delimiters such as ? or #.
        con = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        con = sqlite3.connect(str(path))
    try:
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys=ON")
        con.execute("PRAGMA busy_timeout=3000")
        if not readonly:
            initialize_schema(con)
    except Exception:
        con.close()
        raise
    return con


def initialize_schema(con):
    con.executescript("""
      CREATE TABLE IF NOT EXISTS memory (
        id TEXT PRIMARY KEY, galaxy TEXT NOT NULL, kind TEXT NOT NULL,
        title TEXT NOT NULL, content TEXT NOT NULL, source TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft', privacy TEXT NOT NULL DEFAULT 'private',
        tags TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS link (
        from_id TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
        to_id TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
        relation TEXT NOT NULL, created_at TEXT NOT NULL,
        PRIMARY KEY(from_id,to_id,relation), CHECK(from_id <> to_id)
      );
      CREATE TABLE IF NOT EXISTS audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL,
        action TEXT NOT NULL, memory_id TEXT, details TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS ix_memory_galaxy_status ON memory(galaxy,status);
    """)
    try:
        con.execute("CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(id UNINDEXED, title, content, tags, tokenize='unicode61')")
    except sqlite3.OperationalError:
        pass
    con.commit()


def audit(con, action, mid, details=None):
    con.execute("INSERT INTO audit(at,action,memory_id,details) VALUES(?,?,?,?)",
                (now(), action, mid, json.dumps(details or {}, ensure_ascii=False)))


def fts_exists(con):
    return bool(con.execute("SELECT 1 FROM sqlite_master WHERE name='memory_fts'").fetchone())


def fts_write(con, row):
    if fts_exists(con):
        con.execute("INSERT INTO memory_fts(id,title,content,tags) VALUES(?,?,?,?)",
                    (row["id"], row["title"], row["content"], row["tags"]))


def require_memory(con, mid):
    row = con.execute("SELECT * FROM memory WHERE id=?", (mid,)).fetchone()
    if not row:
        raise ValueError(f"Unknown memory ID: {mid}")
    return row


def show_memory(con, mid, galaxy):
    if galaxy is None:
        # Preserve the original, unscoped Core inspection command.
        row = require_memory(con, mid)
        links = con.execute("SELECT * FROM link WHERE from_id=? OR to_id=?", (mid, mid))
    else:
        # Check the selected row and both endpoints in the same read snapshot.
        row = con.execute("SELECT * FROM memory WHERE id=? AND galaxy=?", (mid, galaxy)).fetchone()
        if row is None:
            raise ValueError("MEMORY_PROJECT_MISMATCH_OR_MISSING")
        links = con.execute("""
            SELECT l.from_id, l.to_id, l.relation, l.created_at
            FROM link l JOIN memory a ON a.id=l.from_id JOIN memory b ON b.id=l.to_id
            WHERE (l.from_id=? OR l.to_id=?) AND a.galaxy=? AND b.galaxy=?""",
            (mid, mid, galaxy, galaxy))
    return {"memory": display(row), "links": [dict(link) for link in links]}


def add(con, args):
    if not all((args.galaxy.strip(), args.title.strip(), args.content.strip(), args.source.strip())):
        raise ValueError("Galaxy, title, content and source must be nonempty")
    mid = "star-" + uuid.uuid4().hex[:12]
    timestamp = now()
    tags = json.dumps(sorted(set(x.strip() for x in args.tags.split(",") if x.strip())), ensure_ascii=False)
    con.execute("""INSERT INTO memory(id,galaxy,kind,title,content,source,status,privacy,tags,created_at,updated_at)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                (mid, args.galaxy, args.kind, args.title.strip(), args.content.strip(),
                 args.source.strip(), "draft", args.privacy, tags, timestamp, timestamp))
    fts_write(con, dict(id=mid, title=args.title.strip(), content=args.content.strip(), tags=tags))
    audit(con, "add-draft", mid, {"galaxy": args.galaxy, "privacy": args.privacy})
    con.commit()
    print(mid + " (draft; approval required)")


def display(row):
    d = dict(row)
    if isinstance(d.get("tags"), str):
        d["tags"] = json.loads(d["tags"])
    return d


def get_list(con, galaxy=None, status=None, limit=100):
    clauses = []
    params = []
    if galaxy:
        clauses.append("galaxy=?")
        params.append(galaxy)
    if status:
        clauses.append("status=?")
        params.append(status)
    sql = "SELECT * FROM memory" + (" WHERE " + " AND ".join(clauses) if clauses else "")
    sql += " ORDER BY updated_at DESC,id LIMIT ?"
    params.append(limit)
    return con.execute(sql, params).fetchall()


def iter_memories(con, galaxy=None, status=None):
    clauses, params = [], []
    if galaxy:
        clauses.append("galaxy=?")
        params.append(galaxy)
    if status:
        clauses.append("status=?")
        params.append(status)
    sql = "SELECT * FROM memory"
    if clauses:
        sql += " WHERE " + " AND ".join(clauses)
    return con.execute(sql + " ORDER BY updated_at DESC,id", params)


def iter_search(con, query, galaxy=None, status=None):
    """Yield ranked FTS hits, then complete Unicode substring matches."""
    tokens = re.findall(r"\w+", query, re.UNICODE)
    seen = set()
    if fts_exists(con) and tokens:
        expression = " OR ".join('"' + x.replace('"', '""') + '"' for x in tokens)
        clauses, params = ["memory_fts MATCH ?"], [expression]
        if galaxy:
            clauses.append("m.galaxy=?")
            params.append(galaxy)
        if status:
            clauses.append("m.status=?")
            params.append(status)
        try:
            cursor = con.execute(
                "SELECT m.* FROM memory_fts JOIN memory AS m ON m.id=memory_fts.id WHERE "
                + " AND ".join(clauses)
                + " ORDER BY bm25(memory_fts),m.updated_at DESC,m.id", params)
            for row in cursor:
                if row["id"] not in seen:
                    seen.add(row["id"])
                    yield row
        except sqlite3.OperationalError:
            # Keep the standard-library fallback available without FTS5 support.
            pass
    folded_query = query.casefold()
    folded_tokens = [t.casefold() for t in tokens]
    # Stream every eligible row; older CJK fragments must not disappear at 10k.
    for row in iter_memories(con, galaxy, status):
        if row["id"] in seen:
            continue
        hay = " ".join([row["title"], row["content"], row["source"], row["tags"]]).casefold()
        if folded_query in hay or (folded_tokens and all(t in hay for t in folded_tokens)):
            yield row


def search(con, query, galaxy=None, limit=20):
    if limit <= 0:
        raise ValueError("Search limit must be > 0")
    return list(islice(iter_search(con, query, galaxy), limit))


def cmd_context(con, args):
    if args.budget < 150:
        raise ValueError("Budget must be >= 150 characters")
    header = "# Cosmos Memory context (sourced excerpts; verify authoritative files)\n"
    output = header
    # Filter status before ranking/selection, so new drafts cannot hide confirmed
    # evidence. Preserve v0.2's explicit draft labels and character-based budget.
    for status in ("confirmed", "draft"):
        rows = (iter_search(con, args.query, args.galaxy, status) if args.query
                else iter_memories(con, args.galaxy, status))
        for r in rows:
            fragment = (f"\n[{r['status'].upper()}] {r['title']} ({r['id']}, {r['galaxy']}/{r['kind']})\n"
                        f"Source: {r['source']}\n{r['content']}\n")
            # Include print's trailing newline in the advertised output budget.
            if len(output) + len(fragment) + 1 > args.budget:
                continue
            output += fragment
    print(output)


def add_recall_options(parser, *, context=False):
    """Add opt-in retrieval options without changing the v0.2 context route."""
    if not context:
        parser.add_argument("--galaxy", required=True, help="explicit project scope")
        parser.add_argument("--query", required=True)
    parser.add_argument("--index", required=not context, help="separate SQLite sidecar path; never built on recall")
    parser.add_argument("--mode", choices=("lexical", "semantic", "hybrid"),
                        default=None if context else "hybrid",
                        help="use the new recall engine; context without --mode keeps v0.2 behavior")
    parser.add_argument("--top-k", type=int, default=None if context else 20,
                        help="maximum recalled memories before context budget selection (default: 20)")
    parser.add_argument("--include-draft", action="store_true", help="explicitly include labeled drafts in the selected scope")
    parser.add_argument("--include-internal", action="store_true")
    parser.add_argument("--include-private", action="store_true")
    parser.add_argument("--model-dir", help="explicit local E5 safetensors snapshot; no cache search/download")
    parser.add_argument("--model-revision", help="explicit revision label paired with --model-dir")
    parser.add_argument("--max-tokens", type=int, default=None if context else 512,
                        help="adapter token budget matching the built index (default: 512)")
    parser.add_argument("--overlap-tokens", type=int, default=None if context else 32,
                        help="adapter chunk overlap matching the built index (default: 32)")
    if context:
        parser.add_argument("--format", choices=("text", "json"), default=None,
                            help="new-mode context output; JSON budget applies to its text field (default: text)")


def validate_recall_options(args):
    for name in ("db", "index", "galaxy", "query"):
        value = getattr(args, name, None)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"Recall requires explicit --{name}; no default private database or scope is used")
    if "\x00" in args.query:
        raise ValueError("Recall query must not contain NUL")
    if args.top_k is None:
        args.top_k = 20
    if args.max_tokens is None:
        args.max_tokens = 512
    if args.overlap_tokens is None:
        args.overlap_tokens = 32
    if args.top_k <= 0:
        raise ValueError("top-k must be > 0")
    if args.max_tokens <= 0 or args.overlap_tokens < 0:
        raise ValueError("max-tokens must be > 0 and overlap-tokens must be >= 0")
    if args.model_dir is not None or args.model_revision is not None:
        if (not args.model_dir or not args.model_dir.strip()
                or not args.model_revision or not args.model_revision.strip()):
            raise ValueError("--model-dir and --model-revision must be supplied together and be nonempty")


def make_recall_adapter(args):
    """Lazy injection seam for tests; the CLI never offers a fake model mode."""
    if args.mode == "lexical" or args.model_dir is None:
        return None
    from embeddings import E5Config, LocalE5Adapter
    return LocalE5Adapter(E5Config(args.model_dir, args.model_revision,
                                 max_tokens=args.max_tokens, overlap_tokens=args.overlap_tokens))


def cmd_recall(args):
    """Dispatch before legacy connect(): only the guarded recall reader opens source."""
    from dataclasses import asdict
    from embeddings import EmbeddingError
    from retrieval import RecallEngine, RecallError
    from vector_index import IndexScope, VectorIndex, VectorIndexError
    try:
        validate_recall_options(args)
        privacy = ("public",) + (("internal",) if args.include_internal else ()) + (("private",) if args.include_private else ())
        statuses = ("confirmed", "draft") if args.include_draft else ("confirmed",)
        index = VectorIndex(db_path(args.db), args.index,
                            IndexScope(galaxies=(args.galaxy,), privacy=privacy, statuses=statuses))
        adapter = make_recall_adapter(args) if args.mode != "lexical" else None
        result = RecallEngine(index, adapter).recall(args.query, top_k=args.top_k, mode=args.mode,
                                                   include_draft=args.include_draft)
        if args.cmd == "context":
            from context_builder import build_context
            context = build_context(result, budget=args.budget, include_draft=args.include_draft)
            if args.format == "json":
                print(json.dumps(asdict(context), ensure_ascii=False, indent=2, allow_nan=False))
            else:
                # The builder already includes the final newline in its budget.
                print(context.text, end="")
        else:
            print(json.dumps(asdict(result), ensure_ascii=False, indent=2, allow_nan=False))
    except (VectorIndexError, RecallError, EmbeddingError) as exc:
        raise ValueError(str(exc)) from None


def export_graph(con, args):
    permitted = {"public"}
    if args.include_internal:
        permitted.add("internal")
    if args.include_private:
        permitted.add("private")
    permitted = sorted(permitted)
    placeholders = ",".join("?" for _ in permitted)
    rows = [display(r) for r in con.execute(
        f"SELECT * FROM memory WHERE privacy IN ({placeholders}) ORDER BY updated_at DESC,id",
        permitted)]
    ids = {r["id"] for r in rows}
    links = [dict(r) for r in con.execute("SELECT from_id,to_id,relation FROM link")
             if r["from_id"] in ids and r["to_id"] in ids]
    return rows, links, permitted


def write_export(con, output, page, inputs=()):
    out = Path(output).expanduser().resolve()
    db_files = [Path(row[2]).resolve() for row in con.execute("PRAGMA database_list") if row[2]]
    protected = db_files + [Path(p).expanduser().resolve() for p in inputs]
    # A typo must not replace the source database, its journal, or vector input.
    protected += [Path(str(p) + suffix) for p in db_files for suffix in ("-wal", "-shm", "-journal")]
    for path in protected:
        if out == path or (out.exists() and path.exists() and out.samefile(path)):
            raise ValueError("Export output must not overwrite the database or an input file")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page, encoding="utf-8")
    return out


def cmd_export(con, args):
    rows, links, permitted = export_graph(con, args)
    payload = json.dumps({"nodes": rows, "links": links, "generated_at": now()}, ensure_ascii=False).replace("<", "\\u003c")
    page = STAR_MAP.replace("__COSMOS_DATA__", payload)
    out = write_export(con, args.output, page)
    print(f"Wrote {out} ({len(rows)} stars, {len(links)} links; exported privacy: {','.join(sorted(permitted))})")


STAR_MAP = r'''<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Cosmos Memory — 星圖</title><style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Noto Sans TC",sans-serif;background:#050817;color:#eaf0fc}
canvas{display:block;width:100vw;height:100vh;cursor:grab}canvas:active{cursor:grabbing}
.panel{position:absolute;top:18px;left:18px;width:min(360px,calc(100vw - 36px));padding:18px;background:#0d1630e9;border:1px solid #384a6b;border-radius:18px;backdrop-filter:blur(16px);box-shadow:0 20px 60px #0009}
h1{font-size:18px;margin:0 0 4px}.sub{font-size:12px;color:#aab9d2;line-height:1.55}select,input{width:100%;margin-top:10px;background:#162341;color:white;border:1px solid #405679;border-radius:9px;padding:9px}
.detail{border-top:1px solid #364568;margin-top:13px;padding-top:10px;font-size:13px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere;max-height:40vh;overflow:auto}
.key{display:flex;gap:12px;margin-top:12px;font-size:11px;color:#b8c6db}.footer{position:absolute;right:16px;bottom:16px;font-size:11px;color:#a9bbd7}
@media(max-width:600px){.panel{max-height:48vh;overflow:auto} }
</style></head><body><canvas id="sky" aria-label="記憶宇宙星圖"></canvas>
<div class="panel"><h1>✦ Cosmos Memory</h1><div class="sub" id="count">將專案化成星系，把有來源的記憶串成星座。點擊星點查看證據。</div>
<select id="galaxy"><option value="">全部星系</option></select><input id="search" placeholder="搜尋星星、來源、內容…" aria-label="搜尋記憶"/>
<div class="key"><span>● 藍：已確認</span><span>● 琥珀：草稿</span><span>● 灰：已淘汰</span></div>
<div class="detail" id="detail">用滑鼠滾輪縮放、拖曳移動，點選星點閱讀。</div></div><div class="footer">LOCAL • OFFLINE • 只顯示匯出的記憶</div>
<script>
const cosmos=__COSMOS_DATA__;
const cnv=document.getElementById('sky'),ctx=cnv.getContext('2d');const select=document.getElementById('galaxy'),input=document.getElementById('search'),detail=document.getElementById('detail');
const galaxies=[...new Set(cosmos.nodes.map(n=>n.galaxy))].sort();for(const g of galaxies){const o=document.createElement('option');o.value=g;o.textContent=g;select.append(o)}
function hash(s){let h=2166136261;for(const ch of s){h^=ch.charCodeAt(0);h=Math.imul(h,16777619)}return h>>>0}
const points=new Map();const centers=new Map();galaxies.forEach((g,i)=>{const a=i*2.39996,rr=galaxies.length===1?0:270+120*Math.sqrt(i);centers.set(g,{x:Math.cos(a)*rr,y:Math.sin(a)*rr})});
const grouped=new Map();for(const n of cosmos.nodes){if(!grouped.has(n.galaxy))grouped.set(n.galaxy,[]);grouped.get(n.galaxy).push(n)}for(const [g,nodes]of grouped){const c=centers.get(g);nodes.forEach((n,i)=>{const a=hash(n.id)%6283/1000,rr=34+18*Math.sqrt(i+1);points.set(n.id,{x:c.x+rr*Math.cos(a),y:c.y+rr*Math.sin(a)})})}
let scale=1,pan={x:0,y:0},hover=null,selected=null,drag=null,changed=false;
const bg=Array.from({length:260},(_,i)=>({x:(hash('x'+i)%4000)-2000,y:(hash('y'+i)%3000)-1500,r:0.5+hash('r'+i)%16/20}));
function resize(){const d=Math.min(devicePixelRatio||1,2);cnv.width=innerWidth*d;cnv.height=innerHeight*d;ctx.setTransform(d,0,0,d,0,0);paint()};
function xy(p){return{x:innerWidth/2+pan.x+p.x*scale,y:innerHeight/2+pan.y+p.y*scale}}
function visible(n){const g=select.value,txt=input.value.trim().toLocaleLowerCase();return(!g||n.galaxy===g)&&(!txt||[n.title,n.content,n.source,n.galaxy,n.kind].some(x=>x.toLocaleLowerCase().includes(txt)))}
function paint(){ctx.clearRect(0,0,innerWidth,innerHeight);const gr=ctx.createRadialGradient(innerWidth*.65,innerHeight*.48,15,innerWidth*.65,innerHeight*.48,Math.max(innerWidth,innerHeight));gr.addColorStop(0,'#101f45');gr.addColorStop(1,'#050817');ctx.fillStyle=gr;ctx.fillRect(0,0,innerWidth,innerHeight);
for(const s of bg){let p=xy(s);ctx.fillStyle='#9db2cf50';ctx.beginPath();ctx.arc(p.x,p.y,s.r,0,7);ctx.fill()}
const nodes=cosmos.nodes.filter(visible);const vis=new Set(nodes.map(n=>n.id));
for(const l of cosmos.links){if(!vis.has(l.from_id)||!vis.has(l.to_id))continue;let a=xy(points.get(l.from_id)),b=xy(points.get(l.to_id));ctx.strokeStyle=l.relation==='contradicts'?'#f1a85a88':'#5679bd55';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke()}
for(const [g,c] of centers){if(select.value&&g!==select.value)continue;const p=xy(c);ctx.fillStyle='#b7c7e9a8';ctx.font='600 13px system-ui';ctx.fillText('✧ '+g,p.x+12,p.y-16)}
for(const n of nodes){const p=xy(points.get(n.id));let color=n.status==='confirmed'?'#8abfff':n.status==='deprecated'?'#70829f':'#ffc37b';const r=(hover===n.id||selected===n.id)?8:5;ctx.shadowBlur=15;ctx.shadowColor=color;ctx.fillStyle=color;ctx.beginPath();ctx.arc(p.x,p.y,r,0,7);ctx.fill();ctx.shadowBlur=0;if(hover===n.id||selected===n.id){ctx.fillStyle='#ecf3ff';ctx.font='12px system-ui';ctx.fillText(n.title,p.x+10,p.y-12)}}
document.getElementById('count').textContent=`${nodes.length} 顆星 · ${galaxies.length} 個星系 · ${cosmos.links.length} 條連線`;
}
function nearest(x,y){let best=null,dmin=16;for(const n of cosmos.nodes.filter(visible)){const p=xy(points.get(n.id)),d=Math.hypot(x-p.x,y-p.y);if(d<dmin){dmin=d;best=n}}return best}
cnv.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,px:pan.x,py:pan.y};changed=false;cnv.setPointerCapture(e.pointerId)});
cnv.addEventListener('pointermove',e=>{if(drag){if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>4)changed=true;pan.x=drag.px+e.clientX-drag.x;pan.y=drag.py+e.clientY-drag.y}else{hover=nearest(e.clientX,e.clientY)?.id||null}paint()});
cnv.addEventListener('pointerup',e=>{if(drag&&!changed){const n=nearest(e.clientX,e.clientY);selected=n?.id||null;if(n)detail.textContent=`${n.title}\n${n.galaxy} · ${n.kind} · ${n.status}\n來源：${n.source}\n建立：${n.created_at}\n\n${n.content}`;else detail.textContent='點擊星點查看記憶來源與內容。'}drag=null;paint()});
cnv.addEventListener('wheel',e=>{e.preventDefault();scale=Math.min(3,Math.max(.25,scale*(e.deltaY>0?.91:1.1)));paint()},{passive:false});
select.addEventListener('change',paint);input.addEventListener('input',paint);addEventListener('resize',resize);resize();
</script></body></html>'''



def layout_galaxy_3d(rows):
    """Illustrative XYZ layout. NOT semantic embedding coordinates."""
    from math import cos, sin, pi, sqrt
    gals = sorted({n["galaxy"] for n in rows})
    centers = {}
    for i,g in enumerate(gals):
        angle = 2*pi*i/max(1,len(gals))
        centers[g] = [round(310*cos(angle),4),round(95*sin(angle*1.6),4),round(310*sin(angle),4)] if len(gals)>1 else [0,0,0]
    group = {g: [] for g in gals}
    for n in rows:
        group[n['galaxy']].append(n)
    for g in gals:
        for i,n in enumerate(sorted(group[g],key=lambda n:n['id'])):
            # Fibonacci sphere + small deterministic, ID-derived displacement.
            count=len(group[g]); theta = i*2.399963229728653
            y=1-2*(i+.5)/count
            rad=sqrt(max(0,1-y*y))
            r=42+11*sqrt(i+1)
            n['position']=[round(centers[g][0]+r*cos(theta)*rad,4),
                           round(centers[g][1]+r*y,4),
                           round(centers[g][2]+r*sin(theta)*rad,4)]
    return centers


def layout_embeddings_pca(rows, path):
    """Optional user-provided vector coordinates -> 3D via PCA. No model/API calls."""
    try:
        vectors=json.loads(Path(path).expanduser().read_text(encoding='utf-8'))
    except (OSError,json.JSONDecodeError) as exc:
        raise ValueError('Could not load local vector JSON: '+str(exc)) from exc
    if not isinstance(vectors,dict):
        raise ValueError('Vector file must be {memory_id: [float, ...], ...}')
    missing=[n['id'] for n in rows if n['id'] not in vectors]
    if missing:
        raise ValueError('Vectors missing for exported stars: '+', '.join(missing[:6]))
    if not rows:
        return {}, 0
    try:
        import numpy as np
    except ImportError as exc:
        raise ValueError('Vector PCA layout requires NumPy (pip install numpy); default 3D demo does not.') from exc
    try:
        X=np.array([vectors[n['id']] for n in rows],dtype=float)
    except (ValueError,TypeError) as exc:
        raise ValueError('Invalid embedding vectors: '+str(exc)) from exc
    if X.ndim!=2 or X.shape[1]<3 or not np.isfinite(X).all():
        raise ValueError('Vectors must be same length (>=3) and contain only finite numbers')
    dim=int(X.shape[1]);X-=X.mean(axis=0,keepdims=True)
    # PCA is a projection for display, not a nearest-neighbor index.
    _u,_s,Vt=np.linalg.svd(X,full_matrices=False)
    comp=Vt[:3,:]
    coords=X@comp.T
    if coords.shape[1]<3:coords=np.pad(coords,((0,0),(0,3-coords.shape[1])))
    for j in range(3):
        pivot=int(np.argmax(np.abs(comp[j]))) if j<len(comp) else None
        if pivot is not None and comp[j,pivot]<0:coords[:,j]*=-1
    scale=max(1e-10,float(np.max(np.linalg.norm(coords,axis=1))))
    coords=coords*(430/scale)
    for n,xyz in zip(rows,coords):n['position']=[round(float(v),5) for v in xyz]
    centers={}
    for galaxy in sorted({n['galaxy'] for n in rows}):
        vs=np.array([n['position'] for n in rows if n['galaxy']==galaxy],dtype=float)
        centers[galaxy]=[round(float(v),5) for v in vs.mean(axis=0)]
    return centers,dim


def cmd_export3d(con,args):
    rows, links, permitted = export_graph(con, args)
    if args.vector_file:
        centers,dim=layout_embeddings_pca(rows,args.vector_file)
        mode='pca-from-vectors'
    else:
        centers=layout_galaxy_3d(rows)
        dim=0
        mode='galaxy-3d-demo'
    payload={"nodes":rows,"links":links,"centers":centers,"layout_mode":mode,
             "embedding_dimensions":dim,"generated_at":now()}
    # Prevent user content from terminating the JavaScript script element.
    data=json.dumps(payload,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c')
    template_path = Path(__file__).resolve().parents[1]/'assets'/'cosmos3d.html'
    template = template_path.read_text(encoding='utf-8')
    inputs = [template_path] + ([args.vector_file] if args.vector_file else [])
    output = write_export(con, args.output, template.replace('__COSMOS_DATA__',data), inputs)
    print(f"Wrote {output} ({len(rows)} stars, {len(links)} links, mode={mode}, visibility={','.join(sorted(permitted))})")

def main(argv=None):
    p = argparse.ArgumentParser(description="Cosmos Memory: local, opt-in memory constellations", allow_abbrev=False)
    p.add_argument("--db", action=ScopeArgument, help="SQLite path; defaults to ~/.cosmos-memory/cosmos.db")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init")
    a = sub.add_parser("add")
    for flag in ("galaxy", "title", "content", "source"):
        a.add_argument("--" + flag, required=True)
    a.add_argument("--kind", choices=KINDS, required=True)
    a.add_argument("--privacy", choices=PRIVACY, default="private")
    a.add_argument("--tags", default="", help="comma separated")
    a = sub.add_parser("list")
    a.add_argument("--galaxy")
    a.add_argument("--status", choices=STATUSES)
    a = sub.add_parser("search")
    a.add_argument("--query", required=True)
    a.add_argument("--galaxy")
    a.add_argument("--limit", type=int, default=20)
    a = sub.add_parser("recall", help="scoped confirmed-only cosine/RRF recall with explicit lexical fallback")
    add_recall_options(a)
    a = sub.add_parser("show", allow_abbrev=False)
    a.add_argument("--id", required=True, action=ScopeArgument)
    a.add_argument("--galaxy", action=ScopeArgument, help="Require this project for the memory and both link endpoints")
    a = sub.add_parser("approve")
    a.add_argument("--id", required=True)
    a = sub.add_parser("relate")
    a.add_argument("--from", dest="from_id", required=True)
    a.add_argument("--to", dest="to_id", required=True)
    a.add_argument("--relation", required=True, choices=RELATIONS)
    a = sub.add_parser("context")
    a.add_argument("--galaxy")
    a.add_argument("--query")
    a.add_argument("--budget", type=int, default=3000, help="max characters, not tokens")
    add_recall_options(a, context=True)
    a = sub.add_parser("export")
    a.add_argument("--output", required=True)
    a.add_argument("--include-internal", action="store_true")
    a.add_argument("--include-private", action="store_true")
    a = sub.add_parser("export3d")
    a.add_argument("--output", required=True)
    a.add_argument("--vector-file", help="Optional local JSON map: star ID -> embedding array. Requires NumPy for PCA.")
    a.add_argument("--include-internal", action="store_true")
    a.add_argument("--include-private", action="store_true")
    a = sub.add_parser("delete")
    a.add_argument("--id", required=True)
    a.add_argument("--yes", action="store_true", help="required explicit confirmation")
    args = p.parse_args(argv)
    con = None
    try:
        if args.cmd == "search" and args.limit <= 0:
            raise ValueError("Search limit must be > 0")
        if args.cmd == "context" and args.budget < 150:
            raise ValueError("Budget must be >= 150 characters")
        if args.cmd == "context" and args.mode is None:
            new_values = (args.index, args.top_k, args.model_dir, args.model_revision,
                          args.max_tokens, args.overlap_tokens, args.format)
            if (any(value is not None for value in new_values)
                    or args.include_draft or args.include_internal or args.include_private):
                raise ValueError("Recall options on context require explicit --mode lexical, semantic or hybrid")
        if args.cmd == "recall" or (args.cmd == "context" and args.mode is not None):
            cmd_recall(args)
            return 0
        readonly = args.cmd in {"list", "show", "search", "context", "export", "export3d"}
        con = connect(db_path(args.db), readonly=readonly)
        if readonly:
            # A multi-query export/context sees one consistent source snapshot.
            con.execute("BEGIN")
        if args.cmd == "init":
            print("Initialized:", db_path(args.db))
        elif args.cmd == "add":
            add(con, args)
        elif args.cmd == "list":
            print(json.dumps([display(r) for r in get_list(con, args.galaxy, args.status)], ensure_ascii=False, indent=2))
        elif args.cmd == "show":
            print(json.dumps(show_memory(con, args.id, args.galaxy), ensure_ascii=False, indent=2))
        elif args.cmd == "search":
            print(json.dumps([display(r) for r in search(con, args.query, args.galaxy, args.limit)], ensure_ascii=False, indent=2))
        elif args.cmd == "approve":
            row = require_memory(con, args.id)
            if row["status"] == "deprecated":
                raise ValueError("Cannot approve deprecated memory")
            con.execute("UPDATE memory SET status='confirmed',updated_at=? WHERE id=?", (now(), args.id))
            audit(con, "approve", args.id)
            con.commit()
            print("Confirmed", args.id)
        elif args.cmd == "relate":
            require_memory(con, args.from_id)
            require_memory(con, args.to_id)
            if args.from_id == args.to_id:
                raise ValueError("Cannot link a star to itself")
            con.execute("INSERT OR IGNORE INTO link VALUES(?,?,?,?)",
                        (args.from_id, args.to_id, args.relation, now()))
            audit(con, "relate", args.from_id, {"to": args.to_id, "relation": args.relation})
            con.commit()
            print("Linked", args.from_id, args.relation, args.to_id)
        elif args.cmd == "context":
            cmd_context(con, args)
        elif args.cmd == "export":
            cmd_export(con, args)
        elif args.cmd == "export3d":
            cmd_export3d(con, args)
        elif args.cmd == "delete":
            if not args.yes:
                raise ValueError("Deletion requires --yes and explicit user request")
            require_memory(con, args.id)
            if fts_exists(con):
                con.execute("DELETE FROM memory_fts WHERE id=?", (args.id,))
            con.execute("DELETE FROM memory WHERE id=?", (args.id,))
            audit(con, "delete", args.id)
            con.commit()
            print("Deleted", args.id)
    except (ValueError, sqlite3.Error, OSError) as exc:
        print("Error:", exc, file=sys.stderr)
        return 2
    finally:
        if con is not None:
            con.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
