import type { Page } from "playwright";
import { warn as defaultWarn } from "../logger.js";
import type { ResolvedCategoryDecision } from "./types.js";

interface ApplyCategoryDecisionsOptions {
  page?: Page;
  csrfToken?: string;
  decisions: ResolvedCategoryDecision[];
  /**
   * Deprecated: remote Money Forward write-back (`PUT /cf/update`) is hard-disabled.
   * Any passed updater is intentionally ignored.
   */
  updater?: (...args: unknown[]) => unknown;
  warn?: (...args: unknown[]) => void;
}

export interface ApplyCategoryDecisionsResult {
  appliedCount: number;
  appliedDecisions: ResolvedCategoryDecision[];
  remoteWriteBlocked: true;
}

/**
 * Remote Money Forward category write-back (`PUT /cf/update`) is hard-disabled.
 * Category classification is persisted locally in SQLite rather than mutating MF production.
 */
export async function applyCategoryDecisions(
  options: ApplyCategoryDecisionsOptions,
): Promise<ApplyCategoryDecisionsResult> {
  const warn = options.warn ?? defaultWarn;

  if (options.decisions.length > 0) {
    warn(
      `Blocked remote Money Forward category write-back (/cf/update is disabled; ${options.decisions.length} decision(s) not sent).`,
    );
  }

  return {
    appliedCount: 0,
    appliedDecisions: [],
    remoteWriteBlocked: true,
  };
}
