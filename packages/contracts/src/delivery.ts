export const deliverySections = [
  'case',
  'evidence',
  'physicalHashes',
  'logicalHashes',
  'fileOperations',
  'batches',
  'directoryExports',
  'searches',
  'reports',
  'collections',
  'bundles',
  'attachments',
  'gaps',
] as const;
export type DeliverySection = (typeof deliverySections)[number];
export type DeliveryReference = {
  table: string;
  id: string;
  recordSha256: string;
  encoding: 'stored-utf8' | 'sql-row-json-v1' | 'sql-row-json-v2';
  rawSha256?: string;
};
export type DeliveryEntry = {
  reference: DeliveryReference;
  state: string;
  data: Record<string, unknown>;
};
export type DeliveryInfo = {
  snapshotId: string;
  caseId: string;
  generatedAt: string;
  counts: Record<DeliverySection, number>;
  states: Record<string, number>;
  capabilityGaps: string[];
  notes: string[];
};
export type DeliverySnapshot = DeliveryInfo & {
  formatVersion: '1.0.0' | '1.1.0';
  tool: Record<string, unknown>;
  sections: Record<DeliverySection, DeliveryEntry[]>;
};
export type DeliveryPage = {
  snapshotId: string;
  section: DeliverySection;
  items: DeliveryEntry[];
  total: number;
  page: number;
  pageSize: number;
};
/** Repository-only data; report bodies never cross IPC or enter output. */
export type DeliveryRows = {
  schemaVersion: number;
  records: {
    table: string;
    id: string;
    text: string;
    encoding: DeliveryReference['encoding'];
    raw?: string;
  }[];
};
