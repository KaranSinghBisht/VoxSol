# Agent requests

A **request** is what Claude asked for (`voxsol.agent_requests`). A **proposal** is a `voxsol.proposals` row. A request never becomes a proposal by itself. The user approves in the app, through the same send or swap plan as a payment they typed, and that plan links the two only when the typed intent matches.

A **pause** stops new requests. The user's pause (Claude may set it with `pause_ai`; only the app may lift it, `POST /api/agent/resume`) cancels requests that are waiting and that the user has not opened. The app's pause is `AI_PAUSED` exactly `1`, read on each request (`server/ai-paused.ts`). It makes `propose_swap` and `propose_send` ask for nothing, makes the voice routes answer 404 as if voice were off, and makes `GET /api/agent` report `paused: "app"`. It leaves requests that are already waiting, and it does not stop the wallet: sends and swaps by hand still work. Disconnecting an app closes what it was waiting for; connecting the same app again does not. `canAsk` ignores both pauses. It is true only when the Claude switch is on and this user has a live connection that was granted `propose`.

## Phase 1 (this server)

| Piece                     | Where                                                                                                                                                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tables, caps, pause, link | `packages/db` migration `0016_agent_requests.sql`, `src/agent-requests/`                                                                                                                                                                                                       |
| Tools                     | `features/mcp/server/tools/`: `propose_swap`, `propose_send`, `cancel_request`, `pause_ai` (scope `propose`, hosted Claude only), `get_quote`, `get_activity`, `get_approval_status` (scope `read`)                                                                            |
| Routes                    | `GET /api/agent`, `POST /api/agent/requests/{id}/decline`, `POST /api/agent/pause`, `POST /api/agent/resume`                                                                                                                                                                   |
| Link                      | Optional `requestId` on `POST /api/sends` and `POST /api/swaps`. A match creates the proposal with `source: "mcp"` and sets `proposal_id`. A mismatch is `request_mismatch` (422). A spent or expired ask is `request_gone` (409). With no `requestId`, the plan is unchanged. |

Caps, counted under the user's ask lock: 3 pending unlinked unexpired requests, and 10 requests created in the last hour. Amounts match as exact strings (`"10"` is not `"10.0"`). A send matches the contact id the plan resolved, never a contact name. Tool answers never include a contact's name, a full address, a mint or a signature. `GET /api/agent` does include the contact's stored name and address, because that response is for the signed-in app, not for a model.

`list_contacts` adds `ref`, the contact row id. `propose_send` takes that ref. No tool takes a contact name.

## Phase 2 (the inbox, not built here)

A request is untrusted. The inbox must not make approval easier than a payment the user typed. The browser re-checks the intent against the address book it verified. No model text on screen. Poll only when `canAsk` is true. Pause and resume are the user's. Do not skip the existing send or swap check, preview, or passkey.

The switch stays off until the owner tests a real Claude. Do not set `MCP_ENABLED` or `VOICE_ENABLED` to try this.
