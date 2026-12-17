// Node 22.7+ imports the actual browser module with automatic ESM detection.
import assert from "node:assert/strict";
import {trace} from "../client/shared/lab.js";

let traces = 0, frames = 0;
const range = (start, end) => Array.from({length: end - start + 1}, (_, i) => start + i);
function walk(task, input, fixed) {
  const steps = trace(task, input, fixed);
  traces++;
  frames += steps.length;
  return steps;
}
for (const fixed of [false, true]) {
  for (const target of range(-5, 8)) {
    const a = [1, 1, 2], accept = n => fixed ? n < target : n <= target;
    const answer = a.filter(accept).length, expected = a.filter(x => x < target).length;
    const steps = walk("boundary-beacon", target, fixed);
    let lo = 0, hi = a.length;
    for (const {at, cells, caption} of steps.slice(0, -1)) {
      assert.deepEqual(cells, a);
      assert.ok(at >= lo && at < hi && answer >= lo && answer <= hi);
      assert.ok(caption.startsWith("["+lo+", "+hi+")"));
      assert.ok(caption.includes(" is "+accept(a[at])+"."));
      if (accept(a[at])) lo = at + 1;
      else hi = at;
      assert.ok(a.slice(0,lo).every(accept) && a.slice(hi).every(x => !accept(x)));
    }
    assert.equal(lo, hi);
    assert.equal(steps.at(-1).at, answer); // The end sentinel is legal.
    assert.ok(steps.at(-1).caption.includes("Count "+answer+" · expected "+expected+"."));
  }
  for (const reward of [...range(1, 64), 1000, 1000000]) {
    const jobs = [[0,1,1], [0,2,reward]];
    const feasible = [[],[0],[1],[0,1]].filter(set =>
      set.length < 2 || jobs[set[0]][1] <= jobs[set[1]][0]);
    const optimum = Math.max(...feasible.map(set => set.reduce((v,i) => v + jobs[i][2], 0)));
    const steps = walk("relay-windows", reward, fixed);
    assert.equal(steps.length, 3);
    for (const step of steps) assert.deepEqual(step.cells, jobs.map(job => job[2]));
    assert.deepEqual(steps.slice(0,2).map(s => s.at), [0,1]);
    const last = steps.at(-1);
    assert.equal(last.cells[last.at], fixed ? optimum : 1);
    if (fixed) assert.ok(last.caption.endsWith("= "+optimum+"."));
    else assert.ok(last.caption.includes("Score 1 · optimum "+optimum+". The reward ratio is 1/"+optimum+"."));
  }
  for (const budget of range(0, 32)) {
    const impact = k => 3 * Math.min(fixed ? 1 : Infinity, Math.floor(k/2));
    const steps = walk("workshop-grants", budget, fixed);
    assert.equal(steps.length, Math.max(0,budget-1)+1);
    for (const [j, {at, cells, caption}] of steps.slice(0,-1).entries()) {
      assert.equal(at, fixed ? budget-j : j+2);
      assert.deepEqual(cells, range(0,budget).map(k => (fixed ? k >= at : k <= at) ? impact(k) : 0));
      const prior = fixed ? 0 : impact(at-2);
      assert.ok(caption.includes("reads "+prior+" at "+(at-2)+" and adds 3."));
      assert.equal(caption.includes("already funded"), prior > 0);
    }
    const last = steps.at(-1);
    assert.deepEqual(last.cells, range(0,budget).map(impact));
    assert.equal(last.at, budget);
    assert.ok(last.caption.includes("Impact "+impact(budget)+" · expected "+(budget < 2 ? 0 : 3)+"."));
  }
}
console.log("Verified "+traces+" algorithm traces and "+frames+" frames against independent computations.");
console.log("Both strategies, targets −5…8, rewards 1…64 plus 1000 and 1000000, budgets 0…32.");
