import assert from "node:assert/strict";
import test from "node:test";
import { derivedAxis } from "../src/axis.js";
import { protectedBottom, rectangleClearance, suffixReach } from "../src/rectangle-clearance.js";

test("release certifies the native association at fresh and occupied origins", () => {
  const axis = derivedAxis(10.1, 100, "/axis");
  const clips = [{ offset: 7.1, top: 0, height: 3.1, containedInkBottom: undefined }];
  const protectedFresh = protectedBottom(axis.start, 9, clips);
  const plan = rectangleClearance(axis, 9, 10.2, clips, protectedFresh, 0n);
  assert.equal(plan.advance, false);
  assert.ok(10.1 + (7.1 + 3.1) < 10.1 + 7.1 + 3.1);
  assert.equal(10.1 + plan.fresh!, 10.1 + 7.1 + 3.1);
  const occupied = 19.3;
  assert.equal(occupied + plan.at(occupied)!, occupied + 7.1 + 3.1);
});

test("terminal clearance keeps native fit at an occupied origin without weakening the suffix bound", () => {
  const axis = derivedAxis(8, 22.4, "/axis");
  const clips = [{ offset: 0, top: 0, height: 12.4, containedInkBottom: 9 }];
  const terminal = rectangleClearance(axis, 12.4, 12.4, clips, protectedBottom(8, 12.4, clips, true), undefined);
  const suffix = rectangleClearance(axis, 12.4, 12.4, clips, protectedBottom(8, 12.4, clips), 0n);
  assert.equal(terminal.at(10), 12.4);
  assert.equal(terminal.advance, false);
  assert.equal(suffix.at(10), undefined);
});

test("slot lower bounds carry between rows without ruling out a rounded-away slot", () => {
  const axis = derivedAxis(30, 80, "/axis");
  const full = suffixReach(axis, 50, protectedBottom(30, 50, []));
  full.include(1e-300, -19);
  assert.ok(full.reach > 0n);
  const remaining = suffixReach(axis, 24, protectedBottom(30, 24, []));
  remaining.include(12, 0);
  remaining.include(12, 0);
  remaining.include(12, -19);
  assert.equal(remaining.reach, 0n);
});
