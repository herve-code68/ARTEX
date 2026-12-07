import http from "node:http";
import { timingSafeEqual } from "node:crypto";

const PORT = Number(process.env.PORT || 8789);
const HOST = process.env.HOST || "127.0.0.1";
const MCP_AUTH_TOKEN = process.env.MCP_AUTH_TOKEN || "";
const ARTEX_URL_RAW = process.env.ARTEX_URL || "http://127.0.0.1:8787";
const ARTEX_USERNAME = process.env.ARTEX_USERNAME || "ARTEX";
const ARTEX_PASSWORD = process.env.ARTEX_PASSWORD || "";
const MAX_BODY = 1024 * 1024;
const MAX_RESULT = 256 * 1024;

function configError(message) {
  console.error("[artex-mcp] " + message);
  process.exit(1);
}

let artexBase;
try {
  artexBase = new URL(ARTEX_URL_RAW);
} catch {
  configError("ARTEX_URL must be an absolute HTTP(S) URL.");
}
const localHost = ["localhost", "127.0.0.1", "::1"].includes(artexBase.hostname);
if (!["http:", "https:"].includes(artexBase.protocol) || (!localHost && artexBase.protocol !== "https:")) {
  configError("ARTEX_URL must use HTTPS unless it points to localhost.");
}
if (artexBase.username || artexBase.password || artexBase.search || artexBase.hash) {
  configError("ARTEX_URL must not contain credentials, a query string, or a fragment.");
}
artexBase.pathname = artexBase.pathname.replace(/\/+$/, "");
if (MCP_AUTH_TOKEN.length < 32) configError("Set MCP_AUTH_TOKEN to a random value of at least 32 characters.");
if (!ARTEX_PASSWORD) configError("Set ARTEX_PASSWORD. It is used locally to obtain ARTEX's short-lived API JWT.");

let cachedJWT = "";
let jwtExpiresAt = 0;

function authorized(req) {
  const header = req.headers.authorization || "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(supplied);
  const b = Buffer.from(MCP_AUTH_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function fetchJSON(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    redirect: "manual",
    signal: AbortSignal.timeout(15000)
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error("ARTEX redirected the request; redirects are refused by the connector.");
  }
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; }
  catch { throw new Error("ARTEX returned a non-JSON response (HTTP " + response.status + ")."); }
  if (!response.ok) {
    const message = typeof data?.error === "string" ? data.error :
      typeof data?.message === "string" ? data.message : "HTTP " + response.status;
    const error = new Error("ARTEX API: " + message);
    error.status = response.status;
    throw error;
  }
  return data;
}

async function login(force = false) {
  if (!force && cachedJWT && Date.now() < jwtExpiresAt - 60000) return cachedJWT;
  const endpoint = new URL("/api/auth/login", artexBase);
  const data = await fetchJSON(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({ username: ARTEX_USERNAME, password: ARTEX_PASSWORD })
  });
  if (typeof data.token !== "string" || !data.token) {
    throw new Error("ARTEX login succeeded but did not return a session token.");
  }
  cachedJWT = data.token;
  // ARTEX sessions have a seven-day TTL. Keep the token in memory only.
  jwtExpiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  return cachedJWT;
}

async function artexGet(path) {
  if (!path.startsWith("/api/") || path.includes("..") || path.includes("?") || path.includes("#")) {
    throw new Error("Refusing an invalid internal ARTEX API path.");
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await login(attempt === 1);
    const endpoint = new URL(artexBase.toString());
    endpoint.pathname = artexBase.pathname + path;
    try {
      return await fetchJSON(endpoint, {
        method: "GET",
        headers: { "Authorization": "Bearer " + token, "Accept": "application/json" }
      });
    } catch (error) {
      if (error.status === 401 && attempt === 0) {
        cachedJWT = "";
        continue;
      }
      throw error;
    }
  }
  throw new Error("ARTEX authentication failed.");
}

function jsonResponse(res, status, value, extraHeaders = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders
  });
  res.end(body);
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

