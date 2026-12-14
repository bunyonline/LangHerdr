// Adapted for LangHerdr from subagent-grouping e53924f. Integrates LangHerdr runs into the Agents sidebar.
// @ts-check
// The pure part of the langherdr-sidebar mod: it turns Herdr's live lists (agents, terminals, panes, spaces)
// into the rows the agents side panel draws. No Herdr call, no side effect: it gets plain values and
// returns plain values, so `node --test` can load it.
//
// `clean`, `MARK`, `EMOJI` and `spaceAvatar` are copied from Herdr's shipped `agents` and `spaces`
// mods (Herdr 0.1.18), Apache-2.0, see `LICENSE` in this folder. Only JSDoc types were added.
// Everything else here is new and follows the spec of the agent sidebar feature, sections 4.2 and 4.3.

// ---- types (local only) ----

/** @typedef {{ hex: string } | { key: string }} TileColor */
/** @typedef {{ letter: string, color: TileColor }} Tile */
/** @typedef {{ kind: 'header', id: string, label: string, sectionStatus: string | null, count: number | null, mark: string | null, folded: boolean, tile: Tile | null, isSpace: boolean, active: boolean }} HeaderRow */
/** @typedef {{ count: number, color: string | null, open: boolean }} Fold */
/** @typedef {{ kind: 'agent', address: string, entry: any, full: boolean, roleTag: string | null, text: string | null, fold: Fold | null }} AgentRow */
/** @typedef {{ kind: 'tree', address: string, terminal: any, lines: string[], status: string }} TreeRow */
/** @typedef {{ kind: 'caption', text: string, indent: number }} CaptionRow */
/** @typedef {{ action: 'focusTerminal' | 'peek', terminal: string }} Click */
/** @typedef {{ action: 'langherdr', terminal: string, tab: string, panel: string | null }} LhClick */
/** @typedef {{ kind: 'sub', address: string, name: string, detail: string, text: string | null, status: string, hidden: boolean, notPlaced: boolean, roleTag: string | null, indent: number, highlight: boolean, click: Click }} SubRow */
/** @typedef {{ kind: 'lh', address: string, foldId: string | null, role: string, name: string, detail: string, status: string, indent: number, highlight: boolean, fold: Fold | null, click: LhClick }} LhRow */
/** @typedef {HeaderRow | AgentRow | TreeRow | CaptionRow | SubRow | LhRow} Row */
/** @typedef {{ entries: any[], tabCounts: Record<string, number> }} LabelInputs */
/** @typedef {{ rows: Row[], agentOrder: string[], stamps: { address: string, status: string }[], empty: boolean, labelInputs: LabelInputs }} View */
/** @typedef {{ address: string, terminal: any, role: string, name: string, detail: string, status: string, hidden: boolean, notPlaced: boolean, entry: any, space: { id: string, name: string | null } | null, coord: string | null, place: 'pinned' | 'under' | 'space' | 'nospace' }} Wf */
/** @typedef {{ address: string, terminal: any, role: string, name: string, detail: string, status: string, entry: any }} LhRole */
/** @typedef {{ key: string, foldId: string, id: string, tab: string, tabName: string | null, space: { id: string, name: string | null } | null, panel: string | null, roles: LhRole[], status: string, urgency: number, since: number, seq: number }} LhRun */
/** @typedef {{ type: 'agent', a: any, status: any, spaceId: string | null, spaceName: string | null, urgency: number, since: number, seq: number }} AgentMember */
/** @typedef {{ type: 'extra', w: Wf, status: string, spaceId: string | null, spaceName: string | null, urgency: number, since: number, seq: number }} ExtraMember */
/** @typedef {{ type: 'lh', run: LhRun, status: string, spaceId: string | null, spaceName: string | null, urgency: number, since: number, seq: number }} LhMember */
/** @typedef {AgentMember | ExtraMember | LhMember} Member */
/** @typedef {{ id: string, label: string, sectionStatus: string | null, tile: Tile | null, isSpace: boolean, active: boolean, members: Member[] }} Group */

// ---- copied from Herdr's shipped agents mod (agents/main.js lines 28-32) ----

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤ deploy"), except for known status marks.
/** @param {string | null | undefined} s @returns {string} */
export const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

// ---- copied from Herdr's shipped spaces mod (spaces/main.js lines 59-69) ----

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
/** @type {Record<string, string>} */
export const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
export const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
/** @param {string} name @returns {string} */
export function spaceAvatar(name) {
  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
}

