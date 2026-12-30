import { useNori } from '../features/nori/store';
import {useUiPrefs} from '../i18n/locale';
import { MonitorButton } from "../features/devices/pc/DesktopPreview";
import {deviceMime,readDeviceDrop} from "./SandboxToolbar";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  Background,
  ConnectionMode,
  Controls,
  Handle,
  Panel,
  Position,
  ReactFlow,
  type ReactFlowInstance,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import {
  LightweightAp,
  Pc,
  Switch,
  PORT_TYPES,
  Router,
  WirelessController,
  shortName,
  typeOfPort,
  type CableType,
  type Device,
  type Interface,
} from "@ccna-sim/engine";
import { cablePorts, takesCable, useNetwork } from "../state/network";
import { AddModule } from "./ConnectPortsModal";
import { CableInHand, PortCard, useCardKeys } from "./canvas/PortCard";
import { conditionsLabel } from "./LinkConditionsForm";
import { DeviceIcon, ICON_LABEL, iconChoices, iconKindOf, badgeOf, type IconKind } from "./DeviceIcon";
import { AnnotationPanel, annotationNodes, annotationTypes, zoneAt, type AnnotationNode } from "./canvas/Annotations";
import { edgeTypes, type CableEdge, type PortLight } from "./canvas/CableEdge";
import { facing, layoutCables, type CableInput, type CableShape } from "./canvas/cableLayout";
import { canvasFit, useCanvas, useShared } from "./canvas/useCanvas";

/** The small grey line under a node's name. */
function subtitle(d: Device): string | undefined {
  if (d instanceof LightweightAp)
    return d.controller
      ? `joined ${d.controller.name}`
      : d.nic.ip && !d.apipa
        ? "not joined"
        : "no IP";
  if (d instanceof WirelessController)
    return d.management.ip ? d.management.ip.address : "no mgmt IP";
  if (d instanceof Pc) {
    const addr = d.nic.ip;
    const v6 = d.nic.ipv6?.addresses[0];
    if (d.wifi && !d.wifi.connected) return "Wi-Fi off";
    const dialled = d.remote.dialSession?.local;
    if (dialled) return `${dialled} PPPoE`;
    return addr
      ? `${addr.address}/${addr.prefix}`
      : v6
        ? `${v6.address}/${v6.prefix}`
        : "no IP";
  }
  return undefined;
}

type CanvasNode = DeviceNode | AnnotationNode;
/** What is drawn of a device, as plain values: the engine changes a device in place, so the object itself never looks different. */
type DeviceLook = { kind: Device["kind"]; icon: IconKind; badge: ReturnType<typeof badgeOf>; name: string; sub?: string; open?: (id: string) => void };
type DeviceNode = Node<DeviceLook, "device">;

function look(d: Device, open?: (id: string) => void): DeviceLook {
  const icon = iconKindOf(d);
  return { kind: d.kind, icon, badge: badgeOf(d), name: d.hostname, sub: subtitle(d), open: d.powered && (icon === "pc" || icon === "laptop") ? open : undefined };
}

function DeviceNodeView({ id, data: { kind, icon, badge, name, sub, open }, selected }: NodeProps<DeviceNode>) {
  return (
    <div
      className={`device-node ${kind}${selected ? " selected" : ""}`}
      title={ICON_LABEL[icon]}
    >
      <Handle type="source" position={Position.Top} id="t" />
      <Handle type="source" position={Position.Bottom} id="b" />
      <Handle type="source" position={Position.Left} id="l" />
      <Handle type="source" position={Position.Right} id="r" />
      <span className="pc-monitor">
        <DeviceIcon kind={icon} badge={badge} size={52} className="icon" />
        {open && <MonitorButton name={name} open={()=>open(id)}/>}
      </span>
      <span className="name">{name}</span>
      {sub && <span className="addr">{sub}</span>}
    </div>
  );
}

const nodeTypes = { device: DeviceNodeView, ...annotationTypes };

