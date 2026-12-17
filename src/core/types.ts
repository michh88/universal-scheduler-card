/** Data shapes of the Scheduler component (nielsfaber, 3.3.x). See docs/research/01-backend-contract.md. */

export type WeekdayToken =
  "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun" | "workday" | "weekend" | "daily";

export type RepeatType = "repeat" | "single" | "pause";
export type MatchType = "is" | "not" | "below" | "above";

export interface Condition {
  entity_id: string;
  value: string | number;
  match_type: MatchType;
  /** Stored by the backend but never evaluated. */
  attribute?: string | null;
}

export interface Action {
  /** "domain.service" */
  service: string;
  entity_id?: string;
  service_data?: Record<string, unknown>;
}

export interface Timeslot {
  /** "HH:MM:SS" or "sunrise|sunset" followed by "+|-" and "HH:MM:SS". */
  start: string;
  stop?: string | null;
  conditions?: Condition[];
  condition_type?: "and" | "or" | null;
  track_conditions?: boolean;
  actions: Action[];
}

/** One schedule as the backend returns it (WebSocket `scheduler/item`, REST list). */
export interface Schedule {
  schedule_id: string;
  weekdays: WeekdayToken[];
  start_date: string | null;
  end_date: string | null;
  timeslots: Timeslot[];
  repeat_type: RepeatType;
  name: string | null;
  enabled: boolean;
  next_entries: number[];
  timestamps: string[];
  entity_id: string;
  tags: string[];
}

/** Body of `POST /api/scheduler/add` (and `edit`, with schedule_id). */
export interface SchedulePayload {
  weekdays: WeekdayToken[];
  start_date: string | null;
  end_date: string | null;
  timeslots: Timeslot[];
  repeat_type: RepeatType;
  name?: string;
  tags?: string[];
}

export interface EditPayload extends SchedulePayload {
  schedule_id: string;
}

/** Monday = 0 ... Sunday = 6. */
export type DayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;
