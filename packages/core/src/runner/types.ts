import type { ReviewResult } from "../types.js";

/** Pluggable review model backend (Pi CLI locally, HTTP chat on Cloudflare). */
export interface ReviewRunner {
  readonly name: string;
  review(message: string): Promise<ReviewResult>;
}
