# Oikonomia

A single-user task manager with AI delegation for work and personal projects. Choose where each task runs in the web dashboard or [native app](native/README.md). One Node server coordinates the queue and stores the workspace in SQLite. Android, iOS, Linux, macOS and Windows clients can execute Qwen directly on their own CPUs.

## Start

Use Node.js 24.11 or newer with npm. Run these commands from the repository root.

```sh
npm ci
npm run setup
npm start
```

Open the local server on port 3000. Use `npm run dev` for the Vite development server with the same API. Run one server per data directory. Restart the dev server after changing server code.

`npm run setup` downloads the official Qwen3 0.6B Q8_0 model (639 MB), verifies its SHA-256 digest, type-checks the project and builds the UI. Repeating setup verifies the existing file. The CPU engine uses prebuilt `node-llama-cpp` binaries. For a server using only external providers, `npm run build` builds without downloading weights. [Qwen model and Apache 2.0 license](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) · [Native engine](https://node-llama-cpp.withcat.ai/)

The first launch loads example tasks and activity, five spaces and eight editable specialists. Change your name and remove untouched sample tasks under **Settings**. Set `OIKONOMIA_EMPTY=1` before opening a new database to start with just spaces and agents.

## Run the GitHub package

GitHub Actions builds and tests Linux AMD64 and ARM64 images on native runners. Pull requests run the checks. Successful runs on `main` publish the tested images to GitHub Container Registry as `ghcr.io/sloth-os/oikonomia:sha-<full-commit>`. The current tip of `main` also gets `latest`. Only the publish job has package write access. [Workflow runs](https://github.com/sloth-os/oikonomia/actions/workflows/ci.yml)

Sign in to `ghcr.io` if the package requires authentication. Set `OIKONOMIA_TOKEN` in your shell to a random secret at least 24 characters long. Use the same token to sign in to the app on port 3000.

```sh
docker pull ghcr.io/sloth-os/oikonomia:latest
docker run --rm -v oikonomia-data:/data ghcr.io/sloth-os/oikonomia:latest npm run model:install
docker run --rm -p 127.0.0.1:3000:3000 -v oikonomia-data:/data -e OIKONOMIA_TOKEN ghcr.io/sloth-os/oikonomia:latest
```

The named volume stores the database and model across upgrades. Skip the model installation for cloud-only use and pass the relevant provider variables with `-e`.

## Choose where work happens

| Run on | Example | Execution |
| --- | --- | --- |
| Phone | Turn notes into a shopping checklist | Work manually or start Qwen in the foreground |
| Desktop | Draft a brief from meeting notes | Start the worker in the desktop app |
| Workspace server | Process a backlog while your laptop sleeps | Keep the server running on your cloud host or own computer. Choose Qwen, Ollama or an authorized external provider |

1. Set up the server over HTTPS for cross-device access. Open the [native app](native/README.md) on each device, enter the workspace URL and token, and choose a unique name. Check **Settings → Phones & desktops** on the web.
2. Select **Run on** when creating a task. Choose **Myself** or a **Local Qwen** agent for a device. Choose **Save & queue** to request a draft.
3. For local AI, select **Download model** once on the chosen device and then **Start worker**. Keep the app open. Under **Here**, choose **In review** to inspect and approve the draft. The same draft appears in **Approvals** on the web.

Task inputs and drafts sync with the server. Device selection controls where inference happens. No device task falls back to another machine. The server needs no model download for device-only use. See the [native build and signing guide](native/README.md) for packages, operating system support and test instructions.

## Manage work

1. Capture an item with **New task**. Choose a space, priority, due time and optional goal. Add the information the agent should use, including any source text. For repeating tasks, completion creates the next occurrence.
2. Choose a scenario and deliverable. For instance, use **Summarize** and **Brief** for interview notes, **Plan** and **Schedule** for a training routine, or **Analyze** and **Decision memo** to compare household quotes.
3. Choose **Myself** for manual work or select a specialist. **Save & run** queues the task. A saved task can be run later from its details. **Start** marks manual work in progress.
4. For a backlog, filter **Tasks** and choose **Delegate**. Check the preview and select **Assign only** or **Assign & queue**. This covers matching unassigned to-dos across pages. **Select** applies a manual bulk action to selected rows on the current page.
5. Inspect generated work in **Approvals**. Approve to complete the task or request changes, then rerun it. A draft stays inside the workspace. Copy approved material to the destination yourself.
6. Review open work by goal, check overdue and blocked items, and adjust limits before sending more work. Use Ctrl+K or Command+K to find a task or agent.

**Usage & limits** controls the daily token budget, parallelism, waiting reviews, provider quotas, scenario output lengths and local-only deliverables. **Agents** controls each profile's instructions, specialty, provider, daily runs and active status. Pausing new runs leaves work in the queue. Daily counters reset at 00:00 UTC. Due times use the calendar date and wall-clock time entered by the user.

## Optional providers and devices

Set environment variables in the server process. Restart the server after changing them.

| Provider | Setup | Task data |
| --- | --- | --- |
| Local Qwen | `npm run model:install` on the server or **Download model** in a native app | Inference on the selected machine |
| Ollama | Install and serve a local model on port 11434. Set `OIKONOMIA_OLLAMA=1` and select its name in Usage & limits | The server trusts this Ollama instance as local. Use a local model with Ollama cloud disabled |
| OpenAI | Set `OPENAI_API_KEY` and choose a Chat Completions model | Explicit task permission required |
| Anthropic | Set `ANTHROPIC_API_KEY` and choose a Messages model | Explicit task permission required |

Each provider has one configurable model slot. Quotas are workspace policies. Use limits compatible with your account. **Configured** indicates the server found a file, an enable flag or a key. A successful run verifies provider access. The prompt contains the agent role, scenario instructions, task title, notes, linked goal, due time and requested format.

The server defaults to `127.0.0.1`. For several devices, run the production build behind HTTPS, preserve the original Host header, and set `OIKONOMIA_TOKEN` to a long random secret (at least 24 characters). Set `HOST` and `PORT` for the intended listener. The browser stores the workspace token in session storage. Native clients hold the token in memory until disconnected. All clients need a connection to the same server for synchronization.

Workspace data and local weights live under `.data/`, excluded from Git. Set `OIKONOMIA_DATA` to select another directory. To back up, stop the server and copy the directory, including SQLite sidecar files. Model weights can be reinstalled.

## Import

Use **Agents → Import** or **Tasks → Import**. Each file is a JSON array with up to 10,000 records and a 16 MB request limit. A single invalid row rolls back the batch. Agent names must be unique. Import tasks once per batch, since a second successful import creates additional tasks.

```json
[
  {"name":"Editor","role":"Summarize meeting notes and highlight owners.","specialty":"Summarize","model":"local","dailyLimit":20}
]
```

```json
[
  {"title":"Prepare weekly plan","spaceId":1,"priority":"High","scenario":"Plan","target":"Checklist","due":"2027-01-11T09:30","repeat":"Weekly"}
]
```

The import dialog lists space IDs. Optionally set `deviceId` to an ID from the `devices` list in the workspace state. Omit it to run on the server. Omit `agentId` for automatic matching later. The authenticated endpoints `GET /api/agents?page=1&limit=100` and `GET /api/state?day=2027-01-11` return agent, goal and space IDs. Imported tasks start as to-dos with cloud consent off.

## Verify

```sh
npm test
npm run benchmark
```

Tests exercise dispatch, quotas, retries, approval, cancellation, recurrence, data consistency and provider protocol adapters. The benchmark uses a temporary SQLite database, imports 10,000 agent profiles and 10,000 tasks via HTTP, checks paging and search, and previews and assigns the full backlog. It makes no inference requests. See [research, architecture and scale results](DESIGN.md).
