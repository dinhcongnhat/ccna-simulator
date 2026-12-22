/**
 * CNETLAB geometric constellation logo mark (Navy / White / Sky Blue).
 */
export function CnetLogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={Math.round(size * 0.72)}
      viewBox="0 0 64 46"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M8 32L20 14L34 8L48 16L56 30"
        stroke="#38BDF8"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M20 14L34 26L48 16M16 36C26 30 40 30 52 34"
        stroke="#0EA5E9"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.85"
      />
      <circle cx="8" cy="32" r="3" fill="#0EA5E9" />
      <circle cx="20" cy="14" r="3.4" fill="currentColor" />
      <circle cx="34" cy="8" r="4.2" fill="#0EA5E9" />
      <circle cx="48" cy="16" r="3.2" fill="currentColor" />
      <circle cx="56" cy="30" r="2.8" fill="#0EA5E9" />
      <circle cx="34" cy="26" r="2.8" fill="#38BDF8" />
    </svg>
  );
}

export function CnetWordmark({ large = false }: { large?: boolean }) {
  return (
    <span className={large ? 'cnet-login-brand-word' : 'cnet-wordmark'}>
      <span className="cnet-part">CNET</span>
      <span className="lab-part">LAB</span>
    </span>
  );
}
