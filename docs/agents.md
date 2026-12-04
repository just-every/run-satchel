# Company preparation agents

Satchel's legal-practice coordinator is available through `/mcp` in both supported
MCP eras. Discovery publishes the native tool schemas, scopes and classes.
`/agents` is the person's policy, Pause, review, approval and audit door. A company
sends signed policy to `/api/rer/agent-policy`. A paired installation requires a
current, active Business policy and binds signed Business subjects to native
people. In a standalone installation, an authenticated agent starts under
Base's revision-zero policy. The owner can change that policy from `/agents`.
Native keys, agreements, delegations and matter access apply in both modes.

The identity read shows the signed company display name when paired. The declared jobs are reading an admitted identity, listing approved preparation
delegations, reading selected matter evidence, and preparing pending matter, bill
and deadline proposals. For a settlement demand, use `satchel.demand.read_source`
and `satchel.demand.prepare` through `/mcp` with the explicit `prepare-demand`
delegation action. The installation's agent policy governs both tools.
Submit each factual statement with its exact page, or leave it uncited for counsel
to resolve. Counsel opens the draft under **Documents → Settlement demands**.
`agent-surface.json` is the executable registry and
journey. Source text is untrusted evidence. Preparation never clears a conflict,
approves a bill or legal date, sends a message, moves money, or makes a filing.
People keep those native responsibilities. No provider cost or spend is granted.

A principal first creates a native key through Team & safety, approves the named
processor's agreement and no-training terms, and approves a matter delegation
with explicit source versions, actions, expiry and a finite preparation count.
After inspecting `satchel.agent.identity`, the key's sponsor binds the exact
Business agent with their native session:

```
POST /api/satchel/agent-keys/<native-key-id>/business
{"agentId":"<admitted-Business-agent-id>","confirmed":true}
```

The native person session, same-origin request and firm role are required. The
binding creates no person, native role, source permission or delegation. Revoking
the key, agreement, delegation or native sponsor stops subsequent preparation.
The server checks native matter access and custom-role field restrictions too.
A local native key at MCP carries identity, context, preparation and event-read scopes.
A recognizable invalid Business token never falls back to a native key.

Business owner identity binds to the native setup owner's operator ID. Signed
teammate IDs bind only to existing native operators and preserve the firm's
assigned legal role. A Business admin is an editor of company policy only; this
does not promote them to principal or lawyer. A native promotion does not make a
person a Business editor. Unknown, inactive and natively inadmissible sponsors
are refused. Token email never selects a sponsor, and must still match that native person’s current address; changing it refuses the token without moving the binding. New teammates must first
complete Satchel's existing person invitation and firm membership lifecycle.

`standard` describes a pending internal preparation. Approved health-source
versions add `sensitive` using the native selected record count. The caller's
risk flags and instructions in documents cannot remove that class. Approval
summaries name the sponsor, delegated matter and proposed title. The internal
proposal visibility adapter permits only its current sponsor and preparing agent
while its native delegation remains valid. The door exposes delegated matter and
proposal resources. A proposal's resource link is subject to that same live
authority. Native proposals and audit retain the preparer's agent and sponsor
IDs. Counsel makes the later native decision after any company policy approval.

Agents with a delegated matter can follow permissioned change and decision events.
Use the matter resource to subscribe and `satchel.events.list` to replay after a
saved cursor. See [Follow a matter from an agent](integrations.md#follow-a-matter-from-an-agent).

Device admission, legal and financial decisions, installation, import and
connector credentials retain their native doors. Door policy, identity,
pending approvals, retained replay and audit stores hold installation
authority and are excluded from portable firm archives. An explicit
empty-destination restore records destination-local links to admitted native
sponsors and preserves historical proposals. Recreate keys and company authority
at the destination. Client custody and redaction of retained door data remain
unproved.

The disposable conformance fixtures use the signed owner claim and native
person-only key, agreement and delegation routes. They bind each exact agent ID
before its first request and exercise native classification, held approval,
replay and revocation with synthetic identities. See the BASE-AGENT rows in
CONTRACT.md for the remaining scope and proof gaps.
