/**
 * Show an element above everything on the page, including Home Assistant's own dialogs.
 *
 * Home Assistant's dialogs live in the browser's "top layer", and nothing outside it can be drawn over
 * them, whatever its z-index. The Popover API puts an element in the top layer too, and the element
 * that is shown last is on top. The element is also added to `host` (the card's own shadow root) rather
 * than <body>: a modal dialog makes everything outside itself unclickable, but the card is inside it.
 */
export function mountOnTop(el: HTMLElement, host: Node): void {
  el.setAttribute("popover", "manual");
  host.appendChild(el);
  try {
    (el as HTMLElement & { showPopover?: () => void }).showPopover?.();
  } catch {
    // Older browsers: the element is simply shown in the page, as before.
  }
}
