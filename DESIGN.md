# Designing for one person and 10,000 tasks

## Management decisions

| Practice | Application in Oikonomia |
| --- | --- |
| Capture, clarify, organize, reflect and engage | A title and a space are enough to capture work. Add the desired output, next action, deadline and goal before delegating. The dashboard highlights today's work, approvals and exceptions. [Getting Things Done](https://gettingthingsdone.com/what-is-gtd/) |
| Limit work in progress | The queue pulls work when execution slots **and review capacity** are available. A user who stops reviewing eventually stops new calls. The default review limit covers 20 running or pending tasks. [The Kanban Guide](https://kanbanguides.org/the-kanban-guide/) |
| Route to specialists with explicit checkpoints | Route by scenario, use generalists as fallback and expose the proposed assignments. Each run creates one bounded deliverable for review. This keeps the task owner in control of decisions and external actions. [Building effective agents](https://www.anthropic.com/research/building-effective-agents) |
| Respect shared quotas | Rate limits can apply to both requests and tokens across many agents. Meter the shared provider slot, honor Retry-After and cap retries. [OpenAI rate limits](https://developers.openai.com/api/docs/guides/rate-limits/) · [Anthropic rate limits](https://platform.claude.com/docs/en/api/rate-limits) |

A useful daily routine is to review blocked items and decisions first, then pull the highest-priority work due soon. In a weekly review, check goal completion, remove obsolete tasks and adjust the review cap to match actual attention. The default caps are adjustable starting values.

## Execution and data ownership

The React dashboard and Flutter clients request filtered pages from Express. The server owns SQLite, the scheduler and external provider credentials. A profile is a set of instructions and limits. Thousands of profiles share a lazily loaded local model or a small number of provider connections. Each local run gets a fresh context. Agents receive only the current brief and linked goal.

```mermaid
flowchart LR
  T[To do] -->|Manual start| P[In progress]
  P -->|Complete| D[Completed]
  T -->|Delegate and run| Q[Queued]
  Q -->|Reserve capacity| R[Running]
  R -->|Draft| V[In review]
  V -->|Approve| D
  V -->|Request changes| T
  R -->|Transient error| Q
  Q -->|Policy check failed| B[Blocked]
  R -->|Interrupted or failed| B
  B -->|Retry| Q
  R -->|Cancel| T
  D -->|Next occurrence| T
```

- **Matching.** Scan all unassigned to-dos in the current filter by priority, then earliest due time. Use enabled local specialists with remaining daily capacity. Start with the least loaded agent and rotate through peers. Fall back to a generalist. A digest of task versions and proposed assignments must still match at application time.
- **Capacity.** Default parallelism is three per workspace, one per local model and one per agent. Count requests and reserved tokens over a rolling minute per provider. Daily limits govern provider tokens, workspace tokens and attempts per agent. The scheduler checks the selected target's local-only rule before calling an external provider. Cloud consent clears on reassignment, provider changes, revision and new occurrences.
- **Accounting.** Reserve one token per UTF-8 prompt byte, 128 for wrapping and the scenario's maximum output. This conservative estimate may reject text a model could fit. Reconcile to reported use after completion, keeping the reservation when usage is unknown. Limits cover this workspace. Provider tokenization, billing and traffic from other clients can differ.
- **Recovery.** Claim work and reserve tokens in one SQLite transaction. A process-level database lock keeps a second scheduler from recovering live work. Edits use task versions, bulk changes are atomic, and only an active run can publish its result. Cancellation aborts the client request and discards late output. Provider-side processing can still incur charges.
- **Failures.** The worker allows up to three attempts for transient HTTP failures, using exponential backoff, jitter and provider cooldowns. Each server attempt has a 150-second timeout. Errors such as invalid access, context overflow and insufficient daily budget block the task for manual review. A restart resumes queued work and flags interrupted runs for inspection.

Agent results are proposals based on supplied information. The app has no inbox access, live web retrieval or external action tools. A linked goal expresses the intended outcome. Progress measures linked tasks completed, leaving the final judgment of success to the user.

## Device execution

A null `deviceId` selects the server. The database upgrade assigns this default to existing tasks. A named destination follows revisions and recurrence. Workers pull over outbound HTTPS, so a phone or laptop requires no inbound port. The server and devices share one transactional scheduler. Device assignments use only the Qwen pool, even if the server has no model file. Queueing never grants permission to contact a third-party model.

Every request uses the same owner's authorization. The app also generates a random 256-bit installation key per workspace, retained in application storage. The server stores a digest to bind claims and results to that installation. It never returns the key in a device list. This prevents mixed-up workers. Anyone with the workspace token still has full owner access to all tasks. Rotate it after device loss.

An enabled native app polls every five seconds and runs one task at a time with [llamadart](https://pub.dev/packages/llamadart) and llama.cpp. It receives text and bounded generation parameters. It chooses the model file locally. The server counts the full reserved budget for each device attempt. It accepts results only from the same device for a live run within ten minutes. Cancellation discards late results, even if generation is still in progress on the device. The scheduler flags expired work for manual retry to avoid duplicate processing. A server restart interrupts active runs. A queued task waits indefinitely for its device.

Mobile operating systems restrict [background work on Android](https://developer.android.com/develop/background-work/background-tasks) and [background execution on iOS](https://developer.apple.com/documentation/backgroundtasks). The phone worker takes jobs only while foregrounded. Use the server for unattended work. Both instructions and results are stored centrally. The current release requires connectivity to claim and finish a task.

## Scale and boundaries

The benchmark uses an isolated on-disk SQLite database and HTTP requests to the same handlers used by the UI. In a Linux x64 run with Node 24, importing 10,000 agents and 10,000 tasks across a simulated phone, desktop and server took 1.47 seconds. The dashboard returned eight tasks in 54 ms at the 95th percentile across 20 requests. Filtering by destination took under 9 ms at that percentile. Previewing and assigning 10,000 tasks to 10,000 distinct agents took 379 ms. The benchmark checks that each simulated device claims the correct task and can submit a draft for review. Results vary with hardware and record size.

A headless Chromium check also queued 10,000 tasks across 10,000 agents with dispatch paused. A separate test ran the local Qwen model, reviewed and approved a checklist, reloaded and reopened the saved result. Provider adapter tests use mock HTTP responses. The scale measurements cover management and queueing. Inference throughput depends on the configured model, hardware, provider and review limits.

The design targets one trusted owner and one server. SQLite serializes writes. Long notes make text filtering more expensive, and a large import can briefly occupy the server. The application requires connectivity to this server, including when installed on a phone. A deployment with multiple independent users or replicated workers would need different storage, authorization and scheduling boundaries.
