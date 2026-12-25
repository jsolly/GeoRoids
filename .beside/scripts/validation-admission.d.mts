export function runAdmitted(
  kind: 'runner' | 'frame',
  command: readonly string[],
  options?: { root?: string; environment?: NodeJS.ProcessEnv }
): Promise<number>;
export function verifyChild(root: string, kind: 'runner' | 'frame', pid?: number): void;
