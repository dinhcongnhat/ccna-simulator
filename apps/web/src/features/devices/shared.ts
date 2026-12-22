import { parsePrefix, type Pc } from '@ccna-sim/engine';
export interface HostProps {
  pc: Pc;
  isVi: boolean;
  notify: (msg: string, command?: string) => void;
}
export function maskToPrefixSafe(input: string): number | null {
  const trimmed = input.trim().replace(/^\//, '');
  if (!trimmed) return null;
  try {
    return parsePrefix(trimmed);
  } catch {
    return null;
  }
}
