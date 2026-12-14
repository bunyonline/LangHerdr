// Adapted for LangHerdr from subagent-grouping e53924f. Layout management is in the tab strip.
// subagent-workflow: a copy of Herdr's shipped `agents` mod (herdr-app 0.1.18, file agents/main.js,
// sha256 ba9aedf9a3c6f5180800dab7318ee3193bef44a6aa40fe2381df6fd1a6ecba4f).
// Modified by subagent-grouping: see agents-core.js and the agent-sidebar spec v001 §4.4.
// Licensed under the Apache License 2.0: see LICENSE in this folder.
//
// Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, checking } from "herdr";
import { clean, buildView } from "./agents-core.js";
/** @typedef {Record<string, `#${string}`>} Theme */
/** @typedef {ReturnType<typeof buildView>["rows"][number]} Row */
/** @typedef {Extract<Row, { kind: "header" }>} HeaderRow */
/** @typedef {Extract<Row, { kind: "agent" }>} AgentRow */
/** @typedef {Extract<Row, { kind: "tree" }>} TreeRow */
/** @typedef {Extract<Row, { kind: "caption" }>} CaptionRow */
/** @typedef {Extract<Row, { kind: "sub" }>} SubRow */
/** @typedef {Extract<Row, { kind: "lh" }>} LhRow */
/** @typedef {ReturnType<typeof agents>[number]} AgentInfo */
/** @typedef {{ t: any, lines: string[], status?: string }} TreeLine */

/** The theme's colours, typed as the colour literals the builders take (the one place that casts them). */
const colors = () => /** @type {Theme} */ (theme());

/**
 * @param {any} node
 * @param {string} id
 * @returns {any}
 */
function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Every call that moves focus, pins, peeks, resizes or opens a window is in this one block.
// subagent-workflow: actions begin
const act = {
  /** @param {string} pane */
  focusPane(pane) {
    run("pane.focus", { pane });
  },
  /** @param {string} terminal */
  focusTerminal(terminal) {
    run("pane.focus", { terminal });
  },
  /** @param {string} terminal */
  peek(terminal) {
    run("terminal.peek", { terminal });
  },
  /** @param {{ terminal: string, tab: string, panel: string | null }} click */
  selectLangHerdr(click) {
    // Only a deliberate click navigates. A background click selects its controls
    // first, allowing the user to see all agents before directing input.
    if (click.panel && focused()?.tab !== click.tab) {
      run("pane.focus", { pane: click.panel });
      return;
    }
    if (find(layout(), `lh-terminal-${click.terminal}`)) {
      run("pane.focus", { terminal: click.terminal });
      return;
    }
    run("terminal.peek", { terminal: click.terminal });
  },
  /**
   * @param {string} terminal
   * @param {boolean} pinned
   */
  pin(terminal, pinned) {
    run("terminal.pin", { terminal, pinned });
  },
  // To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
  toggleSidebar() {
    const width = find(layout(), "sidebar")?.size?.px;
    if (!narrow()) setShared("sidebar.width", width);
    // Mods edited before the rail went by width still read the flag.
    setShared("sidebar.collapsed", !narrow());
    run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
  },
  sortMenu() {
    openOverlay({ mod: "langherdr-sidebar", kind: "popup", width: 200, height: 140, props: { sortMenu: true } });
  },
};
// subagent-workflow: actions end

// The tab strip owns all layout updates. The sidebar only reads the committed blocks.
function placedIn(node, out = new Set()) {
  if (node?.content?.terminal) out.add(node.content.terminal);
  for (const child of node?.children ?? []) placedIn(child, out);
  return out;
}

/** @param {any[]} all */
function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

/**
 * @param {any} tab
 * @param {any} l
 * @returns {string}
 */
function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("langherdr-sidebar.sort")) ?? SORTS[1];

// A tile's fill: a stored "#..." value that looks like a colour, else an own theme key that holds a string, else the dim colour.
/**
 * @param {Theme} t
 * @param {{ hex: string } | { key: string }} c
 * @returns {`#${string}`}
 */
