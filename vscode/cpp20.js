'use strict';
// Explicit insertions for an open draft. No global editor settings or snippet files.
const snippets=[
  ['Read a test count','int tests;\nif (!(std::cin >> tests) || tests < 0) return;\nfor (int tc = 0; tc < tests; ++tc) {\n    i64 x;\n    if (!(std::cin >> x)) return;\n    std::cout << x << \'\\n\';\n}'],
  ['Read until EOF','for (i64 x; std::cin >> x;) {\n    std::cout << x << \'\\n\';\n}'],
  ['Typed min-heap','std::priority_queue<i64, std::vector<i64>, std::greater<i64>> heap;\nheap.push(4);\nheap.push(2);\nstd::cout << heap.top() << \'\\n\';'],
  ['Constrained min and max','auto update_min = []<std::totally_ordered T>(T& a, const T& b) {\n    if (b < a) a = b;\n};\nauto update_max = []<std::totally_ordered T>(T& a, const T& b) {\n    if (a < b) a = b;\n};\ni64 low = 2, high = 2;\nupdate_min(low, i64{1});\nupdate_max(high, i64{4});\nstd::cout << low << \' \' << high << \'\\n\';'],
  ['Overflow-safe midpoint','const i64 first = 2, last = 8;\nstd::cout << std::midpoint(first, last) << \'\\n\';'],
  ['Signed range size','std::vector<i64> values{1, 2, 3};\nstd::cout << std::ssize(values) << \'\\n\';'],
  ['Count set bits','const u64 mask = 13;\nstd::cout << std::popcount(mask) << \'\\n\';'],
  ['Sort and reverse a range','std::vector<i64> values{3, 1, 2};\nrng::sort(values);\nfor (i64 x : values | views::reverse) std::cout << x << \'\\n\';']
];
async function insert(v,eligible){
  const editor=v.window.activeTextEditor,doc=editor?.document,version=doc?.version;
  if(!doc||!eligible(doc))throw Error('Open a mapped C++20 draft first.');
  const item=await v.window.showQuickPick(snippets.map(([label,body])=>({label,body,detail:body.split('\n')[0]})),
    {title:'Insert a C++20 example inside solve() · uses Kattnip starter headers'});
  if(!item)return;
  if(editor!==v.window.activeTextEditor||doc.version!==version||!eligible(doc))throw Error('Draft changed. Select the insertion again.');
  if(!await editor.insertSnippet(new v.SnippetString().appendText(item.body)))throw Error('The example could not be inserted.');
}
module.exports={snippets,insert};
