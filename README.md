# LangHerdr

**v0.0.4 · December 13, 2026**

LangHerdr runs coding workflows in Herdr using Claude Code, Codex and Antigravity. A local TypeScript runner built on LangChain and LangGraph coordinates the agents while you work in their terminals. All seven profiles end with [your choice of publication steps](#publishing-to-github).

[Install on macOS](#install-or-update) · [What’s new in v0.0.4](#whats-new-in-v004) · [Compare workflows](#seven-built-in-profiles) · [Release notes](CHANGELOG.md)

## What’s new in v0.0.4

- **Persistent Coordinator & automatic terminal harvest**: Coordinator stays in the same live terminal across read-only turns (`scope`, `plan`, `verify`, `pair`). When you answer a blocking question or give a decision directly in the Coordinator’s terminal, LangHerdr detects the terminal activity before the next turn (even before Workers, Buddy or Advisor run), harvests a summary into persistent `ownerDecisions`, and shares it with every role so Joint Review does not loop on resolved questions.
- **Dedicated `View changes` tab & cleaner `Workflow` view**: Removed the duplicate scrolling report box from **Workflow** and moved **View changes** into the top bar between **Progress View** and **Auto-Approve**, opening a dedicated full-height diff tab with a **Refresh** button.
- **Larger top row & pinned bottom composer**: Resized the top row (**LangHerdr** + **Buddy**) to 35% of the left column (Coordinator 65%) and pinned an Antigravity-style chat composer to the bottom of the panel with a clickable next-turn Coordinator model pill, **Guidance** action, and circular send (`→`) button.
- **Saveable agent-role presets**: Save, load and delete named role-model presets on the setup screen (`~/.local/share/langherdr/presets.json`). Applying a preset saved on a smaller workflow to a workflow with additional roles highlights unspecified role buttons in red reading **Select** until chosen.
- **Custom worker cap (`1–100`)**: Added a **Custom** option next to `1–4` supporting up to 100 concurrent workers (and up to 200 tasks). Up to 8 worker terminals tile directly in the workspace grid while all live workers remain listed and peekable in the **Agents** sidebar.
- **iOS-style Auto-Approve toggle & Herdr notifications**: Styled **Auto-Approve** as a clean iOS switch pill and added Herdr notifications whenever your input is needed (scope ready, plan approval, testing, final approval, 3-round review pause, PR confirmation/stale approval, and run errors), suppressed for auto-approved intermediate gates.
- **Labs (`Mega-Swarm` & `Mega-Cook`)**: A beaker button next to **Auto-Approve** expands two profile-agnostic, per-run toggles that always start OFF and reset on every new run:
  - **Mega-Swarm Mode** overrides the effective worker cap to 100 and instructs the Coordinator on every turn to maximize parallel worker decomposition.
  - **Mega-Cook Mode** maximizes reasoning effort for every role on the next dispatched turn (respecting each model’s supported effort levels and Antigravity effort variants) without modifying your saved base settings.

## Getting started

1. Create a local Herdr space or use an existing one. In zsh, `cd` to a Git checkout with at least one commit. A subdirectory also works.
2. Click **+ → LangHerdr** in the tab bar. The new tab uses the focused terminal’s directory and shows its repository and branch. This menu is in the **langherdr** layout. The palette command uses the space folder.
3. Choose a workflow, pick or save an **Agent preset** (or adjust individual role models), then click **Start session**. SAW Only is the default. RC Only also offers a comparison ref, which defaults to HEAD.
4. Talk directly to the Coordinator in its terminal. When scope is clear, click **Prepare plan** or **Prepare review**. Answer any folder trust, tool or permission prompts in the terminal. The harnesses use their existing sign-ins and quotas.
5. Follow the steps in **Workflow**, inspect tasks, findings, recorded owner decisions and history in **Progress View**, and inspect diffs in **View changes**. Use the workflow buttons for decisions, type directly into the Coordinator terminal (automatically harvested into workflow decisions before the next turn), or queue scheduled messages via the pinned bottom composer. Use **Request changes** to route a correction through the graph.

The harnesses read the checkout directly. Consider the contents and local configuration of the entire checkout when deciding whether to start a session. There is no file picker, source preview or prompt-sized file bundle.

### Finding models

Opening the picker for the first time in a tab reads all three installed CLI catalogs without starting a conversation. **Refresh all models** reloads them. If one CLI fails, that provider keeps its previous list or built-in presets and displays a warning. Other providers can still update. Codex’s **Show hidden** option includes entries that may have restricted access. Antigravity lists effort variants separately.

For a custom selection, enter a value such as `claude:opus:high`, `codex:<model-id>` or `agy:gemini-4-neon-high`. Run `node src/cli.ts models` to inspect the provider menus and advertised effort levels.

### Install or update

Requires macOS, Herdr with the `herdr-app` CLI, Git, Node 24+ and npm. For Live, sign in with the corresponding local CLI. The initial selections are Claude Code for Coordinator, Codex for Workers and Advisor, and Gemini 4 Neon High via Antigravity for Buddy.

~~~sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run install:mod
~~~

Start Herdr once before installation so it can populate its stock mods. The installer checks all five LangHerdr mods before replacing any live files and keeps the previous installation under Herdr’s `data/langherdr/`. Reinstall after source changes.

- **First install** creates and selects the bundled **langherdr** layout. To leave the current layout selected, use `npm run install:mod -- --no-switch` and select **langherdr** later in Herdr. The original layout and stock mods remain available.
- **Upgrade from v0.0.1** replaces the old Agents sidebar in your existing LangHerdr layout. Your pane sizes, Files and Changes panels and installed usage widget stay in place. If you customized the structure beyond recognition, the installer stops before replacing the layout.
- **Dependencies** include the stock Herdr `tabs`, `new-menu`, `spaces`, `pane`, `workspace-chrome`, `workspace-status`, `files` and `changes` mods. The installer builds private copies of the tabs and menu from the installed versions. A separate `claude-usage` installation enables the optional usage strip on first install. Neither the previous subagent-grouping checkout nor its mods are required.

To check test execution and Git access in a synthetic repo, run `npm run live -- <space-id> <test-tab-id> <model>` and respond to any prompts in that test tab.

## What you see in Herdr

- **Workflow** contains the profile, active step, model settings, worker cap, approvals and controls.
- **Progress View** lists the proposal, open review findings, recorded owner decisions, planned tasks, assignments and recent events.
- **View changes** opens a dedicated full-height diff tab showing working tree status and patch output (or the frozen publication candidate diff during preview) with a **Refresh** button.
- **Pinned composer** sits at the bottom of the panel across tabs for scheduling next-turn Coordinator messages, updating persistent review guidance, or clicking the next-turn Coordinator model pill to change models.
- **Notifications** trigger Herdr toast alerts whenever your input is needed (approving the next step, approving 3 more review rounds, confirming an existing PR, final approval, or errors), staying quiet for gates Auto-Approve advances automatically.
- **Agent terminals** are interactive Claude Code, Codex and Antigravity sessions. Workers get separate detached Git worktrees. The Coordinator, Buddy and Advisor can use web research, subject to their harness permissions. Buddy defaults to Gemini 4 Neon High.
- **Focus** stays in your current pane when an agent opens. Herdr groups terminals by the workflow’s space and tab. The LangHerdr layout uses fixed role positions. The palette in other layouts uses standard Herdr splits.
- **Pause** stops further dispatches after current turns. **Cancel** closes the run’s agent terminals. It leaves existing edits and audit history in place.

### Role layout and sidebar

The workflow and Buddy share the upper left. The Coordinator occupies the lower left. The Advisor sits above equal-width Workers on the right. When every region is in use the split is 47% left and 53% right. Controls and Buddy take the top 35% of the left side with a 260 px minimum, and the Coordinator takes the lower 65%. The Advisor takes the top 30% on the right, with up to 8 live Worker terminals tiled below it (any additional Workers up to 100 remain accessible in the **Agents** sidebar). Unused regions collapse. On narrower displays Workers wrap to two columns.

The **Agents** sidebar integrates ordinary Herdr agents and live LangHerdr workflow runs in one list. In **Grouped by space** mode, each space header shows its ordinary agents alongside LangHerdr runs (`LangHerdr · coordinator` with `LangHerdr · buddy`, `LangHerdr · advisor` and `LangHerdr · worker` nested underneath). In **Priority** mode, each urgency section (`Needs you`, `Done`, `Working`, `Idle`) clusters items under space sub-headers and bubbles each LangHerdr run by its most urgent member. Click an agent in the current workflow to focus its terminal (or peek unplaced workers); a click in another workflow’s group opens its controls first. Background spawns never select the workflow tab. When the focused program exits, Herdr chooses the remaining focus. The bundled [sidebar](desktop/sidebar/) adapts the earlier subagent-grouping sidebar and includes its [Apache 2.0 license](desktop/sidebar/LICENSE).

### Auto-Approve and Labs

The **Auto-Approve** iOS-style switch starts OFF for each run. Toggle it to turn automation on or off. Start the initial discussion yourself and click **Prepare plan** or **Prepare review** when ready. Turning automation on at a pending intermediate decision advances it immediately.

Auto-Approve advances scope, plan approval and intermediate test gates, including retests after Advisor fixes. This skips waiting for manual testing. It does not execute tests or prove they passed. Automatic decisions are marked in Progress View and in the project audit. **Final approval always waits for you**, including the combined test and approval step in SAW Only. The three-round review pause, revision checks, manual pause and harness permission prompts still apply.

Click the **beaker** icon next to Auto-Approve to expand **Labs**, which exposes two profile-agnostic runtime overlays that always start OFF and reset on every new run:

- **Mega-Swarm Mode**: raises the effective worker cap to 100 (preserving your base cap for when you turn it off) and injects an instruction on every Coordinator turn encouraging maximum parallel worker decomposition.
- **Mega-Cook Mode**: sets every role’s next dispatched turn to the maximum reasoning effort supported by its model (and upgrades Antigravity effort-suffixed models to the highest available tier) without mutating your saved role settings.

### Shell access during review

The Coordinator, Buddy and Advisor can run tests and inspect Git from their own terminals. Verification and review assignments ask each agent to run relevant tests and report what it observed. The checkout stays read-only during planning and review. Tests that need to write caches, coverage or build output inside the project may need a temporary output directory or an implementation turn. Native harness approvals still apply. Only run tests in projects you trust.

## Seven built-in profiles

**Full** includes Buddy. **Reduced** skips Buddy. **MAWF** delegates implementation to Workers. **SAW** gives implementation to the Coordinator. **RC** adds an independent Advisor review.

| Profile | Discussion and plan | Implementation | Checks in order | Last decision |
| --- | --- | --- | --- | --- |
| **SAW Only** · default | Coordinator | Coordinator | You test and request fixes | Approve from testing |
| SAW+RC | Coordinator | Coordinator | You test → Advisor | You review and approve |
| Reduced MAWF Only | Coordinator → you approve plan | Workers | Coordinator verifies work | You review and approve |
| Reduced MAWF+RC | Coordinator → you approve plan | Workers | Coordinator verifies → you test → Advisor | You review and approve |
| Full MAWF Only | Coordinator + Buddy → you approve plan | Workers | Coordinator + Buddy review | You review and approve |
| Full MAWF+RC | Coordinator + Buddy → you approve plan | Workers | Coordinator + Buddy review → Advisor | You review and approve |
| RC Only | You specify changes, comparison and review focus | Existing changes | Advisor → Coordinator fixes as needed | You review and approve |

SAW+RC has a single implementer and a separate reviewer. Full MAWF Only has no Advisor. RC Only can finish the review with zero edits.

### What advances the cycle

1. **Scope.** Keep the discussion open until you indicate that the scope is ready. For Full profiles the Coordinator and Buddy exchange proposals and the Coordinator returns one versioned plan. For MAWF, only approval of that plan starts delegation. A requested change returns to planning. SAW proceeds from scope to work without a second plan approval. RC Only starts with a review brief and a concrete comparison.
2. **Build.** The Coordinator proposes tasks, dependencies and completion criteria. The runner dispatches eligible tasks and checks returned evidence. The Coordinator accepts results or sends specific corrections back. All required tasks must be integrated and verified before review. In Full MAWF+RC the Advisor can be assigned after plan approval and shown as waiting until its first review.
3. **Coordinator and Buddy review.** Both assess the same integrated revision. Any open issue, including a minor one, goes to Workers. After each fix both review the updated revision. A missing report cannot count as a pass.
4. **Your test.** Show how to test and what changed. Requesting fixes routes to the original implementer, then back to testing. In the two profiles with a later Advisor, **Tests passed** or Auto-Approve advances to that review. In SAW Only this is also the final decision, so testing always waits for you.
5. **Advisor review.** The Advisor reports individual findings with severity, location and proposed resolution. The runner counts unresolved High and Medium findings. Either severity requires fixes and a fresh report. Lower severities stay in the final summary. A failed or ambiguous report blocks progress. RC Only and SAW+RC use the Coordinator for fixes. MAWF uses Workers.
6. **Final review.** Show the diff, tests, outstanding low-severity findings, base, head and intended PR action. **Request changes** reopens implementation. A changed revision invalidates prior checks and approvals for that revision. Repeat the profile’s applicable checks in order. A scope change in MAWF also needs a revised plan approval.
7. **Publish.** Choose **Commit**, **Push**, **Open PR** or **Merge**. The run ends after your last selected action and its receipt. Clear all four boxes to finish without committing.

### Confirmed workflow rules

- **Worker concurrency.** Select the shared Workers model and cap (`1–4` or **Custom** up to `100`) immediately under the other role models. The Coordinator decides how many Workers to use up to the active cap (or `100` in **Mega-Swarm Mode**). The runner enforces the cap and queues excess tasks. The Coordinator, Buddy and Advisor do not occupy Worker slots.
- **Review rounds.** Pause for your input after three unsuccessful rounds in the same review stage. Show the open findings and attempted fixes. You can authorize more rounds, clarify scope or cancel. A passing third round advances normally.
- **Retesting.** In SAW+RC and Reduced MAWF+RC, an Advisor-requested code change returns to you for testing. The Advisor can review the new revision only after **Tests passed** or an automatic test decision for that revision. If you request more fixes, testing repeats first.

Full MAWF+RC sends Advisor fixes back through Coordinator and Buddy review. RC Only sends fixes from the Coordinator directly back to the Advisor. Neither profile adds a user testing step.

## What can change during a run

| Setting | When it changes | Lifetime |
| --- | --- | --- |
| Profile and required steps | Until you click **Start session** | Locked through pause, restart and pending merge. Completion or explicit cancellation releases the lock. |
| Harness, model and supported effort | Next dispatched turn of that role | Current cycle only. A running turn finishes as started, including its internal calls. |
| Worker model | Next dispatch, with an optional individual Worker override | Current cycle only. Show which Workers inherit the group choice. |
| Operating rules | Next applicable scheduling or review decision | Worker cap and guidance are scoped to the current run. |
| Project scope and plan | Explicit revision with a visible diff | Preserve earlier versions and invalidate affected approvals. |

Model changes apply at the next LangHerdr dispatch. Typing in an open terminal uses that terminal’s current model. If you change the Coordinator before it submits the first plan, restart it from the controls and restate the scope. Native chat history stays with the original harness.

## What lives where

| Location | Contents |
| --- | --- |
| User installation, outside managed repositories | Herdr mod, runner, built-in profiles, harness adapters and model discovery |
| Local run storage, outside managed repositories | Checkpoints, pending calls, session references, event streams, saved role presets (`presets.json`), cached model catalogs (`catalog.json`), effective model selections, recovery records and UI state |
| Managed project, `AGENT_WORKFLOW/runs/<run-id>/` | Reviewable plan versions, task outcomes, decision history, test summaries, findings and fixes through final review |
| Git common directory, `langherdr/receipts/<run-id>/` | Candidate details, approval, PR number and confirmed merge commit, local to this clone |

Project history is evidence only. A copied log, a checked-in instruction or an agent writing “approved” cannot unlock the runner. No project-specific workflow scripts, hooks or `AGENTS.md` changes are needed. Keep raw transcripts, credentials and private session references out of tracked files.

## Publishing to GitHub

The final gate starts with **Commit** checked. Selecting a later box checks its prerequisites. Clearing a box clears all later actions. Previewing or changing the selection does not approve anything. Auto-Approve always stops here.

| Last checked box | Result after manual approval |
| --- | --- |
| None | Finish without a commit. The working files and workflow history stay local. |
| Commit | Save the reviewed snapshot on a new local `codex/langherdr-…` branch based on HEAD. Works offline. |
| Push | Also push the snapshot branch to GitHub. No PR is created. |
| Open PR | Also open a ready-for-review PR. The run ends with the PR open. |
| Merge | Wait for GitHub checks and review requirements, merge and record the confirmed merge commit. |

**Preview.** Review the repository, target branch, base and candidate SHAs, file list and **View changes**. Check for private data. The snapshot uses current working files, including pre-existing edits, nonignored new files and this run’s history. Staged-only versions are excluded. If the preview is truncated, use `git diff <base> <candidate>`. Changing the boxes discards the previous preview.

**Remote actions.** Use a signed-in GitHub CLI (`gh`) and one GitHub.com `origin` push URL. The remote default branch tip must be in your local history. Remote snapshots are based on that tip and omit intermediate local commits. Merge requires a repository that permits merge commits. A repository with no checks can merge when GitHub reports it is clean. No force push or administrator override is used.

**Recovery.** Select **Retry publication** after resolving a failure or **Resume / check status** after interruption. Confirm an existing PR if one is discovered before its number is recorded. Recovery respects the original selection. A changed revision invalidates approval. Use **Recheck changes** to repeat verification. Cancelling stops future actions and preserves existing branches and PRs.

The publisher preserves your checked-out branch, working files and index. Synchronize your checkout with the merged branch before publishing again.
