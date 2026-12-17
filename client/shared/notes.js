// Suggestions are questions indexed by tokens. They never affect test results.
const topics = {
  "relay-windows": [
    [/stable_sort|free_at|(?<!\w)sort\s*\(/, "Can an early finish cost points?",
      "Try [0,1) worth 1 and [0,2) worth 2. Taking the first blocks the second. Their finish times differ, so changing the tie-break cannot repair this choice.",
      "For the first i jobs in finish order, Dᵢ = max(Dᵢ₋₁, wᵢ + Dₚ₍ᵢ₎). The last chosen job either is i or precedes i. Its predecessor must end ≤ sᵢ. Binary search gives O(n log n) time and O(n) space."],
    [/ending\[|value\[|dp\[/, "Which earlier state is compatible?",
      "Let V(t) be the best total through time t. You can wait one tick, or finish a job here. A job starting at s can follow another ending exactly at s.",
      "V(t) = max(V(t−1), max{V(s) + w : end = t}). Since s < t, all dependencies are earlier. Bucketing jobs by end costs O(n + T) time and space for T ≤ 100,000."],
    [/\b(int|long long|int64_t)\s+(?:best|weight|ans|sum|total|value)\b/, "Can the total fit?",
      "100,000 adjacent unit intervals can each earn 1,000,000 points. Their sum reaches 100,000,000,000.",
      "2³¹ − 1 < 10¹¹ < 2⁶³ − 1. Check the accumulator, expression operands and return type. Widening the final result alone can be too late."]
  ],
  "boundary-beacon": [
    [/lower_bound|upper_bound|while\s*\(|\bmid\b/, "Where does equality go?",
      "Count values strictly below x. upper_bound advances past equal values. lower_bound stops at the first value ≥ x. For [1, 1, 2] and x = 1, the count is 0.",
      "On a sorted vector, maintain a[0…lo) < x and a[hi…n) ≥ x. The unresolved half-open range [lo, hi) shrinks: move lo to mid + 1 when a[mid] < x, otherwise move hi to mid. At lo = hi, that index is the count. Binary search takes O(log n) comparisons on a vector. Reading the values already takes O(n)."],
  ],
  "workshop-grants": [
    [/\bfor\s*\(|\bdp\[|\bmemo\b/, "Can one project pay twice?",
      "Imagine a single project with cost 2 and impact 3, with budget 4. The answer is 3. Reusing a freshly updated state can make it 6.",
      "Dᵢ(b) = max(Dᵢ₋₁(b), pᵢ + Dᵢ₋₁(b−cᵢ)) when b ≥ cᵢ. With one array, descending b preserves the previous row. O(nB) time, O(B) space."]
  ]
};
export function notes(code,slug,structural=false) {
  const lines=code.split("\n");
  const result=[];
  const clean=code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,
    s=>s.replace(/[^\n]/g," ")).split("\n");
  const insert=(index,title,why,math)=>{
    if(index>=0) result.push({line:index+1,title,why,math});
  };
  for(const [pattern,...message] of topics[slug]||[]) {
    const candidate = slug === "boundary-beacon" ? clean.findIndex(line => /\bstd\s*::\s*upper_bound\s*\(/.test(line)) : -1;
    const row = candidate >= 0 ? candidate : clean.findIndex(line => pattern.test(line));
    if(row<0)continue;
    const match = clean[row].match(candidate >= 0 ? /upper_bound/ : pattern);
    insert(row, ...message);
    Object.assign(result.at(-1),{column:match.index+1,endColumn:match.index+1+match[0].length});
    if (candidate >= 0) result.at(-1).trial = true;
  }
  if(structural || lines.length > 1200)return result;
  for(const [i,line] of clean.entries()){
    const f=line.match(/^\s*(?:static\s+)?(?:void|int|long long|bool|auto|double|int64_t)\s+([a-zA-Z_]\w*)\s*\([^;]*?\)\s*\{/);
    if(!f||f[1]==="main") continue;
    let depth=0,started=false;
    const call=new RegExp("\\b"+f[1]+"\\s*\\(");
    for(let j=i;j<clean.length;j++){
      const part=j===i?line.slice(line.indexOf("{")):clean[j];
      let body="";
      for(const c of part){
        if(c==="{"){depth++; started=true;}
        if(c==="}"&&--depth===0) break;
        body+=c;
      }
      if(call.test(body)){
        insert(j,"What shrinks on every call?",
          "This looks like a call back into "+f[1]+". Pick a nonnegative integer measure that strictly decreases on every branch. Test the smallest argument and a step that could repeat the same state.",
          "For two calls of size n−1 with constant work, T(n) = 2T(n−1) + O(1) grows exponentially. Caching by complete state can reduce work to O(states + transitions) with constant-time lookup. Stack depth still follows the longest dependency chain.");
        break;
      }
      if(started&&!depth)break;
    }
  }
  const j=clean.findIndex(x=>/\.\s*size\s*\(\s*\)\s*-\s*1\b/.test(x));
  insert(j,"What happens when size is zero?","Standard container sizes are unsigned. Inspect the empty case before subtracting one.","For an unsigned w-bit result, 0 − 1 wraps to 2ʷ − 1. A half-open range [0, size) avoids forming the last index.");
  return result;
}
