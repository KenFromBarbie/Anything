# Overnight review: Anything

A running log from an unattended night of testing, fixing and reviewing. Newest notes at the bottom of each section.

## Fixed tonight

| Area | Problem | Fix |
|---|---|---|
| Sign-in | Claude sign-in always ended in "OAuth error: aborted" | The local Claude relay destroyed both sides of a connection on `end`, cutting off any reply followed by a close (the token reply). It now lets `pipe()` pass the end on. Sign-in goes through the relay again; direct connections are cut by the router about half the time. |
| Sign-in | App sign-in windows opened Claude's full-screen `/login` with no diagnostics | They run `claude auth login` with a debug log next to the account. |
| Two accounts | Floor workers on an unsigned account each opened a browser sign-in and were removed seconds later | Workers use the managers' account until theirs is signed in. |
| Two accounts | Workers on a new account stopped at "Do you trust this folder?" | Folder trust is pre-accepted on both the managers' and the workers' accounts. |
| Two accounts | Restarted workers failed with "No conversation found" | Their conversation is copied into the account folder they actually run on. |
| Orchestration | One worker per revision round redid the whole 3D model alone | Rules and a harness check: split by component, all hired at once; the CEO never caps an executive's hires. Executives with a board task assigned to themselves are told to hand it to workers. |
| Live view | Two streams for one model; office bookkeeping (tasks.json, hire requests) shown as streams and "simulations" | 3D work in one model's folder is one stream with every agent listed; office files aren't streams. |
| Live view | Watching a stream: the view closed by itself whenever the agent finished a step and went idle | It stays open on the agent's file and last steps until you close it. |
| Live view | 3D stream preview showed a grey "3D scene" box | The model renders live, slowly turning. |
| 3D editor | The agent's "cursor" was a corner tag for 6 s | An arrow and name pinned on the changed part, following the camera. |
| Performance | 15–16 s freezes | Boolean (Cut/Join/Intersect) results are cached by shape instead of recomputed for every view and version. |
| Performance | The 3D engine redrew 60×/s while idle; the background floor ran full rate | Draw on demand (rest when idle or off screen); background floor at 30 fps. |
| Live view | Build scripts for 3D parts were labelled "Making an image", "Running a simulation" or "Designing clothing" from loose words in the script | A script that writes a 3D file is 3D work; explicit simulation/cloth calls still win (loads at the next restart). |
| Live view | My bookkeeping filter also hid real work in the hive's shared folder (caught by `presence.test.cjs`) | `hive/shared` counts as work. |
| Learn | A lesson's slides or reading would show as a separate lesson | Parts titled "Lesson n: Topic (slides)" group under one lesson with part tabs; the interactive page leads and keeps the progress. |
| Orchestration | The circuit breaker steered a worker running a 10-minute float simulation, and another that had already finished, as "stuck" (the next step up stops the agent) | A shell command still running, or an agent that finished and went idle, counts as progressing (loads at the next restart). |
| Learn | Nothing told the Office how the learner likes to learn | The new-course card offers A mix / Hands-on practice / Slides / Reading; the choice goes into the brief and picks the editors. |
| Learn | Material could only be attached when a course started, and only opened as a folder | A Material tab lists the course's files, opens them, and adds more (the tutor is told to use them). Not exercised end to end: adding messages the tutor. |
| Learn | The course plan (syllabus.md) was only visible in the folder | A Plan tab renders it in the course, refreshed every minute. |
| Learn | Lessons could only be HTML or PDF | Editor-built lessons (slides, documents, sheets, 3D) open in the editors; a per-course "My notes" document the tutor reads; the Office's guide builds lessons with the editors. |

## Night 2

- **Inbox lag:** opening the Inbox froze the app for about 20 s. The CEO chat embeds several 3D model versions, and each preview was built on open, cuts included, even off screen. Previews now build when scrolled into view: about 2.5 s of total blocking, worst single stall 0.8 s.
- **Dev build:** the app runs as a development build (Vite dev server, React development mode). A production copy builds in a separate `target-prod` folder (screens in `dist`, Tauri `custom-protocol`); speed comparison pending.
- **Learn:** courses take the title of the Office's plan instead of the learner's request.

- **Learn:** a Continue banner for the course you were last in, with its next lesson.
- **Memory:** no leak. After a forced cleanup the page holds about 100 MB of JS and ~60 MB of buffers, stable across two full sweeps of every page. The 3D cut caches were reduced (48 -> 16 shapes, 24 -> 8 background results); they had held about 0.6 GB.
- **Tests:** `desktop/scripts/ts-ext-hook.mjs` lets the editor tests that import extensionless TS files run (cad 3, cadsim 5, site 6, formats 3: all pass), plus a regression test for the cylinder top-radius bug.
- **Not verified:** the live 3D pointers and the 'updated N s ago' badge, because no agent worked overnight. The production build (`target-prod`) compiled and was speed-compared.
- **Production vs dev build:** the same 7 page switches block the main thread for 0.57 s in production (worst 90 ms) against 3.46 s in the dev build (worst 416 ms, the Inbox ~2 s): about 6x less. (The 4-vs-7 server-button count seen at first was not the build: the dev copy shows 4 too after a restart.) Still check it fully (servers, office, agents) before switching to it; frontend changes then need a `vite build` instead of hot reload.

