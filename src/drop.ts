import type { DropPayload } from './types.ts';

/** Everything useful a drag carries besides its files. */
export const readDrag = (data: DataTransfer): Omit<DropPayload, 'paths' | 'blobs' | 'at'> => ({
  url:
    data
      .getData('text/uri-list')
      .split(/\r?\n/)
      .find((line) => line && !line.startsWith('#')) ?? '',
  html: data.getData('text/html'),
  text: data.getData('text/plain'),
});
