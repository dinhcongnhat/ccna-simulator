/**
 * Network topology symbols in the style network diagrams use (a router is a cylinder with
 * arrows on its lid, a switch is a flat box with crossing arrows, and so on). They are drawn
 * here as original SVG rather than copied from any vendor's icon library, so the repo can
 * ship them, recolour them and draw them at any size.
 */
import type { ProjectedDevice } from "@ccna-sim/contracts";
import { Pc, Switch, mediaFault, type Device } from "@ccna-sim/engine";

export type IconKind =
  | "router"
  | "switch"
  | "l3switch"
  | "pc"
  | "laptop"
  | "camera"
  | "scanner"
  | "printer"
  | "voip"
  | "server"
  | "wlc"
  | "ap"
  | "firewall"
  | "firewall-shield"
  | "firewall-flame"
  | "firewall-chassis"
  | "core-chassis"
  | "core-stack"
  | "patch-panel"
  | "pdu"
  | "cable-manager"
  | "blank-panel"
  | "cloud";

export const ICON_LABEL: Record<IconKind, string> = {
  router: "Router",
  switch: "Switch",
  l3switch: "Core Switch (Layer 3)",
  pc: "PC",
  laptop: "Laptop",
  camera: "IP Camera",
  scanner: "Network Scanner",
  printer: "Network Printer",
  voip: "IP Phone (VoIP)",
  server: "Server",
  wlc: "Wireless LAN controller",
  ap: "Access point",
  firewall: "Firewall",
  "firewall-shield": "Firewall (shield)",
  "firewall-flame": "Next-generation firewall",
  "firewall-chassis": "Data center firewall",
  "core-chassis": "Modular core switch",
  "core-stack": "Core switch stack",
  cloud: "Cloud",
  "patch-panel": "Patch panel",
  pdu: "Power distribution unit",
  "cable-manager": "Cable manager",
  "blank-panel": "Blanking panel",
};

/** The drawings a person can choose between, for the kinds of device that have more than one. */
const VARIANTS: Partial<Record<IconKind, readonly IconKind[]>> = {
  firewall: ["firewall", "firewall-shield", "firewall-flame", "firewall-chassis"],
  l3switch: ["l3switch", "core-chassis", "core-stack"],
};

/** What a device is, whatever drawing was chosen for it. */
export function baseIcon(d: Device): IconKind {
  if (d instanceof Pc && d.isCamera) return "camera";
  if (d instanceof Pc && d.scannerOnly) return "scanner";
  if (d instanceof Pc && d.isPrinter) return "printer";
  if (d instanceof Pc && d.isVoip) return "voip";
  if (d instanceof Pc && d.isLaptop) return "laptop";
  if (d instanceof Switch && d.ipRouting) return "l3switch";
  return d.kind;
}

const FAST = ["sfp28", "qsfp28"];
/** The drawing of a model that is not the plain one: big boxes look like big boxes. */
function modelIcon(d: Device, base: IconKind): IconKind {
  if (base === "firewall" && d.interfaces.some((i) => i.cage && FAST.includes(i.cage))) return "firewall-chassis";
  if (d instanceof Switch && d.stack) return "core-stack";
  if (base === "l3switch" && d.interfaces.some((i) => i.cage === "qsfp28")) return "core-chassis";
  return base;
}

export const iconChoices = (d: Device): readonly IconKind[] => VARIANTS[baseIcon(d)] ?? [];

/** The symbol for a live device: laptops are Wi-Fi PCs, cameras/printers/voip are specialized end hosts, and L3 switches have `ip routing`. */
export function iconKindOf(d: Device): IconKind {
  const base = baseIcon(d);
  const chosen = VARIANTS[base]?.find((k) => k === d.icon);
  return chosen ?? modelIcon(d, base);
}

const BADGE_LABEL = { off: "Power off", fault: "Port fault", voip: "Registered", wifi: "Connected" };
type Badge = keyof typeof BADGE_LABEL;

function statusBadge(powered: boolean, fault?: boolean, registered?: boolean, connected?: boolean): Badge | undefined {
  if (!powered) return "off";
  if (fault) return "fault";
  if (registered) return "voip";
  if (connected) return "wifi";
}

export function badgeOf(d: Device) {
  const host = d instanceof Pc ? d : undefined;
  return statusBadge(d.powered && (!host?.phone || host.phone.poe),
    d.interfaces.some(i => i.errDisabled || (i.link && mediaFault(i.link))),
    host?.voipConfig?.registered, host?.wifi?.connected);
}