- **Stuck Office (morning):** the CEO didn't answer the owner's channel messages for about 45 min after the production-copy test, until a clean restart of the app and the Office process. My overnight "no agents working" checks were a broken measurement: they imported the agent-list module at its plain address, while after hot updates the app loads it with Vite's `?t=` version, so my copy was empty. Checks now use the app's own copy (`olink.js`).

## Night 3

- **Speed:** with the Office floor redrawing behind the app, every backdrop blur over it was recomputed each frame. Idle on the Agents page the main thread was busy 58% of the time; without the blurs 23%; with the floor at 15 fps behind pages (60 on the Office page) 14%. Seven page switches now block for 1.5 s in the development build (3.5 s before); the app paints at 283 fps on a 300 Hz screen. The rest is React's development mode: the production build removes most of it.
- **Server creation:** the name is optional (Claude names the server from the work); executives as the work needs (up to 12, was 4); the app no longer makes channels and starter threads: the CEO opens them (`buzz-post --channel <name> --create "<purpose>"`).
- **Buzz leftovers:** the bee as the server icon and beside the server name, "Joining / Connecting securely" when opening your own server, NIP-05/keypair wording in Settings: replaced.
- **Avatars:** agents show their floor headshot everywhere (Agents page, members, messages).
- **Office floor:** fits the Office page whole (no clipped clock/tables), sized to the team (no rows of empty lounges), reception at a double-door entrance, closed wall under the extra executive room, mugs on the café table, dark-theme walls readable, bookcases open Files.
- **3D for modellers:** opens FBX, Collada and PLY besides GLB/GLTF/OBJ/STL; exports OBJ.
- **Boat Bike stall found:** after a restart the Office brings back at most 3 workers by itself; Boat Bike had 4 waiting, so none came back, and the CEO kept reporting builders "on it" who no longer existed. The CEO is now told who didn't come back so unfinished work is re-hired.
- **"reconnecting…"** stuck on every idle agent after a restart: now "idle".
- **For a friend's install:** the release build has its own identity (`app.anything.desktop`), and the Office runtime and hosting kit download from the published release on first use. A local installer of v1.0.3 would fetch the v1.0.3 Office, without tonight's changes: a new release is the clean way (needs your go-ahead).

## Night 4 (all companies run overnight)

