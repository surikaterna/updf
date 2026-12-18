import { DocumentError } from "@updf/core";

/** Structural AbortSignal contract; declarations require no DOM or Node ambient types. */
export interface PngSignal {
  readonly aborted: boolean;
  addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}
export interface PreparePngOptions {
  readonly signal?: PngSignal;
}

export function captureOptions(options: PreparePngOptions, extra?: string) {
  if (!options || typeof options !== "object" || ![null, Object.prototype].includes(Object.getPrototypeOf(options)))
    throw new DocumentError("TYPE", "/options", "Expected ordinary PNG preparation options");
  let signal: PngSignal | undefined;
  let value: unknown;
  for (const key of Reflect.ownKeys(options)) {
    const field = Object.getOwnPropertyDescriptor(options, key);
    if (
      (key !== "signal" && key !== extra) ||
      !field?.enumerable ||
      !Object.hasOwn(field, "value") ||
      field.value === undefined
    )
      throw new DocumentError("TYPE", "/options", "Expected own PNG data options; omit undefined");
    if (key === "signal") signal = field.value;
    else value = field.value;
  }
  if (
    signal !== undefined &&
    (!signal ||
      typeof signal.aborted !== "boolean" ||
      typeof signal.addEventListener !== "function" ||
      typeof signal.removeEventListener !== "function")
  )
    throw new DocumentError("TYPE", "/options/signal", "Expected abort signal");
  checkAbort(signal);
  return { signal, value };
}

export function checkAbort(signal?: PngSignal): void {
  if (signal?.aborted) throw new DocumentError("PNG_ABORT", "/source", "PNG preparation was aborted");
}
