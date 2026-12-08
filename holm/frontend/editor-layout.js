function orderTools (toolbar, ids) {
  for (const id of ids) {
    const tool = document.getElementById(id)
    if (tool?.parentElement === toolbar) toolbar.append(tool)
  }
}

export function alignWithStockEditor (menu, avatar) {
  // Upstream loads extensions in parallel. Their callbacks insert or append buttons
  // as they finish, so network timing can swap tools even on the stock page.
  // Keep the stock controls and pin their intended order after those callbacks run.
  orderTools(document.getElementById('tools_left'), [
    'tool_shapelib', 'tool_image', 'tools_polygon', 'tool_eyedropper', 'tool_connect'
  ])
  orderTools(document.getElementById('editor_panel'), ['view_grid', 'tool_layerView'])

  const toolbar = document.getElementById('tools_top')
  const panels = [document.getElementById('main_button'), ...toolbar.children]
  const workarea = document.getElementById('workarea')
  const gap = 6
  // Use free space at the right edge, without adding padding or reflowing the toolbar.
  function placeAvatar () {
    const { left, right, height } = avatar.getBoundingClientRect()
    const occupied = panels.map(panel => panel.getBoundingClientRect())
      .filter(rect => rect.width && rect.height && rect.left < right + gap && rect.right > left - gap)
      .sort((a, b) => a.top - b.top)
    let top = toolbar.getBoundingClientRect().top + gap
    for (const rect of occupied) {
      if (rect.top >= top + height + gap) break
      top = Math.max(top, rect.bottom + gap)
    }
    if (top + height > toolbar.getBoundingClientRect().bottom) {
      top = workarea.getBoundingClientRect().top + gap
    }
    menu.style.setProperty('--holm-avatar-top', `${top + window.scrollY}px`)
  }
  const observer = new ResizeObserver(placeAvatar)
  for (const panel of [toolbar, ...panels]) observer.observe(panel)
  placeAvatar()
}
