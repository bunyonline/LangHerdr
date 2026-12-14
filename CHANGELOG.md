# LangHerdr v0.0.4 · December 13, 2026

Persistent Coordinator terminals now automatically harvest direct owner replies across turns, paired with a redesigned LangHerdr control panel, saveable agent-role presets, Herdr input-needed notifications, custom worker caps, and profile-agnostic Labs modes.

- **Fix Joint Review loop when answering in Coordinator terminal**: Keep Coordinator sessions alive across compatible read-only turns (`scope`, `plan`, `verify`, `pair`, `harvest`, `conversation`) via per-turn report validation (`turn.json` + `result-<turnId>.json`). Before dispatching any next batch (including Workers, Buddy, and Advisor), detect direct terminal activity and run a lightweight harvest turn to record owner decisions in persistent `ownerDecisions` (never evicted by recent chat truncation).
- **Dedicated `View changes` tab & cleaner `Workflow` view**: Remove the duplicate scrolling report box from `Workflow` and promote **View changes** to a dedicated top-bar tab between **Progress View** and **Auto-Approve** with its own full-height scrollable diff view and refresh action.
- **35/65 top row & pinned Antigravity-style composer**: Increase the top row (**LangHerdr** + **Buddy**) from 18% to 35% (`260 px` min; Coordinator 65%) and pin a rounded bottom chat composer across all workflow tabs showing the clickable next-turn Coordinator model pill, **Guidance**, and circular send (`→`) button.
- **iOS-style Auto-Approve toggle & Herdr notifications**: Replace the text Auto-Approve button with an iOS-style switch pill and fire Herdr toast notifications on transitions into user-input gates (scope ready, plan approval, testing, final approval, 3-round review pause, PR confirmation/stale approval, and errors), suppressed for auto-approved intermediate gates.
- **Saveable agent-role presets**: Save and switch named role-model presets from the New workflow setup screen (`~/.local/share/langherdr/presets.json`). Partial presets saved on smaller workflows mark unspecified roles red with **Select** when applied to larger workflows and require selection before starting.
- **Custom worker cap (`1–100`)**: Add a **Custom** worker cap option (`1–100`, up to 200 planned tasks), cap directly tiled workspace worker panes at 8, and sort up to 100 workers numerically in the **Agents** sidebar.
- **Labs modes (`Mega-Swarm` & `Mega-Cook`)**: Add a collapsible beaker icon next to Auto-Approve revealing two profile-agnostic, per-run toggles (always OFF by default and reset on every new run): **Mega-Swarm** sets effective worker cap to 100 and injects parallelization encouragement on every Coordinator turn; **Mega-Cook** resolves each model's maximum supported reasoning effort (and highest Antigravity effort variant) at dispatch time until turned off.

# LangHerdr v0.0.3 · December 13, 2026

LangHerdr workflow runs now live directly inside the **Agents** sidebar instead of a separate panel, with uncapped report payloads and owner-controlled `.env` review at publication.

- Integrate LangHerdr runs into the **Agents** sidebar under `LangHerdr · coordinator`, `LangHerdr · buddy`, `LangHerdr · advisor` and `LangHerdr · worker` captions with harness icons, live titles (falling back to model ID), duration stamps, folding and background-safe click navigation.
- Group Priority view sections (`Needs you`, `Done`, `Working`, `Idle`) with space sub-headers and active-space highlights, matching the **Grouped by space** visual style.
- Remove the separate `lh-roster` sidebar panel from the layout manager and strip leftover roster blocks on upgrade.
- Remove the 3,000-character cap on workflow report strings so detailed critiques and summaries are not truncated or rejected.
- Allow `.env` and `.env.*` files through source-path checks and publication previews so the owner decides what to commit or exclude.

# LangHerdr v0.0.2 · December 13, 2026

Fresh installations now include the grouped Agents sidebar, focus handling and the LangHerdr layout. You can start from Herdr’s stock layout without installing the earlier subagent-grouping or workflow mods.

- Group agents by space or priority. Workflow roles appear once in their run’s roster.
- Keep keyboard focus when background agents join a run. A single layout manager handles the workflow grid and compatible background subagents.
- Upgrade an existing layout in place, preserving pane sizes and optional usage widgets. Check all five mods before replacing the installed copies.

Start Herdr once, then run `npm ci --ignore-scripts` and `npm run install:mod` from the source directory. Add `-- --no-switch` to the install command to select the new layout later.

# LangHerdr v0.0.1 · December 13, 2026

First release for macOS and Herdr. Start a workflow from the **+** menu in a Git checkout. Choose from seven profiles, starting with **SAW Only**.

- Work in live Claude Code, Codex and Antigravity terminals using your existing sign-ins. Change models for the next turn.
- Follow the Coordinator, Buddy, Advisor and up to four Workers in a fixed layout with a grouped sidebar and Progress View.
- Review plans and test changes manually or enable Auto-Approve for intermediate decisions. Unresolved reviews pause after three unsuccessful rounds.
- Keep workflow settings outside the project and save project history in `AGENT_WORKFLOW/runs/`.
- At final approval, choose how far to go with **Commit**, **Push**, **Open PR** and **Merge**. Clear all four to finish without committing.

## Installation

Use macOS, Herdr with `herdr-app`, Node.js 24+, npm, Git and the signed-in coding CLIs you plan to use. GitHub actions require a signed-in `gh` CLI.

From the source directory, run `npm ci --ignore-scripts` and then `npm run install:mod`. The installer creates a separate LangHerdr layout. Review and planning turns use a read-only checkout, so tests that write build output may need a temporary directory.
