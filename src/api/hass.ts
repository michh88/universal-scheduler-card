import type { HassState } from "../core/caps";

/** The small part of Home Assistant's `hass` object that this card uses. */
export interface HassLike {
  states: Record<string, HassState>;
  user?: { is_admin?: boolean };
  callApi<T>(method: "GET" | "POST" | "DELETE", path: string, params?: unknown): Promise<T>;
  callWS<T>(msg: { type: string; [key: string]: unknown }): Promise<T>;
  connection: {
    subscribeMessage<T>(
      callback: (message: T) => void,
      subscribeMessage: { type: string; [key: string]: unknown },
    ): Promise<() => void>;
    addEventListener?(event: "ready" | "disconnected", cb: () => void): void;
    removeEventListener?(event: "ready" | "disconnected", cb: () => void): void;
  };
}
