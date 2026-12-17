import type { Strategy } from "./flow-compiler.js";

declare const props: unique symbol;
export interface Visual<P extends object> {
  readonly [props]: P;
}

// Only the private leaf factory can mint a token. No prototype exposes the
// constructor, and neither a copy nor a proxy carries the private slot.
class Token<P extends object> implements Visual<P> {
  declare readonly [props]: P;
  readonly #strategy: Strategy;
  constructor(strategy: Strategy) {
    this.#strategy = strategy;
    Object.setPrototypeOf(this, null);
    Object.freeze(this);
  }
  static read(value: unknown): Strategy | undefined {
    if (value && typeof value === "object" && #strategy in value) return value.#strategy;
    return undefined;
  }
}

export function visual<P extends object>(strategy: Strategy): Visual<P> {
  return new Token<P>(strategy);
}
export const strategyOf = Token.read;
