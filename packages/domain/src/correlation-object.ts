import type { SynthesisLink } from '@contracts';

export type CorrelationObject = SynthesisLink & {
  path?: string;
  name?: string;
  hashes?: { sha256?: string; md5?: string };
  /** Algorithm-prefixed strings observed in content, never computed file digests. */
  hashMentions?: string[];
  accounts?: string[];
  sids?: string[];
  network?: string[];
  pid?: string;
  commandLine?: string;
};