function tileFill(t, c) {
  if ("hex" in c) return /^#[0-9a-fA-F]{3,8}$/.test(c.hex) ? /** @type {`#${string}`} */ (c.hex) : t.dim;
  return Object.hasOwn(t, c.key) && typeof t[c.key] === "string" ? t[c.key] : t.dim;
}

/** @param {number} ms */
function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
/**
 * @param {any} p
 * @param {number} size
 * @param {`#${string}`} color
 */
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// Done and idle count as one in the stamps (see track).
/** @param {{ status: string }} a */
const stampStatus = (a) => (a.status === "done" ? "idle" : a.status);

export default class Agents extends View {
  /**
   * @param {any} _props
   * @param {any} cx
   */
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.folded = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    try { this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}"); } catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    if (!checking()) cx.timer.every(30000, (/** @type {any} */ cx) => cx.notify());
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  // `list` is agents() plus the workflow agents that are not in it (the view's stamps),
  // so the pruning set below keeps the stamps of both while they are live.
  /**
   * @param {{ address: string, status: string }[]} list
   * @param {number} now
   */
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = stampStatus(a);
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  /** @param {{ address: string }} a */
  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  /** @param {Theme} t */
  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("langherdr-sidebar.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  /**
   * A core-children tree row: `s.status` is the view's status for it (the shipped kidStatus).
   * @param {Theme} t
   * @param {TreeLine} s
   * @param {string | null | undefined} shown
   * @param {boolean} compact
   */
  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = s.status;
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => (this.listed.has(k.address) ? act.focusTerminal(k.address) : act.peek(k.address)))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  /**
   * @param {Theme} t
   * @param {{ status: string }} a
   * @param {boolean} [compact]
   */
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(`${t.blocked}26`).text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(`${t.blocked}26`).text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : `${t.dim}00`);
  }

  /** @param {any} cx */
  render(cx) {
    const t = colors();
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf();
    // Read every Herdr list once: each host read copies the whole list into JS.
    const agentList = agents();
    const all = terminals();
    this.listed = new Map(agentList.map((a) => [a.address, a.status]));
    const paneList = panes();
    const spaceList = spaces();
    const focus = focused();
    const shown = focus?.agent;
    const activeSpace = spaceList.find((s) => s.active)?.id ?? focus?.space ?? null;
    const now = Date.now();
    // When each agent's state last changed, as the stamps will have it after track():
    // a state that changed in this very render counts as now (it breaks ties in Priority).
    /** @type {Record<string, number>} */
    const since = Object.create(null);
    for (const a of agentList) {
      const c = this.changed[a.address];
      since[a.address] = c?.s === stampStatus(a) ? c.at : now;
    }
    for (const term of all) {
      if (Object.hasOwn(since, term.address)) continue;
      const raw = term.status === "error" ? "blocked" : term.status === "done" ? "idle" : (term.status || "idle");
      const c = this.changed[term.address];
      since[term.address] = c?.s === raw ? c.at : now;
    }
    const view = buildView({
      agents: agentList,
      terminals: all,
      panes: paneList,
      spaces: spaceList,
      sort: sort.id,
      collapsed,
      folded: [...this.folded],
      focusedAgent: focus?.agent ?? null,
      focusedTerminal: focus?.terminal ?? null,
      activeSpace,
      spaceColors: shared("space.colors"),
      placed: placedIn(find(layout(), "sg-area")),
      since,
    });
    this.track([...agentList, ...view.stamps], now);
    setAgentOrder(view.agentOrder);
    // The labels below are computed over the same inputs as the shipped mod: the view says which entries
    // (folded ones too) and how many entries each tab has outside the core-children trees.
    const list = view.labelInputs.entries;
    const tabCounts = view.labelInputs.tabCounts;
    const byPriority = sort.id === "priority";

    // The fold chevron; folded, the count too, colored by the most urgent one.
    /** @param {string} key @param {NonNullable<AgentRow["fold"]>} f */
    const fold = (key, f) => {
      const open = f.open;
      return div()
        .id(`fold-${key}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[f.color] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(key) : this.folded.delete(key);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(f.count)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(paneList);
    const tabs = new Map(spaceList.flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = Object.hasOwn(tabCounts, a.tab) && tabCounts[a.tab] > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (/** @type {any} */ a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    /** @type {Record<string, number>} */
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    /** @param {any} a @param {number} i @param {AgentRow} r */
    const row = (a, i, r) => {
      const pic = icon(a.program, 16, t.foreground);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .mx(6)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(a.focused, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => act.focusPane(a.pane))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        // The row moves away from under the pointer, and no hover-out comes: hovered is cleared.
        .on_click((_e, cx) => { cx.stop_propagation(); act.pin(a.address, !isPinned); this.hovered = null; cx.notify(); })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = r.full;
      const name = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      // A pinned subagent is named as the Priority rows are: its space, then its display name.
      const named = r.text !== null;
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(a.focused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => act.focusPane(a.pane))
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(r.fold !== null, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          })).child(pic)))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).max_w(!named && full && more ? 120 : 200).truncate().text_color(idle ? t.muted : t.foreground).child(named ? r.text : name))
          .when(!named && full && Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`))))
        .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        .when(Boolean(r.roleTag), el => el.child(div().text_size(10).text_color(t.dim).child(r.roleTag)))
        .when(r.fold !== null, el => el.child(fold(a.address, r.fold)))
        .when(this.hovered === a.address, el => el.child(pin))
        .when(this.hovered !== a.address && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
        .child(this.status(t, a, byPriority && !isPinned));
    };

    // A group's header (the view says which and what it shows); it folds the group.
    // Space headers use the space row style (avatar tile + foreground name + active highlight).
    // Status headers ("Working 1", "Needs you 2") sit above space sub-headers in Priority mode.
    /** @param {HeaderRow} g @param {number} index @param {Row | undefined} prev */
    const header = (g, index, prev) => {
      const open = !g.folded;
      const tile = g.tile;
      // The core's hex colours start with "#" (a MARK value or a stored "#..." colour): they are the builders' colour literals.
      const fill = tile ? tileFill(t, tile.color) : t.dim;
      if (g.isSpace) {
        const afterStatus = prev?.kind === "header" && !prev.isSpace;
        return h_flex()
          .id(g.id)
          .px(8)
          .h(30)
          .when(index > 0 && !afterStatus, (el) => el.mt(4))
          .flex_none()
          .gap(9)
          .rounded(8)
          .items_center()
          .cursor_pointer()
          .when(g.active, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            open ? this.folded.add(g.id) : this.folded.delete(g.id);
            cx.notify();
          })
          .when(Boolean(tile), (el) => el.child(h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(tile.letter)))
          .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(tile ? t.foreground : t.muted).child(g.label))
          .when(g.count !== null, (el) => el.child(div().text_size(11).text_color(t.dim).child(String(g.count))))
          .when(!open, (el) => el
            .when(g.mark !== null, (el) => el.child(this.status(t, { status: g.mark }, true)))
            .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
      }
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().truncate().text_color(t[g.sectionStatus] ?? t.dim).child(g.label))
        .when(g.count !== null, (el) => el.child(div().text_color(t.dim).child(String(g.count))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(g.mark !== null, (el) => el.child(this.status(t, { status: g.mark }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };

    // A line of a role caption: "LangHerdr · coordinator", "LangHerdr · worker", etc.
    /** @param {CaptionRow} c */
    const caption = (c) => div().h(22).flex_none().flex().items_center().pl(c.indent ? 23 : 9).text_size(11).text_color(t.dim).child(c.text);

    // A workflow subagent row, in the style of a tree row: icon, name and detail, tags, time since its last change, status.
    const programs = new Map(all.map((k) => [k.address, k.program]));
    /** @param {SubRow} r */
    const sub = (r) => {
      const pic = icon(programs.get(r.address), 14, t.foreground);
      const when = this.since({ address: r.address });
      return h_flex()
        .id(`sub-${r.address}`)
        .pl(r.indent ? 22 : 8)
        .pr(8)
        .rounded(8)
        .h(26)
        .flex_none()
        .gap(8)
        .items_center()
        .text_size(12.5)
        .when(r.highlight, (el) => el.bg(t.raised))
        .hover((s) => s.bg(t.hover))
        .on_click(() => (r.click.action === "peek" ? act.peek(r.click.terminal) : act.focusTerminal(r.click.terminal)))
        .when(Boolean(pic), (el) => el.child(pic))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .when(r.text !== null, (el) => el.child(div().min_w(0).truncate().text_color(r.highlight ? t.foreground : t.muted).child(r.text)))
          .when(r.text === null, (el) => el.child(div().min_w(0).truncate().text_color(r.highlight ? t.foreground : t.muted).child(r.name)))
          .when(r.text === null && r.detail !== "", (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${r.detail}`))))
        .when(Boolean(r.roleTag), (el) => el.child(div().text_size(10).text_color(t.dim).child(r.roleTag)))
        .when(r.notPlaced, (el) => el.child(div().text_size(10).text_color(t.dim).child("hidden")))
        .when(Boolean(when), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
        .child(this.status(t, { status: r.status }, byPriority));
    };

    // An integrated LangHerdr role row (Coordinator at indent 0, Buddy/Advisor/Worker at indent 1).
    /** @param {LhRow} r @param {number} i */
    const lh = (r, i) => {
      if (collapsed) {
        return h_flex()
          .id(`lh-${r.address}`)
          .h(26)
          .mx(6)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(r.highlight, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => act.selectLangHerdr(r.click))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(r.highlight ? t.foreground : t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, r, true)));
      }
      const pic = icon(programs.get(r.address), 14, t.foreground);
      const when = this.since({ address: r.address });
      const activeText = r.highlight || !r.indent || r.status === "working" || r.status === "blocked";
      return h_flex()
        .id(`lh-${r.address}`)
        .ml(r.indent ? 22 : 8)
        .pl(8)
        .pr(8)
        .rounded(7)
        .h(r.indent ? 27 : 29)
        .flex_none()
        .gap(8)
        .items_center()
        .text_size(12.5)
        .when(r.highlight, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(() => act.selectLangHerdr(r.click))
        .when(Boolean(pic), (el) =>
          el.child(
            div()
              .id(`lh-icon-${r.address}`)
              .when(r.fold !== null && Boolean(r.foldId), (el) =>
                el.on_click((_e, cx) => {
                  cx.stop_propagation();
                  if (!r.foldId) return;
                  this.folded.has(r.foldId) ? this.folded.delete(r.foldId) : this.folded.add(r.foldId);
                  cx.notify();
                }),
              )
              .child(pic),
          ),
        )
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .gap(5)
            .items_center()
            .child(div().min_w(0).truncate().font_medium().text_color(activeText ? t.foreground : t.muted).child(r.name))
            .when(r.detail !== "", (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${r.detail}`))),
        )
        .when(r.fold !== null && Boolean(r.foldId), (el) => el.child(fold(/** @type {string} */ (r.foldId), /** @type {NonNullable<LhRow["fold"]>} */ (r.fold))))
        .when(Boolean(when), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
        .child(this.status(t, { status: r.status }, byPriority));
    };

    const rows = view.rows.map((r, i) => {
      if (r.kind === "header") return header(r, i, view.rows[i - 1]);
      if (r.kind === "agent") return row(r.entry, i, r);
      if (r.kind === "tree") return this.subRow(t, { t: r.terminal, lines: r.lines, status: r.status }, shown, byPriority);
      if (r.kind === "caption") return caption(r);
      if (r.kind === "lh") return lh(r, i);
      return sub(r);
    });

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Agents"))
            .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => act.sortMenu())
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(view.empty && !collapsed, (el) =>
        el.child(div().px(12).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => act.toggleSidebar())
                .child("»"),
            ),
        ),
      );
  }
}
