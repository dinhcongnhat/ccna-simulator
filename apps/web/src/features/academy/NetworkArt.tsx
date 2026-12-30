import './network-art.css';

// Calibrated in each photograph's own coordinate system. The light and the photo
// share one viewBox so they get exactly the same crop, even on narrow cards.
const scenes = {
  dashboard: {
    file: 'topology', width: 640, height: 426.67,
    traces: [
      'M191 171L145 150Q140 148 140 141V131',
      'M510 143V153Q510 159 506 160L439 185',
      'M399 261V279Q399 284 406 286L449 306',
      'M150 317L223 287Q230 284 230 278V270',
    ],
  },
  courses: {
    file: 'path-city', width: 760, height: 253.33,
    traces: [
      'M433 173Q461 170 462 155T501 135',
      'M577 132Q601 130 601 117T633 101',
    ],
  },
  labs: {
    file: 'shortcut-bench', width: 480, height: 224,
    traces: ['M0 48Q85 92 161 88', 'M255 92L352 102'],
  },
  questions: {
    file: 'shortcut-questions', width: 480, height: 208,
    traces: [
      'M288 75Q288 89 272 88L191 78Q172 76 172 94',
      'M295 74Q295 89 309 90L392 98Q405 99 405 117',
      'M292 75C292 95 276 90 276 120',
    ],
  },
  exam: {
    file: 'shortcut-exam', width: 480, height: 209,
    traces: ['M141 59L157 63L176 74L176 81L206 97', 'M474 58L446 72L446 83L395 109'],
  },
  datacenter: {
    file: 'shortcut-aisle', width: 480, height: 209,
    traces: ['M378 122L335 209', 'M379 106L376 0', 'M381 122L480 166'],
  },
};

export function NetworkArt({ scene }: { scene: keyof typeof scenes }) {
  const { file, width, height, traces } = scenes[scene];
  return (
    <svg className="network-art" aria-hidden="true" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid slice">
      <image href={`/home/${file}.webp`} width={width} height={height} preserveAspectRatio="none" />
      {traces.map(d => <path key={d} d={d} pathLength="100" />)}
    </svg>
  );
}
