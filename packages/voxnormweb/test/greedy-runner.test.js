// @neurodesk/sdc's greedy runner (Synb0-DisCo), shared by the browser app and the Node validation tools.
import assert from "node:assert/strict";
import test from "node:test";
import { createGreedyRunner } from "../src/pipeline/greedy-runner.js";

const api = { name: "loaded instance" };
const greedy = {
  registerMultichannelAffineGreedy: ({ api: given, fixed }) => ({ given, fixed }),
  registerMultichannelSvfGreedy: () => {
    throw "Failed to allocate";
  },
  resliceAffineGreedy: async ({ moving }) => moving,
  resliceChainGreedy: () => {
    throw new RangeError("out of bounds");
  },
};

test("each @neurodesk/sdc method runs greedy's function on the loaded instance, with the call's arguments", async () => {
  const run = createGreedyRunner(greedy, api);
  assert.deepEqual(await run("multichannelAffine", { fixed: 1 }), { given: api, fixed: 1 });
  assert.equal(await run("resliceAffine", { moving: 2 }), 2);
});

test("greedy's plain-string throws come back as an Error naming the method; Errors pass through", async () => {
  const run = createGreedyRunner(greedy, api);
  await assert.rejects(run("multichannelSvf", {}), (error) => error instanceof Error && error.message === "greedy multichannelSvf: Failed to allocate");
  await assert.rejects(run("resliceChain", {}), RangeError);
});

test("a method greedy does not provide, or an aborted signal, fails before any call", async () => {
  const run = createGreedyRunner({}, api);
  await assert.rejects(run("multichannelAffine", {}), /asked greedy for multichannelAffine/);
  await assert.rejects(createGreedyRunner(greedy, api)("toString", {}), /asked greedy for toString/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(createGreedyRunner(greedy, api)("resliceAffine", { moving: 1 }, { signal: controller.signal }), { name: "AbortError" });
});