- **Run:** each CEO (Game studio, Boat Bike, ICHIGO, Cloud Nine) got one overnight note: keep working, make reversible assumptions and note them, leave anything irreversible (money, sign-ups, publishing, contacting outsiders) for the owner, bring people back one at a time, post a morning summary. Wittenborg stays paused: it has waited since 22 Oct on the owner's "test or build".
- **A message reaches a CEO only once its company's Office runs.** A company's Office starts when the company is opened; its bridge keeps a saved position and catches up on what arrived meanwhile. The notes sent at 00:28 had no answer 5 minutes later, so each company was opened and the note re-sent (likely a duplicate).
- **Memory was the night's limit.** Windows had 37.7 of 39.9 GB committed and 0.4 GB free; ~11 GB in Claude processes (the agents plus the owner's other Claude sessions). The Office refuses to start a worker under 1.2 GB free (it crashed the machine before), so CEOs could not bring workers back. Idle agents were rested (reversible, under Restore team): Wittenborg's Jim, Stanley and dd; Boat Bike's Jim; ICHIGO's Kelly, Pam, Dwight and Angela. Free memory went to ~0.9 GB, commit to 35.5 GB.
- **Resting "idle" agents was partly a mistake:** ICHIGO's CEO had written at 01:29 that three of its people were working; the Office showed them idle (between steps) when they were rested. Their conversations are kept and the CEO restarted the work once memory was free, but "idle" on the floor doesn't mean "not working on a task". The Office should not offer an idle agent with a task in progress for resting.
- **By 02:56:** with ~1.4 GB free, Game studio changed 86 files and Cloud Nine 8 in half an hour; ICHIGO's and Boat Bike's CEOs resumed (ICHIGO starting three specified tasks it had held for memory; Boat Bike moving to v15).
- **ICHIGO's morning summary (02:58):** the cargo, hoodie and tee are published on the Create page as 3D-editor files (94, 84 and 47 named parts, in `Anything\ICHIGO\prototypes3d\`). The CEO flagged that they may not read as garments: the tee, the only one anyone looked at, "reads as a box", and the other two were signed off on part counts, not looks; it calls them proportion and hardware studies and proposes rebuilding the tee with cloth simulation. Settled: hems, fibre compositions with label wording, SKU 005 to French terry. Nothing was sent to any supplier. It asks the owner to free memory, say "harder or softer", and register the eenmanszaak (~€85).
- **Fixed: messages to several agents were lost.** ICHIGO's CEO briefed three executives in one message; the schema takes one recipient, so the list was looked up as one agent and delivered to nobody. The router now delivers a copy to each (takes effect when the Offices restart).
- **Fixed: the app's page grew to 4-5 GB** because every agent's terminal kept 100,000 lines of history in ArrayBuffers (outside the JS heap, ~190 MB per agent at full width). Now 5,000 lines. Until the app had it, the overnight check reloaded the page when it passed 2 GB (at 03:27 it was 4.1 GB).
- **Hidden agents of a stopped server:** an Office for `ws://localhost:3004` (a server not in the company list, its relay down) started at 00:11:49 and runs a CEO plus Pam, Dwight and Oscar (~600 MB) that no company shows. Closing them was blocked by the safety check; left for the owner.
- **Wittenborg vanished from the server bar** right after it was clicked (00:05). No leave request reached any relay, so only the app's saved list lost it. Re-added at `ws://localhost:3000`; its Office (keyed by address) and history came back intact. Cause not found; the app keeps two copies of the company list (App and AppShell) that can save over each other, a likely suspect.
- **Offices start only when their company is opened**, so after a restart the companies not opened don't run at all. A "keep every company running" setting (start all Offices at launch, at roughly 200 MB plus agents each) is the owner's call.
- **The app's page grew to 2.5 GB by 01:55** (native memory; its JS heap stays ~190 MB). A page reload brought it to 650 MB without touching the agents; it then grew ~20 MB/min for a few minutes and levelled at ~770 MB. Worth an automatic reload when it passes ~1.5 GB while the owner is away, until the source is found.
- **Fixed: narrow CEO terminal.** Game studio's CEO terminal was about 14 columns wide (fitted while its panel was squeezed), so its output wrapped one word per line. An agent's terminal now never gets fewer than 60 columns and 10 rows. This takes effect when the Offices restart.
- **Fixed tonight:** agent headshots broke server rendering (4 failing tests); the new break lines were missing in Arabic and Chinese; seven lint issues; Escape turns the TV off; the TV closes its pages when turned off (YouTube held hundreds of MB).
- **04:00 check:** 4.8 GB free, 13 agents running (Game studio 4, Cloud Nine 3, and one each elsewhere). Boat Bike has changed 187 files in its project since the night began. The page was at 3.9 GB before its reload and 1.1 GB after; the live Office build has the 5,000-line history. Game studio's CEO was told memory has recovered, so it can bring back Jim for the B2 sign-off that unblocks Pam's B4. Cloud Nine's sample order ($300 basket, kill thresholds set) is ready but waits on the owner: it needs Temu access and the order itself.
- **Old build chunks pile up:** rebuilding the Office into `desktop/public/office-app` without emptying it has left ~1,100 old chunks (219 MB). It only affects this dev folder (the release copies a clean build), but a production build from it would carry them. One clean rebuild fixes it.
- **Typecheck and lint:** the desktop typecheck is clean. Lint is clean in every file changed tonight; one dependency that's there on purpose (a company switch moves the Office mirror) is now marked as intended. Older files still have about 90 warnings and some errors, mostly array-index keys and accessibility.
- **Tests:** desktop 6,778 of 6,779 pass (the one left is a timing-dependent test that passes alone). Office: all layout tests pass; the remaining failures are Windows-only (symlinks, Unix paths, CRLF in a source-matching test) and predate tonight.

## Open findings

- Renderer memory grows over a long session (1.9 GB after a restart, 2.5 GB renderer about four hours later), while the JS heap stays near 0.4 GB, so most of it is native (graphics and image buffers). The 3D editor engine now releases its WebGL context on close; if growth continues, the next suspects are the background floor's textures and live-file previews. Later data: 1.4 GB → 3.6 GB in about 1.5 h with the app sitting on the Learn page while 3–4 builders worked, so the growth follows agent activity, not page use. The floor's bubbles and characters are destroyed correctly (checked). Update: an hour later it was back at 1.6 GB without a restart, so this is memory the engine frees in its own time, not a steady leak. Keep an eye on peaks under heavy activity.
- Builders' check scripts can keep running after the agent goes idle (one Python process at 1.2 GB after its agent finished). The office could track and end a worker's background processes when it goes dormant.
- The app exited by itself twice during the day (probably memory pressure: about 1 GB free at the time, the webview at 5 GB).
- Learn shows two Dutch courses: one with 2 lessons and a stale duplicate still "Planning the first lesson" from 16 days ago. Added a two-click Remove in the course header (the folder stays on disk); left for the owner to use.
- Learn courses are global, not per server; the Dutch course shows in Boat Bike as well as Wittenborg.
- The office test suite has 17 environmental failures (path containment under the packaged-app file layout).

