import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import type { Device, Shell } from '@ccna-sim/engine';
import { useSimClock } from '../state/clock';
import { useNetwork } from '../state/network';
import { ConsoleSession } from './consoleSession';

/** One session per shell: each device keeps its own screen, like separate console windows. */
const sessions = new WeakMap<Shell, ConsoleSession>();

function greeting(device: Device): string[] {
  // Like a real console line: the MOTD banner, then the exec banner, before the first prompt.
  const banners = (device as { extras?: { banners: Partial<Record<'motd' | 'exec', string>> } }).extras?.banners;
  return [`Connected to ${device.hostname}. Type ? for help, Tab to complete a command, Ctrl+C (or Ctrl+Shift+6) to stop one.`, '', ...[banners?.motd, banners?.exec].filter((t): t is string => Boolean(t))];
}

/**
 * An xterm.js console bound to one device: the IOS CLI for routers and switches, a command prompt for PCs.
 * By default it uses the sandbox or lab network's shell; the PBQ trainer and the Data Center pass their own
 * `shell` and `onCommand`.
 */
export function DeviceTerminal({ device, shell: own, onCommand, onProgress }: { device: Device; shell?: Shell; onCommand?: () => void; /** After every step of a command that takes time, such as each ping. */ onProgress?: () => void }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const { shellFor, touch } = useNetwork.getState();
    const shell = own ?? shellFor(device);
    let session = sessions.get(shell);
    if (!session) sessions.set(shell, (session = new ConsoleSession(shell, greeting(device))));
    const live = session;
    live.changed = onCommand ?? touch;
    live.progress = own ? (onProgress ?? (() => {})) : () => touch(false);

    const term = new Terminal({
      fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace",
      fontSize: 12,
      cursorBlink: true,
      convertEol: true,
      theme: {
        background: '#081529',
        foreground: '#f8fafc',
        cursor: '#0ea5e9',
        selectionBackground: 'rgba(14, 165, 233, 0.35)',
      },
    });
    // Size the terminal to its panel so long IOS lines wrap instead of running off the edge.
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);
    fit.fit();
    const resize = new ResizeObserver(() => fit.fit());
    resize.observe(host.current!);
    // Picking a device in the rack must not take the arrow and Delete keys away from it.
    if (!document.activeElement?.closest('.r2d-wrap')) term.focus();

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      // Ctrl+Break (or Pause) sends a break, as a terminal emulator does on a console cable.
      if (e.key === 'Pause' || e.key === 'Cancel') {
        live.sendBreak();
        return false;
      }
      // Ctrl+Shift+6, the IOS escape sequence. Browsers report it as ^ or 6 depending on the layout.
      if (e.ctrlKey && e.shiftKey && (e.code === 'Digit6' || e.key === '^')) {
        e.preventDefault();
        live.input('\u001e');
        return false;
      }
      // Ctrl+C copies when text is selected, as in Windows Terminal.
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'c' && term.hasSelection()) {
        void navigator.clipboard?.writeText(term.getSelection());
        term.clearSelection();
        return false;
      }
      // Ctrl+V pastes: left to the browser, or xterm would send it as the ^V character.
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v') return false;
      return true;
    });
    const typed = term.onData((data) => live.input(data));
    live.attach(term);

    // Log messages, a reload booting, a remote session closing: shown as they happen.
    const clock = useSimClock.subscribe(() => live.refresh());
    const network = own
      ? () => {}
      : useNetwork.subscribe((s, prev) => {
          if (s.breaks !== prev.breaks) live.sendBreak();
          else if (s.version !== prev.version) live.refresh();
        });
    return () => {
      live.detach(term);
      clock();
      network();
      resize.disconnect();
      typed.dispose();
      term.dispose();
    };
  }, [device, own, onCommand, onProgress]);

  return <div ref={host} className="terminal" />;
}
