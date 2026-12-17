'use strict';
const http = require('node:http');
const {createHash} = require('node:crypto');
const VERSION = '2025-11-25';
const sha256 = code => createHash('sha256').update(code, 'utf8').digest('hex');

function valid(state) {
  const {generation, problem, revision} = state || {};
  if (!Number.isSafeInteger(generation) || generation < 0) return false;
  if (state.selection != null && (!Number.isSafeInteger(state.selection) || state.selection < 0)) return false;
  if (problem === null) return revision === null;
  const prefix = {original: 'http://127.0.0.1:8765/practice/', kattis: 'https://open.kattis.com/problems/'};
  return problem && Object.hasOwn(prefix, problem.source) && /^[a-z0-9][a-z0-9-]{0,79}$/.test(problem.slug) &&
    problem.url === prefix[problem.source] + problem.slug &&
    (revision === null || (typeof revision?.code === 'string' && Buffer.byteLength(revision.code) <= 64000 &&
    typeof revision.id === 'string' && sha256(revision.code) === revision.sha256));
}

// Fixed IPv4 loopback, no cookies, proxies, redirects, filesystem paths or shell commands.
function transport(path, headers, body, timeout, signal) {
  return new Promise((resolve, reject) => {
    const json = body === undefined ? '' : JSON.stringify(body);
    const req = http.request({host: '127.0.0.1', port: 8765, path, signal, agent: false,
      method: json ? 'POST' : 'GET',
      headers: {...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(json)}
    }, res => {
      const chunks = [];
      let size = 0;
      res.on('error', reject);
      res.on('data', chunk => {
        if ((size += chunk.length) > 1024 * 1024) return res.destroy(Error('Oversized local response.'));
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (res.statusCode === 202 || res.statusCode === 204) return resolve();
        if ([401, 403].includes(res.statusCode)) return reject(Error('The local service changed. Choose Connect to reconnect.'));
        let data;
        try { data = JSON.parse(Buffer.concat(chunks).toString()); }
        catch { return reject(Error('Invalid local response.')); }
        if (res.statusCode !== 200) return reject(Error(typeof data.error === 'string' ? data.error : 'Request rejected.'));
        resolve(data);
      });
    });
    req.on('error', () => reject(Error('The Linux service is offline. Start the Kattnip service and retry.')));
    req.setTimeout(timeout, () => req.destroy());
    req.end(json);
  });
}

class Client {
  #token;
  constructor(token, send = transport) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw Error('Repair the local Kattnip installation, then reconnect.');
    this.#token = token;
    this.send = send;
    this.n = 0;
  }
  api(path, body, timeout = 35000, signal) {
    const headers = {Authorization: 'Bearer ' + this.#token};
    if(this.ownerKey && path!=='/pair')headers['Kattnip-Window']=this.ownerKey;
    if (path === '/mcp') Object.assign(headers, {
      Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': VERSION
    });
    return this.send(path, headers, body, timeout, signal);
  }
  async rpc(method, params, notify = false) {
    const id = notify ? undefined : ++this.n;
    const frame = await this.api('/mcp', {jsonrpc: '2.0', id, method, params}, 4500);
    if (notify) return;
    if (frame?.id !== id || frame.jsonrpc !== '2.0' || !frame.result || frame.error) throw Error('Invalid MCP reply.');
    return frame.result;
  }
  async start() {
    const info = await this.rpc('initialize', {protocolVersion: VERSION, capabilities: {},
      clientInfo: {name: 'kattis-vscode', version: require('./package.json').version}});
    if (info.protocolVersion !== VERSION || !info.capabilities?.tools) throw Error('Incompatible local bridge.');
    await this.rpc('notifications/initialized', {}, true);
    const {tools} = await this.rpc('tools/list', {});
    if (!['get_state', 'push_revision'].every(name => tools?.some(tool => tool.name === name)))
      throw Error('Missing practice tools.');
    await this.refreshRunner();
    return this.call('get_state');
  }
  async refreshRunner() {
    this.runnerAt=Date.now();
    return this.runnerReady=await this.api('/api/runner',undefined,4000).then(r=>r?.ready===true,()=>false);
  }
  async call(name, args = {}) {
    const result = await this.rpc('tools/call', {name, arguments: args});
    if (result.isError) throw Error(result.content?.[0]?.text || 'Local call failed.');
    const state = result.structuredContent;
    if (name === 'analyze_code') {
      if (!Array.isArray(state?.notes)) throw Error('Invalid analysis.');
    } else if (!(name === 'get_state' && args.since != null && state?.generation === args.since) && !valid(state)) {
      throw Error('Invalid active problem or source digest.');
    }
    // Retired work can be recovered via the private migration tool only.
    if(state?.problem?.source==='original')return {...state,problem:null,revision:null,selection:null,selectedAt:null};
    return state;
  }
}
module.exports = {Client, sha256, valid, VERSION};