const plainProjected = (d: ProjectedDevice): IconKind =>
  d.profileId === "generic-network-scanner" ? "scanner" : d.ipRouting ? "l3switch" : d.category;
export const projectedChoices = (d: ProjectedDevice): readonly IconKind[] => VARIANTS[plainProjected(d)] ?? [];
export function projectedIcon(d: ProjectedDevice): IconKind {
  const plain = plainProjected(d);
  return projectedChoices(d).find((k) => k === d.icon) ?? plain;
}

export function ProjectedIcon({ device: d, size, className }: { device: ProjectedDevice; size: number; className?: string }) {
  return <DeviceIcon kind={projectedIcon(d)} size={size} className={className}
    badge={statusBadge(d.powered, d.hasFault, d.phoneRegistered, d.wifiConnected)} />;
}

type Pt = [number, number];
/** A face of a shape as an affine frame: origin plus the vectors along its two edges. */
type Face = { o: Pt; u: Pt; v: Pt };

/** Maps a point in a 100 x 100 square onto a face, so arrows lie flat on lids drawn in perspective. */
function onFace(f: Face, [s, t]: Pt): Pt {
  return [
    f.o[0] + (f.u[0] * s + f.v[0] * t) / 100,
    f.o[1] + (f.u[1] * s + f.v[1] * t) / 100,
  ];
}

