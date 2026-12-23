import { useId } from 'react';

/** Preserve the supplied ONL artwork's 3:1 aspect ratio and transparent background. */
export function BrandMark({ size }: { size: number }) {
  return <img className="onl-mark" src="./ONL_LOGO.png" alt="" width={size} height={Math.round(size / 3)} />;
}

/** A sloped, cut-corner display alphabet for all OneNetLab wordmarks. */
const n = 'M0 52V0H15L42 31V0H57V52H42L15 21V52Z';
const e = 'M0 0H51L46 12H15V20H44L39 31H15V40H51L46 52H0Z';
const glyphs = [
  [0, 'M16 0H44Q60 0 60 16V36Q60 52 44 52H16Q0 52 0 36V16Q0 0 16 0ZM20 13Q15 13 15 18V34Q15 39 20 39H40Q45 39 45 34V18Q45 13 40 13Z'],
  [65, n],
  [128, e],
  [183, n],
  [246, e],
  [298, 'M5 0H59V13H38V52H22V13H0Z'],
  [363, 'M0 0H16V39H44L38 52H0Z'],
  [406, 'M0 52L25 0H43L67 52H50L46 43H23L28 32H41L34 15L17 52Z'],
  [
    476,
    'M0 0H41Q56 0 56 13Q56 22 49 25Q58 27 58 37Q58 52 42 52H0ZM15 12V20H36Q41 20 41 16Q41 12 36 12ZM15 31V40H38Q43 40 43 35.5Q43 31 38 31Z',
  ],
] as const;

export function BrandName() {
  const gradientId = useId();
  return (
    <span className="onl-wordmark" translate="no">
      <span className="sr-only">OneNetLab</span>
      <svg viewBox="0 0 554 70" aria-hidden="true" fillRule="evenodd">
        <defs>
          <linearGradient id={gradientId} x2="0" y2="1">
            <stop stopColor="#37eeff" />
            <stop offset="1" stopColor="#0098ff" />
          </linearGradient>
        </defs>
        <g transform="translate(17 4) skewX(-16)">
          {glyphs.map(([offset, path], i) => (
            <g key={offset} transform={'translate(' + offset + ' 0)'}>
              <path
                className="onl-letter"
                style={{ animationDelay: i * 60 + 'ms' }}
                fill={i < 6 ? 'currentColor' : 'url(#' + gradientId + ')'}
                d={path}
              />
            </g>
          ))}
          <path
            className="onl-trace"
            fill={'url(#' + gradientId + ')'}
            d="M-1 61H326L68 66H-1ZM334 61H348L346 65H332ZM355 61H369L367 65H353Z"
          />
        </g>
      </svg>
    </span>
  );
}

/** Preserve the original text in translations and plain-text contexts. */
export function brandText(text: string) {
  return text.includes('OneNetLab')
    ? text.split(/(OneNetLab)/g).map((part, i) => (part === 'OneNetLab' ? <BrandName key={i} /> : part))
    : text;
}
