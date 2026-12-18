import { getFileIcon, type FileIconCategory, type FileIconDescriptor } from "./icons";

const common = `viewBox="0 0 16 16" aria-hidden="true" focusable="false"`;
const symbol = (paths: string): string =>
  `<svg ${common} fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

export const paneIcons = {
  computer: symbol('<rect x="1.7" y="2.5" width="12.6" height="8.7" rx="1.45"/><path d="M8 11.3v2.3m-2.6 0h5.2"/>'),
  drive: symbol('<rect x="1.7" y="7.1" width="12.6" height="5.7" rx="1.35"/><path d="m2.1 7.5 1.9-4h8l1.9 4m-2.2 2.4h.05"/>'),
  folder: symbol('<path d="M1.6 5V4a1.3 1.3 0 0 1 1.3-1.3H6l1.5 1.7h5.6a1.3 1.3 0 0 1 1.3 1.3v6.2a1.3 1.3 0 0 1-1.3 1.3H2.9a1.3 1.3 0 0 1-1.3-1.3V5Z"/>'),
  open: symbol('<path d="M2 8.7V4.3A1.5 1.5 0 0 1 3.5 2.8h3l1.4 1.7h4.6A1.5 1.5 0 0 1 14 6v.3M2 11.8l1.6-4h11l-1.4 4.6a1.4 1.4 0 0 1-1.3 1H3.4A1.5 1.5 0 0 1 2 11.8Z"/>'),
  refresh: symbol('<path d="M13.4 6.3A5.5 5.5 0 1 0 13 10.5M13.4 3.5v2.9h-3"/>'),
  collapse: symbol('<path d="m9.7 4.1-3.9 3.9 3.9 3.9"/>'),
  expand: symbol('<path d="m6.3 4.1 3.9 3.9-3.9 3.9"/>'),
  close: symbol('<path d="m4.3 4.3 7.4 7.4m0-7.4-7.4 7.4"/>'),
  minimap: symbol('<rect x="2" y="2.5" width="12" height="11" rx="1.6"/><path d="M10 3v10m-5.6-7.4h3m-3 2.5h3m-3 2.5h2"/>'),
};

export function paneFileIcon(file: string | FileIconDescriptor): string {
  const { category, kind } = typeof file === 'string' ? getFileIcon(file) : file;
  const document = '<path d="M9 1.6H4.4A1.4 1.4 0 0 0 3 3v10a1.4 1.4 0 0 0 1.4 1.4h7.2A1.4 1.4 0 0 0 13 13V5.6L9 1.6ZM9 2v2.3a1.3 1.3 0 0 0 1.3 1.3h2.3"/>';
  const marks: Partial<Record<FileIconCategory, string>> = {
    code: '<path d="m6.7 8-1.6 1.6 1.6 1.6m2.6-3.2 1.6 1.6-1.6 1.6"/>',
    web: '<path d="m6.7 8-1.6 1.6 1.6 1.6m2.6-3.2 1.6 1.6-1.6 1.6"/>',
    content: '<path d="M5.4 7.7h5.2m-5.2 2.1h5.2m-5.2 2.1h3.3"/>',
    archive: '<path d="M7 3.8h1.2m0 1.9H7m0 1.9h1.2m0 1.9H7m-.5 1.1h2v1.6h-2z"/>',
    data: '<path d="M5.4 7.7h5.2v4.3H5.4zm0 2.1h5.2M8 7.7V12"/>',
    document: '<path d="M5.4 7.7h5.2m-5.2 2.1h5.2m-5.2 2.1h3.3"/>',
    config: '<path d="M5.2 8h5.6m-5.6 2.6h5.6M7 7.1v1.8m2 0.8v1.8"/>',
    terminal: '<path d="m5.3 7.9 1.6 1.7-1.6 1.7m3.4 0h2.1"/>',
  };
  if (kind === 'image') return symbol('<rect x="1.8" y="2.3" width="12.4" height="11.4" rx="1.7"/><circle cx="5.4" cy="5.7" r=".9"/><path d="m2 11 3-2.5 2 1.6 2.7-3.1 4.3 4"/>');
  if (kind === 'video' || kind === 'audio') return symbol('<rect x="1.8" y="2.7" width="12.4" height="10.6" rx="1.7"/><path d="m6.6 5.5 3.9 2.5-3.9 2.5z"/>');
  return symbol(document + (marks[category] ?? ''));
}
