const paths = {
  people: 'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM16 4a3 3 0 0 1 0 6M18 14q4 1 4 5v2',
  bars: 'M4 20V11h3v9zM11 20V4h3v16zM18 20V8h3v12z',
  trend: 'M3 17l6-7 4 4 8-9M15 5h6v6',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2',
  leave: 'M10 3H3v18h7M9 12h12m-5-5 5 5-5 5',

  bookmark: 'M6 3h12v18l-6-4-6 4z',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14',
  search:'M17 17l5 5M19 10.5a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0Z',
  check:'M4 12l5 5L20 6',
  scan:'M4 6V3h4m8 0h4v3M4 18v3h4m8 0h4v-3M2 12h20M7 9V6h10v3m0 6v3H7v-3',
  office:'M6 9V3h12v6M6 18H2V9h20v9h-4M6 14h12v8H6zM17 12h1M9 17h6',
  computer: 'M3 3h17a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM2 12h19M12 16v5M7 21h10',
  edit: 'm4 16 12-12 4 4L8 20l-5 1zM14 6l4 4',
  drive: 'M2 14 5 4h14l3 10v6H2zM2 14h20M6 17h1m3 0h1',
  code: 'm7 6-5 6 5 6m10-12 5 6-5 6M14 3l-4 18',
  photo: 'M3 3h18v18H3zM3 17l5-5 3 3 5-6 5 6M9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
  music: 'M9 17V5l12-2v12M9 9l12-2M9 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm12-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  play: 'M5 3v18l15-9Z',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
  cut: 'M8 8l12 12M8 16 20 4M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  save: 'M3 3h14l4 4v14H3zM7 3v6h9V3M7 21v-8h10v8',
  cube: 'M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5m-9 5v10',
  star: 'M12 2l3 6.3 7 1-5 5 1 7-6-3.4-6 3.4 1-7-5-5 7-1Z',
  menu: 'M3 5h18M3 12h18M3 19h18',
  ai: 'M10 3c1 7 2 8 9 9-7 1-8 2-9 9-1-7-2-8-9-9 7-1 8-2 9-9ZM19 2v6m-3-3h6m-2 12v4m-2-2h4',
  moon: 'M20.7 14.5A9 9 0 0 1 9.5 3.3a9 9 0 1 0 11.2 11.2Z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  desktop: 'M4 3h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM12 17v4m-5 0h10',
  shrink: 'M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  collapse: 'M4 3h16q1 0 1 1v16q0 1-1 1H4q-1 0-1-1V4q0-1 1-1ZM15 3v18m-8-12 3 3-3 3',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  ip: 'M9 2h6v6H9zM2 16h7v6H2zm13 0h7v6h-7zm-3-8v4m-7 4v-4h14v4',
  cli: 'm4 6 6 6-6 6m9-1h7',
  files: 'M2 5q0-1 1-1h6l3 3h9q1 0 1 1v11q0 1-1 1H3q-1 0-1-1ZM2 10h20',
  file: 'M6 2h8l5 5v15H5V2Zm8 0v6h5M9 12h6m-6 4h4',
  browser: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 2c-6 5-6 15 0 20 6-5 6-15 0-20ZM2 12h20',
  tools: 'M2 13h5l3-9 4 16 3-7h5',
  site: 'M3 3h18v7H3zM3 14h18v7H3zM6 6.5h1m-1 11h1',
  camera: 'M3 5l15 3-2 7-15-3ZM17 10l4 1-1 4-4-1M7 13.5 6 18H2m0-3v6',
  vpn: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5ZM9 11V9a3 3 0 0 1 6 0v2M8 11h8v6H8z',
  dial: 'M3 14h18v7H3zM6 17.5h1m3 0h1M12 14V9M8 6q4-4 8 0M5.5 3.5q6.5-6 13 0',
  power: 'M12 2v10M6.3 6.3a8 8 0 1 0 11.4 0',
  wifi: 'M2 8q10-9 20 0M5 12q7-7 14 0M8 16q4-4 8 0M12 20h.01',
  close: 'M6 6l12 12M6 18 18 6',
  minimize: 'M5 16h14',
  chevron: 'm9 6 6 6-6 6',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  plus: 'M12 4v16M4 12h16',
  more: 'M6 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm7 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm7 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 17.5h.01',
  target: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM8 12l3 3 5-6',
  sliders: 'M4 6h9m4 0h3M4 12h3m4 0h9M4 18h9m4 0h3M13 4v4M7 10v4M13 16v4',
  move: 'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3',
  flip: 'M4 8h15l-4-4M20 16H5l4 4',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  pin: 'M9 3h6l-1 7 4 4H6l4-4ZM12 14v7',
  filter: 'M3 5h18l-7 8v6l-4 2v-8Z',
  rack: 'M4 2h16v20H4zM7 6h10M7 10h10M7 14h10M7 18h4',
  replay: 'M4 4v6h6M4.7 10a8.5 8.5 0 1 1-.7 5',
  minus: 'M4 12h16',
  putty: 'M2 4h11v8H2zM5 15h5M7.5 12v3M13 12h9v7h-9zM15 22h5m-2.5-3v3M12 2l-3 6h4l-2 5',
  upload: 'M12 16V3m-6 6 6-6 6 6M4 16v5h16v-5',
  download: 'M12 3v13m-6-6 6 6 6-6M4 16v5h16v-5',
  cable: 'M5 2v4m4-4v4M3 6h8v5l-2 2H5l-2-2ZM7 13v3a5 5 0 0 0 10 0V9m-3-3h6v3h-6zM17 2v4',
  database: 'M20 5c0 1.7-3.6 3-8 3S4 6.7 4 5s3.6-3 8-3 8 1.3 8 3ZM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  gauge: 'M4.5 19a10 10 0 1 1 15 0M12 13l4-5M13.5 13.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2q8 10 0 20M12 2q-8 10 0 20',
  layers: 'M12 2 2 7.5 12 13l10-5.5ZM2 12l10 5.5L22 12M2 16.5 12 22l10-5.5',
  lock: 'M5 11h14v11H5zM8 11V7a4 4 0 0 1 8 0v4M12 15v3',
  router: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 10V5m-2 2 2-2 2 2M12 14v5m-2-2 2 2 2-2M5 12h5m-2-2 2 2-2 2M19 12h-5m2-2-2 2 2 2',
  shield: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5ZM8 12l3 3 5-6',
  terminal: 'M2 4h20v16H2zM6 9l3 3-3 3M12 15h5',
  tree: 'M9 2h6v5H9zM2 17h6v5H2zM16 17h6v5h-6zM12 7v5M5 17v-5h14v5',
};
export function Glyph({ name, size = 17 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      className="ui-glyph"
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
