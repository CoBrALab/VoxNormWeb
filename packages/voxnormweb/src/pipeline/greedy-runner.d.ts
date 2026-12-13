/** The greedy functions SyN-SDC's greedy backend needs, as @neurodesk/greedy exports them. */
export interface GreedyModule {
  registerMultichannelAffineGreedy?: (options: any) => any;
  registerMultichannelSvfGreedy?: (options: any) => any;
  resliceAffineGreedy?: (options: any) => any;
  resliceChainGreedy?: (options: any) => any;
}

/** runtime.greedy for @neurodesk/sdc's greedy backend, run on an already loaded greedy instance. */
export function createGreedyRunner(greedy: GreedyModule, api: unknown): (method: string, args: Record<string, unknown>, options?: { signal?: AbortSignal }) => Promise<any>;
