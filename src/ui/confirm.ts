import { html, LitElement } from "lit";
import { mountOnTop } from "./layer";
import { uscStyles } from "./styles";

export interface ConfirmOptions {
  title: string;
  text: string;
  confirm: string;
  danger?: boolean;
}

class UscConfirm extends LitElement {
  static override properties = { opts: { attribute: false } };
  declare opts: ConfirmOptions;
  static override styles = uscStyles;
  private done = (_: boolean) => {};
  setDone(fn: (v: boolean) => void) {
    this.done = fn;
  }
  override connectedCallback(): void {
    super.connectedCallback();
    document.addEventListener("keydown", this.onKey, true);
  }
  override disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener("keydown", this.onKey, true);
  }
  private onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      this.done(false);
    }
  };
  override render() {
    return html`<div class="usc-scrim confirm usc-confirm" @click=${(e: Event) => e.target === e.currentTarget && this.done(false)}>
      <div class="usc-dialog" role="alertdialog" aria-modal="true" aria-label=${this.opts.title}>
        <h3>${this.opts.title}</h3><p>${this.opts.text}</p>
        <div class="btns"><button class="usc-btn ghost" @click=${() => this.done(false)}>Cancel</button>
        <button class="usc-btn ${this.opts.danger ? "danger" : ""}" @click=${() => this.done(true)}>${this.opts.confirm}</button></div>
      </div></div>`;
  }
}
customElements.define("usc-confirm", UscConfirm);

/** A small "are you sure?" dialog. Resolves true when confirmed. */
export function openConfirm(opts: ConfirmOptions, host: Node = document.body): Promise<boolean> {
  return new Promise((resolve) => {
    const el = document.createElement("usc-confirm") as UscConfirm;
    el.opts = opts;
    el.setDone((v) => {
      el.remove();
      resolve(v);
    });
    mountOnTop(el, host);
  });
}
