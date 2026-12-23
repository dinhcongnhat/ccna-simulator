import { BENCH, mmToMeters, type BenchLayout } from '@ccna-sim/lab-domain';

const m = mmToMeters;

/** The desk beside the racks, with a shelf for every further row of devices, sized to what stands on it. */
export function Bench3D({ layout, dark }: { layout: BenchLayout; dark: boolean }) {
  const w = m(layout.columns * BENCH.pitchMm);
  const d = m(BENCH.backMm + BENCH.frontMm);
  const board = m(BENCH.boardMm);
  const top = m(BENCH.surfaceMm);
  const high = top + m((layout.tiers - 1) * BENCH.tierMm);
  const wood = dark ? '#8a6a4a' : '#c8a27a';
  const steel = dark ? '#4a5667' : '#66717f';
  // A desk about every two metres, so a long row does not float on four legs.
  const spans = Math.max(1, Math.round(w / 2));
  return (
    <group position={[m(layout.leftMm) + w / 2, 0, m(layout.zMm + (BENCH.frontMm - BENCH.backMm) / 2)]}>
      {Array.from({ length: layout.tiers }, (_, tier) => {
        const depth = tier ? d * 0.94 : d;
        return (
          <group key={tier} position={[0, top + m(tier * BENCH.tierMm), (d - depth) / 2]}>
            <mesh position={[0, -board / 2, 0]}>
              <boxGeometry args={[w + 0.06, board, depth]} />
              <meshStandardMaterial color={wood} roughness={0.62} metalness={0.02} />
            </mesh>
            <mesh position={[0, -board / 2, depth / 2 + 0.002]}>
              <boxGeometry args={[w + 0.06, board, 0.004]} />
              <meshStandardMaterial color={dark ? '#a98560' : '#dcb98f'} roughness={0.5} />
            </mesh>
          </group>
        );
      })}
      {Array.from({ length: spans + 1 }, (_, i) => -w / 2 + (i * w) / spans).map((x) => (
        <group key={x}>
          {[-1, 1].map((s) => (
            <mesh key={s} position={[x, (top - board) / 2, s * (d / 2 - 0.05)]}>
              <boxGeometry args={[0.045, top - board, 0.045]} />
              <meshStandardMaterial color={steel} roughness={0.4} metalness={0.7} />
            </mesh>
          ))}
          {layout.tiers > 1 && (
            <mesh position={[x, (top + high) / 2, -d / 2 + 0.03]}>
              <boxGeometry args={[0.04, high - top, 0.04]} />
              <meshStandardMaterial color={steel} roughness={0.4} metalness={0.7} />
            </mesh>
          )}
        </group>
      ))}
      <mesh position={[0, top * 0.62, -d / 2 + 0.04]}>
        <boxGeometry args={[w, top * 0.5, 0.012]} />
        <meshStandardMaterial color={steel} roughness={0.55} metalness={0.4} />
      </mesh>
    </group>
  );
}