function light(i: Interface): PortLight {
  if (!i.isUp) return "down";
  return blockedVlans(i).length > 0 ? "blocked" : "up";
}

export const CABLE_LABEL: Record<CableType, string> = {
  straight: "Copper straight-through",
  crossover: "Copper crossover",
  "sfp-dac": "SFP · DAC",
  "fiber-sm": "Fiber SM",
  "fiber-mm": "Fiber MM",
};

/** VLANs spanning tree discards in on this end of a cable. */
function blockedVlans(i: Interface): number[] {
  const d = i.device;
  return d instanceof Switch ? d.stp.blockedVlans(d.logicalOf(i)) : [];
}

/** "Po1" when the port is bundled into an EtherChannel. */
function channel(i: Interface): string | undefined {
  return i.bundled && i.channelGroup ? `Po${i.channelGroup.id}` : undefined;
}

export const TopologyCanvas = memo(function TopologyCanvas({ onOpenGui, readOnly=false, visible=true }: { visible?:boolean; readOnly?:boolean; onOpenGui?: (deviceId: string) => void }) {
  const {
    topology,
    positions,
    annotations,
    setAnnotations,
    setIcon,
    version,
    selectedId,
    capture,
    select,
    requestConnect,
    disconnect,
    removeDevice,
    move,
    openCapture,
    cable,
    connectPorts,
    addPorts,
  } = useNetwork(
    useShallow((s) => ({
      topology: s.topology,
      positions: s.positions,
      annotations: s.annotations,
      setAnnotations: s.setAnnotations,
      setIcon: s.setIcon,
      version: s.version,
      selectedId: s.selectedId,
      capture: s.capture,
      select: s.select,
      requestConnect: s.requestConnect,
      disconnect: s.disconnect,
      removeDevice: s.removeDevice,
      move: s.move,
      openCapture: s.openCapture,
      cable: s.cable,
      connectPorts: s.connectPorts,
      addPorts: s.addPorts,
    })),
  );

  const vi = useUiPrefs(s=>s.locale==='vi');
  const canvas = useRef<ReactFlowInstance<CanvasNode, CableEdge> | null>(null);
  const fit = useMemo(() => canvasFit(!readOnly), [readOnly]);
  // React Flow measures a hidden mobile panel as zero. Fit only when it becomes visible.
  useEffect(() => {
    if (!visible || !window.matchMedia('(max-width:960px)').matches) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => { void canvas.current?.fitView(fit); });
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, topology, fit]);
  // The lab grid changes when a pane opens, closes or is resized. Reframe the
  // viewport after layout settles without touching device coordinates or zooming on typing.
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el?.closest('.layout.lab')) return;
    let timer: number;
    const observer = new ResizeObserver(([entry]) => {
      clearTimeout(timer);
      if (!entry?.contentRect.width || !entry.contentRect.height) return;
      timer = window.setTimeout(() => void canvas.current?.fitView(fit),100);
    });
    observer.observe(el);
    return () => {observer.disconnect(); clearTimeout(timer)};
  }, [topology, fit]);
  // The capture list takes its room from the bottom of the diagram, where the computers usually are.
  // Closing it moves nothing: the next click is often on a device.
  const captureOpen = useRef(capture.open);
  useEffect(() => {
    const opened = capture.open && !captureOpen.current;
    captureOpen.current = capture.open;
    if (!opened) return;
    const timer = window.setTimeout(() => void canvas.current?.fitView(fit), 120);
    return () => clearTimeout(timer);
  }, [capture.open, fit]);
  // Nori takes its room from the side: the diagram it talks about stays whole.
  const noriOpen = useNori((s) => s.open);
  const noriWas = useRef(noriOpen);
  useEffect(() => {
    const opened = noriOpen && !noriWas.current;
    noriWas.current = noriOpen;
    if (!opened) return;
    const timer = window.setTimeout(() => void canvas.current?.fitView(fit), 120);
    return () => clearTimeout(timer);
  }, [noriOpen, fit]);
  const lastSize = useRef(topology.devices.size);
  const lastTopology = useRef(topology);
  const placedByDrop = useRef(false);
  const deviceCount = topology.devices.size;
  useEffect(() => {
    // Clicks append nodes below the diagram. Keep the current viewport for precise drops.
    // Another network, such as a lab that has loaded, may have as many devices as the one before it.
    if (lastTopology.current !== topology || (deviceCount > lastSize.current && !placedByDrop.current)) {
      void canvas.current?.fitView(fit);
    }
    lastTopology.current = topology;
    lastSize.current = deviceCount;
    placedByDrop.current = false;
  }, [deviceCount, topology, fit]);

  const devices = useMemo(
    () => [...topology.devices.values()].map((d) => ({ id: d.id, at: positions.get(d.id) ?? { x: 0, y: 0 } })),
    // `version` is the signal that positions changed inside the same map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [topology, positions, version],
  );
  const view = useCanvas({
    devices,
    annotations,
    selectedId,
    onMove: (moves) => {
      for (const [id, at] of moves) if (topology.devices.has(id)) move(id, at);
      useNetwork.getState().touch(false);
    },
    onAnnotations: setAnnotations,
  });
  const { rects, measured, moving, picked } = view;
  const change = useCallback(
    (id: string, patch: object) => setAnnotations(useNetwork.getState().annotations.map((a) => (a.id === id ? { ...a, ...patch } : a))),
    [setAnnotations],
  );
  const shapes = useRef<ReadonlyMap<string, CableShape>>(new Map());

  const fresh = useMemo(() => {
    const nodes: CanvasNode[] = [
      ...annotationNodes(view.annotations, picked, change),
      ...[...topology.devices.values()].map((d): DeviceNode => {
        const r = rects.get(d.id);
        return {
          id: d.id,
          type: "device",
          position: { x: r?.x ?? 0, y: r?.y ?? 0 },
          measured: measured.get(d.id),
          data: look(d, onOpenGui),
          selected: picked.has(d.id),
        };
      }),
    ];
    const cables: CableInput[] = [];
    const edges: CableEdge[] = topology.links.map((l) => {
      const up = l.a.isUp && l.b.isUp;
      const vlans = up
        ? [...new Set([...blockedVlans(l.a), ...blockedVlans(l.b)])].sort(
            (x, y) => x - y,
          )
        : [];
      const blocked = vlans.length > 0;
      const po = channel(l.a) ?? channel(l.b);
      const errDisabled = l.a.errDisabled ?? l.b.errDisabled;
      cables.push({
        id: l.id,
        a: l.a.device.id,
        b: l.b.device.id,
        la: shortName(l.a.name),
        lb: shortName(l.b.name),
        mid: [
          po,
          blocked && `STP blocks VLAN ${vlans.join(", ")}`,
          errDisabled && "err-disabled",
          conditionsLabel(l.conditions),
        ]
          .filter(Boolean)
          .join(" · "),
      });
      return {
        id: l.id,
        type: "cable",
        data: {
          lights: [light(l.a), light(l.b)],
          title: `${CABLE_LABEL[l.cable]}: ${l.a.fullName} to ${l.b.fullName}`,
        },
        source: l.a.device.id,
        target: l.b.device.id,
        className: [
          `cable-${l.cable}`,
          !up
            ? "link-down"
            : blocked
              ? "link-blocked"
              : po
                ? "link-up link-bundled"
                : "link-up",
          capture.open && capture.link === l.id && "link-captured",
        ]
          .filter(Boolean)
          .join(" "),
      };
    });
    // Wi-Fi: a dashed line from each associated laptop to its AP. Clicking it captures that AP's air.
    for (const d of topology.devices.values()) {
      const bss = d instanceof Pc && d.wifi?.connected ? d.wifi.bss : undefined;
      if (!bss) continue;
      const ap = bss.radio.device;
      const id = `air:${ap.id}:${d.id}`;
      cables.push({ id, a: d.id, b: ap.id, la: "", lb: "", mid: `${bss.wlan.ssid} · ch ${bss.channel}` });
      edges.push({
        id,
        type: "cable",
        data: {},
        source: d.id,
        target: ap.id,
        className: [
          "link-air",
          capture.open && capture.link === `air:${ap.id}` && "link-captured",
        ]
          .filter(Boolean)
          .join(" "),
        deletable: false,
      });
    }
    shapes.current = layoutCables(rects, cables, moving ? shapes.current : undefined);
    for (const e of edges) {
      e.data!.shape = shapes.current.get(e.id);
      // The cable is drawn from its own spot; the handles only tell the canvas which sides it joins.
      const [ra, rb] = [rects.get(e.source), rects.get(e.target)];
      if (ra && rb) [e.sourceHandle, e.targetHandle] = facing(ra, rb);
    }
    return { nodes, edges };
    // `version` is the signal that engine state changed underneath the same topology object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topology, version, rects, measured, moving, view.annotations, picked, capture, onOpenGui, change]);
  const nodes = useShared(fresh.nodes);
  const edges = useShared(fresh.edges);

  // Cabling: a click on a device shows its ports, a port gives a cable, and the next device takes its other end.
  const [work, setWork] = useState<{ open?: string; from?: { id: string; port: string } }>({});
  const source = work.from && topology.devices.get(work.from.id)?.interfaces.find((i) => i.name === work.from!.port && !i.link);
  const opened = readOnly || !work.open ? undefined : topology.devices.get(work.open);
  const closeCard = () => setWork((w) => ({ from: w.from }));
  const letGo = () => setWork({});
  useCardKeys(Boolean(opened), Boolean(source), closeCard, letGo);
  const far = opened && source && opened !== source.device ? source : undefined;
  const pickPort = (port: string) => {
    if (!opened) return;
    if (!far) setWork({ from: { id: opened.id, port } });
    else if (connectPorts(far.device.id, far.name, opened.id, port)) letGo();
  };

  const alone = picked.size === 1 ? topology.devices.get([...picked][0]!) : undefined;
  return (
    <ReactFlow
      proOptions={{ hideAttribution: true }}
      ref={host}
      minZoom={0.08}
      onInit={(flow) => { canvas.current = flow; }}
      onDragOver={e=>{if(e.dataTransfer.types.includes(deviceMime)){e.preventDefault();e.dataTransfer.dropEffect='copy'}}}
      onDrop={e=>{
        const drop=readDeviceDrop(e.dataTransfer);
        if (readOnly || !drop || !canvas.current) return;
        e.preventDefault();
        const p = canvas.current.screenToFlowPosition({ x: e.clientX, y: e.clientY });
        placedByDrop.current = true;
        useNetwork.getState().addDevice(drop.kind,{x:Math.round(p.x-48),y:Math.round(p.y-40)},{ports:drop.ports,nic:drop.nic});
      }}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      connectionMode={ConnectionMode.Loose}
      onNodeClick={(_, n) => {
        if (n.type !== "device") return;
        if (!readOnly) setWork((w) => ({ from: source && w.from, open: n.id }));
        // With a cable in hand it is the port that is wanted, not another console.
        if (!source) select(n.id);
      }}
      onNodeDragStart={closeCard}
      onNodeDoubleClick={(_, n) => {
        if (n.type !== "device" || source) return;
        closeCard();
        select(n.id);
        onOpenGui?.(n.id);
      }}
      onPaneClick={(e) => {
        closeCard();
        if (source) return;
        const p = canvas.current?.screenToFlowPosition({ x: e.clientX, y: e.clientY });
        const zone = p && zoneAt(view.annotations, p.x, p.y);
        if (zone) view.pick([zone.id]);
        else select(undefined);
      }}
      onNodesChange={view.onNodesChange}
      nodesConnectable={!readOnly}
      nodesDraggable={!readOnly}
      onConnect={(c) => !readOnly && requestConnect(c.source, c.target)}
      onNodesDelete={(ns) => {
        if (readOnly) return;
        const gone = new Set(ns.filter((n) => n.type !== "device").map((n) => n.id));
        if (gone.size) setAnnotations(annotations.filter((a) => !gone.has(a.id)));
        for (const n of ns) if (n.type === "device") removeDevice(n.id);
      }}
      className={source ? "cabling" : undefined}
      onEdgeClick={(_, e) =>
        !source && openCapture(
          e.id.startsWith("air:")
            ? e.id.split(":").slice(0, 2).join(":")
            : e.id,
        )
      }
      onEdgesDelete={(es) => !readOnly && es.forEach((e) => disconnect(e.id))}
      deleteKeyCode={readOnly?null:"Delete"}
      fitView
      fitViewOptions={fit}
    >
      <Background />
      <Controls showInteractive={!readOnly} />
      {!readOnly && <AnnotationPanel
        items={annotations}
        picked={picked}
        rects={rects}
        device={alone && { id: alone.id, icon: iconKindOf(alone), icons: iconChoices(alone), choose: (icon) => setIcon(alone.id, icon) }}
        onChange={setAnnotations}
        pick={view.pick}
      />}
      <Panel
        position="bottom-right"
        className="cable-legend"
      >
        <details>
        <summary>{vi?'Chú thích':'Legend'}</summary>
        <svg width="34" height="10" aria-hidden>
          <line x1="2" y1="5" x2="32" y2="5" className="lg-straight" />
        </svg>
        RJ45 · {vi?'Cáp thẳng':'Straight-through'}
        <svg width="34" height="10" aria-hidden>
          <line x1="2" y1="5" x2="32" y2="5" className="lg-crossover" />
        </svg>
        {vi?'Cáp chéo':'Crossover'}
        <span className="wire-key sm">SM</span><span className="wire-key mm">MM</span><span className="wire-key dac">DAC</span>
        <span className="lg-lights">
          <i className="port-dot up" /> up <i className="port-dot blocked" />{" "}
          STP blocking <i className="port-dot down" /> down
        </span>
        </details>
      </Panel>
      {source && rects.has(source.device.id) && <CableInHand from={rects.get(source.device.id)!} to={far && rects.get(opened!.id)} />}
      {source && (
        <Panel position="top-center" className="cable-hint">
          <span role="status">
            <b>{source.device.hostname} {shortName(source.name)}</b> → {far ? (vi ? "chọn cổng để cắm" : "choose the port") : vi ? "bấm thiết bị cần nối" : "click the other device"}
          </span>
          <button type="button" data-testid="cable-let-go" onClick={letGo}>{vi ? "Bỏ dây" : "Let go"} <kbd>Esc</kbd></button>
        </Panel>
      )}
      {opened && (
        <PortCard
          key={opened.id}
          id={opened.id}
          name={opened.hostname}
          icon={<DeviceIcon kind={iconKindOf(opened)} size={20} />}
          rects={rects}
          second={Boolean(far)}
          vi={vi}
          ports={cablePorts(opened).map(({ iface, peer }) => ({
            id: iface.name,
            label: shortName(iface.name),
            group: PORT_TYPES[typeOfPort(iface)].label,
            peer,
            fits: takesCable(iface, cable, far),
            title: iface.name,
          }))}
          onPick={pickPort}
          onDrop={(id) => setWork((w) => ({ ...w, open: id }))}
          onClose={closeCard}
        >
          {(opened instanceof Switch || opened instanceof Router) && !cablePorts(opened).some((p) => takesCable(p.iface, cable, far)) && (
            <AddModule device={opened} onAdd={(count, type) => addPorts(opened.id, count, type)} />
          )}
        </PortCard>
      )}
    </ReactFlow>
  );
});