- **Night 3, ~03:00: the app's page crashed while nobody was using it.** The window stayed "responding" and the agents' processes kept running, but the page's renderer process was gone (new renderers had used seconds of CPU; the old one thousands) and the debugger could no longer run anything in it. No Windows crash record. Free memory was 5.4 GB, so probably not memory pressure. The Office's own scheduling partly runs in that page (dormancy, restore checks), so a dead page can stall the team. Next: have the app notice a dead page (Tauri/WebView2 process-failed event) and reload it by itself.

## Verified live

- The watch view stayed open after its agent finished, and moved on to the next workers on the same model: one stream with two agents, the faceted hull rendered in the 3D editor, an "In this file" list with both of them, and their name flags.
- Small: the agents' name flags sit over the 3D editor's timeline strip. Move them above it, or into the viewport corner.

## Page sweep

Every main page opened, with errors captured (Inbox, Tasks, Agents, Automations, Research, Create, Learn, Office, Settings): no error overlay, no error boundary and no console errors. The Office page is the floor canvas, so it has little text by design.

## Vision review (head of product, Claude team view)

### What Anything is

A workspace where you run a company of AI agents the way you'd run a small firm. A CEO takes your request, executives split it by area, floor workers do the work, and you watch it happen. Two ideas make it different from other agent tools:

1. **Agents work in your tools, not in a chat box.** The editors (documents, slides, sheets, images, video, sites, 3D) are shared with the agents, so their output is something you can open, change and keep, not a transcript.
2. **You can see the work.** The office floor, live streams and cursors in the editors make a team of agents watchable and steerable, like colleagues in a shared document.

That combination is the product's moat. Most agent products stop at "the agent did it, here's a summary". Anything's bet is that people trust and direct agents better when they can watch them work in familiar tools.

### What's working

- **The chain of command fits real work.** CEO → executives → floor workers gives a natural place for review: executives don't build, they check. Tonight, a multi-part 3D build ran with 6–8 workers in parallel on separate parts once the rules were enforced.
- **Editors as the shared medium** is the right primitive. Live follow, pinned cursors and "Edit in …" turn agent output into a collaborative artifact.
- **Learn** shows how the platform generalises: the same office plans a course, builds lessons and adapts to progress.

### What holds it back (in priority order)

1. **Reliability before features.** Most of tonight's problems were plumbing: sign-ins failing through the relay, a second account missing folder trust, resumed agents losing their conversation, the app freezing or closing under memory pressure. A user who hits two of these in a session stops trusting the agents, however good their work is. A short "boring" list should gate releases: sign-in, account switching, restart/resume, memory ceiling.
2. **Orchestration needs enforcement, not only instructions.** Executives repeatedly fell back to one worker doing everything. Prompt rules plus harness nudges helped. The durable fix is structural: the harness should plan parallel work (component split, assembler, checker) as a first-class object, with the executive filling it in.
3. **Make the agents' tools first-class.** Workers still often build 3D parts with Python scripts that write GLB files, which the editors can only show, not follow. The more of the work goes through editor formats (`.model.json` operations), the better the live view, cursors and undo get. Give agents a proper editor API (operations, not whole-file rewrites), and the "shared document" promise becomes literal.
4. **Resource budget per machine.** Each builder costs about 1.2 GB. The app should know the machine's ceiling and schedule workers (queue, pause, resume) instead of letting the OS swap or the app close.
5. **Multi-account as a product concept.** Separate accounts for managers and workers is a smart way to spread limits. Make it visible: which agent runs on which account, live usage per account, and an automatic switch when one nears its limit.

### Where it could go

- **From "office" to "studio for physical products".** Boat Bike shows the strongest use: research, 3D, simulation, pricing and suppliers in one place, with agents doing the legwork. A focused vertical (product design with 3D, simulation and costing) would sharpen the pitch.
- **Learn as a second pillar.** Adaptive courses built from your own material, with the tutor reading your notes and progress, is a product people will pay for on its own.
- **Replayable work.** Each stream could become a timeline you scrub after the fact (who changed what, when), which turns oversight into review and makes trust cheap.

### Three bets for the next month

1. A release gate of reliability checks (sign-in, resume, memory, account switch), run before every build.
2. Structured parallel plans in the harness (parts, assembler, checker), not only prompt rules.
3. An operations API for the editors, so agents edit like a person does and every change is followable.
