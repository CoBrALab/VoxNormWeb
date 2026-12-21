// runtime.greedy for @neurodesk/sdc (Synb0-DisCo's registrations), on a greedy instance already loaded:
// the browser app's (threaded or single-threaded) and the Node validation tools' alike.

/** The methods @neurodesk/sdc's runtime.greedy contract names, and @neurodesk/greedy's function for each. */
const METHODS = {
  multichannelAffine: "registerMultichannelAffineGreedy",
  multichannelSvf: "registerMultichannelSvfGreedy",
  resliceAffine: "resliceAffineGreedy",
  resliceChain: "resliceChainGreedy",
};

/**
 * @param greedy the @neurodesk/greedy module (its register… and reslice… functions)
 * @param api the loaded greedy WebAssembly instance those functions run on
 * @returns runtime.greedy: (method, args, { signal }) => the method's result. The calls run in the
 *   caller's thread, one at a time; the signal is checked before each. Greedy's WebAssembly throws
 *   plain strings, which come back as an Error naming the method.
 */
export function createGreedyRunner(greedy, api) {
  return async (method, args, { signal } = {}) => {
    signal?.throwIfAborted();
    const run = Object.hasOwn(METHODS, method) ? greedy[METHODS[method]] : undefined;
    if (typeof run !== "function") throw new Error(`@neurodesk/sdc asked greedy for ${method}, which this greedy package does not provide.`);
    try {
      return await run({ api, ...args });
    } catch (error) {
      throw error instanceof Error ? error : new Error(`greedy ${method}: ${error}`);
    }
  };
}