const tools = [
  {
    name: "artex_status",
    description: "Use this read-only tool to check whether the configured ARTEX API and its database are healthy and ready. It does not start scans or change state.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: async () => {
      const [health, ready] = await Promise.all([artexGet("/api/health"), artexGet("/api/ready")]);
      return { health, readiness: ready };
    }
  },
  {
    name: "artex_list_tasks",
    description: "Use this read-only tool to list ARTEX tasks and their current states. It does not create, resume, pause, or execute tasks.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: () => artexGet("/api/tasks")
  },
  {
    name: "artex_list_assets",
    description: "Use this read-only tool to list assets already stored in ARTEX. It does not add assets, expand scope, or scan hosts.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: () => artexGet("/api/assets")
  },
  {
    name: "artex_list_findings",
    description: "Use this read-only tool to list existing ARTEX security findings. It does not deepen, retest, edit, or delete findings.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: () => artexGet("/api/exploration/findings")
  },
  {
    name: "artex_list_pending_approvals",
    description: "Use this read-only tool to inspect ARTEX's pending human interception approvals. It never approves or blocks a request.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: () => artexGet("/api/intercept/pending")
  },
  {
    name: "artex_get_finding_evidence",
    description: "Use this read-only tool to retrieve evidence-binding metadata for an existing finding. It returns the ARTEX evidence summary, not raw request/response bodies. finding_id must be the numeric finding record ID.",
    inputSchema: {
      type: "object",
      properties: { finding_id: { type: "string", pattern: "^[1-9][0-9]*$", description: "Numeric ARTEX finding record ID." } },
      required: ["finding_id"],
      additionalProperties: false
    },
    handler: ({ finding_id }) => artexGet("/api/exploration/findings/" + encodeURIComponent(finding_id) + "/traffic")
  }
];

async function readRequest(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY) throw new Error("Request body exceeds 1 MiB.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function handleRPC(message) {
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return rpcError(message?.id, -32600, "Invalid JSON-RPC request.");
  }
  const id = message.id;
  if (message.method === "notifications/initialized" || message.method === "notifications/cancelled") {
    return null;
  }
  if (message.method === "ping") return { jsonrpc: "2.0", id, result: {} };
  if (message.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: message.params?.protocolVersion || "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "artex-chatgpt-connector", version: "0.1.0" },
        instructions: "Read-only access to one operator-configured ARTEX deployment. Never infer authorization for targets. No scan, execution, scope-change, approval-decision, or destructive tools are exposed."
      }
    };
  }
  if (message.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: tools.map(({ handler, ...tool }) => tool) } };
  }
  if (message.method === "tools/call") {
    const name = message.params?.name;
    const tool = tools.find(item => item.name === name);
    if (!tool) return rpcError(id, -32602, "Unknown tool.");
    const args = message.params?.arguments ?? {};
    const allowedKeys = name === "artex_get_finding_evidence" ? ["finding_id"] : [];
    if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some(key => !allowedKeys.includes(key))) {
      return rpcError(id, -32602, "Invalid tool arguments.");
    }
    if (name === "artex_get_finding_evidence" && (typeof args.finding_id !== "string" || !/^[1-9][0-9]*$/.test(args.finding_id))) {
      return rpcError(id, -32602, "finding_id must be a positive numeric string.");
    }
    try {
      const value = await tool.handler(args);
      const serialized = JSON.stringify(value);
      if (Buffer.byteLength(serialized, "utf8") > MAX_RESULT) {
        return { jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: "ARTEX returned more than 256 KiB. Narrow the query in the ARTEX UI and try again." }] } };
      }
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: serialized }] } };
    } catch (error) {
      return { jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: error.message || "ARTEX request failed." }] } };
    }
  }
  return rpcError(id, -32601, "Method not found.");
}

const server = http.createServer(async (req, res) => {
  if (req.url === "/healthz" && req.method === "GET") {
    return jsonResponse(res, 200, { ok: true, service: "artex-chatgpt-connector" });
  }
  if (req.url !== "/mcp" || req.method !== "POST") {
    return jsonResponse(res, 404, { error: "Not found" });
  }
  if (!authorized(req)) {
    return jsonResponse(res, 401, { error: "Unauthorized" }, { "WWW-Authenticate": 'Bearer realm="ARTEX MCP"' });
  }
  let message;
  try {
    message = await readRequest(req);
  } catch {
    return jsonResponse(res, 400, rpcError(null, -32700, "Invalid or oversized JSON request."));
  }
  try {
    const response = await handleRPC(message);
    if (response === null) {
      res.writeHead(202, { "Cache-Control": "no-store" });
      return res.end();
    }
    return jsonResponse(res, 200, response);
  } catch {
    return jsonResponse(res, 500, rpcError(message?.id, -32603, "Internal connector error."));
  }
});

server.listen(PORT, HOST, () => {
  console.log("[artex-mcp] listening on " + HOST + ":" + PORT + "/mcp");
  console.log("[artex-mcp] ARTEX origin: " + artexBase.origin + " (credentials are not logged)");
});
