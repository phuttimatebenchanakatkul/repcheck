import { SvgXml } from 'react-native-svg';

/**
 * An icon drawn from the website's own SVG markup, so it is the same shape. `inner` is what sits between <svg> tags (paths, circles) on a
 * 24-unit grid; `solid` icons are filled (the flame, the trophy), the rest are outlines (the website's `stroke="currentColor"` set).
 */
export function Icon({ inner, color, size = 20, stroke = 2, solid, filled }: { inner: string; color: string; size?: number; stroke?: number; solid?: boolean; /** An outline icon that is also filled (the website's filled heart). */ filled?: boolean }) {
  const attrs = solid ? `fill="${color}"` : filled ? `fill="${color}" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"` : `fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"`;
  const xml = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" ${attrs}>${inner.replace(/currentColor/g, color)}</svg>`;
  return <SvgXml xml={xml} width={size} height={size} />;
}

/** The website's icons used so far, by name. Add the rest as each screen is brought over. */
export const icons = {
  flame:
    '<path fill-rule="evenodd" d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z M12.4 12.4C12.4 14.6 14.6 15.4 14.6 17.6C14.6 19.6 13.2 20.9 11.5 20.9C9.8 20.9 8.6 19.6 8.6 17.9C8.6 15.8 11.3 15 12.4 12.4Z"/>',
  chevronRight: '<path d="M9 6l6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  chevronDown: '<path d="M6 9l6 6 6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  send: '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
  book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/><path d="M9 7h7"/><path d="M9 11h5"/>',
  dumbbell:
    '<rect x="2" y="9" width="3" height="6" rx="1"/><rect x="19" y="9" width="3" height="6" rx="1"/><path d="M5 12h1M18 12h1"/><rect x="6.5" y="7" width="2" height="10" rx="1"/><rect x="15.5" y="7" width="2" height="10" rx="1"/><path d="M8.5 12h7"/>',
  drop: '<path d="M12 2.69s5.66 5.86 8 10.09A8 8 0 1 1 4 12.78C6.34 8.55 12 2.69 12 2.69z"/>',
  wheat:
    '<path d="m2 22 1-1h3l9-9"/><path d="M3.5 19.5 12 11"/><path d="M18 3a2.83 2.83 0 0 0-2.83 2.83c0 1.14.65 2.05 1.65 2.9C17.65 9.36 18 10.5 18 11a3 3 0 0 0 3-3c0-1.5-1-2.5-1.83-3.17C18.35 4.05 18 3.14 18 3Z"/><path d="M13 8a2.83 2.83 0 0 0-2.83 2.83c0 1.14.65 2.05 1.65 2.9.83.7 1.18 1.85 1.18 2.35a3 3 0 0 0 3-3c0-1.5-1-2.5-1.83-3.17C13.35 9.05 13 8.14 13 8Z"/><path d="M8 13a2.83 2.83 0 0 0-2.83 2.83c0 1.14.65 2.05 1.65 2.9.83.7 1.18 1.85 1.18 2.35a3 3 0 0 0 3-3c0-1.5-1-2.5-1.83-3.17C8.35 14.05 8 13.14 8 13Z"/>',
  checkSquare: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  heartSym: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2c-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m22 8-6 4 6 4V8z"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5"/><path d="M12 3v12"/>',
  flip: '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M3 21v-5h5"/>',
  close: '<path d="M18 6L6 18M6 6l12 12"/>',
  chevronLeft: '<path d="M15 6l-6 6 6 6"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  pulse: '<path d="M2 12h3l2-6 4 12 3-9 2 3h6"/>',
  barChart: '<path d="M4 20h16M6 20V9M12 20V4M18 20v-9"/>',
  barcode:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="7" y1="7" x2="7" y2="17"/><line x1="10" y1="7" x2="10" y2="17"/><line x1="13.5" y1="7" x2="13.5" y2="17"/><line x1="16" y1="7" x2="16" y2="17"/><line x1="18.5" y1="7" x2="18.5" y2="17"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 5H4a1 1 0 0 0-1 1v1a4 4 0 0 0 4 4M17 5h3a1 1 0 0 1 1 1v1a4 4 0 0 1-4 4"/>',
  chat: '<path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z"/>',
  friends: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 5a3.5 3.5 0 0 1 0 7M18.5 14.5c1.8.8 3 2.4 3 5.5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>',
  logOut: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  stopwatch: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6M12 2v3"/>',
} as const;
