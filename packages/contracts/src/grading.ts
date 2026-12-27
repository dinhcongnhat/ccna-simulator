import { z } from 'zod';
import { IdSchema, PortRefSchema } from './physical';

const Text = z.string().min(1).max(200);
const Address = z.string().min(3).max(45);
const Prefix = z.number().int().min(0).max(32);
const Vlan = z.number().int().min(1).max(4094);
const Port = z.number().int().min(1).max(65535);
const Group = z.number().int().min(0).max(4095);
const on = { device: IdSchema };

/**
 * Checks of the network itself, evaluated by the engine that runs it. They have the engine's own
 * shape, except that `device` and `from` are device ids of the lab instead of hostnames.
 */
export const NetworkCheckSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hostname'), ...on, name: Text }),
  z.object({ type: z.literal('interfaceIp'), ...on, interface: Text, prefix: Prefix, address: Address.optional(), network: Address.optional() }),
  z.object({ type: z.literal('vlan'), ...on, id: Vlan, name: Text.optional(), absent: z.boolean().optional() }),
  z.object({ type: z.literal('accessVlan'), ...on, interface: Text, vlan: Vlan }),
  z.object({ type: z.literal('trunk'), ...on, interface: Text, nativeVlan: Vlan.optional(), allowed: z.array(Vlan).max(4094).optional() }),
  z.object({ type: z.literal('stpRoot'), ...on, vlan: Vlan }),
  z.object({ type: z.literal('etherchannel'), ...on, group: z.number().int().min(1).max(64), bundled: z.number().int().min(1).max(16), protocol: z.enum(['lacp', 'pagp', 'on']).optional() }),
  z.object({ type: z.literal('route'), ...on, network: Address, prefix: Prefix, code: z.enum(['C', 'L', 'S', 'O', 'R', 'D', 'B', 'I']).optional(), nextHop: Address.optional(), absent: z.boolean().optional() }),
  z.object({ type: z.literal('ospfNeighbor'), ...on, neighbor: Address, state: z.enum(['FULL', '2WAY']).optional(), v3: z.boolean().optional() }),
  z.object({ type: z.literal('isisNeighbor'), ...on, neighbor: z.string().min(1).max(64), level: z.union([z.literal(1), z.literal(2)]).optional() }),
  z.object({ type: z.literal('eigrpNeighbor'), ...on, as: z.number().int().min(1).max(65535), neighbor: Address }),
  z.object({ type: z.literal('bgpNeighbor'), ...on, neighbor: Address, remoteAs: z.number().int().min(1).max(4_294_967_295).optional() }),
  z.object({ type: z.literal('bgpBestPath'), ...on, prefix: Text, via: Text }),
  z.object({ type: z.literal('hsrp'), ...on, interface: Text, group: Group, state: z.enum(['Active', 'Standby']).optional(), vip: Address.optional(), priority: z.number().int().min(0).max(255).optional(), preempt: z.boolean().optional(), track: Text.optional() }),
  z.object({ type: z.literal('vrrp'), ...on, interface: Text, group: Group, state: z.enum(['Master', 'Backup']).optional(), vip: Address.optional(), priority: z.number().int().min(0).max(255).optional() }),
  z.object({ type: z.literal('dhcpLease'), ...on, network: Address, prefix: Prefix, gateway: Address.optional() }),
  z.object({ type: z.literal('natStatic'), ...on, local: Address, global: Address }),
  z.object({ type: z.literal('natOverload'), ...on }),
  z.object({ type: z.literal('accessGroup'), ...on, interface: Text, direction: z.enum(['in', 'out']), acl: Text.optional() }),
  z.object({ type: z.literal('ntpSynced'), ...on, server: Address.optional(), stratum: z.number().int().min(1).max(15).optional() }),
  z.object({ type: z.literal('firewallZone'), ...on, interface: Text, zone: Text, level: z.number().int().min(0).max(100).optional() }),
  z.object({ type: z.literal('firewallPolicy'), ...on, zone: Text, protocol: z.enum(['tcp', 'udp', 'icmp']), from: Address, to: Address, port: Port.optional(), expect: z.enum(['allow', 'drop']), mapped: Address.optional() }),
  z.object({ type: z.literal('vpnTunnel'), ...on, peer: Address }),
  z.object({ type: z.literal('pppoeSession'), ...on, user: Text.optional() }),
  z.object({ type: z.literal('vpnUser'), ...on, user: Text.optional() }),
  z.object({ type: z.literal('track'), ...on, id: z.number().int().min(1).max(1000), state: z.enum(['up', 'down']).optional() }),
  z.object({ type: z.literal('failover'), ...on, role: z.enum(['active', 'standby']).optional() }),
  z.object({ type: z.literal('wlan'), ...on, ssid: Text, enabled: z.boolean().optional(), security: z.enum(['open', 'wpa2-psk', 'wpa3-sae', 'wpa2-enterprise']).optional(), vlan: z.number().int().min(0).max(4094).optional() }),
  z.object({ type: z.literal('apJoined'), ...on, controller: Text.optional() }),
  z.object({ type: z.literal('wirelessClient'), ...on, ssid: Text, network: Address.optional(), prefix: Prefix.optional() }),
  z.object({ type: z.literal('runningConfig'), ...on, contains: Text.optional(), lacks: Text.optional() }),
  z.object({ type: z.literal('ping'), from: IdSchema, to: Address, expect: z.enum(['success', 'fail']) }),
  z.object({ type: z.literal('connect'), from: IdSchema, to: Address, port: Port, expect: z.enum(['open', 'blocked']) }),
]);
export type NetworkCheck = z.infer<typeof NetworkCheckSchema>;

