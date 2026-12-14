type Block = {
  id: string
  type?: string
  size?: { px: number }
  children?: Block[]
  content?: { mod?: string; props?: Record<string, unknown>; tab?: string; pane?: { header?: Block } }
}

function find(root: Block, id: string): Block | undefined {
  if (root.id === id) return root
  for (const child of root.children ?? []) {
    const match = find(child, id)
    if (match) return match
  }
}

// A stock Herdr layout may use sheet-tabs and have no work-body. Supply the
// whole composition on first install. Upgrade the previous copy in place.
export function prepareLayout(
  template: Block,
  existing: Block | undefined,
  installed: (name: string) => boolean,
) {
  const tree = structuredClone(existing ?? template)
  const side = find(tree, 'sidebar-lists')
  const body = find(tree, 'work-body')
  const agents = side && find(side, 'agents')
  if (
    !side?.children ||
    !body?.children ||
    !agents?.content ||
    !['subagent-workflow', 'agents', 'langherdr-sidebar'].includes(agents.content.mod ?? '') ||
    find(tree, 'tabs')?.content?.mod !== 'langherdr-tabs' ||
    find(body, 'main')?.content?.tab !== 'active'
  ) {
    throw Error('Unrecognized langherdr layout. Save it under a different name before installing.')
  }
  agents.content.mod = 'langherdr-sidebar'
  side.children = side.children.filter((n) => n.id !== 'lh-roster')
  if (!find(body, 'sg-area')) {
    const index = body.children.findIndex((n) => n.id === 'main' || n.id === 'lh-desk')
    if (index < 0) throw Error('Missing workflow pane in langherdr layout')
    body.children.splice(index + 1, 0, structuredClone(find(template, 'sg-area')!))
  }

  const sidebar = find(tree, 'sidebar')
  if (sidebar?.children) {
    if (!installed('claude-usage')) {
      sidebar.children = sidebar.children.filter(
        (n) => n.id !== 'claude-usage-strip' || n.content?.mod !== 'claude-usage',
      )
    } else if (!existing) {
      sidebar.children.splice(
        sidebar.children.findIndex((n) => n.id === 'sidebar-footer'),
        0,
        {
          id: 'claude-usage-strip',
          type: 'block',
          size: { px: 176 },
          content: { mod: 'claude-usage', props: { view: 'strip' } },
        },
      )
    }
    const footer = find(sidebar, 'sidebar-footer')
    if (footer?.content?.mod === 'my-workspace-chrome' && !installed('my-workspace-chrome'))
      footer.content.mod = 'workspace-chrome'
  }
  function validate(node: Block) {
    const mod = node.content?.mod
    if (mod && !['langherdr-tabs', 'langherdr-sidebar', 'langherdr-agents'].includes(mod) && !installed(mod))
      throw Error('Missing Herdr mod ' + mod + '. Start Herdr once before installing.')
    if (node.content?.pane?.header) validate(node.content.pane.header)
    node.children?.forEach(validate)
  }
  validate(tree)
  return tree
}
