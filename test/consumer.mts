import {
  run,
  checkRepositoryContracts,
  type RunOptions,
} from "@clockwork-kitten/conform";
import type { EngineResult } from "@clockwork-kitten/crux/types";

export async function consume(options: RunOptions): Promise<EngineResult[]> {
  checkRepositoryContracts(options);
  const { canon, crucible } = await run(options);
  return [canon, crucible];
}
