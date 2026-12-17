import { checkLimit, fail, finite, isVNode, pointer } from "@updf/core/internal";
import { isOwnedResource } from "@updf/core/resources";
import { inputNode, ledger, type WorkLedger } from "./ledger.js";

type Charge = (amount: number) => void;

/** Capture private continuation data before calling the ordinary validators or fonts. */
export function captureInlineData<T>(input: T, budget: WorkLedger, path: string, charge: Charge): T {
  const source = ledger(budget.policy);
  const active = new Set<object>();
  const tasks: (() => void)[] = [];
  const capture = (value: unknown, at: string, depth: number, assign: (item: unknown) => void): void => {
    if (value === null || typeof value !== "object") {
      assign(primitive(value, at, charge));
      return;
    }
    if (active.has(value)) fail("TYPE", at, "Cyclic measurement data");
    checkLimit(depth, source.policy.depth, at, "Measurement source depth");
    inputNode(source, value, at);
    const shape = captureShape(value, source, at, charge);
    active.add(value);
    tasks.push(() => {
      active.delete(value);
      assign(Object.freeze(shape.copy));
    });
    for (let i = shape.keys.length - 1; i >= 0; i--) {
      const key = shape.keys[i]!;
      tasks.push(() => {
        if (shape.length !== undefined && key === "length") return;
        const childPath = childAt(at, key, charge);
        const child = captureField(value, key, shape.length, childPath);
        capture(child, childPath, depth + 1, (item) => {
          Object.defineProperty(shape.copy, key, { value: item, enumerable: true });
        });
      });
    }
  };
  let owned: unknown;
  charge(1);
  capture(input, path, 0, (item) => {
    owned = item;
  });
  while (tasks.length) tasks.pop()?.();
  return owned as T;
}

function primitive(value: unknown, path: string, charge: Charge): unknown {
  if (typeof value === "number") return finite(value, path);
  if (typeof value === "string") {
    charge(value.length);
    return value;
  }
  if (value == null || typeof value === "boolean") return value;
  fail("TYPE", path, "Executable values are not data");
}

function childAt(path: string, key: string | symbol, charge: Charge): string {
  const length = typeof key === "string" ? key.length : (key.description?.length ?? 0) + 8;
  charge(path.length + 1 + 2 * length);
  return `${path}/${pointer(key)}`;
}

interface Shape {
  readonly keys: readonly (string | symbol)[];
  readonly copy: object;
  readonly length: number | undefined;
}
function captureShape(value: object, source: WorkLedger, path: string, charge: Charge): Shape {
  if (isVNode(value) || isOwnedResource(value)) fail("TYPE", path, "Expected ordinary measurement data");
  const proto: unknown = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    if (proto !== Array.prototype) fail("TYPE", path, "Expected an ordinary array");
    const size = Object.getOwnPropertyDescriptor(value, "length");
    const length: unknown = size && Object.hasOwn(size, "value") ? size.value : undefined;
    if (typeof length !== "number" || !Number.isInteger(length) || length < 0 || length > 0xffff_ffff)
      fail("TYPE", path, "Expected ordinary array length");
    charge(checkLimit(length, source.policy.nodes, path, "Measurement source nodes"));
    const keys = Reflect.ownKeys(value);
    if (keys.length !== length + 1) fail("TYPE", path, "Expected a dense data array");
    return { keys, copy: [], length };
  }
  if (proto !== Object.prototype && proto !== null) fail("TYPE", path, "Class instances are not data props");
  // Records have no length metadata; discovery is unavoidable, but the same list drives copying.
  const keys = Reflect.ownKeys(value);
  charge(keys.length);
  // Missing fields must stay absent through validation, quota accounting and atom creation.
  return { keys, copy: Object.create(null), length: undefined };
}

function captureField(value: object, key: string | symbol, length: number | undefined, path: string): unknown {
  if (typeof key !== "string") fail("TYPE", path, "Expected enumerable own data fields");
  if (length !== undefined && !arrayIndex(key, length)) fail("TYPE", path, "Expected a dense data array");
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable)
    fail("TYPE", path, "Expected enumerable own data fields");
  return descriptor.value;
}

function arrayIndex(key: string, length: number): boolean {
  if (key.length > 10) return false;
  const index = Number(key);
  return Number.isInteger(index) && index >= 0 && index < length && String(index) === key;
}
