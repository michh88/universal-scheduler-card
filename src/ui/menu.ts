import { html, LitElement, type TemplateResult } from "lit";
import { mountOnTop } from "./layer";
import { uscStyles } from "./styles";

export interface MenuItem {
  label: string;
  icon: TemplateResult;
  danger?: boolean;
  /** A rule above this item. */
  divider?: boolean;
  run: () => void;
}

/**
 * A small menu that lives in <body>, positioned from the button's rectangle.
 * Inside a card the menu would be cut off by the card's edge (a one-row card is shorter than its menu).
 */
class UscPopMenu extends LitElement {
  static override properties = { items: { attribute: false }, pos: { attribute: false } };
  declare items: MenuItem[];
  declare pos: { top: number; left: number };
  static override styles = uscStyles;
  private onClose: () => void = () => {};
  setOnClose(fn: () => void) {
    this.onClose = fn;
  }
  override connectedCallback(): void {
    super.connectedCallback();
    document.addEventListener("keydown", this.onKey, true);
    window.addEventListener("resize", this.close);
    window.addEventListener("scroll", this.close, true);
  }
  override disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener("keydown", this.onKey, true);
    window.removeEventListener("resize", this.close);
    window.removeEventListener("scroll", this.close, true);
  }
  private onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      this.close();
    }
  };
  private close = () => this.onClose();
  override render() {
    return html`<div class="usc-popscrim" @click=${this.close} @contextmenu=${(e: Event) => {
      e.preventDefault();
      this.close();
    }}>
      <div class="usc-menu fixed" role="menu" style="top:${this.pos.top}px;left:${this.pos.left}px" @click=${(e: Event) => e.stopPropagation()}>
        ${this.items.map(
          (it) =>
            html`${it.divider ? html`<hr />` : ""}<button role="menuitem" class=${it.danger ? "danger" : ""} @click=${() => {
              this.close();
              it.run();
            }}>${it.icon}${it.label}</button>`,
        )}
      </div></div>`;
  }
}
customElements.define("usc-pop-menu", UscPopMenu);

const MENU_W = 200;
const ITEM_H = 48;

/** Open a menu next to `anchor`. Returns a function that closes it. */
export function openMenu(
  anchor: HTMLElement,
  items: MenuItem[],
  host: Node = document.body,
): () => void {
  const r = anchor.getBoundingClientRect();
  const h = items.length * ITEM_H + 12 + items.filter((i) => i.divider).length * 13;
  const below = r.bottom + 4 + h <= window.innerHeight - 8;
  const top = Math.max(8, below ? r.bottom + 4 : r.top - 4 - h);
  const left = Math.max(8, Math.min(window.innerWidth - MENU_W - 8, r.right - MENU_W));
  const el = document.createElement("usc-pop-menu") as UscPopMenu;
  el.items = items;
  el.pos = { top, left };
  const close = () => el.remove();
  el.setOnClose(close);
  mountOnTop(el, host);
  return close;
}
