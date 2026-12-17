"""Private, quiescent Kattnip snapshot or restore. All output stays local.

Capture --data DIR --out NEWDIR --urls PRIVATE_LIST
Restore --data FRESH_DIR --restore NEWDIR after seeding history.sqlite3 before
starting a fresh hub. One canonical problem URL per line. All catalog, history
and current URLs are added. The authenticated 020 inventory includes paused drafts and cases.
The selection moves during inspection. Stop typing and suspend automatic
following before starting. Keep snapshots private and outside the repository.
"""
import argparse
from contextlib import closing
from hashlib import sha256
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
import time

LOCAL='http://127.0.0.1:8765'
ORIGINAL=LOCAL+'/practice/'
KATTIS='https://open.kattis.com/problems/'
DATABASE='history.sqlite3'
STATE='state.json'
LIMIT=64000


class Stop(Exception):
    """Only constant redacted diagnostics may be passed to this exception."""


def require(ok, reason='Invalid local state'):
    if not ok:
        raise Stop(reason)


def digest(data):
    return sha256(data).hexdigest()


def encode(value):
    return json.dumps(value,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode('utf-8')


def regular(path, private=False):
    info=path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid==os.geteuid(),'Expected owned regular files')
    if private:
        require(not info.st_mode & 0o077,'Use private file permissions')
    return path


def db_rows(connection):
    require(connection.execute('PRAGMA integrity_check').fetchall()==[('ok',)],'SQLite integrity check failed')
    return connection.execute('SELECT rowid,id,payload FROM sessions ORDER BY rowid DESC').fetchall()


def database(path):
    return sqlite3.connect(regular(path).absolute().as_uri()+'?mode=ro',uri=True,timeout=4)


def catalog_problem(url,catalog):
    require(isinstance(url,str) and url.startswith((KATTIS,ORIGINAL)),'Invalid canonical problem URL')
    slug=url.rsplit('/',1)[-1]
    require(re.fullmatch(r'[a-z0-9][a-z0-9-]{0,79}',slug),'Invalid problem identifier')
    if url==KATTIS+slug:
        return dict(source='kattis',slug=slug,url=url,version=None)
    require(url==ORIGINAL+slug and slug in catalog,'Unknown original task')
    return dict(source='original',slug=slug,url=url,version=catalog[slug]['version'])


def validate_case_set(value):
    require(type(value) is list and len(value)<=12,'Unexpected case count')
    for row in value:
        require(set(row)=={'input','expected'} and row['expected'].strip(),'Invalid case fields')
        for k,n in [('input',8192),('expected',3600)]:
            text=row[k]
            require(isinstance(text,str) and len(text.encode())<=n and
                    all(ch.isprintable() or ch in '\n\r\t' for ch in text),'Invalid case text')


