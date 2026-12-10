import { DEFAULT_RENDERER_DEFINITIONS } from '@file-viewer/core';
import standard from '@file-viewer/preset-standard';

export function richAssetsProfile(value = process.env.MAILUO_RICH_ASSETS) {
  if (value === undefined || value === 'standard') return 'standard';
  if (value === 'full') return 'full';
  throw new Error('MAILUO_RICH_ASSETS must be standard or full');
}

// Only extension names enter the workbench bundle, not the viewer or its workers.
export function omittedExtensions(profile: 'standard' | 'full') {
  if (profile === 'full') return [];
  const included = new Set(
    standard.renderers.flatMap((r) => r.definitions?.flatMap((d) => d.extensions) ?? []),
  );
  return [
    ...new Set(
      DEFAULT_RENDERER_DEFINITIONS.flatMap((d) => d.extensions).filter((ext) => !included.has(ext)),
    ),
  ];
}
