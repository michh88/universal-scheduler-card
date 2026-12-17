import { unsafeCSS } from "lit";
import raw from "./styles.css?inline";

/** Shared styles (see styles.css). Vite minifies the file when it builds the card. */
export const uscStyles = unsafeCSS(raw);
