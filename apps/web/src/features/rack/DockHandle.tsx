/** The top edge of the panel under the picture: drag it, or use the arrow keys. */
export function DockHandle({ vi, onResize }: { vi: boolean; onResize: (height: number) => void }) {
  const set = (el: HTMLElement, height: number) => {
    const room = el.closest('.dc-studio')?.clientHeight ?? window.innerHeight;
    onResize(Math.round(Math.max(120, Math.min(room - 120, height))));
  };
  return (
    <div
      className="dc-dock-handle"
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={vi ? 'Kéo để đổi chiều cao' : 'Drag to change the height'}
      data-testid="dc-dock-handle"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const dock = e.currentTarget.parentElement!;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) set(dock, dock.getBoundingClientRect().bottom - e.clientY);
      }}
      onKeyDown={(e) => {
        const step = { ArrowUp: 24, ArrowDown: -24 }[e.key];
        if (!step) return;
        e.preventDefault();
        const dock = e.currentTarget.parentElement!;
        set(dock, dock.clientHeight + step);
      }}
    />
  );
}