/**
 * Allowlisted, strictly typed grading check DSL — ZERO eval / dynamic JS execution.
 * Covers physical rack/cabling/patch/power checks AND live engine protocol checks.
 */
export const AcademyCheckSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('physicalPath'),
    from: PortRefSchema,
    to: PortRefSchema,
    via: z.array(IdSchema).default([]),
    expectConnected: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('portConnection'),
    a: PortRefSchema,
    b: PortRefSchema,
    media: z.string().optional(),
  }),
  z.object({
    type: z.literal('prohibitedConnection'),
    a: PortRefSchema,
    b: PortRefSchema.optional(),
  }),
  z.object({
    type: z.literal('rackPlacement'),
    deviceId: IdSchema,
    rackId: IdSchema.optional(),
    minU: z.number().int().min(1).optional(),
    maxU: z.number().int().max(52).optional(),
  }),
  z.object({
    type: z.literal('noRackOverlap'),
  }),
  z.object({
    type: z.literal('devicePower'),
    deviceId: IdSchema,
    powered: z.boolean(),
  }),
  z.object({
    type: z.literal('consoleConnected'),
    deviceId: IdSchema,
    fromDeviceId: IdSchema.optional(),
  }),
  z.object({
    type: z.literal('accessVlans'),
    ports: z.array(
      z.object({
        port: PortRefSchema,
        vlan: z.number().int().min(1).max(4094),
      }),
    ),
  }),
  z.object({
    type: z.literal('trunk'),
    port: PortRefSchema,
    allowedVlans: z.array(z.number().int().min(1).max(4094)).optional(),
    nativeVlan: z.number().int().min(1).max(4094).optional(),
  }),
  z.object({
    type: z.literal('routerOnAStick'),
    deviceId: IdSchema,
    portId: IdSchema,
    vlans: z.array(z.number().int().min(1).max(4094)).optional(),
  }),
  z.object({
    type: z.literal('interfaceStatus'),
    deviceId: IdSchema,
    portId: IdSchema,
    adminUp: z.boolean().optional(),
    operUp: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('stpPortRole'),
    deviceId: IdSchema,
    portId: IdSchema,
    vlan: z.number().int().min(1).max(4094),
    role: z.enum(['root', 'designated', 'alternate']),
  }),
  z.object({
    type: z.literal('ospfNeighbor'),
    deviceId: IdSchema,
    neighborRouterId: z.string(),
    state: z.enum(['FULL', '2WAY']).default('FULL'),
  }),
  z.object({
    type: z.literal('reachability'),
    from: IdSchema,
    toIpv4: z.string(),
    expectReachable: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('runningConfigContains'),
    deviceId: IdSchema,
    contains: z.string().min(1),
  }),
  z.object({
    type: z.literal('network'),
    check: NetworkCheckSchema,
  }),
]);

export type AcademyCheck = z.infer<typeof AcademyCheckSchema>;

export const AcademyObjectiveSchema = z.object({
  id: IdSchema,
  title: z.string().min(1).max(200).optional(),
  titleVi: z.string().min(1).max(200).optional(),
  points: z.number().min(0).max(1000).default(20),
  hint: z.string().max(400).optional(),
  check: AcademyCheckSchema,
});
export type AcademyObjective = z.infer<typeof AcademyObjectiveSchema>;

export const NormalizedObjectiveStatusSchema = z.enum([
  'pass',
  'fail',
  'partial',
  'unsupported',
  'error',
]);
export type NormalizedObjectiveStatus = z.infer<typeof NormalizedObjectiveStatusSchema>;

export const NormalizedObjectiveResultSchema = z.object({
  objectiveId: IdSchema,
  title: z.string(),
  status: NormalizedObjectiveStatusSchema,
  earned: z.number().min(0),
  max: z.number().min(0),
  observed: z.string(),
  hint: z.string().optional(),
});
export type NormalizedObjectiveResult = z.infer<typeof NormalizedObjectiveResultSchema>;