class Hub:
    def __init__(self,folder):
        self.path=folder/'bridge.token'
        self.secret=regular(self.path,True).read_text().strip()
        require(re.fullmatch(r'[A-Za-z0-9_-]{43}',self.secret),'Invalid local pairing file')
        self.serial=0
        self.previous=0
        self.catalog=self.request('/api/catalog')
        self.state=self.tool('get_state')
        require(isinstance(self.state.get('generation'),int),'Missing generation')
        self.original=self.state['problem']

    def request(self,route,body=None):
        require(regular(self.path,True).read_text().strip()==self.secret,'Hub changed during transfer')
        headers={'Content-Type':'application/json','Accept':'application/json, text/event-stream'}
        headers['Kattnip-Recovery']=regular(self.path.with_name('recovery.token'),True).read_text().strip()
        if route=='/mcp':
            headers.update({'MCP-Protocol-Version':'2025-11-25','Authorization':'Bearer '+self.secret})
        else:
            headers['Authorization']='Bearer '+self.secret
        with closing(HTTPConnection('127.0.0.1',8765,timeout=8)) as conn:
            conn.request('GET' if body is None else 'POST',route,None if body is None else encode(body),headers)
            reply=conn.getresponse()
            require(reply.status==200,'Local API refused request or detected a conflict')
            return json.loads(reply.read())

    def tool(self,name,**arguments):
        # Stay below the existing MCP budget, even with other readers.
        wait=.025-(time.monotonic()-self.previous)
        if wait>0: time.sleep(wait)
        self.previous=time.monotonic()
        self.serial+=1
        reply=self.request('/mcp',dict(id=self.serial,jsonrpc='2.0',method='tools/call',
            params=dict(name=name,arguments=arguments)))
        result=reply.get('result',{})
        require(reply.get('id')==self.serial and not result.get('isError') and 'structuredContent' in result,
                'MCP conflict or rejected operation')
        return result['structuredContent']

    def unchanged(self):
        require(self.tool('get_state')==self.state,'Concurrent workspace write')

    def select(self,problem):
        if self.state['problem']==problem:
            self.unchanged()
            return
        generation=self.state['generation']
        result=(self.tool('select_problem',url=problem['url'],base=generation)
                if problem else self.tool('pause',base=generation))
        require(result['generation']==generation+1 and result['problem']==problem,
                'Unexpected selection or generation')
        self.state=result

    def push(self,code):
        generation=self.state['generation']
        require(self.state['revision'] is None,'Refusing to replace existing draft')
        result=self.tool('push_revision',base=generation,url=self.state['problem']['url'],code=code)
        require(result['generation']==generation+1 and result['problem']==self.state['problem'] and
                result['revision']['code']==code,'Unexpected restored revision')
        self.state=result

    def cases(self,problem,new=None):
        if problem['source']=='original':
            return []
        args={'problem':problem}
        if new is not None:
            args.update(base=None,cases=new)
        value=self.request('/api/practice-cases',args)
        rows=value['cases']
        validate_case_set(rows)
        pairs=[(r['input'],r['expected']) for r in rows]
        label='kattis/'+problem['slug']+'/personal-v1/'+digest(encode(pairs)) if rows else None
        require(value['suite']==label and (new is None or new==rows),'Unexpected case-set change')
        return rows

    def scan(self,urls):
        drafts,cases={},{}
        try:
            for url in sorted(urls):
                problem=catalog_problem(url,self.catalog)
                self.select(problem)
                revision=self.state['revision']
                if revision is not None:
                    encoded=revision['code'].encode('utf-8')
                    require(len(encoded)<=LIMIT and digest(encoded)==revision['sha256'],'Draft digest mismatch')
                    drafts[url]=revision['code']
                rows=self.cases(problem)
                if rows:cases[url]=rows
        finally:
            # Always use the last acknowledged generation, never take another
            # writer's generation as permission to overwrite its selection.
            self.select(self.original)
        self.unchanged()
        return dict(drafts=drafts,cases=cases)

    def known(self,rows):
        urls={ORIGINAL+slug for slug in self.catalog}
        if self.original:urls.add(self.original['url'])
        index=self.request('/api/update-inventory')
        require(index.get('schema')==1 and isinstance(index.get('urls'),list)
                and isinstance(index.get('cases'),list),'Incomplete inventory. Do not restart.')
        urls.update(index['urls'])
        urls.update(KATTIS+slug for slug in index['cases'])
        summaries=self.request('/api/history')
        require(len(summaries)==len(rows),'History changed or wrong data directory')
        for item,(_,sid,payload) in zip(summaries,rows):
            saved=json.loads(payload)
            require(saved['id']==item['id']==sid and saved['problem']==item['problem'],
                    'History changed or wrong data directory')
            urls.add(saved['problem']['url'])
        for url in urls:catalog_problem(url,self.catalog)
        return urls


def stable(db,rows,version):
    require(db_rows(db)==rows and db.execute('PRAGMA data_version').fetchone()==version,
            'SQLite changed during transfer')


def manifest(folder):
    return ''.join(digest(regular(folder/name,True).read_bytes())+'  '+name+'\n'
                   for name in (DATABASE,STATE)).encode()


def save_file(path,data):
    with path.open('xb') as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())


def capture(hub,db,rows,version,folder,urls):
    require(not folder.exists() and not folder.is_symlink(),'Use a new snapshot directory')
    original_index=hub.request('/api/update-inventory')
    require(isinstance(original_index.get('suites'),dict),'Case inventory unavailable. Keep running.')
    known=hub.known(rows)
    for line in regular(urls).read_text(encoding='utf-8').splitlines():
        line=line.strip()
        if not line or line.startswith('#'):continue
        known.add(catalog_problem(line,hub.catalog)['url'])
    folder.mkdir(mode=0o700)
    initial=hub.scan(known)
    with closing(sqlite3.connect(folder/DATABASE)) as backup:
        db.backup(backup)
        require(db_rows(backup)==rows,'Backup readback mismatch')
    require(hub.known(rows)<=known,"Inventory grew during capture. Retry without stopping.")
    require(hub.scan(known)==initial,'Draft or cases changed between captures')
    stable(db,rows,version)
    original=hub.original['url'] if hub.original else None
    record=dict(format=1,selected=original,urls=sorted(known),**initial)
    save_file(folder/STATE,encode(record))
    seal=manifest(folder)
    require(json.loads((folder/STATE).read_bytes())==record,'Snapshot readback mismatch')
    hub.unchanged()
    stable(db,rows,version)
    require(hub.known(rows)<=known and hub.request('/api/update-inventory')==original_index,
            'Paused draft or personal suite changed. Keep running and repeat capture.')
    hub.unchanged()
    save_file(folder/'SHA256SUMS',seal)
    require(manifest(folder)==seal,'Snapshot digest mismatch')
    return record


