/** Taro H5 retargets the synthetic click if a popover opens mid-gesture.
 * Wait until release and consume that gesture's click before it reaches React.
 */
export function listenForDateHold(open: (key: string) => void) {
  let press: { id: number; key: string; x: number; y: number; started: number; moved: boolean } | undefined
  let suppressClick = false

  function down(event: PointerEvent) {
    if (!event.isPrimary) return
    suppressClick = false
    press = undefined
    if (event.button !== 0) return
    if ((event.target as Element | null)?.closest?.('.note-popover-layer')) return
    const cell = (event.target as Element | null)?.closest?.('.results-page .date-cell')
    if (!cell?.id.startsWith('date-')) return
    press = { id: event.pointerId, key: cell.id.slice(5), x: event.clientX, y: event.clientY, started: performance.now(), moved: false }
  }

  function move(event: PointerEvent) {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) press.moved = true
  }

  function up(event: PointerEvent) {
    if (press?.id !== event.pointerId) return
    const { key, started, moved } = press
    press = undefined
    const held = performance.now() - started >= 350
    suppressClick = moved || held
    if (held && !moved) open(key)
  }

  function cancel(event: PointerEvent) {
    if (press?.id === event.pointerId) press = undefined
  }

  function preventGhostFocus(event: MouseEvent | TouchEvent) {
    if (suppressClick) event.preventDefault()
  }

  function click(event: MouseEvent) {
    if (!suppressClick || event.detail === 0) return
    suppressClick = false
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  function contextMenu(event: MouseEvent) {
    if (press || suppressClick) event.preventDefault()
  }

  document.addEventListener('pointerdown', down, true)
  document.addEventListener('pointermove', move, true)
  document.addEventListener('pointerup', up, true)
  document.addEventListener('pointercancel', cancel, true)
  document.addEventListener('mousedown', preventGhostFocus, true)
  document.addEventListener('touchend', preventGhostFocus, { capture: true, passive: false })
  document.addEventListener('click', click, true)
  document.addEventListener('contextmenu', contextMenu, true)
  return () => {
    document.removeEventListener('pointerdown', down, true)
    document.removeEventListener('pointermove', move, true)
    document.removeEventListener('pointerup', up, true)
    document.removeEventListener('pointercancel', cancel, true)
    document.removeEventListener('mousedown', preventGhostFocus, true)
    document.removeEventListener('touchend', preventGhostFocus, true)
    document.removeEventListener('click', click, true)
    document.removeEventListener('contextmenu', contextMenu, true)
  }
}
