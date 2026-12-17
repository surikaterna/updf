import type { InlineCursorOwner } from "@updf/core/internal";
import { claimInlineGrant } from "@updf/core/internal-drawing";
import { inlineContinuation } from "./inline-continuation.js";
import { stockServiceFonts } from "./service.js";

/** Open a continuation with the operation's own bindings and the exact installed stock service. */
export function withInlineContinuation<T>(
  grant: Parameters<typeof claimInlineGrant>[0],
  maxWork: number,
  path: string,
  use: (owner: InlineCursorOwner) => T,
): T {
  const { identity, bindings, budget, check } = claimInlineGrant(grant, path);
  const fonts = stockServiceFonts(identity, path)({ bindings, budget });
  const owner = inlineContinuation(fonts, budget, maxWork, path, check);
  try {
    return use(owner);
  } finally {
    owner.close();
  }
}