// ---- constants (the ranks and section words are the shipped mod's) ----

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const SECTION = { 4: 'Needs you', 3: 'Done', 2: 'Working', 1: 'Idle' };
const SECTION_STATUS = { 4: 'blocked', 3: 'done', 2: 'working' };
const MAX_CODE_POINTS = 80;
const DOT = '·';
const PARENT_PATTERN = /^t[0-9a-z]{1,15}$/;
const ROLES = ['advisor', 'worker'];
const LH_BASE_ROLES = ['Coordinator', 'Buddy', 'Advisor'];
const LH_WORKER = /^Worker ([1-9]|[1-9]\d|100)$/;
/** @param {any} role @returns {number} */
function lhRoleRank(role) {
  if (typeof role !== 'string') return -1;
  const i = LH_BASE_ROLES.indexOf(role);
  if (i >= 0) return i;
  const m = LH_WORKER.exec(role);
  return m ? 10 + Number(m[1]) : -1;
}
const LH_SUB_BUCKETS = [
  { key: 'buddy', label: 'buddy', match: (/** @type {string} */ r) => r === 'Buddy' },
  { key: 'advisor', label: 'advisor', match: (/** @type {string} */ r) => r === 'Advisor' },
  { key: 'worker', label: 'worker', match: (/** @type {string} */ r) => r.startsWith('Worker ') },
];
const LH_ADDR = /^t[a-z0-9]+$/;

// ---- small helpers ----

/** @param {any} x @returns {boolean} */
const isObj = (x) => typeof x === 'object' && x !== null;

/** The shipped rank of a status word; anything else (including a non-string) is 0. @param {any} s @returns {number} */
const rankOf = (s) => (typeof s === 'string' && Object.hasOwn(RANK, s) ? RANK[/** @type {'idle'} */ (s)] : 0);

/** A status word for a `done` that counts as idle (urgency). @param {any} s @returns {number} */
const urgencyRank = (s) => rankOf(s === 'done' ? 'idle' : s);

/** @param {any} x @returns {any[]} */
const arr = (x) => (Array.isArray(x) ? x : []);

/** @param {any} a @returns {string} */
const entryStatus = (a) => (typeof a?.status === 'string' ? a.status : 'idle');

/**
 * Display tidying: control and format characters become spaces, whitespace runs collapse, the result is
 * trimmed and cut to 80 code points (never splitting a surrogate pair). A non-string gives "".
 * @param {any} s
 * @returns {string}
 */
export function tidy(s) {
  if (typeof s !== 'string') return '';
  const t = s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(t).slice(0, MAX_CODE_POINTS).join('');
}

/**
 * The resolved address of a workflow subagent's Coordinator, from its `agent-workflow.parent` label, or null.
 * The label is only a lookup key: it must look like a terminal id, and it takes the subagent's machine prefix.
 * @param {any} t a terminals() entry
 * @returns {string | null}
 */
export function parentAddress(t) {
  if (!isObj(t) || typeof t.address !== 'string' || !isObj(t.labels)) return null;
  const v = t.labels['agent-workflow.parent'];
  if (typeof v !== 'string' || !PARENT_PATTERN.test(v)) return null;
  const slash = t.address.lastIndexOf('/');
  const p = slash > 0 ? `${t.address.slice(0, slash)}/${v}` : v;
  return p === t.address ? null : p;
}

/**
 * A workflow agent: live or still in a panel, panel "agent", role "advisor" or "worker".
 * @param {any} t a terminals() entry
 * @param {Set<string>} paneTerminals addresses of terminals that have a pane
 * @returns {boolean}
 */
export function isWorkflowAgent(t, paneTerminals) {
  if (!isObj(t) || typeof t.address !== 'string') return false;
  const inPane = paneTerminals instanceof Set && paneTerminals.has(t.address);
  if (t.state !== 'live' && !inPane) return false;
  if (!isObj(t.labels)) return false;
  if (t.labels['agent-workflow.panel'] !== 'agent') return false;
  const role = t.labels['agent-workflow.role'];
  return role === 'advisor' || role === 'worker';
}

/**
 * The colour of a space's avatar tile: `#...` as it is, a MARK name through MARK, any other string as a theme key.
 * Missing or not a string: ansi6.
 * @param {any} spaceColors shared("space.colors") as read
 * @param {any} spaceId
 * @returns {TileColor}
 */
export function tileColor(spaceColors, spaceId) {
  let c = 'ansi6';
  if (isObj(spaceColors) && typeof spaceId === 'string' && Object.hasOwn(spaceColors, spaceId) && typeof spaceColors[spaceId] === 'string') {
    c = spaceColors[spaceId];
  }
  if (c.startsWith('#')) return { hex: c };
  if (Object.hasOwn(MARK, c)) return { hex: MARK[c] };
  return { key: c };
}

// ---- the view ----

/**
 * Whether a terminal is owned by a managed LangHerdr workflow run (has run + tab labels).
 * @param {any} t
 * @returns {boolean}
 */
export function isLangHerdrTerminal(t) {
  return isObj(t) && isObj(t.labels) && Boolean(t.labels['langherdr.run']) && Boolean(t.labels['langherdr.tab']);
}

/**
 * Extracts a meaningful live terminal title for a LangHerdr role terminal, ignoring paths,
 * host strings, program names, and internal terminal addresses/names.
 * @param {any} t
 * @returns {string}
 */
