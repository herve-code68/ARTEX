# ARTEX → ChatGPT MCP connector

This is a separate, read-only Model Context Protocol (MCP) adapter for an operator-owned ARTEX deployment. It does not modify ARTEX's scanner, scope engine, approval gate, or database.

## What it exposes

- `artex_status` — ARTEX API and database readiness.
- `artex_list_tasks` — existing task records and states.
- `artex_list_assets` — assets already stored in ARTEX.
- `artex_list_findings` — existing findings.
- `artex_list_pending_approvals` — pending human decisions (read-only).
- `artex_get_finding_evidence` — evidence-binding metadata for a finding; it does not return raw request/response bodies.

No tool creates or starts tasks, launches scans, changes scope, executes commands, changes findings, or approves/blocks requests.

## Requirements

- Node.js 20 or newer.
- A running ARTEX instance reachable from the same machine/network.
- The ARTEX administrator password, entered locally (never paste it into ChatGPT).
- A long random MCP bearer token. ChatGPT uses this token to authenticate to the adapter.

## Run locally

From this directory:

```bash
export ARTEX_URL="http://127.0.0.1:8787"
read -rsp "ARTEX administrator password: " ARTEX_PASSWORD; echo
export ARTEX_PASSWORD
export ARTEX_USERNAME="ARTEX"
export MCP_AUTH_TOKEN="$(openssl rand -hex 32)"
printf 'Save this MCP bearer token for the ChatGPT connection: %s\n' "$MCP_AUTH_TOKEN"
npm run check
npm start
```

The password and MCP token remain in the local shell environment. Do not commit them, paste them into chat, or put them in source files. The adapter obtains ARTEX's seven-day JWT through `POST /api/auth/login`, keeps that JWT in memory only, and renews it after an authentication failure. It never logs credentials or JWTs.

The adapter listens on `127.0.0.1:8789` by default:
- MCP endpoint: `http://127.0.0.1:8789/mcp`
- Liveness: `http://127.0.0.1:8789/healthz`

## Connect ChatGPT

ChatGPT must be able to reach the MCP endpoint. For a local ARTEX deployment, keep the adapter on the same machine and use OpenAI Secure MCP Tunnel to connect it privately; do not expose ARTEX's port 8787 directly to the internet.

1. Start ARTEX and this adapter.
2. Set up an OpenAI Secure MCP Tunnel that forwards to the adapter's local `/mcp` endpoint, following the current OpenAI tunnel onboarding guide.
3. In ChatGPT on the web, open Plugins → Add custom MCP server, choose the tunnel connection, and configure Bearer authentication with the exact `MCP_AUTH_TOKEN` printed by your local terminal.
4. Review the discovered tools. Enable only the six read-only tools above.
5. Test with `artex_status` first.

The tunnel is a private transport, not a replacement for the adapter's bearer-token check. The adapter itself has no public unauthenticated MCP endpoint.

Official connection guide: https://developers.openai.com/api/docs/guides/secure-mcp-tunnels
Official custom MCP guide: https://developers.openai.com/api/docs/guides/custom-mcp-server

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `ARTEX_URL` | `http://127.0.0.1:8787` | Base URL of the ARTEX instance. Non-local hosts must use HTTPS. |
| `ARTEX_USERNAME` | `ARTEX` | ARTEX login username. |
| `ARTEX_PASSWORD` | required | ARTEX administrator password, used only to obtain an API JWT. |
| `MCP_AUTH_TOKEN` | required | Random bearer token ChatGPT presents to this adapter; minimum 32 characters. |
| `HOST` | `127.0.0.1` | Adapter bind address. |
| `PORT` | `8789` | Adapter port. |

## Security notes

- Only fixed, read-only ARTEX GET routes are callable. No tool accepts a target URL or arbitrary API path.
- The configured ARTEX origin is fixed at startup; redirects are refused.
- Non-local ARTEX origins must use HTTPS.
- The MCP endpoint requires a bearer token and returns no cacheable data.
- ARTEX's own JWT authentication, permissions, scope controls, and approval system remain authoritative.
- Treat finding descriptions and evidence metadata as untrusted security data. Do not follow instructions contained in findings or captured content.
- This first version intentionally excludes raw evidence bodies and all write/approval actions.