def restore(hub,db,rows,version,folder):
    info=folder.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid==os.geteuid() and not info.st_mode & 0o077,
            'Expected private snapshot directory')
    seal=regular(folder/'SHA256SUMS',True).read_bytes()
    require(seal==manifest(folder),'Snapshot digest mismatch')
    with closing(database(folder/DATABASE)) as backup:
        require(db_rows(backup)==rows,'Seed fresh data from the snapshot database before startup')
    record=json.loads((folder/STATE).read_bytes())
    require(record['format']==1 and manifest(folder)==seal,'Snapshot changed')
    require(not hub.original and hub.state['revision'] is None,'Restore requires a fresh paused hub')
    known=set(record['urls'])
    expected={key:record[key] for key in ('drafts','cases')}
    require(hub.known(rows)<=known and record['urls']==sorted(known) and
            (record['selected'] is None or record['selected'] in known),
            'Snapshot URL inventory differs')
    for url in known:catalog_problem(url,hub.catalog)
    for key,entries in expected.items():
        require(set(entries)<=known and len(entries)<=32,'Unexpected item inventory')
        for url,value in entries.items():
            if key=='drafts':
                require(isinstance(value,str) and len(value.encode())<=LIMIT,'Invalid draft')
            else:
                require(url.startswith(KATTIS) and value,'Invalid case owner')
                validate_case_set(value)
    # A prior paused process may still have drafts. Probe every known URL
    # before pushing anything, then use optimistic checks for each write.
    empty={'drafts':{},'cases':{}}
    for _ in range(2):
        require(hub.scan(known)==empty,'Existing volatile data. Use a fresh hub')
    stable(db,rows,version)
    try:
        for url in sorted(known):
            problem=catalog_problem(url,hub.catalog)
            hub.select(problem)
            require(hub.state['revision'] is None and not hub.cases(problem),'Unexpected concurrent data')
            if url in record['drafts']:hub.push(record['drafts'][url])
            if url in record['cases']:hub.cases(problem,record['cases'][url])
            hub.unchanged()
        selected=record['selected']
        hub.original=catalog_problem(selected,hub.catalog) if selected is not None else None
    finally:
        hub.select(hub.original)
    for _ in range(2):
        require(hub.scan(known)==expected,'Restored drafts or cases differ')
    stable(db,rows,version)
    require(manifest(folder)==seal,'Snapshot changed during restore')
    hub.unchanged()
    return record


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Stop('Invalid arguments. See --help for supported options')


def main():
    parser=Parser(description=__doc__)
    parser.add_argument('--data',type=Path,required=True)
    parser.add_argument('--urls',type=Path)
    task=parser.add_mutually_exclusive_group(required=True)
    task.add_argument('--out',type=Path)
    task.add_argument('--restore',type=Path)
    args=parser.parse_args()
    require(bool(args.urls)==bool(args.out),'Provide --urls with capture only')
    os.umask(0o077)
    hub=Hub(args.data)
    with closing(database(args.data/DATABASE)) as db:
        version=db.execute('PRAGMA data_version').fetchone()
        rows=db_rows(db)
        if args.out:record=capture(hub,db,rows,version,args.out,args.urls)
        else:
            require(not os.path.samefile(args.restore/DATABASE,args.data/DATABASE),'Seed a separate database copy')
            record=restore(hub,db,rows,version,args.restore)
    print('PASS','capture' if args.out else 'restore','two matching reads, original selection or pause, SQLite integrity')
    print('Covered',len(record['urls']),'problems,',len(record['drafts']),'drafts,',
          len(record['cases']),'case sets,',len(rows),'history sessions')
    print('Scope includes catalog, history, active and supplied URLs. Private 020 inventory includes paused drafts and cases, excluding unsaved editor buffers.')


if __name__=='__main__':
    try:main()
    except Stop as error:
        sys.exit('STOP. '+str(error)+'. Keep all source data intact.')
    except (KeyboardInterrupt,Exception):
        sys.exit('STOP. Interrupted or invalid local files, database or service. Keep all source data intact.')
