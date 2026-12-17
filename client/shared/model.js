import {APP} from "./api.js";

export const STARTER = `#include <iostream>
using namespace std;

int main() {
    // Write your solution here.
    return 0;
}
`;

export function problemAt(url, catalog) {
  const page = new URL(url);
  const slug = page.pathname.match(/^\/(problems|practice)\/([a-z0-9][a-z0-9-]{0,79})\/?$/)?.[2];
  if (!slug) return null;
  if (page.origin === "https://open.kattis.com" && page.pathname.startsWith("/problems/")) {
    return {source: "kattis", slug, url: page.origin + "/problems/" + slug, version: null};
  }
  if (page.origin === APP && page.pathname.startsWith("/practice/") && Object.hasOwn(catalog, slug)) {
    return {source: "original", slug, url: APP + "/practice/" + slug, version: catalog[slug].version};
  }
  return null;
}

export function newSession(problem, surface, parent = null) {
  return {
    schema: 1, id: crypto.randomUUID(), problem, surface, parent,
    createdAt: new Date().toISOString(), timeline: [], evidence: [],
  };
}

export function revisions(session) {
  return session.timeline.filter(event => event.kind === "revision");
}

export function completeRun(run) {
  return run?.status === "complete" && run.requested > 0 && Array.isArray(run.checks) && run.checks.length === run.requested &&
    run.checks.every(c=>["passed","wrong_answer","runtime_error"].includes(c.outcome));
}

export function compareRuns(before, after) {
  if (!completeRun(before) || !completeRun(after)) return null;
  if (before.suite !== after.suite) return null;
  const identity = run => JSON.stringify([
    run.judge, run.problemRevision, run.checks.map(item => [item.id, item.input, item.expected]),
  ]);
  if (identity(before) !== identity(after)) return null;
  const passed = (run, index) => run.checks[index].outcome === "passed";
  return {
    recovered: after.checks.filter((_, i) => passed(after, i) && !passed(before, i)).length,
    regressed: after.checks.filter((_, i) => !passed(after, i) && passed(before, i)).length,
  };
}

export async function snapshot(code, reason) {
  const bytes = new TextEncoder().encode(code);
  if (bytes.length > 64000) throw new Error("The editor supports snapshots up to 64 KB.");
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return {
    kind: "revision", id: crypto.randomUUID(), at: new Date().toISOString(), code, reason,
    sha256: Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, "0")).join(""),
  };
}

export class Capture {
  constructor(session, {save, onChange, onError}) {
    this.session = session;
    this.save = save;
    this.onChange = onChange;
    this.onError = onError;
    this.selected = this.head?.id;
    this.active = false;
    this.conflicted = false;
    this.pending = null;
    this.timer = null;
    this.queue = Promise.resolve();
  }

  get head() {
    return revisions(this.session).at(-1);
  }

  schedule(operation) {
    const next = this.queue.then(operation);
    this.queue = next.catch(error => {
      if (error.status === 409) {
        this.active = false;
        this.conflicted = true;
        this.pending = null;
        clearTimeout(this.timer);
        this.onChange();
      }
      this.onError(error.message);
    });
    return next;
  }

  select(id) {
    this.selected = id;
    this.onChange();
  }

  async persist() {
    if (this.conflicted) throw new Error("This editor has a stale copy. Open the latest saved attempt.");
    this.onChange();
    await this.save(this.session, this.selected, this.active);
  }

  append(event) {
    if (this.conflicted) throw new Error("This editor has a stale copy. Open the latest saved attempt.");
    if (this.session.timeline.length >= 100) {
      this.active = false;
      this.onChange();
      throw new Error("This attempt reached 100 timeline events. Open review to keep the captured history.");
    }
    this.session.timeline.push(event);
  }

  async checkpoint(code, reason) {
    const previous = this.head;
    if (previous?.code === code) return previous;
    const entry = await snapshot(code, reason);
    this.append(entry);
    if (!this.selected || this.selected === previous?.id) this.selected = entry.id;
    await this.persist();
    return entry;
  }

  begin(code) {
    this.active = true;
    return this.schedule(async () => {
      const reason = this.head ? "Recording resumed" : "Recording enabled";
      // Enabling recording after a remount also persists the resumed control state.
      if (this.head?.code === code) return this.persist();
      await this.checkpoint(code, reason);
    });
  }

  pause() {
    const flushed = this.flush();
    this.active = false;
    return flushed.then(() => this.gap("Recording paused. Edits during the pause were unobserved."));
  }

  gap(reason) {
    return this.schedule(async () => {
      if (!this.head) return;
      this.append({kind: "gap", id: crypto.randomUUID(), at: new Date().toISOString(), reason});
      await this.persist();
    });
  }

  observe(code, inputType) {
    if (!this.active) return;
    const reasons = {
      insertFromPaste: "Paste", historyUndo: "Undo", historyRedo: "Redo",
    };
    this.pending = {code, reason: reasons[inputType] || "Edit"};
    clearTimeout(this.timer);
    if (Object.hasOwn(reasons, inputType)) {
      this.flush().catch(() => {});
    } else {
      this.timer = setTimeout(() => this.flush().catch(() => {}), 550);
    }
  }

  flush() {
    clearTimeout(this.timer);
    const pending = this.pending;
    this.pending = null;
    if (!pending) return this.queue;
    return this.schedule(() => this.checkpoint(pending.code, pending.reason));
  }

  async revisionForRun(code) {
    const recorded = this.active;
    const flushed = this.flush();
    if (!recorded) {
      await flushed;
      return {revision: await snapshot(code, "Temporary run"), recorded};
    }
    const revision = await this.schedule(async () => {
      await flushed;
      const entry = await this.checkpoint(code, "Run requested");
      this.select(entry.id);
      return entry;
    });
    return {revision, recorded};
  }

  recordEvidence(result, revision) {
    return this.schedule(async () => {
      const existing = revisions(this.session).find(entry => entry.id === revision.id);
      if (!existing || result.revisionId !== revision.id || result.sha256 !== existing.sha256) {
        throw new Error("The result did not match its source checkpoint.");
      }
      if (this.session.evidence.length >= 40) throw new Error("The attempt reached its 40-run history limit.");
      this.session.evidence.push(result);
      await this.persist();
    });
  }
}

// Signed net change on exactly the same local cases. Preserve both counts.
export function gradeEdit(before, after) {
  const diff = compareRuns(before, after);
  if (!diff) return null;
  const {recovered, regressed} = diff;
  const delta = recovered - regressed;
  const label = recovered && regressed ? "Mixed" : regressed ? "Regression"
    : recovered ? after.checks.every(c => c.outcome === "passed") ? "Cleared" : "Recovery"
    : "Unchanged";
  return {...diff, delta, label, summary: label + " " + (delta>0 ? "+" : "") + delta};
}
