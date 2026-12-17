"""Strict C++20 compilation inside the unchanged judge. Read generated files from the host test."""
from pathlib import Path
import json
import sys
import tempfile
import time
import subprocess

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from engine.judge import run_box, probe

probe()
source=json.load(sys.stdin)
snippets=json.loads(subprocess.check_output(['node','-p','JSON.stringify(require("./vscode/cpp20").snippets)']))
expected=[('2\n4 9\n','4\n9\n'),('6 7 nope','6\n7\n'),('','2\n'),('','1 4\n'),('','5\n'),('','3\n'),('','3\n'),('','3\n2\n1\n')]
assert len(snippets)==len(expected)
cases=[
    ('starter','kattis','','',''), ('local','local','','',''), ('challenge','hidden','','',''),
    ('single','kattis','int n; if (std::cin >> n) std::cout << n * 2;','4\n','8'),
    ('64 bit','kattis','i64 sum=0; for(i64 x; std::cin>>x;) sum += x; std::cout << sum;', '9000000000 9000000000 9000000000','27000000000'),
    ('no input','kattis','std::cout << "Hi!";','','Hi!'),
    *((name,'kattis',body,stdin,output) for (name,body),(stdin,output) in zip(snippets,expected))
]
for name, base, body, stdin, output in cases:
    code=source[base]
    assert code.count('void solve() {\n    \n}')==1
    code=code.replace('void solve() {\n    \n}', 'void solve() {\n    '+body+'\n}')
    with tempfile.TemporaryDirectory(prefix='kattnip-cpp20-') as folder:
        root=Path(folder)
        (root/'main.cpp').write_text(code,encoding='utf-8')
        start=time.monotonic()
        result,_,stderr=run_box(['/usr/bin/g++','-std=c++20','-O2','-Wall','-Wextra','-Werror',
            '-Wpedantic','-pedantic-errors','/work/main.cpp','-o','/work/player'],work=root)
        assert result==0 and not stderr,(result,stderr)
        compiled=time.monotonic()-start
        result,out,stderr=run_box([root/'player'],stdin.encode())
        assert (result,out,stderr)==(0,output,''),(name,result,out,stderr)
        print('PASS C++20',name,round(compiled,3),'s compile')
