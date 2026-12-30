/** The three devices in the console walkthrough. The commands are an illustration only. */
export function NetworkDemo() {
  return (
    <svg className="cli-map" aria-hidden="true" viewBox="0 0 540 171" fill="none">
      <defs>
        <linearGradient id="chassis" x2=".3" y2="1">
          <stop stopColor="#4976a1" />
          <stop offset=".48" stopColor="#284775" />
          <stop offset="1" stopColor="#112749" />
        </linearGradient>
        <linearGradient id="lid" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#3e6998" />
          <stop offset="1" stopColor="#112e50" />
        </linearGradient>
        <linearGradient id="hub">
          <stop stopColor="#142f50" />
          <stop offset=".42" stopColor="#4383ac" />
          <stop offset=".78" stopColor="#19476e" />
          <stop offset="1" stopColor="#102443" />
        </linearGradient>
        <linearGradient id="lcd" x2=".8" y2="1">
          <stop stopColor="#164c97" />
          <stop offset="1" stopColor="#071a34" />
        </linearGradient>
        <filter id="led">
          <feGaussianBlur stdDeviation="3" />
        </filter>
        <g id="port">
          <rect width="9" height="8" rx="1.2" stroke="#869cb4" strokeWidth=".7" fill="#030b1e" />
          <path d="M2 1.6h4" stroke="#b59e7b" strokeDasharray="1 1" />
        </g>
      </defs>
      <path d="M14 25V14H25M515 14H526V25M14 146V157H25M515 157H526V146" stroke="#5fa6d8" />
      <g stroke="#20bcff">
        <path d="M92 76H450" opacity=".6" strokeWidth="6" filter="url(#led)" />
        <path d="M92 76H450" strokeWidth="1.6" />
        <path
          className="cli-packet"
          stroke="#92fff6"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray="12 154"
          d="M92 76H450"
        />
      </g>
      <text x="171" y="62" textAnchor="middle" fontSize="13" fill="#87ddff">G0/0</text>
      <g fill="#0bd5ff" opacity=".32" filter="url(#led)">
        <ellipse cx="89" cy="99" rx="44" ry="6" />
        <ellipse cx="270" cy="101" rx="60" ry="6" />
        <ellipse cx="450" cy="103" rx="43" ry="5" />
      </g>
      <g strokeLinejoin="round">
        <path d="M48 52v28a41 17 0 0 0 82 0V52" stroke="#518bb0" fill="url(#hub)" />
        <ellipse cx="89" cy="52" rx="41" ry="17" fill="url(#lid)" stroke="#89badd" />
        <path
          d="M66 43l17 7m-7 1 7-1-3-4m32 15-17-7m7-1-7 1 3 4m-3-8 17-7m-3 4 3-4h-7M83 54l-17 7m3-4-3 4h7"
          stroke="#d7f3ff"
          strokeWidth="2"
        />
        <path d="M57 75l16 5" stroke="#6ffec2" strokeWidth="3" strokeDasharray="3 3" />
        <path d="m212 60 19-21h78l19 21v6H212z" fill="url(#lid)" stroke="#77a3d1" />
        <path d="M255 46h29l-6-3m7 8h-29l6 3" stroke="#bfe7ff" strokeWidth="2" />
        {[61, 80].map((y, i) => (
          <g key={y} transform={'translate(212 ' + y + ')'}>
            <rect width="116" height="18" rx="3" stroke="#719ac7" fill="url(#chassis)" />
            <path d="M6 7h10M6 11h6" stroke="#76ffd0" strokeDasharray="2 2" strokeWidth="2" />
            {Array.from({ length: 8 }, (_, j) => (
              <g key={j} transform={'translate(' + (21 + 11.5 * j) + ' 6)'}>
                <use href="#port" />
                <path d="M1 0h3" stroke={(j + i) % 3 ? '#65ffbc' : '#ffce76'} strokeWidth="1.4" />
              </g>
            ))}
          </g>
        ))}
        <rect x="414" y="34" width="72" height="57" rx="5" stroke="#8da7c0" fill="#061126" />
        <rect x="418" y="38" width="64" height="46" rx="2" fill="url(#lcd)" />
        <path d="m428 52 6 5-6 5m10 0h8" stroke="#68e8ff" strokeWidth="2.1" />
        <path d="M414 91h72l13 10h-98z" fill="url(#chassis)" stroke="#749abd" />
        <path d="M401 101h98l-3 3h-92z" fill="#6995c4" />
        <path d="M419 95h62M415 98h69" stroke="#11243a" strokeWidth="2" strokeDasharray="4 1" />
      </g>
      <g textAnchor="middle" fontSize="16" fontWeight="600" fill="#ebf8ff">
        <text x="89" y="128">
          R1
        </text>
        <text x="270" y="128">
          SW1
        </text>
        <text x="450" y="128">
          PC1
        </text>
      </g>
      <g textAnchor="middle" fontSize="14" fill="#a7d5ef">
        <text x="89" y="147">
          192.168.1.1
        </text>
        <text x="270" y="147">
          VLAN 1
        </text>
        <text x="450" y="147">
          192.168.1.10
        </text>
      </g>
    </svg>
  );
}