/** An arrow from `a` to `b` in face space, as a polygon outline already mapped onto the face. */
function arrow(
  f: Face,
  a: Pt,
  b: Pt,
  shaft = 7,
  head = 20,
  headLen = 18,
): string {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  const [ux, uy] = [dx / len, dy / len];
  const [nx, ny] = [-uy, ux];
  const at = (along: number, side: number): Pt => [
    a[0] + ux * along + nx * side,
    a[1] + uy * along + ny * side,
  ];
  const neck = len - headLen;
  const pts = [
    at(0, shaft / 2),
    at(neck, shaft / 2),
    at(neck, head / 2),
    b,
    at(neck, -head / 2),
    at(neck, -shaft / 2),
    at(0, -shaft / 2),
  ];
  return pts
    .map((p) => onFace(f, p))
    .map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`)
    .join(" ");
}

const poly = (pts: Pt[]) => pts.map(([x, y]) => `${x},${y}`).join(" ");

/** Four arrows on the diagonals, two pointing in and two out: the router and multilayer switch lid. */
function crossArrows(
  f: Face,
  [shaft, head, headLen]: [number, number, number] = [7, 20, 18],
) {
  const towards = (dx: number, dy: number, r: number): Pt => [
    50 + dx * r,
    50 + dy * r,
  ];
  return (
    <g className="ico-arrows">
      <polygon
        points={arrow(
          f,
          towards(-1, -1, 30),
          towards(-1, -1, 6),
          shaft,
          head,
          headLen,
        )}
      />
      <polygon
        points={arrow(
          f,
          towards(1, 1, 30),
          towards(1, 1, 6),
          shaft,
          head,
          headLen,
        )}
      />
      <polygon
        points={arrow(
          f,
          towards(1, -1, 6),
          towards(1, -1, 31),
          shaft,
          head,
          headLen,
        )}
      />
      <polygon
        points={arrow(
          f,
          towards(-1, 1, 6),
          towards(-1, 1, 31),
          shaft,
          head,
          headLen,
        )}
      />
    </g>
  );
}

/** Two arrows each way, crossing: the Layer 2 switch lid. */
function switchArrows(f: Face) {
  return (
    <g className="ico-arrows">
      <polygon points={arrow(f, [8, 28], [50, 28], 16, 40, 16)} />
      <polygon points={arrow(f, [52, 28], [94, 28], 16, 40, 16)} />
      <polygon points={arrow(f, [48, 72], [6, 72], 16, 40, 16)} />
      <polygon points={arrow(f, [92, 72], [50, 72], 16, 40, 16)} />
    </g>
  );
}

/** A flat appliance box (switch, WLC): lid, front and right side. */
function slab(top: Pt[], front: Pt[], side: Pt[]) {
  return (
    <>
      <polygon className="ico-front" points={poly(front)} />
      <polygon className="ico-side" points={poly(side)} />
      <polygon className="ico-top" points={poly(top)} />
    </>
  );
}

function Shape({ kind }: { kind: IconKind }) {
  switch (kind) {
    case "router": {
      // A short cylinder: lid ellipse centred (32,15), radius 27 x 9.
      const lid: Face = { o: [5, 6], u: [54, 0], v: [0, 18] };
      return (
        <>
          <path className="ico-front" d="M5 15 V33 A27 9 0 0 0 59 33 V15 Z" />
          <ellipse className="ico-top" cx="32" cy="15" rx="27" ry="9" />
          {crossArrows(lid)}
        </>
      );
    }
    case "switch": {
      const lid: Face = { o: [15, 12], u: [46, 0], v: [-12, 12] };
      return (
        <>
          {slab(
            [
              [15, 12],
              [61, 12],
              [49, 24],
              [3, 24],
            ],
            [
              [3, 24],
              [49, 24],
              [49, 37],
              [3, 37],
            ],
            [
              [49, 24],
              [61, 12],
              [61, 25],
              [49, 37],
            ],
          )}
          {switchArrows(lid)}
        </>
      );
    }
    case "l3switch": {
      // A tall box: the four-way arrows of a multilayer switch on its face, and a row of uplinks.
      const face: Face = { o: [6, 13], u: [40, 0], v: [0, 24] };
      return (
        <>
          {slab(
            [[17, 3], [59, 3], [48, 12], [4, 12]],
            [[4, 12], [48, 12], [48, 45], [4, 45]],
            [[48, 12], [59, 3], [59, 36], [48, 45]],
          )}
          {crossArrows(face, [11, 30, 20])}
          <rect className="ico-bays" x="7" y="38" width="38" height="4.5" rx="1" />
          {[10, 16, 22, 28].map((x) => <rect key={x} className="ico-led" x={x} y="39.4" width="3.4" height="1.8" rx="0.5" />)}
          <path className="ico-uplink" d="M34 40.3 H43" />
        </>
      );
    }
    case "core-chassis":
      // A modular chassis: supervisor on top, line cards under it, a fan tray at the side.
      return (
        <>
          {slab(
            [[16, 1], [56, 1], [47, 7], [7, 7]],
            [[7, 7], [47, 7], [47, 47], [7, 47]],
            [[47, 7], [56, 1], [56, 41], [47, 47]],
          )}
          <g className="ico-arrows">
            <polygon points={arrow({ o: [9, 8], u: [36, 0], v: [0, 9] }, [8, 50], [46, 50], 22, 70, 16)} />
            <polygon points={arrow({ o: [9, 8], u: [36, 0], v: [0, 9] }, [92, 50], [54, 50], 22, 70, 16)} />
          </g>
          {[19, 26, 33, 40].map((y) => (
            <g key={y}>
              <rect className="ico-bays" x="10" y={y} width="34" height="5" rx="0.8" />
              {[13, 18, 23, 28, 33].map((x) => <rect key={x} className="ico-led" x={x} y={y + 1.6} width="3" height="1.8" rx="0.4" />)}
              <circle className="ico-uplight" cx="41" cy={y + 2.5} r="1.2" />
            </g>
          ))}
        </>
      );
    case "core-stack":
      // Two switches joined into one.
      return (
        <>
          {[25, 6].map((y) => (
            <g key={y}>
              {slab(
                [[16, y - 4], [60, y - 4], [49, y + 4], [4, y + 4]],
                [[4, y + 4], [49, y + 4], [49, y + 15], [4, y + 15]],
                [[49, y + 4], [60, y - 4], [60, y + 7], [49, y + 15]],
              )}
              {[8, 14, 20, 26, 32].map((x) => <rect key={x} className="ico-bays" x={x} y={y + 7.5} width="4.4" height="4.4" rx="0.8" />)}
              <circle className="ico-uplight" cx="44" cy={y + 9.7} r="1.8" />
            </g>
          ))}
          {crossArrows({ o: [16, 2], u: [44, 0], v: [-12, 8] }, [13, 34, 20])}
          <path className="ico-uplink" d="M54.5 14 V28" />
        </>
      );
    case "wlc": {
      return (
        <>
          {slab(
            [
              [15, 12],
              [61, 12],
              [49, 24],
              [3, 24],
            ],
            [
              [3, 24],
              [49, 24],
              [49, 37],
              [3, 37],
            ],
            [
              [49, 24],
              [61, 12],
              [61, 25],
              [49, 37],
            ],
          )}
          <g className="ico-arrows">
            <polygon
              points={arrow(
                { o: [15, 12], u: [46, 0], v: [-12, 12] },
                [10, 50],
                [54, 50],
                22,
                56,
                18,
              )}
            />
            <polygon
              points={arrow(
                { o: [15, 12], u: [46, 0], v: [-12, 12] },
                [92, 50],
                [48, 50],
                22,
                56,
                18,
              )}
            />
          </g>
          <g className="ico-waves">
            <path d="M20 33.5 a6 6 0 0 1 12 0" />
            <path d="M16.5 33.5 a9.5 9.5 0 0 1 19 0" />
            <circle cx="26" cy="33.5" r="1.6" />
          </g>
        </>
      );
    }
    case "ap":
      return (
        <>
          <path className="ico-front" d="M10 30 V35 A22 7 0 0 0 54 35 V30 Z" />
          <ellipse className="ico-top" cx="32" cy="30" rx="22" ry="7" />
          <ellipse className="ico-led" cx="32" cy="30" rx="4" ry="1.5" />
          <g className="ico-waves on-bg">
            <path d="M24 18 a10 10 0 0 1 16 0" />
            <path d="M18 13 a17 17 0 0 1 28 0" />
            <path d="M12 8 a24 24 0 0 1 40 0" />
          </g>
        </>
      );
    case "pc":
      return (
        <>
          <rect
            className="ico-front"
            x="10"
            y="3"
            width="44"
            height="31"
            rx="3"
          />
          <rect
            className="ico-screen"
            x="14"
            y="7"
            width="36"
            height="23"
            rx="1"
          />
          <polygon className="ico-side" points="28,34 36,34 38,41 26,41" />
          <rect
            className="ico-top"
            x="17"
            y="41"
            width="30"
            height="4"
            rx="1.5"
          />
        </>
      );
    case "laptop":
      return (
        <>
          <rect
            className="ico-front"
            x="13"
            y="5"
            width="38"
            height="27"
            rx="2.5"
          />
          <rect
            className="ico-screen"
            x="16.5"
            y="8.5"
            width="31"
            height="20"
            rx="1"
          />
          <polygon className="ico-top" points="13,32 51,32 60,42 4,42" />
          <rect
            className="ico-side"
            x="4"
            y="42"
            width="56"
            height="3"
            rx="1"
          />
          <polygon className="ico-key" points="27,36 37,36 38,39.5 26,39.5" />
        </>
      );
    case "camera":
      return (
        <>
          <rect className="ico-side" x="6" y="34" width="10" height="8" rx="1.5" />
          <polygon className="ico-side" points="16,38 26,38 26,31 20,31" />
          <polygon className="ico-top" points="16,12 46,12 52,18 12,18" />
          <rect className="ico-front" x="12" y="18" width="38" height="16" rx="3" />
          <polygon className="ico-side" points="50,18 57,15 57,33 50,34" />
          <circle className="ico-screen" cx="31" cy="26" r="5.5" />
          <circle className="ico-key" cx="31" cy="26" r="2.6" />
          <circle className="ico-led" cx="18" cy="22" r="1.7" />
        </>
      );
    case "scanner":
      return <><path className="ico-front" d="M6 30h52v11H6z"/><path className="ico-top" d="M6 30l8-15h36l8 15Z"/><path className="ico-side" d="M14 15l4-11h28l4 11Z"/><path className="ico-screen" d="M13 27l4-9h30l4 9Z"/><path className="ico-led" d="M14 23h36v2H14z"/><circle className="ico-led" cx="50" cy="35" r="2"/></>;
    case "printer":
      return (
        <>
          {/* Paper feed sheet at top */}
          <rect className="ico-screen" x="18" y="4" width="28" height="11" rx="1" />
          {/* Printer main body */}
          <polygon className="ico-top" points="10,14 54,14 58,20 6,20" />
          <rect className="ico-front" x="6" y="20" width="52" height="17" rx="2.5" />
          {/* Control LED & paper output tray */}
          <circle className="ico-led" cx="50" cy="24" r="2" />
          <rect className="ico-side" x="15" y="31" width="34" height="6" rx="1" />
          <rect className="ico-screen" x="19" y="34" width="26" height="10" rx="1" />
          <line x1="23" y1="38" x2="41" y2="38" stroke="currentColor" strokeWidth="1.4" opacity="0.45" />
          <line x1="23" y1="41" x2="36" y2="41" stroke="currentColor" strokeWidth="1.4" opacity="0.45" />
        </>
      );
    case "voip":
      return (
        <>
          {/* Angled VoIP desk phone base */}
          <polygon className="ico-top" points="12,10 52,10 56,38 8,38" />
          <rect className="ico-side" x="8" y="38" width="48" height="5" rx="1.5" />
          {/* Handset on left cradle */}
          <rect className="ico-front" x="13" y="11" width="11" height="25" rx="4" />
          <rect className="ico-key" x="15" y="13" width="7" height="5" rx="2" />
          <rect className="ico-key" x="15" y="29" width="7" height="5" rx="2" />
          {/* Lit LCD Screen + dial keypad on right */}
          <rect className="ico-screen" x="28" y="13" width="21" height="10" rx="1.5" />
          <circle className="ico-led" cx="31" cy="27.5" r="1.4" />
          <circle className="ico-led" cx="38" cy="27.5" r="1.4" />
          <circle className="ico-led" cx="45" cy="27.5" r="1.4" />
          <circle className="ico-led" cx="31" cy="32.5" r="1.4" />
          <circle className="ico-led" cx="38" cy="32.5" r="1.4" />
          <circle className="ico-led" cx="45" cy="32.5" r="1.4" />
        </>
      );
    case "patch-panel":
    case "pdu":
    case "cable-manager":
    case "blank-panel":
    case "server":
      return (
        <g transform={kind === "server" ? undefined : "translate(0 6)"}>
          {slab([[14,4],[61,4],[50,14],[3,14]], [[3,14],[50,14],[50,29],[3,29]], [[50,14],[61,4],[61,19],[50,29]])}
          {kind === "server" && <>
            <path className="ico-side" d="M50 29L61 19V33L50 43Z" />
            <rect className="ico-front" x="3" y="29" width="47" height="14" />
            {[18,32].map(y => <g key={y}>
              {[7,19,31].map(x => <rect key={x} className="ico-bays" x={x} y={y} width="10" height="7" rx="1" />)}
              <circle className="ico-led" cx="45" cy={y+3} r="1.8" />
            </g>)}
          </>}
          {kind === "patch-panel" && Array.from({length: 6}, (_,i) =>
            <path key={i} className="ico-bays" transform={`translate(${6+7*i},18)`} d="M0 0h5v6H4v2H1V6H0Z" />)}
          {kind === "pdu" && [10,21,32,43].map(x => <circle key={x} className="ico-bays" cx={x} cy="21" r="4" />)}
          {kind === "cable-manager" && [8,18,28,38,48].map(x => <path key={x} className="ico-side" d={`M${x} 16v11h-4V16Z`} />)}
        </g>
      );
    case "firewall":
      return (
        <>
          <polygon className="ico-top" points="14,5 58,5 50,12 6,12" />
          <polygon className="ico-side" points="50,12 58,5 58,38 50,45" />
          <rect className="ico-front" x="6" y="12" width="44" height="33" />
          <path className="ico-brick" d="M6 12H20V20.2H6Z M36 12H50V20.2H36Z M13 20.2H28V28.5H13Z M20 28.5H36V36.7H20Z M28 36.7H43V45H28Z" />
          <g className="ico-mortar">
            <path d="M6 20.2 H50 M6 28.5 H50 M6 36.7 H50 M50 20.2 L58 13.2 M50 28.5 L58 21.5 M50 36.7 L58 29.7" />
            <path d="M20 12 V20.2 M36 12 V20.2 M13 20.2 V28.5 M28 20.2 V28.5 M43 20.2 V28.5 M20 28.5 V36.7 M36 28.5 V36.7 M13 36.7 V45 M28 36.7 V45 M43 36.7 V45" />
          </g>
        </>
      );
    case "firewall-shield":
      return (
        <>
          <path className="ico-front" d="M32 2 L54 9 V22 C54 34 45 42 32 47 C19 42 10 34 10 22 V9 Z" />
          <path className="ico-side" d="M32 2 L54 9 V22 C54 34 45 42 32 47 Z" />
          <g className="ico-mortar">
            <path d="M10.4 17 H53.6 M12.6 27 H51.4 M20 37 H44 M32 2 V8 M22 7 V17 M42 7 V17 M32 17 V27 M16 17 V27 M48 17 V27 M24 27 V37 M40 27 V37 M32 37 V46" />
          </g>
          <circle className="ico-lock" cx="32" cy="22" r="9" />
          <path className="ico-lockmark" d="M28.5 21 V18.8 a3.5 3.5 0 0 1 7 0 V21 M27.4 21 h9.2 v6.4 h-9.2 Z" />
        </>
      );
    case "firewall-flame":
      return (
        <>
          {slab(
            [[14, 17], [61, 17], [50, 25], [3, 25]],
            [[3, 25], [50, 25], [50, 43], [3, 43]],
            [[50, 25], [61, 17], [61, 35], [50, 43]],
          )}
          {[8, 14, 20, 26].map((x) => <rect key={x} className="ico-bays" x={x} y="33" width="4.6" height="5" rx="0.8" />)}
          <circle className="ico-uplight" cx="36" cy="35.5" r="1.7" />
          <circle className="ico-led" cx="42" cy="35.5" r="1.7" />
          <path className="ico-flame" d="M32 1 C34 7 42 9.500 42 17 C42 23 37.500 26 32 26 C26.500 26 22 23 22 17.500 C22 14 24 12 25.500 9.500 C26.500 11.500 27.500 12.500 29 13 C28.500 8.500 29.500 4 32 1 Z" />
          <path className="ico-flame-core" d="M32.500 14 C33.500 17 36.500 18 36.500 21 C36.500 23.500 34.500 25 32 25 C29.500 25 27.500 23.500 27.500 21 C27.500 19 29 18.500 30 17 C30.800 17.800 31.300 18 31.800 18 C31.500 16.500 31.700 15 32.500 14 Z" />
        </>
      );
    case "firewall-chassis":
      return (
        <>
          {slab(
            [[15, 2], [60, 2], [50, 9], [4, 9]],
            [[4, 9], [50, 9], [50, 46], [4, 46]],
            [[50, 9], [60, 2], [60, 39], [50, 46]],
          )}
          <rect className="ico-brick" x="7" y="12" width="40" height="13" />
          <g className="ico-mortar">
            <path d="M7 16.300 H47 M7 20.700 H47 M17 12 V16.300 M31 12 V16.300 M41 12 V16.300 M12 16.300 V20.700 M24 16.300 V20.700 M36 16.300 V20.700 M17 20.700 V25 M31 20.700 V25 M41 20.700 V25" />
          </g>
          {[28, 36.500].map((y) => (
            <g key={y}>
              <rect className="ico-bays" x="7" y={y} width="40" height="6.500" rx="0.8" />
              {[10, 16, 22, 28].map((x) => <rect key={x} className="ico-led" x={x} y={y + 2} width="4" height="2.500" rx="0.5" />)}
              <circle className="ico-uplight" cx="42" cy={y + 3.200} r="1.500" />
            </g>
          ))}
        </>
      );
    case "cloud":
      return (
        <path
          className="ico-cloud"
          d="M16 40 a10 10 0 0 1 -1 -20 a13 13 0 0 1 24 -7 a10 10 0 0 1 14 9 a9 9 0 0 1 -1 18 Z"
        />
      );
  }
}

/** A device symbol. Renders an `<svg>`, so it nests inside other SVG (pass x/y) or sits in HTML. */
export function DeviceIcon({
  kind,
  size = 48,
  x,
  y,
  className,
  title,
  badge,
}: {
  kind: IconKind;
  size?: number;
  x?: number;
  y?: number;
  className?: string;
  title?: string;
  badge?: Badge;
}) {
  return (
    <svg
      className={["device-icon", `ico-${kind}`, className]
        .filter(Boolean)
        .join(" ")}
      viewBox="0 0 64 48"
      width={size}
      height={(size * 48) / 64}
      x={x}
      y={y}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
    >
      <title>{title ?? ICON_LABEL[kind]}{badge && ` · ${BADGE_LABEL[badge]}`}</title>
      <Shape kind={kind} />
      {badge && <g data-badge={badge} transform="translate(54 38)" stroke="#fff" strokeWidth="2" strokeLinecap="round" fill="none">
        <circle r="9" fill={badge === "off" ? "#475569" : badge === "fault" ? "#bd302f" : "#047857"} />
        <path d={{off:"M0 -5V0 M-3 -3a4.5 4.5 0 1 0 6 0", fault:"M-3 -3l6 6M-3 3l6 -6",
          voip:"M-4 0l3 3 5 -6", wifi:"M-5 -2q5 -5 10 0 M-3 1q3 -3 6 0 M0 4h.1"}[badge]} />
      </g>}
    </svg>
  );
}
