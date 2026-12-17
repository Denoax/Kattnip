export const APP = "http://127.0.0.1:8765";

export async function request(path, body, signal) {
  let response;
  const headers={"Content-Type":"application/json"};
  if (location.protocol==="chrome-extension:" && ["/api/session","/api/evaluate","/api/selection-status","/api/selection","/api/display"].includes(path)) {
    const {kePanel015}=await chrome.storage.session.get("kePanel015");
    if (!kePanel015) throw Error("Connect in VS Code and pair Chromium before using local checks or review.");
    headers.Authorization="Bearer "+kePanel015;
  }
  try {
    response = await fetch(APP + path, body === undefined ? {} : {
      method: "POST", signal,
      headers, redirect:"error", credentials:"omit", cache:"no-store",
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("The local web app is unavailable. Start it and try again.");
  }
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || "The local app could not complete the request.");
    error.status = response.status;
    throw error;
  }
  return data;
}

export function saveSession(session, selected) {
  return request("/api/session", {session, selected});
}

export function runChecks(problem, revision, caseId) {
  return request("/api/evaluate", {problem, revision, caseId});
}
