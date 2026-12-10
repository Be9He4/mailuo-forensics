import { expect, it } from 'vitest';
import { omittedExtensions, richAssetsProfile } from '../scripts/rich-assets-profile';
it('uses the installed SDK format definitions for both build profiles', () => {
  const omitted = omittedExtensions('standard');
  for (const ext of [
    'pdf',
    'docx',
    'doc',
    'pptx',
    'xlsx',
    'csv',
    'jpg',
    'mp3',
    'mp4',
    'zip',
    'txt',
    'ts',
    'rtf',
  ])
    expect(omitted).not.toContain(ext);
  for (const ext of ['ppt', 'dwg', 'drawio', 'typ', 'glb', 'geojson', 'psd'])
    expect(omitted).toContain(ext);
  expect(omittedExtensions('full')).toEqual([]);
  expect(() => richAssetsProfile('ful')).toThrow();
});
