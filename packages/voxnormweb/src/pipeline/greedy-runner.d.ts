/** The greedy functions @neurodesk/sdc's runtime.greedy may call, as @neurodesk/greedy exports them. */
export interface GreedyModule {
  registerMultichannelAffineGreedy?: (options: any) => any;
  registerMultichannelSvfGreedy?: (options: any) => any;
  resliceAffineGreedy?: (options: any) => any;
  resliceChainGreedy?: (options: any) => any;
}

/** runtime.greedy for @neurodesk/sdc (Synb0-DisCo), run on an already loaded greedy instance. */
export function createGreedyRunner(greedy: GreedyModule, api: unknown): (method: string, args: Record<string, unknown>, options?: { signal?: AbortSignal }) => Promise<any>;
