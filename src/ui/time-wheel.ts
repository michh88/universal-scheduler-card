import { html, LitElement, nothing } from "lit";
import { uscStyles } from "./styles";

const ROW = 40;
const idxOf = (col: HTMLElement) => Math.max(0, Math.round(col.scrollTop / ROW));

/** Scrollable hour / minute / am-pm wheel. Fires `change` with the new minutes after midnight. */
export class UscTimeWheel extends LitElement {
  static override properties = {
    minutes: { type: Number },
    use24h: { type: Boolean },
  };
  declare minutes: number;
  declare use24h: boolean;
  static override styles = uscStyles;
  private lock = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    super();
    this.minutes = 0;
    this.use24h = false;
  }

  private values(): [number, number, number] {
    const h = Math.floor(this.minutes / 60);
    const m = this.minutes % 60;
    return this.use24h ? [h, m, 0] : [(h + 11) % 12, m, h >= 12 ? 1 : 0];
  }

  override updated(): void {
    const [a, b, c] = this.values();
    this.setCol("h", a);
    this.setCol("m", b);
    if (!this.use24h) this.setCol("p", c);
  }

  private setCol(id: string, index: number): void {
    const col = this.renderRoot.querySelector<HTMLElement>(`.col[data-c="${id}"]`);
    if (!col || idxOf(col) === index) return;
    this.lock = true;
    col.scrollTop = index * ROW;
    setTimeout(() => {
      this.lock = false;
    }, 150);
  }

  private onScroll = (): void => {
    if (this.lock) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const get = (id: string) =>
        this.renderRoot.querySelector<HTMLElement>(`.col[data-c="${id}"]`);
      const h = get("h");
      const m = get("m");
      if (!h || !m) return;
      const hi = idxOf(h);
      const mi = idxOf(m);
      let hour: number;
      if (this.use24h) hour = Math.min(23, hi);
      else {
        const p = get("p");
        hour = ((Math.min(11, hi) + 1) % 12) + (p && idxOf(p) >= 1 ? 12 : 0);
      }
      const next = hour * 60 + Math.min(59, mi);
      if (next !== this.minutes) this.dispatchEvent(new CustomEvent("change", { detail: next }));
    }, 90);
  };

  private pick(id: string, i: number) {
    return () => {
      const col = this.renderRoot.querySelector<HTMLElement>(`.col[data-c="${id}"]`);
      col?.scrollTo({ top: i * ROW, behavior: "smooth" });
    };
  }

  private col(id: string, label: string, items: string[]) {
    return html`<div class="col" data-c=${id} aria-label=${label} @scroll=${this.onScroll}>
      ${items.map((t, i) => html`<div class="it" @click=${this.pick(id, i)}>${t}</div>`)}
    </div>`;
  }

  override render() {
    const pad = (n: number) => String(n).padStart(2, "0");
    const hours = this.use24h
      ? Array.from({ length: 24 }, (_, i) => pad(i))
      : Array.from({ length: 12 }, (_, i) => String(i + 1));
    const mins = Array.from({ length: 60 }, (_, i) => pad(i));
    return html`<div class="usc-wheel" role="group" aria-label="Scroll to pick a time">
      <div class="band"></div>
      ${this.col("h", "Hour", hours)} ${this.col("m", "Minute", mins)}
      ${this.use24h ? nothing : this.col("p", "am or pm", ["am", "pm"])}
    </div>`;
  }
}
customElements.define("usc-time-wheel", UscTimeWheel);
