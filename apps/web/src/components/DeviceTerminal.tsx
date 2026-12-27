import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import type { Device, Shell } from '@ccna-sim/engine';
import { useSimClock } from '../state/clock';
import { useNetwork } from '../state/network';
import { useUiPrefs } from '../i18n/locale';
import { ErrorBoundary } from './ErrorBoundary';
import { ConsoleSession, type ModeHint } from './consoleSession';

/** `R1(config-if)#` to `R1(config)#`. */
const promptAt = (prompt: string, suffix: string) => `${prompt.replace(/(\([^)]*\))?[>#]\s*$/, '')}${suffix}`;

/**
 * Shown under the console, never in it: the device answers as a real one does ("Invalid input"),
 * and this says at which prompt the line belongs.
 */
function WrongPrompt({ hint, type, close }: { hint: ModeHint; type: (line: string) => void; close: () => void }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const { line, prompt, where } = hint;
  const at = (suffix: string) => <code>{promptAt(prompt, suffix)}</code>;
  const go = (text: string) => (
    <button type="button" onClick={() => type(text)}>
      {text}
    </button>
  );
  const first = line.split(/\s+/).slice(0, where === 'no-do' ? 2 : 1).join(' ');
  const mode: Partial<Record<ModeHint['where'], [string, string]>> = {
    'config-if': ['(config-if)#', 'interface g0/1'],
    'config-line': ['(config-line)#', 'line vty 0 4'],
    'config-router': ['(config-router)#', 'router ospf 1'],
  };
  return (
    <div className="terminal-tip" role="status" data-testid="terminal-tip">
      {where === 'exec' ? (
        <>
          <span>
            <code>{first}</code> {vi ? 'chạy ở' : 'runs at'} {at('#')}. {vi ? 'Đang cấu hình thì dùng' : 'While configuring, use'}
          </span>
          {go(`do ${line}`)}
          <span>{vi ? 'hoặc thoát bằng' : 'or leave with'}</span>
          {go('end')}
        </>
      ) : where === 'do' ? (
        <span>
          {vi ? 'Ở đây gõ thẳng được. Trên IOS thật, đang cấu hình thì phải gõ' : 'No need for it here. On real IOS, while configuring, type'} <code>do {line}</code>
        </span>
      ) : where === 'enable' ? (
        <>
          <span>
            <code>{first}</code> {vi ? 'cần' : 'needs'} {at('#')}
          </span>
          {go('enable')}
        </>
      ) : where === 'no-do' ? (
        <>
          <span>
            {vi ? 'Ở' : 'At'} {at('#')} {vi ? 'không cần' : 'there is no need for'} <code>do</code>
          </span>
          {go(line.replace(/^\s*do\s+/i, ''))}
        </>
      ) : where === 'config' ? (
        <>
          <span>
            <code>{first}</code> {vi ? 'cần' : 'needs'} {at('(config)#')}
          </span>
          {/>\s*$/.test(prompt) ? go('enable') : go('configure terminal')}
        </>
      ) : (
        <span>
          <code>{line}</code> {vi ? 'cần' : 'needs'} {at(mode[where]![0])}: {vi ? 'vào bằng' : 'enter it with'} <code>{mode[where]![1]}</code>
        </span>
      )}
      <button type="button" className="terminal-tip-close" aria-label={vi ? 'Đóng gợi ý' : 'Close the tip'} onClick={close}>
        ×
      </button>
    </div>
  );
}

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
export function DeviceTerminal(props: Parameters<typeof TerminalScreen>[0]) {
  return (
    <ErrorBoundary area={['Terminal', 'The terminal']} resetKey={props.device.id}>
      <TerminalScreen {...props} />
    </ErrorBoundary>
  );
}

function TerminalScreen({ device, shell: own, onCommand, onProgress }: { device: Device; shell?: Shell; onCommand?: () => void; /** After every step of a command that takes time, such as each ping. */ onProgress?: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const open = useRef<ConsoleSession>(undefined);
  const [hint, setHint] = useState<ModeHint>();

  useEffect(() => {
    const { shellFor, touch } = useNetwork.getState();
    const shell = own ?? shellFor(device);
    let session = sessions.get(shell);
    if (!session) sessions.set(shell, (session = new ConsoleSession(shell, greeting(device))));
    const live = session;
    open.current = live;
    setHint(undefined);
    live.hint = setHint;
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
        scrollbarSliderBackground: '#4c7092',
        scrollbarSliderHoverBackground: '#48bde8',
        scrollbarSliderActiveBackground: '#90e3ff',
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

  return (
    <div className="terminal-wrap">
      <div ref={host} className="terminal" />
      {hint && (
        <WrongPrompt
          hint={hint}
          type={(line) => {
            open.current?.type(line);
            host.current?.querySelector('textarea')?.focus();
          }}
          close={() => setHint(undefined)}
        />
      )}
    </div>
  );
}
