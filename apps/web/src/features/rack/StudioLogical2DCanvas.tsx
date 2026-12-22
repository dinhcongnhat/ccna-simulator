import {hardwareOver,dropHardware} from './hardwareDrop';
import { MonitorButton } from '../devices/pc/Desktop';
import { useMemo, useRef, useState } from 'react';
import {
  Background,
  BaseEdge,
  ConnectionMode,
  Controls,
  Handle,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  getBezierPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import type { CableMedia, ProjectedDevice, ProjectedLogicalLink } from '@ccna-sim/contracts';
import { ProjectedIcon } from '../../components/DeviceIcon';
import { cableTargets } from '@ccna-sim/lab-domain';
import { useStudio, type CableChoice } from '../../state/studio';
import { connect } from './actions';
import { useUiPrefs } from '../../i18n/locale';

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
      {d.subtitle && <span className="addr">{d.subtitle}</span>}
      {d.placement && <span className="node-rack-pill">U{d.placement.startU}</span>}
    </div>
  );
}

const nodeTypes = { studioDevice: StudioDeviceNode };

type StudioEdgeData = {
  link: ProjectedLogicalLink;
  title: string;
};
type StudioEdge = Edge<StudioEdgeData, 'studioCable'>;

function lightAt(x: number, y: number, side: Position): [number, number] {
  const d = 11;
  if (side === Position.Top) return [x, y - d];
  if (side === Position.Bottom) return [x, y + d];
  if (side === Position.Left) return [x - d, y];
  return [x + d, y];
}

function StudioCableEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  label,
  style,
}: EdgeProps<StudioEdge>) {
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const [ax, ay] = lightAt(sourceX, sourceY, sourcePosition);
  const [bx, by] = lightAt(targetX, targetY, targetPosition);
  const la = data?.link.sourceLight ?? 'down';
  const lb = data?.link.targetLight ?? 'down';

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        label={label}
        labelX={labelX}
        labelY={labelY}
        labelShowBg
        labelBgPadding={[4, 2]}
        labelBgBorderRadius={4}
        style={style}
        interactionWidth={18}
      />
      <circle className={`port-light ${la}`} cx={ax} cy={ay} r={4.5}>
        <title>{la}</title>
      </circle>
      <circle className={`port-light ${lb}`} cx={bx} cy={by} r={4.5}>
        <title>{lb}</title>
      </circle>
    </>
  );
}

const edgeTypes = { studioCable: StudioCableEdge };

function pickHandles(a: { x: number; y: number }, b: { x: number; y: number }): [string, string] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dy) >= Math.abs(dx)) return dy > 0 ? ['b', 't'] : ['t', 'b'];
  return dx > 0 ? ['r', 'l'] : ['l', 'r'];
}

/**
 * Logical 2D Topology View backed by the exact same `LabSessionRuntime` as Rack 3D and Rack 2D.
 * Displays `via PP1` for passive patch-panel paths and enforces explicit segment choice when deleting multi-segment paths (A19).
 */
export function StudioLogical2DCanvas({media}:{media:CableChoice}) {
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
  } = useStudio();

  const [pendingMultiDelete, setPendingMultiDelete] = useState<ProjectedLogicalLink | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Only show active network devices on the Logical 2D diagram (patch panels appear as `via PP1` badges on edges!)
  const activeDevices = useMemo(
    () => projection.devices.filter((d) => d.engineKind !== undefined),
    [projection.devices],
  );

  const { nodes, edges } = useMemo(() => {
    const posMap = new Map(activeDevices.map((d) => [d.id, d.logicalPosition]));
    const devName = new Map(projection.devices.map((d) => [d.id, d.hostname]));

    const nodes: StudioNode[] = activeDevices.map((d) => ({
      id: d.id,
      type: 'studioDevice',
      position: d.logicalPosition,
      data: { device: d },
      selected: d.id === selectedDeviceId,
    }));

    const edges: StudioEdge[] = projection.logicalLinks.map((l) => {
      const pa = posMap.get(l.sourceDeviceId) ?? { x: 0, y: 0 };
      const pb = posMap.get(l.targetDeviceId) ?? { x: 0, y: 0 };
      const [sh, th] = pickHandles(pa, pb);
      const viaNames = l.viaPatchPanels.map((id) => devName.get(id) ?? id);
      const blocked = l.blockedVlans.length > 0;
      const label = l.isWirelessAir
        ? l.wirelessLabel
        : [
            `${l.sourceNativeName} – ${l.targetNativeName}`,
            viaNames.length > 0 ? `via ${viaNames.join('→')}` : undefined,
            l.channelGroup,
            blocked ? `STP blk VLAN ${l.blockedVlans.join(',')}` : undefined,
            l.errDisabled ? 'err-disabled' : undefined,
          ]
            .filter(Boolean)
            .join(' · ');

      return {
        id: l.pathId,
        type: 'studioCable',
        source: l.sourceDeviceId,
        target: l.targetDeviceId,
        sourceHandle: sh,
        targetHandle: th,
        label,
        data: {
          link: l,
          title: `${l.sourceNativeName} ↔ ${l.targetNativeName}`,
        },
        className: [
          l.isWirelessAir ? 'link-air' : `cable-${l.cable}`,
          !l.up ? 'link-down' : blocked ? 'link-blocked' : l.channelGroup ? 'link-up link-bundled' : 'link-up',
        ]
          .filter(Boolean)
          .join(' '),
      };
    });

    return { nodes, edges };
  }, [activeDevices, projection.devices, projection.logicalLinks, selectedDeviceId]);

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
        onNodeClick={(_, n) => selectDevice(n.id)}
        onNodeDoubleClick={(_, n) => {
          selectDevice(n.id);
          openGuiConfig(n.id,true);
        }}
        onPaneClick={() => {
          selectDevice(undefined);
          selectCable(undefined);
        }}
        onNodesChange={(changes) => {
          for (const c of changes) {
            if (c.type === 'position' && c.position && !c.dragging) {
              dispatch({ type: 'device.moveLogical', deviceId: c.id, position: c.position });
            }
          }
        }}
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
        fitViewOptions={{ padding: 0.25 }}
      >
        <Background />
        <Controls />
        {nodes.length > 8 && <MiniMap pannable zoomable />}
        <Panel position="bottom-right" className="cable-legend" aria-label="Legend">
          <span className="lg-lights">
            <i className="port-dot up" /> up <i className="port-dot blocked" /> STP blocking{' '}
            <i className="port-dot down" /> down
          </span>
        </Panel>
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
}
