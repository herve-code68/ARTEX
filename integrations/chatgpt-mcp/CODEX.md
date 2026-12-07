# Connect Codex to ARTEX

This adapter is the bridge between an already-running ARTEX instance and an AI client. It does not host ARTEX, its database, or its Docker runner.

## What this enables

- Codex can use the repository itself for development: inspect files, make changes, run tests, and prepare pull requests.
- When ARTEX is running and the MCP adapter is started, Codex can also query ARTEX through the MCP tools.
- The initial adapter exposes read-only operational tools. It cannot create or start tasks, change scope, execute tools, or approve pending actions.

## Requirements

- Node.js 20+
- A running ARTEX instance reachable from this machine
- Codex CLI or Codex IDE integration with project MCP support

## Start the adapter

From the repository root, open a terminal and run:

```bash
cd integrations/chatgpt-mcp
read -rp "ARTEX URL [http://127.0.0.1:8787]: " ARTEX_URL
export ARTEX_URL="${ARTEX_URL:-http://127.0.0.1:8787}"
read -rp "ARTEX username [ARTEX]: " ARTEX_USERNAME
export ARTEX_USERNAME="${ARTEX_USERNAME:-ARTEX}"
read -rsp "ARTEX administrator password: " ARTEX_PASSWORD
printf '\n'
export ARTEX_PASSWORD
export MCP_AUTH_TOKEN="$(openssl rand -hex 32)"
printf 'MCP_AUTH_TOKEN=%s\n' "$MCP_AUTH_TOKEN"
npm run check
npm start
```

Keep this terminal running. The adapter binds to loopback at `127.0.0.1:8789`; it is not exposed to the network. It obtains the ARTEX JWT locally and keeps it in memory only.

## Connect Codex

1. Trust/open the ARTEX repository in Codex. The project configuration in `.codex/config.toml` registers the local MCP endpoint.
2. In a second terminal, export the exact `MCP_AUTH_TOKEN` printed by the adapter terminal:
   ```bash
   export MCP_AUTH_TOKEN='paste-the-token-printed-in-the-first-terminal'
   ```
3. Launch Codex from that same second terminal, from the ARTEX repository root.
4. Run `codex mcp list` if using the Codex CLI and confirm that `artex` is configured.
5. Ask Codex: `Use the ARTEX MCP tools to check the ARTEX service status and summarize existing tasks. Do not change anything.`

If Codex was already open before the project configuration was added, restart it after trusting the repository.

## ChatGPT connection

The same HTTP MCP endpoint can be connected to ChatGPT only when the ChatGPT account/workspace offers custom MCP server connections. ChatGPT must be able to reach the endpoint; a loopback address is not reachable from ChatGPT's cloud. Use OpenAI Secure MCP Tunnel for a private local endpoint rather than exposing ARTEX's API port directly.

The availability of custom MCP connections depends on the ChatGPT plan and workspace policy. The repository configuration does not grant account access or deploy a tunnel.

## Security

- Never commit the ARTEX password, MCP bearer token, or ARTEX JWT.
- Never expose ARTEX port 8787 directly to the public internet.
- Keep the adapter bound to loopback unless a reviewed private tunnel/proxy is used.
- The initial tools are read-only. Human approval and ARTEX's native scope, target, egress, and interception gates remain authoritative.