function tellingTitle(t) {
  const raw = typeof t?.title === 'string' ? t.title : '';
  const live = tidy(clean(raw));
  if (!live) return '';
  const path = /^[~/]|^[A-Za-z]:\\/.test(raw.replace(/^[^\p{L}\p{N}~/]+/u, ''));
  if (path || live.includes('@')) return '';
  if (live === t.address || live === t.name) return '';
  const prog = t.program?.name;
  const progKey = typeof t.program?.key === 'string' ? t.program.key.toLowerCase() : '';
  if (live === prog || (progKey && live.toLowerCase() === progKey)) return '';
  return live;
}

/**
 * `placed` (a Set or an array of addresses, optional) is the area manager's placed set (spec v002 4.5): `notPlaced` on a sub row is true
 * when the terminal has no pane and is not in it. `hidden` (no pane) still drives grouping, the click and the order.
 * @param {{ agents?: any, terminals?: any, panes?: any, spaces?: any, sort?: any, collapsed?: any, folded?: any,
 *   focusedAgent?: any, focusedTerminal?: any, activeSpace?: any, spaceColors?: any, since?: any, placed?: any } | null | undefined} input
 * @returns {View}
 */
export function buildView(input) {
  const inp = isObj(input) ? /** @type {any} */ (input) : {};
  const byPriority = inp.sort !== 'grouped';
  const collapsed = Boolean(inp.collapsed);
  const folded = new Set(arr(inp.folded).filter((x) => typeof x === 'string'));
  const focusedAgent = typeof inp.focusedAgent === 'string' ? inp.focusedAgent : null;
  const focusedTerminal = typeof inp.focusedTerminal === 'string' ? inp.focusedTerminal : null;
  const activeSpace = typeof inp.activeSpace === 'string' ? inp.activeSpace : null;
  const sinceMap = isObj(inp.since) ? inp.since : {};
  /** @type {Set<string>} */
  const placed = new Set((inp.placed instanceof Set ? [...inp.placed] : arr(inp.placed)).filter((x) => typeof x === 'string'));
  /** @param {string} address @returns {number} */
  const sinceOf = (address) => {
    const v = Object.hasOwn(sinceMap, address) ? sinceMap[address] : 0;
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  /** @param {any} a @returns {number} */
  const seqOf = (a) => (typeof a?.seq === 'number' && Number.isFinite(a.seq) ? a.seq : 0);

  // Normalise: objects with a string address; the first of a duplicate address is used.
  /** @type {any[]} */
  const rawEntries = [];
  /** @type {Map<string, any>} */
  const rawEntryMap = new Map();
  for (const a of arr(inp.agents)) {
    if (!isObj(a) || typeof a.address !== 'string' || rawEntryMap.has(a.address)) continue;
    rawEntryMap.set(a.address, a);
    rawEntries.push(a);
  }
  /** @type {any[]} */
  const allTerms = [];
  /** @type {Set<string>} */
  const termSeen = new Set();
  for (const t of arr(inp.terminals)) {
    if (!isObj(t) || typeof t.address !== 'string' || termSeen.has(t.address)) continue;
    termSeen.add(t.address);
    allTerms.push(t);
  }
  /** @type {Map<string, any>} */
  const paneByTerm = new Map();
  /** @type {Map<string, string>} */
  const lhPanelByTab = new Map();
  for (const p of arr(inp.panes)) {
    if (!isObj(p)) continue;
    if (typeof p.terminal === 'string' && !paneByTerm.has(p.terminal)) paneByTerm.set(p.terminal, p);
    if (p.mod === 'langherdr' && typeof p.tab === 'string' && typeof p.pane === 'string' && !lhPanelByTab.has(p.tab)) {
      lhPanelByTab.set(p.tab, p.pane);
    }
  }
  /** @type {{ id: string, name: string | null, machine: boolean }[]} */
  const spaceList = [];
  /** @type {Map<string, { id: string, name: string | null, machine: boolean }>} */
  const spaceById = new Map();
  /** @type {Map<any, { id: string, name: string | null, machine: boolean }>} */
  const tabSpace = new Map();
  /** @type {Map<string, { id: string, name: string | null }>} */
  const tabById = new Map();
  for (const s of arr(inp.spaces)) {
    if (!isObj(s) || typeof s.id !== 'string' || !Array.isArray(s.tabs) || spaceById.has(s.id)) continue;
    const sp = { id: s.id, name: typeof s.name === 'string' ? s.name : null, machine: Boolean(s.machine) };
    spaceById.set(sp.id, sp);
    spaceList.push(sp);
    for (const tab of s.tabs) {
      if (isObj(tab) && typeof tab.id === 'string') {
        if (!tabSpace.has(tab.id)) tabSpace.set(tab.id, sp);
        if (!tabById.has(tab.id)) tabById.set(tab.id, { id: tab.id, name: typeof tab.name === 'string' ? tab.name : null });
      }
    }
  }

  // Managed LangHerdr terminals are owned by LangHerdr run groups and excluded from ordinary entries/trees.
  /** @type {Set<string>} */
  const managedLh = new Set();
  for (const t of allTerms) {
    if (isLangHerdrTerminal(t)) managedLh.add(t.address);
  }
  for (const a of rawEntries) {
    if (isLangHerdrTerminal(a)) managedLh.add(a.address);
  }
  const entries = rawEntries.filter((a) => !managedLh.has(a.address));
  /** @type {Map<string, any>} */
  const entryMap = new Map(entries.map((a) => [a.address, a]));
  const terms = allTerms.filter((t) => !managedLh.has(t.address));

  /** @param {any} t @returns {string} */
  const lhStatusOf = (t) => {
    const entry = rawEntryMap.get(t.address);
    if (entry) return entryStatus(entry);
    const pane = paneByTerm.get(t.address);
    if (pane && typeof pane.status === 'string') return pane.status;
    const s = t.status;
    if (s === 'error') return 'blocked';
    if (s === 'working' || s === 'blocked' || s === 'done' || s === 'idle') return s;
    return 'idle';
  };

  // Group live managed LangHerdr role terminals by [space, tab, run].
  /** @type {Map<string, { key: string, foldId: string, id: string, tab: string, tabName: string | null, space: { id: string, name: string | null } | null, panel: string | null, roles: LhRole[] }>} */
  const lhRunMap = new Map();
  for (const t of allTerms) {
    if (!isLangHerdrTerminal(t) || t.state !== 'live' || !LH_ADDR.test(t.address)) continue;
    const role = t.labels['langherdr.role'];
    const id = t.labels['langherdr.run'];
    const tab = t.labels['langherdr.tab'];
    const spaceId = typeof t.labels['langherdr.space'] === 'string' ? t.labels['langherdr.space'] : '';
    if (lhRoleRank(role) < 0 || typeof id !== 'string' || typeof tab !== 'string') continue;
    const sp = spaceById.get(spaceId);
    const matchedSpace = sp && !sp.machine && tabSpace.get(tab)?.id === sp.id ? { id: sp.id, name: sp.name } : null;
    const tabObj = tabById.get(tab);
    const tabName = tabObj?.name ?? null;
    const key = JSON.stringify([spaceId, tab, id]);
    if (!lhRunMap.has(key)) {
      lhRunMap.set(key, {
        key,
        foldId: `lh-run-${spaceId}-${tab}-${id}`,
        id,
        tab,
        tabName,
        space: matchedSpace,
        panel: lhPanelByTab.get(tab) ?? null,
        roles: [],
      });
    }
    const run = lhRunMap.get(key);
    if (!run || run.roles.some((item) => item.role === role)) continue;
    const model = tidy(t.labels['langherdr.model']);
    const live = tellingTitle(t);
    const customTab =
      role === 'Coordinator' && tabName && tabName !== 'LangHerdr' && !/^\d+$/.test(tabName) ? tidy(tabName) : '';
    const name = customTab || role;
    const detail = live && live !== name ? live : model && model !== name ? model : '';
    run.roles.push({
      address: t.address,
      terminal: t,
      role,
      name,
      detail,
      status: lhStatusOf(t),
      entry: rawEntryMap.get(t.address) ?? null,
    });
  }

  /** @type {LhRun[]} */
  const lhRuns = [];
  for (const r of lhRunMap.values()) {
    r.roles.sort((a, b) => lhRoleRank(a.role) - lhRoleRank(b.role));
    const coord = r.roles.find((x) => x.role === 'Coordinator') ?? null;
    const lead = coord ?? r.roles[0];
    let u = rankOf(lead.status);
    let topStatus = lead.status;
    let latestSince = 0;
    let latestSeq = 0;
    for (const item of r.roles) {
      const rnk = item === lead ? rankOf(item.status) : urgencyRank(item.status);
      if (rnk > u) u = rnk;
      if (rankOf(item.status) > rankOf(topStatus)) topStatus = item.status;
      latestSince = Math.max(latestSince, sinceOf(item.address));
      if (item.entry) latestSeq = Math.max(latestSeq, seqOf(item.entry));
    }
    lhRuns.push({
      ...r,
      status: topStatus,
      urgency: u || 1,
      since: latestSince,
      seq: latestSeq,
    });
  }

  /** The shipped kidStatus: an agents() status first, else the raw word (error is blocked, done is idle). @param {any} k @returns {string} */
  const kidStatus = (k) => {
    if (entryMap.has(k.address)) return entryStatus(entryMap.get(k.address));
    const s = k.status;
    if (typeof s !== 'string') return 'idle';
    return s === 'error' ? 'blocked' : s === 'done' ? 'idle' : s;
  };

  // Workflow agents (spec 4.2): where they are and what they show.
  const paneTerminals = new Set(paneByTerm.keys());
  /** @type {Wf[]} */
  const wf = [];
  /** @type {Map<string, Wf>} */
  const wfMap = new Map();
  for (const t of terms) {
    if (!isWorkflowAgent(t, paneTerminals)) continue;
    const pane = paneByTerm.get(t.address) ?? null;
    const entry = entryMap.get(t.address) ?? null;
    let status;
    if (entry) status = entryStatus(entry);
    else if (pane && pane.status !== null && pane.status !== undefined) status = typeof pane.status === 'string' ? pane.status : 'idle';
    else status = kidStatus(t);
    const role = t.labels['agent-workflow.role'];
    const name = tidy(t.labels['agent-workflow.name']) || role;
    const detail = tidy(typeof t.title === 'string' ? clean(t.title) : '');
    /** @type {Wf} */
    const w = {
      address: t.address, terminal: t, role, name, detail, status, hidden: !pane, notPlaced: !pane && !placed.has(t.address), entry,
      space: pane ? (tabSpace.get(pane.tab) ?? null) : null, coord: null, place: 'nospace',
    };
    wf.push(w);
    wfMap.set(w.address, w);
  }

  // Coordinators: agents() entries that are not workflow agents and that a workflow agent names.
  /** @type {Set<string>} */
  const coordSet = new Set();
  for (const w of wf) {
    const p = parentAddress(w.terminal);
    if (p !== null && entryMap.has(p) && !wfMap.has(p)) {
      w.coord = p;
      coordSet.add(p);
    }
  }

  // Where each workflow agent is drawn.
  /** @type {Map<string, Wf[]>} */
  const underOf = new Map();
  for (const w of wf) {
    if (!w.hidden && w.entry && w.entry.pinned) w.place = 'pinned';
    else if (w.coord !== null && (w.hidden || (w.space !== null && entryMap.get(w.coord).space === w.space.id))) {
      w.place = 'under';
      underOf.set(w.coord, [...(underOf.get(w.coord) ?? []), w]);
    } else w.place = w.space !== null ? 'space' : 'nospace';
  }

  // A terminal whose chain of core parents comes back to itself has no core parent (it is in no tree).
  /** @type {Map<string, any>} */
  const termMap = new Map(terms.map((t) => [t.address, t]));
  /** @type {Set<string>} */
  const inLoop = new Set();
  for (const t of terms) {
    /** @type {Set<string>} */
    const seen = new Set([t.address]);
    let cur = t;
    while (typeof cur.parent === 'string' && termMap.has(cur.parent)) {
      if (cur.parent === t.address) { inLoop.add(t.address); break; }
      if (seen.has(cur.parent)) break; // a loop that t is not part of
      seen.add(cur.parent);
      cur = termMap.get(cur.parent);
    }
  }
  // A pinned agents() entry is listed once, in Pinned: it is in no tree (its own tree stays under it).
  const pinnedSet = new Set(entries.filter((a) => a.pinned && !wfMap.has(a.address)).map((a) => a.address));

  // The shipped core-children tree, without workflow agents and Coordinators, and safe against cycles.
  /**
   * @param {string} addr
   * @param {string[]} [lead]
   * @param {Set<string>} [ancestors]
   * @returns {{ t: any, lines: string[] }[]}
   */
  const tree = (addr, lead = [], ancestors = new Set([addr])) => {
    const kids = terms.filter((k) => k.parent === addr && k.state === 'live' && !wfMap.has(k.address) && !coordSet.has(k.address) && !pinnedSet.has(k.address) && !inLoop.has(k.address) && !ancestors.has(k.address));
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? '└' : '├'] },
        ...tree(k.address, [...lead, last ? '' : '│'], new Set([...ancestors, k.address])),
      ];
    });
  };
  /** @type {Map<string, { t: any, lines: string[] }[]>} */
  const treeCache = new Map();
  /** A workflow agent has no tree. @param {any} a */
  const treeOf = (a) => {
    if (wfMap.has(a.address)) return [];
    let r = treeCache.get(a.address);
    if (!r) { r = tree(a.address); treeCache.set(a.address, r); }
    return r;
  };

  // The list of top-level agent entries.
  const nested = new Set(collapsed ? [] : entries.filter((a) => !wfMap.has(a.address)).flatMap((a) => treeOf(a).map((s) => s.t.address)));
  const list = collapsed
    ? entries.slice()
    : entries.filter((a) => {
      const w = wfMap.get(a.address);
      if (w) return w.place === 'pinned';
      return Boolean(a.pinned) || !nested.has(a.address);
    });

  // Urgency (rule 10): own rank, tree, and the subagents drawn under the Coordinator (a done counts as idle).
  /** @type {Map<string, number>} */
  const urgency = new Map();
  for (const a of list) {
    let m = rankOf(a.status);
    for (const s of treeOf(a)) m = Math.max(m, urgencyRank(kidStatus(s.t)));
    for (const w of underOf.get(a.address) ?? []) m = Math.max(m, urgencyRank(w.status));
    urgency.set(a.address, m);
  }
  const ordered = byPriority
    ? [...list].sort((x, y) => (urgency.get(y.address) ?? 0) - (urgency.get(x.address) ?? 0) || sinceOf(y.address) - sinceOf(x.address) || seqOf(y) - seqOf(x))
    : list;
  const pinnedEntries = ordered.filter((a) => a.pinned);
  const restEntries = ordered.filter((a) => !a.pinned);

  const stamps = [
    ...wf.filter((w) => !w.entry).map((w) => ({ address: w.address, status: w.status })),
    ...lhRuns.flatMap((r) => r.roles.map((item) => ({ address: item.address, status: item.status }))),
  ];
  const empty = entries.length === 0 && wf.length === 0 && lhRuns.length === 0;

  // How many agents() entries each tab has that are in no core-children tree (the shipped `nested`), whatever is folded.
  /** @type {Map<any, number>} */
  const tabMap = new Map();
  for (const a of entries) if (!nested.has(a.address)) tabMap.set(a.tab, (tabMap.get(a.tab) ?? 0) + 1);
  /** @type {Record<string, number>} */
  const tabCounts = Object.fromEntries(tabMap);

  // The rail: one row per agents() entry plus one row per LangHerdr run.
  if (collapsed) {
    const all = [...pinnedEntries, ...restEntries];
    /** @type {Row[]} */
    const rows = [
      ...all.map((a) => /** @type {AgentRow} */ ({ kind: 'agent', address: a.address, entry: a, full: byPriority || Boolean(a.pinned), roleTag: /** @type {string | null} */ (null), text: /** @type {string | null} */ (null), fold: /** @type {Fold | null} */ (null) })),
      ...lhRuns.map((run) => {
        const lead = run.roles[0];
        return /** @type {LhRow} */ ({
          kind: 'lh',
          address: lead.address,
          foldId: null,
          role: lead.role,
          name: lead.name,
          detail: lead.detail,
          status: run.status,
          indent: 0,
          highlight: run.roles.some((x) => x.address === focusedTerminal || x.address === focusedAgent),
          fold: null,
          click: { action: 'langherdr', terminal: lead.address, tab: run.tab, panel: run.panel },
        });
      }),
    ];
    return { rows, agentOrder: all.map((a) => a.address), stamps, empty, labelInputs: { entries: all, tabCounts } };
  }

  // ---- row builders ----

  /**
   * @param {Wf} w
   * @param {number} indent
   * @param {string | null} text
   * @param {string | null} roleTag
   * @returns {SubRow}
   */
  const subRow = (w, indent, text, roleTag) => ({
    kind: 'sub',
    address: w.address,
    name: w.name,
    detail: w.detail,
    text,
    status: w.status,
    hidden: w.hidden,
    notPlaced: w.notPlaced,
    roleTag,
    indent,
    highlight: (w.entry !== null && w.entry.focused === true) || focusedAgent === w.address,
    click: { action: w.hidden ? 'peek' : 'focusTerminal', terminal: w.address },
  });

  /**
   * Advisors, then workers: a caption and its rows each, in terminals() order.
   * @param {Wf[]} ws
   * @param {number} indent
   * @returns {Row[]}
   */
  const roleRows = (ws, indent) => {
    /** @type {Row[]} */
    const out = [];
    for (const role of ROLES) {
      const g = ws.filter((w) => w.role === role);
      if (g.length === 0) continue;
      out.push({ kind: 'caption', text: `${g.length === 1 ? 'subagent' : 'subagents'} ${DOT} ${role}`, indent });
      for (const w of g) out.push(subRow(w, indent, null, null));
    }
    return out;
  };

  /** @param {Wf} w @returns {string} */
  const priorityText = (w) => tidy(`${w.space !== null ? (tidy(w.space.name) || '?') : 'No space'} ${DOT} ${w.name}`);

  /**
   * Rows for a LangHerdr run: Coordinator caption & row at indent 0, then Buddy/Advisor/Worker
   * buckets indented beneath it. If Coordinator is absent, sub-roles sit at indent 0.
   * @param {LhRun} run
   * @returns {Row[]}
   */
  const lhRunRows = (run) => {
    const coord = run.roles.find((x) => x.role === 'Coordinator') ?? null;
    const subs = run.roles.filter((x) => x.role !== 'Coordinator');
    const isFolded = coord !== null && folded.has(run.foldId);
    /** @type {string | null} */
    let topSub = null;
    for (const s of subs) if (rankOf(s.status) > rankOf(topSub)) topSub = s.status;
    /** @param {LhRole} item @param {number} indent @param {Fold | null} fold @param {string | null} foldId @returns {LhRow} */
    const makeRow = (item, indent, fold, foldId) => ({
      kind: 'lh',
      address: item.address,
      foldId,
      role: item.role,
      name: item.name,
      detail: item.detail,
      status: item.status,
      indent,
      highlight:
        focusedTerminal === item.address ||
        focusedAgent === item.address ||
        (item.entry !== null && item.entry.focused === true),
      fold,
      click: { action: 'langherdr', terminal: item.address, tab: run.tab, panel: run.panel },
    });
    /** @type {Row[]} */
    const out = [];
    if (coord) {
      out.push({ kind: 'caption', text: `LangHerdr ${DOT} coordinator`, indent: 0 });
      out.push(
        makeRow(
          coord,
          0,
          subs.length > 0 ? { count: subs.length, color: topSub, open: !isFolded } : null,
          subs.length > 0 ? run.foldId : null,
        ),
      );
    }
    if (!isFolded) {
      const subIndent = coord ? 1 : 0;
      for (const bucket of LH_SUB_BUCKETS) {
        const items = subs.filter((s) => bucket.match(s.role));
        if (items.length === 0) continue;
        out.push({ kind: 'caption', text: `LangHerdr ${DOT} ${bucket.label}`, indent: subIndent });
        for (const item of items) out.push(makeRow(item, subIndent, null, null));
      }
    }
    return out;
  };

  /**
   * A top-level row for an agents() entry, with everything under it.
   * @param {any} a
   * @param {boolean} showSpacePrefix
   * @returns {Row[]}
   */
  const agentRows = (a, showSpacePrefix) => {
    const w = wfMap.get(a.address);
    const subs = treeOf(a);
    const under = underOf.get(a.address) ?? [];
    const isFolded = folded.has(a.address);
    const count = subs.length + under.length;
    /** @type {string | null} */
    let top = null;
    for (const s of [...subs.map((x) => kidStatus(x.t)), ...under.map((x) => x.status)]) if (rankOf(s) > rankOf(top)) top = s;
    /** @type {Row[]} */
    const out = [];
    if (under.length > 0) out.push({ kind: 'caption', text: `agent ${DOT} coordinator`, indent: 0 });
    out.push({
      kind: 'agent', address: a.address, entry: a, full: showSpacePrefix, roleTag: w ? w.role : null,
      text: w ? priorityText(w) : null,
      fold: count > 0 ? { count, color: top, open: !isFolded } : null,
    });
    if (!isFolded) {
      for (const s of subs) out.push({ kind: 'tree', address: s.t.address, terminal: s.t, lines: s.lines, status: kidStatus(s.t) });
      out.push(...roleRows(under, 1));
    }
    return out;
  };

  // ---- groups ----

  /** @type {Wf[]} */
  const extras = wf.filter((w) => w.place === 'space' || w.place === 'nospace');
  /** @type {(a: any) => AgentMember} */
  const agentMember = (a) => ({
    type: 'agent',
    a,
    status: a.status,
    spaceId: typeof a.space === 'string' ? a.space : null,
    spaceName: typeof a.space_name === 'string' ? a.space_name : (spaceById.get(a.space)?.name ?? null),
    urgency: urgency.get(a.address) || 1,
    since: sinceOf(a.address),
    seq: seqOf(a),
  });
  /** @type {(w: Wf) => ExtraMember} */
  const extraMember = (w) => ({
    type: 'extra',
    w,
    status: w.status,
    spaceId: w.space?.id ?? null,
    spaceName: w.space?.name ?? null,
    urgency: rankOf(w.status) || 1,
    since: sinceOf(w.address),
    seq: seqOf(w.entry),
  });
  /** @type {(run: LhRun) => LhMember} */
  const lhMember = (run) => ({
    type: 'lh',
    run,
    status: run.status,
    spaceId: run.space?.id ?? null,
    spaceName: run.space?.name ?? null,
    urgency: run.urgency,
    since: run.since,
    seq: run.seq,
  });

  /**
   * Builds a space tile from a space ID and fallback display name.
   * @param {string | null} spaceId
   * @param {string | null} fallbackName
   * @returns {{ label: string, tile: Tile | null, active: boolean }}
   */
  const spaceMeta = (spaceId, fallbackName) => {
    if (spaceId === null) return { label: 'No space', tile: null, active: false };
    const sp = spaceById.get(spaceId);
    const label = typeof sp?.name === 'string' ? sp.name : (fallbackName ?? '');
    const tileName = label || '?';
    return {
      label,
      tile: { letter: spaceAvatar(tileName), color: tileColor(inp.spaceColors, sp ? sp.id : spaceId) },
      active: activeSpace !== null && spaceId === activeSpace,
    };
  };

  /** @param {Member} x @param {Member} y */
  const byMemberPriority = (x, y) => y.urgency - x.urgency || y.since - x.since || y.seq - x.seq;

  /** @type {Group[]} */
  const groups = [];
  if (pinnedEntries.length > 0) {
    groups.push({ id: 'pinned', label: 'Pinned', sectionStatus: null, tile: null, isSpace: false, active: false, members: pinnedEntries.map(agentMember) });
  }

  if (byPriority) {
    for (const r of [4, 3, 2, 1]) {
      const members = [
        ...restEntries.filter((a) => (urgency.get(a.address) || 1) === r).map(agentMember),
        ...lhRuns.filter((run) => run.urgency === r).map(lhMember),
        ...extras.filter((w) => (rankOf(w.status) || 1) === r).map(extraMember),
      ].sort(byMemberPriority);
      if (members.length === 0) continue;
      groups.push({
        id: `sec-${r}`,
        label: SECTION[/** @type {4} */ (r)],
        sectionStatus: SECTION_STATUS[/** @type {4} */ (r)] ?? null,
        tile: null,
        isSpace: false,
        active: false,
        members,
      });
    }
  } else {
    // Agents of a space are next to each other in agents(): neighbours make a group.
    for (const a of restEntries) {
      const id = `sp-${a.space}`;
      const last = groups.at(-1);
      if (last?.id === id) {
        last.members.push(agentMember(a));
        continue;
      }
      const meta = spaceMeta(typeof a.space === 'string' ? a.space : null, typeof a.space_name === 'string' ? a.space_name : null);
      groups.push({
        id,
        label: meta.label,
        sectionStatus: null,
        tile: meta.tile,
        isSpace: true,
        active: meta.active,
        members: [agentMember(a)],
      });
    }
    // Spaces that have LangHerdr runs or extra workflow agents attach to their space group (or create one in spaces() order).
    for (const sp of spaceList) {
      const ownLh = lhRuns.filter((run) => run.space !== null && run.space.id === sp.id);
      const ownExtra = extras.filter((w) => w.space !== null && w.space.id === sp.id);
      if (ownLh.length === 0 && ownExtra.length === 0) continue;
      const id = `sp-${sp.id}`;
      const existing = [...groups].reverse().find((g) => g.id === id);
      const added = [...ownLh.map(lhMember), ...ownExtra.map(extraMember)];
      if (existing) existing.members.push(...added);
      else {
        const meta = spaceMeta(sp.id, sp.name);
        groups.push({
          id,
          label: meta.label,
          sectionStatus: null,
          tile: meta.tile,
          isSpace: true,
          active: meta.active,
          members: added,
        });
      }
    }
    const orphanLh = lhRuns.filter((run) => run.space === null);
    const orphans = extras.filter((w) => w.space === null);
    if (orphanLh.length > 0 || orphans.length > 0) {
      groups.push({
        id: 'nospace',
        label: 'No space',
        sectionStatus: null,
        tile: null,
        isSpace: true,
        active: false,
        members: [...orphanLh.map(lhMember), ...orphans.map(extraMember)],
      });
    }
  }

  /** @param {Group} g @returns {HeaderRow} */
  const header = (g) => {
    const open = !folded.has(g.id);
    /** @type {any} */
    let top = null;
    for (const m of g.members) if (rankOf(m.status) > rankOf(top)) top = m.status;
    return {
      kind: 'header',
      id: g.id,
      label: g.label,
      sectionStatus: g.sectionStatus,
      count: !g.isSpace || !open ? g.members.length : null,
      mark: g.isSpace && !open && typeof top === 'string' && top !== 'idle' ? top : null,
      folded: !open,
      tile: g.tile,
      isSpace: g.isSpace,
      active: g.active,
    };
  };

  /** @type {Row[]} */
  const rows = [];
  /** @type {string[]} */
  const agentOrder = [];
  /** @type {any[]} */
  const topEntries = [];

  /**
   * Emits the body rows for a list of members under a space context (or pinned).
   * @param {Member[]} members
   * @param {boolean} showSpacePrefix
   * @returns {Row[]}
   */
  const emitMembers = (members, showSpacePrefix) => {
    /** @type {Wf[]} */
    const grouped = [];
    /** @type {Row[]} */
    const body = [];
    for (const m of members) {
      if (m.type === 'agent') {
        agentOrder.push(m.a.address);
        topEntries.push(m.a);
        body.push(...agentRows(m.a, showSpacePrefix));
      } else if (m.type === 'lh') {
        for (const item of m.run.roles) if (item.entry) agentOrder.push(item.address);
        body.push(...lhRunRows(m.run));
      } else if (showSpacePrefix) {
        if (m.w.entry && !m.w.hidden) agentOrder.push(m.w.address);
        body.push(subRow(m.w, 0, priorityText(m.w), m.w.role));
      } else {
        grouped.push(m.w);
      }
    }
    for (const role of ROLES) for (const w of grouped) if (w.role === role && w.entry && !w.hidden) agentOrder.push(w.address);
    body.push(...roleRows(grouped, 0));
    return body;
  };

  for (const g of groups) {
    rows.push(header(g));
    if (byPriority && g.id !== 'pinned') {
      // Cluster members within each Priority status section under space sub-headers,
      // preserving the priority order in which spaces first appear.
      /** @type {Map<string, Group>} */
      const bySpace = new Map();
      for (const m of g.members) {
        const key = m.spaceId ?? '__nospace__';
        let sg = bySpace.get(key);
        if (!sg) {
          const meta = spaceMeta(m.spaceId, m.spaceName);
          sg = {
            id: `${g.id}-${m.spaceId !== null ? `sp-${m.spaceId}` : 'nospace'}`,
            label: meta.label,
            sectionStatus: null,
            tile: meta.tile,
            isSpace: true,
            active: meta.active,
            members: [],
          };
          bySpace.set(key, sg);
        }
        sg.members.push(m);
      }
      /** @type {Row[]} */
      const sectionBody = [];
      for (const sg of bySpace.values()) {
        sectionBody.push(header(sg));
        const spaceBody = emitMembers(sg.members, false);
        if (!folded.has(sg.id)) sectionBody.push(...spaceBody);
      }
      if (!folded.has(g.id)) rows.push(...sectionBody);
    } else {
      const body = emitMembers(g.members, g.id === 'pinned');
      if (!folded.has(g.id)) rows.push(...body);
    }
  }
  return { rows, agentOrder, stamps, empty, labelInputs: { entries: topEntries, tabCounts } };
}
