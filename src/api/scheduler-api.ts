import type { EditPayload, Schedule, SchedulePayload } from "../core/types";
import type { HassLike } from "./hass";

export type SchedulerEventName =
  | "scheduler_item_created"
  | "scheduler_item_updated"
  | "scheduler_item_removed"
  | "scheduler_timer_updated"
  | "scheduler_timer_finished";

export interface SchedulerEvent {
  event: SchedulerEventName;
  schedule_id: string;
}

/** Everything the card says to the Scheduler component. Reads use the WebSocket, writes use REST. */
export class SchedulerApi {
  constructor(private readonly hass: HassLike) {}

  list(): Promise<Schedule[]> {
    return this.hass.callWS<Schedule[]>({ type: "scheduler" });
  }

  /** Returns null for an unknown or disabled-in-registry schedule. */
  item(id: string): Promise<Schedule | null> {
    return this.hass.callWS<Schedule | null>({ type: "scheduler/item", schedule_id: id });
  }

  async add(payload: SchedulePayload): Promise<void> {
    await this.hass.callApi("POST", "scheduler/add", payload);
  }

  async edit(payload: EditPayload): Promise<void> {
    await this.hass.callApi("POST", "scheduler/edit", payload);
  }

  async remove(id: string): Promise<void> {
    await this.hass.callApi("POST", "scheduler/remove", { schedule_id: id });
  }

  /** One subscription for the page. Returns the function that ends it. */
  subscribe(cb: (e: SchedulerEvent) => void): Promise<() => void> {
    return this.hass.connection.subscribeMessage<SchedulerEvent>(cb, { type: "scheduler_updated" });
  }
}

/** A schedule the backend has not finished setting up has no config keys yet. */
export const isComplete = (s: Schedule | null): s is Schedule =>
  s !== null && Array.isArray(s.timeslots) && Array.isArray(s.weekdays);
