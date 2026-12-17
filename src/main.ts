import "./cards/scheduler-card";
import { CARD_TYPE } from "./cards/config";

export const VERSION = "0.1.8";

declare global {
  interface Window {
    customCards?: {
      type: string;
      name: string;
      description: string;
      preview?: boolean;
      documentationURL?: string;
    }[];
  }
}

window.customCards = window.customCards ?? [];
window.customCards.push({
  type: CARD_TYPE,
  name: "Universal Scheduler Card",
  description: "Create and manage schedules for any device, on top of the Scheduler component.",
  preview: false,
});
