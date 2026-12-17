import { html, LitElement } from "lit";
import { CARD_TYPE, type CardConfig, normalizeConfig } from "./config";
import { type FormData, fromFormData, HELPERS, LABELS, schema, toFormData } from "./editor-form";

const sig = (c: CardConfig): string => JSON.stringify({ ...c, type: "" });

/** The settings shown when the card is edited on a dashboard. Uses Home Assistant's own form, so it looks like every other card's. */
export class UscCardEditor extends LitElement {
  static override properties = {
    hass: { attribute: false },
    _config: { state: true },
    _error: { state: true },
    _form: { state: true },
  };
  declare hass: unknown;
  declare _config: CardConfig | undefined;
  declare _error: string;
  /** The form as the person left it. Kept here because a half-finished choice (a scope with no device yet, a skip rule with no entity yet) is not in the saved config. */
  declare _form: FormData | undefined;
  private _emitted = "";

  constructor() {
    super();
    this._error = "";
  }

  setConfig(raw: unknown): void {
    try {
      const cfg = normalizeConfig(raw);
      this._config = cfg;
      // Keep the choice just made unless the config was changed from somewhere else (for example the YAML editor).
      if (sig(cfg) !== this._emitted) this._form = undefined;
      this._error = "";
    } catch (e) {
      this._error = e instanceof Error ? e.message : "The configuration is not valid.";
    }
  }

  override connectedCallback(): void {
    super.connectedCallback();
    // The entity picker is loaded lazily by Home Assistant; asking for another card's editor makes sure it is there.
    void (async () => {
      try {
        const helpers = await (
          window as unknown as { loadCardHelpers?: () => Promise<unknown> }
        ).loadCardHelpers?.();
        void helpers;
        await customElements.whenDefined("hui-entities-card");
        await (
          customElements.get("hui-entities-card") as unknown as {
            getConfigElement?: () => Promise<unknown>;
          }
        )?.getConfigElement?.();
      } catch {
        // the form still works for text and select fields
      }
    })();
  }

  private changed = (e: CustomEvent<{ value: FormData }>): void => {
    if (!this._config) return;
    try {
      this._form = e.detail.value;
      const next = fromFormData(e.detail.value, this._config);
      this._emitted = sig(next);
      this._config = next;
      this._error = "";
      this.dispatchEvent(
        new CustomEvent("config-changed", {
          detail: { config: { ...next, type: `custom:${CARD_TYPE}` } },
          bubbles: true,
          composed: true,
        }),
      );
    } catch (err) {
      this._error = err instanceof Error ? err.message : "That combination is not valid.";
    }
  };

  override render() {
    if (!this._config) return html`<p>${this._error || "Loading…"}</p>`;
    const data = this._form ?? toFormData(this._config);
    return html`<ha-form
        .hass=${this.hass}
        .data=${data}
        .schema=${schema(data)}
        .computeLabel=${(s: { name: string }) => LABELS[s.name] ?? s.name}
        .computeHelper=${(s: { name: string }) => HELPERS[s.name] ?? ""}
        @value-changed=${this.changed}
      ></ha-form>
      ${this._error ? html`<p style="color: var(--error-color)">${this._error}</p>` : ""}`;
  }
}
customElements.define(`${CARD_TYPE}-editor`, UscCardEditor);
