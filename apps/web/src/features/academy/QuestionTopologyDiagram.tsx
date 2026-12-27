import type { QuestionTopologyDiagram, QuestionTopologyNode } from '@ccna-sim/contracts';

const NODE_COLORS: Record<QuestionTopologyNode['kind'], { fill: string; stroke: string; badge: string }> = {
  router: { fill: '#eff6ff', stroke: '#2563eb', badge: 'R' },
  switch: { fill: '#ecfdf5', stroke: '#059669', badge: 'SW' },
  l3switch: { fill: '#f0fdf4', stroke: '#15803d', badge: 'L3' },
  pc: { fill: '#f8fafc', stroke: '#475569', badge: 'PC' },
  server: { fill: '#ecfeff', stroke: '#0e7490', badge: 'SRV' },
  ap: { fill: '#fffbeb', stroke: '#d97706', badge: 'AP' },
  wlc: { fill: '#fef3c7', stroke: '#b45309', badge: 'WLC' },
  firewall: { fill: '#fef2f2', stroke: '#dc2626', badge: 'FW' },
  cloud: { fill: '#f1f5f9', stroke: '#64748b', badge: 'WAN' },
};

function DeviceGlyph({ kind, x, y }: { kind: QuestionTopologyNode['kind']; x: number; y: number }) {
  const palette = NODE_COLORS[kind] ?? NODE_COLORS.router;
  if (kind === 'router') {
    return (
      <g transform={`translate(${x},${y})`}>
        <circle r={20} fill={palette.fill} stroke={palette.stroke} strokeWidth={2.2} />
        <path d="M-9 0 H9 M0 -9 V9 M-6 -6 L6 6 M6 -6 L-6 6" stroke={palette.stroke} strokeWidth={1.6} opacity={0.45} />
        <text textAnchor="middle" dy="0.35em" fontSize={10} fontWeight={700} fill={palette.stroke}>
          RTR
        </text>
      </g>
    );
  }
  if (kind === 'cloud') {
    return (
      <g transform={`translate(${x},${y})`}>
        <ellipse rx={34} ry={20} fill={palette.fill} stroke={palette.stroke} strokeWidth={2} strokeDasharray="4 2" />
        <text textAnchor="middle" dy="0.35em" fontSize={10} fontWeight={700} fill={palette.stroke}>
          WAN
        </text>
      </g>
    );
  }
  if (kind === 'switch' || kind === 'l3switch') {
    return (
      <g transform={`translate(${x},${y})`}>
        <rect x={-26} y={-15} width={52} height={30} rx={5} fill={palette.fill} stroke={palette.stroke} strokeWidth={2.2} />
        <path d="M-16 -5 H16 M-16 5 H16" stroke={palette.stroke} strokeWidth={1.5} opacity={0.4} />
        <text textAnchor="middle" dy="0.35em" fontSize={10} fontWeight={700} fill={palette.stroke}>
          {kind === 'l3switch' ? 'L3 SW' : 'SW'}
        </text>
      </g>
    );
  }
  return (
    <g transform={`translate(${x},${y})`}>
      <rect x={-24} y={-16} width={48} height={32} rx={6} fill={palette.fill} stroke={palette.stroke} strokeWidth={2} />
      <text textAnchor="middle" dy="0.35em" fontSize={10} fontWeight={700} fill={palette.stroke}>
        {palette.badge}
      </text>
    </g>
  );
}

/**
 * Clean, responsive, zero-watermark vector SVG Topology Renderer for CCNA exam/practice questions.
 * Recreates network diagrams faithfully from structured node/link JSON so learners and AI Tutors
 * share crisp, accessible, zoom-independent diagrams.
 */
