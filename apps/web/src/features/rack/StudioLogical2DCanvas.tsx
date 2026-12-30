import {hardwareOver,dropHardware} from './hardwareDrop';
import { MonitorButton } from '../devices/pc/DesktopPreview';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Annotation } from '@ccna-sim/engine';
import {
  Background,
  ConnectionMode,
  Controls,
  Handle,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import type { CableMedia, ProjectedDevice, ProjectedLogicalLink } from '@ccna-sim/contracts';
import { ProjectedIcon, projectedChoices, projectedIcon } from '../../components/DeviceIcon';
import { AnnotationPanel, annotationNodes, annotationTypes, zoneAt, type AnnotationNode } from '../../components/canvas/Annotations';
import { edgeTypes, type CableEdge } from '../../components/canvas/CableEdge';
import { facing, layoutCables, type CableInput, type CableShape } from '../../components/canvas/cableLayout';
import { canvasFit, useCanvas, useShared } from '../../components/canvas/useCanvas';
import { cableTargets } from '@ccna-sim/lab-domain';
import { openPorts, useStudio, type CableChoice } from '../../state/studio';
import { CableInHand, PortCard, useCardKeys } from '../../components/canvas/PortCard';
import { connect } from './actions';
import { useUiPrefs } from '../../i18n/locale';
import { stackLine } from './messages';

type StudioNodeData = { device: ProjectedDevice };
type StudioNode = Node<StudioNodeData, 'studioDevice'>;

function StudioDeviceNode({ data, selected }: NodeProps<StudioNode>) {
  const d = data.device;
  return (
    <div
      className={`device-node ${d.category}${selected ? ' selected' : ''}${!d.powered ? ' power-off-node' : ''}`}
      data-testid={`studio2d-node-${d.id}`}
    >
      <Handle type="source" position={Position.Top} id="t" />
      <Handle type="source" position={Position.Bottom} id="b" />
      <Handle type="source" position={Position.Left} id="l" />
      <Handle type="source" position={Position.Right} id="r" />
      <span className="pc-monitor">
        <ProjectedIcon device={d} size={48} className="icon" />
        {d.powered && (d.category==='pc'||d.category==='laptop') && <MonitorButton name={d.hostname} open={()=>useStudio.getState().openGuiConfig(d.id,true)}/>}
      </span>
      <span className="name">{d.hostname}</span>
      {d.stack && <span className="stack-tag" title={stackLine(d.stack, useUiPrefs.getState().locale === 'vi')}>Stack {d.stack.number}</span>}
      {d.subtitle && <span className="addr">{d.subtitle}</span>}
      {d.placement && <span className="node-rack-pill">U{d.placement.startU}</span>}
    </div>
  );
}

const nodeTypes = { studioDevice: StudioDeviceNode, ...annotationTypes };
const FIT = canvasFit(true);

type StudioEdge = CableEdge & { data?: { link: ProjectedLogicalLink } };
type CanvasNode = StudioNode | AnnotationNode;

/**
 * Logical 2D Topology View backed by the exact same `LabSessionRuntime` as Rack 3D and Rack 2D.
 * Displays `via PP1` for passive patch-panel paths and enforces explicit segment choice when deleting multi-segment paths (A19).
 */
export const StudioLogical2DCanvas = memo(function StudioLogical2DCanvas({media}:{media:CableChoice}) {
  const project=useRef<((p:{x:number;y:number})=>{x:number;y:number})|null>(null);
  const locale = useUiPrefs((s) => s.locale);
  const {
    runtime,
    projection,
    selectedDeviceId,
    selectDevice,
    selectCable,
    openGuiConfig,
    dispatch,
    cableTool,
  } = useStudio(
    useShallow((s) => ({
      runtime: s.runtime,
      projection: s.projection,
      selectedDeviceId: s.selectedDeviceId,
      selectDevice: s.selectDevice,
      selectCable: s.selectCable,
      openGuiConfig: s.openGuiConfig,
      dispatch: s.dispatch,
      cableTool: s.cableTool,
    })),
  );

  const [pendingMultiDelete, setPendingMultiDelete] = useState<ProjectedLogicalLink | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Only show active network devices on the Logical 2D diagram (patch panels appear as `via PP1` badges on edges!)
  const activeDevices = useMemo(
    () => projection.devices.filter((d) => d.engineKind !== undefined),
    [projection.devices],
  );

  const setAnnotations = useCallback((annotations: Annotation[]) => dispatch({ type: 'annotations.set', annotations }), [dispatch]);
  const devices = useMemo(() => activeDevices.map((d) => ({ id: d.id, at: d.logicalPosition })), [activeDevices]);
  const view = useCanvas({
    devices,
    annotations: projection.annotations as Annotation[],
    selectedId: selectedDeviceId,
    onMove: (moves) => {
      const commands = [...moves].map(([deviceId, position]) => ({ type: 'device.moveLogical' as const, deviceId, position }));
      dispatch(commands.length === 1 ? commands[0]! : { type: 'batch', commands });
    },
    onAnnotations: setAnnotations,
  });
  const { rects, measured, moving, picked } = view;
  const change = useCallback(
    (id: string, patch: object) => setAnnotations((useStudio.getState().projection.annotations as Annotation[]).map((a) => (a.id === id ? { ...a, ...patch } : a))),
    [setAnnotations],
  );
  const shapes = useRef<ReadonlyMap<string, CableShape>>(new Map());

  const fresh = useMemo(() => {
    const devName = new Map(projection.devices.map((d) => [d.id, d.hostname]));
    const nodes: CanvasNode[] = [
      ...annotationNodes(view.annotations, picked, change),
      ...activeDevices.map((d): StudioNode => {
        const r = rects.get(d.id);
        return { id: d.id, type: 'studioDevice', position: { x: r?.x ?? 0, y: r?.y ?? 0 }, measured: measured.get(d.id), data: { device: d }, selected: picked.has(d.id) };
      }),
    ];
    const cables: CableInput[] = projection.logicalLinks.map((l) => ({
      id: l.pathId,
      a: l.sourceDeviceId,
      b: l.targetDeviceId,
      la: l.isWirelessAir ? '' : l.sourceNativeName,
      lb: l.isWirelessAir ? '' : l.targetNativeName,
      mid: l.isWirelessAir
        ? l.wirelessLabel
        : [
            l.viaPatchPanels.length > 0 ? `via ${l.viaPatchPanels.map((id) => devName.get(id) ?? id).join('→')}` : undefined,
            l.channelGroup,
            l.blockedVlans.length > 0 ? `STP blk VLAN ${l.blockedVlans.join(',')}` : undefined,
            l.errDisabled ? 'err-disabled' : undefined,
          ]
            .filter(Boolean)
            .join(' · '),
    }));
    shapes.current = layoutCables(rects, cables, moving ? shapes.current : undefined);
    const edges: StudioEdge[] = projection.logicalLinks.map((l) => {
      const [ra, rb] = [rects.get(l.sourceDeviceId), rects.get(l.targetDeviceId)];
      const [sourceHandle, targetHandle] = ra && rb ? facing(ra, rb) : (['b', 't'] as const);
      return {
        id: l.pathId,
        type: 'cable',
        source: l.sourceDeviceId,
        target: l.targetDeviceId,
        sourceHandle,
        targetHandle,
        data: {
          link: l,
          shape: shapes.current.get(l.pathId),
          lights: [l.sourceLight, l.targetLight],
          title: `${l.sourceNativeName} ↔ ${l.targetNativeName}`,
        },
        className: [
          l.isWirelessAir ? 'link-air' : l.isStack ? 'link-stack' : `cable-${l.cable}`,
          !l.up ? (l.isStack && l.sourceLight === 'blocked' ? 'stack-joining' : 'link-down') : l.blockedVlans.length > 0 ? 'link-blocked' : l.channelGroup ? 'link-up link-bundled' : 'link-up',
        ]
          .filter(Boolean)
          .join(' '),
      };
    });

    return { nodes, edges };
  }, [activeDevices, projection.devices, projection.logicalLinks, rects, measured, moving, view.annotations, picked, change]);
  const nodes = useShared(fresh.nodes);
  const edges = useShared(fresh.edges);
  const alone = picked.size === 1 ? activeDevices.find((d) => picked.has(d.id)) : undefined;

  // Cabling: a click on a device shows its ports, a port gives a cable, and the next device takes its other end.
  const [openId, setOpenId] = useState<string>();
  const opened = activeDevices.find((d) => d.id === openId);
  const source = cableTool.active ? cableTool.source : undefined;
  const closeCard = () => setOpenId(undefined);
  const { holdCable, startCableTool, stopCableTool, clickPortInCableMode } = useStudio.getState();
  // Without a card Esc belongs to the studio, which puts the cable away.
  useCardKeys(Boolean(opened), false, closeCard, stopCableTool);
  const far = opened && source && opened.id !== source.deviceId ? source : undefined;
  const candidates = useMemo(() => openPorts({ runtime, projection, cableTool }), [runtime, projection, cableTool]);
  const ports = opened?.ports
    .filter((p) => (cableTool.active && media !== 'auto' ? p.media.includes(media) : p.role === 'network'))
    .map((p) => ({
      id: p.id,
      label: p.label,
      group: p.cage ? p.cage.toUpperCase() : p.role === 'network' ? 'RJ45' : p.role,
      peer: p.cabled ? (p.peerSummary ?? '') || p.label : undefined,
      fits: p.supported && !p.cabled && (!far || candidates.has(`${opened.id}::${p.id}`)),
      title: p.unsupportedReason ?? p.nativeName ?? p.label,
    }));
  const pickPort = (portId: string) => {
    if (!opened) return;
    const ref = { deviceId: opened.id, portId };
    if (far) {
      if (clickPortInCableMode(ref)?.ok) closeCard();
      return;
    }
    // Another port of the same device: the cable starts there instead.
    if (!cableTool.active || cableTool.held) holdCable(ref);
    else startCableTool(media, cableTool.repeat, ref);
    closeCard();
  };

  const handleEdgeDeleteRequest = (link: ProjectedLogicalLink) => {
    if (link.isWirelessAir || link.segmentIds.length === 0) return;
    if (link.segmentIds.length === 1) {
      dispatch({ type: 'cable.disconnect', cableId: link.segmentIds[0]! });
      return;
    }
    // A19: Multi-segment path through patch panel -> ask user explicitly which segment(s) to remove!
    setPendingMultiDelete(link);
    dialogRef.current?.showModal();
  };

  return (
    <div className="s2d-wrap" data-testid="studio-logical-2d">
      <ReactFlow
        proOptions={{ hideAttribution: true }}
        onInit={flow=>{project.current=flow.screenToFlowPosition}}
        onDragOver={e=>hardwareOver(e,false)}
        onDrop={e=>{
          const p=project.current?.({x:e.clientX,y:e.clientY});
          if(p)dropHardware(e,undefined,{x:Math.round(p.x-48),y:Math.round(p.y-40)});
        }}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        connectionMode={ConnectionMode.Loose}
        onNodeClick={(_, n) => {
          if (n.type !== 'studioDevice') return;
          setOpenId(n.id);
          if (!source) selectDevice(n.id);
        }}
        onNodeDragStart={closeCard}
        className={source ? 'cabling' : undefined}
        onNodeDoubleClick={(_, n) => {
          if (n.type !== 'studioDevice' || source) return;
          closeCard();
          selectDevice(n.id);
          openGuiConfig(n.id,true);
        }}
        onPaneClick={(e) => {
          closeCard();
          if (source) return;
          const p = project.current?.({ x: e.clientX, y: e.clientY });
          const zone = p && zoneAt(view.annotations, p.x, p.y);
          if (zone) return view.pick([zone.id]);
          selectDevice(undefined);
          selectCable(undefined);
        }}
        onNodesChange={view.onNodesChange}
        onNodesDelete={(ns) => {
          const gone = new Set(ns.filter((n) => n.type !== 'studioDevice').map((n) => n.id));
          if (gone.size) setAnnotations(view.annotations.filter((a) => !gone.has(a.id)));
        }}
        onBeforeDelete={async (what) => ({ ...what, nodes: what.nodes.filter((n) => n.type !== 'studioDevice') })}
        onConnect={(conn) => {
          if (!conn.source || !conn.target) return;
          if (media === 'auto') {
            const state = runtime.currentPhysical;
            const free = projection.devices.find((d) => d.id === conn.source)?.ports.filter((p) => p.role === 'network' && p.supported && !p.cabled);
            for (const p of free ?? []) {
              const a = { deviceId: conn.source, portId: p.id };
              const hit = [...cableTargets(state, a).keys()].find((k) => k.startsWith(`${conn.target}::`));
              if (hit) return void connect(a, { deviceId: conn.target, portId: hit.split('::')[1]! });
            }
            return;
          }
          const devA = projection.devices.find((d) => d.id === conn.source);
          const devB = projection.devices.find((d) => d.id === conn.target);
          const freeA = devA?.ports.find((p) => p.media.includes(media) && p.supported && !p.cabled);
          const freeB = devB?.ports.find((p) => p.media.includes(media) && p.supported && !p.cabled);
          if (!freeA || !freeB) return;
          dispatch({
            type: 'cable.connect',
            cableId: `c-${Date.now().toString(36)}`,
            a: { deviceId: conn.source, portId: freeA.id },
            b: { deviceId: conn.target, portId: freeB.id },
            media,
            label: `${devA?.hostname}-${devB?.hostname}`,
          });
        }}
        onEdgeClick={(_, edge) => {
          const link = edge.data?.link;
          if (link?.segmentIds[0]) selectCable(link.segmentIds[0]);
        }}
        onEdgesDelete={(es) => {
          for (const e of es) {
            if (e.data?.link) handleEdgeDeleteRequest(e.data.link);
          }
        }}
        deleteKeyCode="Delete"
        fitView
        fitViewOptions={FIT}
      >
        <Background />
        <Controls />
        <AnnotationPanel
          items={projection.annotations as Annotation[]}
          picked={picked}
          rects={rects}
          device={alone && { id: alone.id, icon: projectedIcon(alone), icons: projectedChoices(alone), choose: (icon) => dispatch({ type: 'device.icon', deviceId: alone.id, icon }) }}
          onChange={setAnnotations}
          pick={view.pick}
        />
        {nodes.length > 8 && <MiniMap pannable zoomable />}
        <Panel position="bottom-right" className="cable-legend">
          <details>
          <summary>{locale === 'vi' ? 'Chú thích' : 'Legend'}</summary>
          <span className="lg-lights">
            <i className="port-dot up" /> up <i className="port-dot blocked" /> STP blocking{' '}
            <i className="port-dot down" /> down
          </span>
          </details>
        </Panel>
        {source && rects.has(source.deviceId) && <CableInHand from={rects.get(source.deviceId)!} to={far && rects.get(opened!.id)} />}
        {opened && ports && (
          <PortCard
            key={opened.id}
            id={opened.id}
            name={opened.hostname}
            icon={<ProjectedIcon device={opened} size={20} />}
            rects={rects}
            second={Boolean(far)}
            vi={locale === 'vi'}
            ports={ports}
            onPick={pickPort}
            onDrop={setOpenId}
            onClose={closeCard}
          />
        )}
      </ReactFlow>

      {/* A19: Explicit multi-segment path disconnect confirmation dialog */}
      <dialog
        ref={dialogRef}
        className="academy-dialog"
        aria-labelledby="multi-del-title"
        onClose={() => setPendingMultiDelete(null)}
      >
        {pendingMultiDelete && (
          <div className="dialog-body">
            <h3 id="multi-del-title">
              {locale === 'vi'
                ? 'Đường nối đi qua Patch Panel (nhiều đoạn cáp)'
                : 'Multi-segment patch panel path'}
            </h3>
            <p className="muted">
              {locale === 'vi'
                ? `Đường kết nối ${pendingMultiDelete.sourceNativeName} ↔ ${pendingMultiDelete.targetNativeName} gồm ${pendingMultiDelete.segmentIds.length} đoạn cáp vật lý. Chọn đoạn cáp bạn muốn rút để không ảnh hưởng tủ Rack:`
                : `This logical link traverses ${pendingMultiDelete.segmentIds.length} physical cable segments. Choose which segment(s) to unplug:`}
            </p>
            <div className="dialog-segment-list">
              {pendingMultiDelete.segmentIds.map((segId) => {
                const seg = projection.cables.find((c) => c.id === segId);
                return (
                  <button
                    key={segId}
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      dispatch({ type: 'cable.disconnect', cableId: segId });
                      dialogRef.current?.close();
                    }}
                  >
                    {locale === 'vi' ? 'Chỉ rút đoạn' : 'Unplug only'}: {seg?.label || segId} (
                    {seg?.a.deviceId}:{seg?.a.portId} ↔ {seg?.b.deviceId}:{seg?.b.portId})
                  </button>
                );
              })}
            </div>
            <div className="dialog-actions">
              <button
                type="button"
                className="btn-danger"
                onClick={() => {
                  dispatch({ type: 'cable.disconnectMany', cableIds: pendingMultiDelete.segmentIds });
                  dialogRef.current?.close();
                }}
              >
                {locale === 'vi' ? 'Rút toàn bộ các đoạn trên đường này' : 'Disconnect entire path'}
              </button>
              <button type="button" onClick={() => dialogRef.current?.close()}>
                {locale === 'vi' ? 'Hủy' : 'Cancel'}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
});
