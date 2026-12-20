import { describe, expect, it } from 'vitest';
import { LabSessionRuntime } from '@ccna-sim/lab-runtime';
import { evaluateSubmissionAuthoritatively } from '../src';

describe('@ccna-sim/grader authoritative server grading', () => {
  it('grades equivalent valid configs identically, ignores client-tampered objectives, and rejects arbitrary non-DSL checks (A14, A15)', () => {
    const rt = LabSessionRuntime.createVerticalSliceDemo('exam-sub-1');
    const serverPrivateObjectives = structuredClone(rt.currentObjectives);

    // Learner solves using abbreviated equivalent CLI syntax (not exact command string!)
    for (const line of [
      'en',
      'conf t',
      'vlan 10',
      'vlan 20',
      'int g0/1',
      'sw mode trunk',
      'sw trunk allowed vlan 10,20',
      'int g0/2',
      'sw mode access',
      'sw access vlan 10',
      'int g0/3',
      'sw mode access',
      'sw access vlan 20',
      'end',
    ]) {
      rt.execute({ type: 'cli.execute', deviceId: 'sw1', sessionId: 'console', line });
    }
    for (const line of [
      'en',
      'conf t',
      'int g0/0',
      'no shut',
      'int g0/0.10',
      'encap dot1q 10',
      'ip addr 192.168.10.1 255.255.255.0',
      'int g0/0.20',
      'encap dot1q 20',
      'ip addr 192.168.20.1 255.255.255.0',
      'end',
    ]) {
      rt.execute({ type: 'cli.execute', deviceId: 'r1', sessionId: 'console', line });
    }

    // Tamper with snapshot's client objectives (client strips objectives hoping for auto-pass!)
    const tamperedSnapshot = rt.exportSnapshot();
    tamperedSnapshot.objectives = [];

    const outcome = evaluateSubmissionAuthoritatively({
      submissionId: 'sub-001',
      templateId: 'rack-vlan-vertical-slice',
      templateVersion: 1,
      snapshotJson: JSON.stringify(tamperedSnapshot),
      objectives: serverPrivateObjectives,
      timeoutMs: 10_000,
    });

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.report.mode).toBe('authoritative-exam');
      expect(outcome.report.passed).toBe(true);
      expect(outcome.report.earnedPoints).toBe(100);
      // Authoritative exam mode must never leak practice hints!
      expect(outcome.report.results.every((r) => r.hint === undefined)).toBe(true);
    }

    // Negative check: reject arbitrary/unlisted check type (no eval / arbitrary JS)
    const badDsl = evaluateSubmissionAuthoritatively({
      submissionId: 'sub-bad',
      templateId: 'rack-vlan-vertical-slice',
      templateVersion: 1,
      snapshotJson: JSON.stringify(tamperedSnapshot),
      objectives: [{ id: 'evil', points: 100, check: { type: 'evalJs', code: 'process.exit(1)' } }],
      timeoutMs: 10_000,
    });
    expect(badDsl.ok).toBe(false);
    if (!badDsl.ok) expect(badDsl.code).toBe('INVALID_OBJECTIVE_DSL');
  });
});