export function QuestionTopologyDiagram({ topology }: { topology: QuestionTopologyDiagram }) {
  const nodeById = new Map(topology.nodes.map((n) => [n.id, n]));

  // Auto-fit viewBox smoothly around nodes so nothing clips regardless of coordinate spread
  const xs = topology.nodes.map((n) => n.x);
  const ys = topology.nodes.map((n) => n.y);
  const minX = Math.min(0, Math.min(...xs) - 85);
  const maxX = Math.max(640, Math.max(...xs) + 85);
  const minY = Math.min(0, Math.min(...ys) - 55);
  const maxY = Math.max(270, Math.max(...ys) + 72);
  const vbWidth = maxX - minX;
  const vbHeight = maxY - minY;

  return (
    <figure className="qtopo-card" data-testid="question-topology-diagram">
      {topology.title && <figcaption className="qtopo-title">{topology.title}</figcaption>}
      <svg
        className="qtopo-svg"
        viewBox={`${minX} ${minY} ${vbWidth} ${vbHeight}`}
        role="img"
        aria-label={topology.title || 'Recreated CCNA Network Topology Diagram'}
      >
        <defs>
          <pattern id="qtopo-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="currentColor" strokeOpacity="0.06" strokeWidth="1" />
          </pattern>
        </defs>
        <rect x={minX} y={minY} width={vbWidth} height={vbHeight} fill="url(#qtopo-grid)" rx={8} />

        {/* Links */}
        {topology.links.map((lk, idx) => {
          const a = nodeById.get(lk.from);
          const b = nodeById.get(lk.to);
          if (!a || !b) return null;
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          const ax = a.x + (b.x - a.x) * 0.24;
          const ay = a.y + (b.y - a.y) * 0.24;
          const bx = b.x + (a.x - b.x) * 0.24;
          const by = b.y + (a.y - b.y) * 0.24;

          const strokeColor =
            lk.style === 'serial' ? '#dc2626' : lk.style === 'wireless' ? '#d97706' : '#334155';
          const dash =
            lk.style === 'dashed'
              ? '6 4'
              : lk.style === 'wireless'
                ? '3 4'
                : lk.style === 'serial'
                  ? '8 3 2 3'
                  : undefined;

          return (
            <g key={idx}>
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={strokeColor}
                strokeWidth={lk.style === 'serial' ? 2.4 : 2}
                strokeDasharray={dash}
              />
              {lk.fromLabel && (
                <g transform={`translate(${ax},${ay - 7})`}>
                  <rect x={-34} y={-8} width={68} height={14} rx={3} className="qtopo-pill-bg" />
                  <text textAnchor="middle" dy="0.25em" className="qtopo-port-txt">
                    {lk.fromLabel}
                  </text>
                </g>
              )}
              {lk.toLabel && (
                <g transform={`translate(${bx},${by + 9})`}>
                  <rect x={-34} y={-8} width={68} height={14} rx={3} className="qtopo-pill-bg" />
                  <text textAnchor="middle" dy="0.25em" className="qtopo-port-txt">
                    {lk.toLabel}
                  </text>
                </g>
              )}
              {lk.label && (
                <g transform={`translate(${mx},${my - 10})`}>
                  <rect
                    x={-Math.max(36, lk.label.length * 3.4)}
                    y={-9}
                    width={Math.max(72, lk.label.length * 6.8)}
                    height={16}
                    rx={4}
                    className="qtopo-link-bg"
                  />
                  <text textAnchor="middle" dy="0.28em" className="qtopo-link-txt">
                    {lk.label}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* Nodes */}
        {topology.nodes.map((node) => (
          <g key={node.id}>
            <DeviceGlyph kind={node.kind} x={node.x} y={node.y} />
            <text x={node.x} y={node.y + 30} textAnchor="middle" className="qtopo-node-label">
              {node.label}
            </text>
            {node.subtitle && (
              <text x={node.x} y={node.y + 44} textAnchor="middle" className="qtopo-node-sub">
                {node.subtitle}
              </text>
            )}
          </g>
        ))}
      </svg>
      {topology.note && <div className="qtopo-note">{topology.note}</div>}
    </figure>
  );
}
