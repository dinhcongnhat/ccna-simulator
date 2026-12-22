import { BaseEdge, EdgeLabelRenderer, type Edge, type EdgeProps } from '@xyflow/react';
import type { CableShape, Label } from './cableLayout';

/** A port's link light: green forwarding, amber up but STP-blocking, red down. */
export type PortLight = 'up' | 'blocked' | 'down';

export type CableEdgeData = { shape?: CableShape; lights?: [PortLight, PortLight]; title?: string };
export type CableEdge = Edge<CableEdgeData, 'cable'>;

function Tag({ label, edge, className }: { label: Label; edge: string; className: string }) {
  return (
    <span className={`cable-tag ${className}`} data-edge={edge} style={{ transform: `translate(-50%, -50%) translate(${label.x}px, ${label.y}px)` }}>
      {label.text}
    </span>
  );
}

/**
 * A cable the way network diagrams draw it: solid for straight-through, dashed for crossover, a
 * link light at each end, and each port's name beside its own device.
 */
export function CableEdgeView({ id, data, markerEnd, style, interactionWidth }: EdgeProps<CableEdge>) {
  const { shape, lights, title } = data ?? {};
  if (!shape) return null;
  return (
    <>
      <BaseEdge id={id} path={shape.path} markerEnd={markerEnd} style={style} interactionWidth={interactionWidth ?? 16} />
      {lights?.map((l, k) => (
        <circle key={k} className={`port-light ${l}`} cx={shape.lights[k]![0]} cy={shape.lights[k]![1]} r={4.5}>
          <title>{l}</title>
        </circle>
      ))}
      {title && <title>{title}</title>}
      <EdgeLabelRenderer>
        {shape.ends.map((l, k) => l.text && <Tag key={k} label={l} edge={id} className="port" />)}
        {shape.mid && <Tag label={shape.mid} edge={id} className="about" />}
      </EdgeLabelRenderer>
    </>
  );
}

export const edgeTypes = { cable: CableEdgeView };
