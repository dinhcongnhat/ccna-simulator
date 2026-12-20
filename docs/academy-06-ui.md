# 06 — UI design and interaction specification

## Design language

Professional education/workbench, no excessive colors or glassmorphism. Light main theme, dark console; optional dark theme. Tokens: bg #F6F8FA, panel #FFFFFF, border #E2E8F0, text #0F172A, muted #64748B, primary #2563EB, success #16803D, warning #B45309, danger #B91C1C, terminal #101827. Check contrast with actual backgrounds; never convey status by color alone. Be Vietnam Pro or Inter with appropriate licensed fonts, fallback system sans. 14px body, 12px secondary, 16px panel heading, 24–28px page heading. Consistent 8px grid, modest 8–12px radius, minimal shadows. Keep visible information focused on current task.

## Navigation

Left sidebar (collapsible): Overview, Courses, Question Bank, Exams, Lab Studio, My Labs; Admin and authoring only for allowed roles. Header breadcrumb, search, locale, profile. Dashboard: continue lesson, progress, review queue, recent lab. Lesson: content main column, chapter outline, progress, start lab. Practice: question content, choices, feedback after check, navigation; Exam: timer and flags, no practice hints. Authoring: draft/review/publish status and preview.

## Lab Studio workspace

```text
+--------------------------------------------------------------------+
| Lab name     Saved  | Logical 2D | Rack 3D | Rack 2D | Run/Step/Reset |
+---------+----------------------------------------------+-----------+
| Catalog |                                              | Inspector |
| (toggle)|     main canvas: logical OR physical rack    | (drawer)  |
| Devices |                                              | Ports     |
| Cable   |                                              | Wiring    |
+---------+----------------------------------------------+-----------+
| Terminal [R1] [SW1] [PC1] | Packet Capture | Objectives (collapsible) |
+--------------------------------------------------------------------+
```

Canvas dominates: hide panels, resize console, maximize. Desktop: left ~220px/right ~300px only when needed; responsive: drawers over canvas, terminal full-screen tab, 2D rack fallback on small screens. Tooltips on icons, accessible labels. Status top: offline/connected, revision, unsaved changes, simulation pause/run. Lab objective progress compact, full details on demand. Confirm destructive reset or template overwrite. Use upstream console key behaviors; app shortcuts never intercept Tab/? or Ctrl+C while terminal focused.

## Rack specific flow

1. New rack → form (height, dimensions, quantity, row) → preview → Create. Option Generate from topology shows placed/unplaced list and U capacity. Add device → available profile → choose slot; ghost at valid position, click confirm. Empty rack tutorial shows one instruction at a time.
2. Front/Rear/Orbit camera buttons. Select port with mouse or accessible port list. Cable tool opens small chooser; one end follows pointer; highlight compatible free ports, show device name and actual interface. Click second end; validate; show cable label. Escape cancels ghost. Cable mode toggles off when done by default, optional repeat mode.
3. Inspector tabs Overview / Ports / Wiring / Power (only when supported) / CLI. Click cable shows endpoints and path through passive panel, option disconnect selected segment. LED legend always available, not fake blinking. Hover activity status, show labels in close-up.
4. Auto arrange and routing are explicit operations, with preview and undo. Filter cable type, hide wiring, focus cable path; search device by hostname/ID. No automatic switch to another tab while user types.
5. Physical rack 2D elevation: exact same ports as 3D in a compact grid with labels and interactive selection; support front/rear, device placement, cable tool, wiring table. This fallback is core, not a screenshot.

## Accessibility and empty/error states

Tab order and keyboard control for catalog, rack placement, port chooser, cancel/confirm, wiring list and objectives; no inaccessible canvas-only action. Focus visible, aria live for connection result, respect reduced motion, avoid seizure-prone flashing. Loading skeleton only during real load; WebGL unsupported notice with button to rack 2D. Validation errors explain corrective action. If engine feature unsupported, label reason and link capability docs; no fake success state.
