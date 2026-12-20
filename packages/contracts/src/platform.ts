import { z } from 'zod';
import { IdSchema } from './physical';

export const UserRoleSchema = z.enum(['learner', 'instructor', 'editor', 'admin']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const ContentStatusSchema = z.enum(['draft', 'needs_review', 'published', 'withdrawn']);
export type ContentStatus = z.infer<typeof ContentStatusSchema>;

export const QuestionTypeSchema = z.enum([
  'single-choice',
  'multi-choice',
  'matching',
  'drag-drop',
  'order',
  'subnetting',
  'cli-output',
  'topology-based',
]);
export type QuestionType = z.infer<typeof QuestionTypeSchema>;

export const QuestionChoiceSchema = z.object({
  id: z.string().min(1).max(32),
  text: z.string().min(1).max(1000),
  explanation: z.string().max(1000).optional(),
});

export const QuestionTopologyNodeSchema = z.object({
  id: z.string().min(1).max(48),
  label: z.string().min(1).max(80),
  kind: z.enum(['router', 'switch', 'l3switch', 'pc', 'server', 'ap', 'wlc', 'firewall', 'cloud']),
  subtitle: z.string().max(160).optional(),
  x: z.number().min(0).max(800),
  y: z.number().min(0).max(500),
});
export type QuestionTopologyNode = z.infer<typeof QuestionTopologyNodeSchema>;

export const QuestionTopologyLinkSchema = z.object({
  from: z.string().min(1).max(48),
  to: z.string().min(1).max(48),
  fromLabel: z.string().max(64).optional(),
  toLabel: z.string().max(64).optional(),
  label: z.string().max(96).optional(),
  style: z.enum(['solid', 'dashed', 'serial', 'wireless']).default('solid'),
});
export type QuestionTopologyLink = z.infer<typeof QuestionTopologyLinkSchema>;

export const QuestionTopologyDiagramSchema = z.object({
  title: z.string().max(160).optional(),
  note: z.string().max(400).optional(),
  nodes: z.array(QuestionTopologyNodeSchema).min(1).max(24),
  links: z.array(QuestionTopologyLinkSchema).default([]),
});
export type QuestionTopologyDiagram = z.infer<typeof QuestionTopologyDiagramSchema>;

export const ImportQuestionItemSchema = z.object({
  externalId: z.string().min(1).max(128),
  type: QuestionTypeSchema,
  language: z.enum(['vi', 'en']).default('vi'),
  domainTag: z.string().min(1).max(64),
  objectiveTag: z.string().max(64).optional(),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('beginner'),
  stem: z.string().min(1).max(4000),
  cliExhibit: z.string().max(8000).optional(),
  topology: QuestionTopologyDiagramSchema.optional(),
  choices: z.array(QuestionChoiceSchema).default([]),
  correctChoiceIds: z.array(z.string()).default([]),
  numericAnswer: z.string().max(128).optional(),
  matchingPairs: z.array(z.object({ left: z.string(), right: z.string() })).optional(),
  orderedItems: z.array(z.string()).optional(),
  explanation: z.string().max(4000).default(''),
  tags: z.array(z.string()).default([]),
  references: z.array(z.string()).default([]),
  rightsStatus: z.string().min(1).max(128).default('original-academy'),
  status: ContentStatusSchema.default('draft'),
});
export type ImportQuestionItem = z.infer<typeof ImportQuestionItemSchema>;

export const QuestionImportPayloadSchema = z.object({
  schemaVersion: z.literal(1),
  source: z.string().min(1).max(256),
  rightsStatus: z.string().min(1).max(128),
  rightsConfirmedByAdmin: z.boolean().default(false),
  questions: z.array(ImportQuestionItemSchema).min(1).max(500),
});
export type QuestionImportPayload = z.infer<typeof QuestionImportPayloadSchema>;

/** Sanitized exam item sent to learners during an exam (NEVER includes answer keys or private explanations). */
export const ExamQuestionClientDtoSchema = z.object({
  questionId: IdSchema,
  revisionId: IdSchema,
  type: QuestionTypeSchema,
  domainTag: z.string(),
  stem: z.string(),
  cliExhibit: z.string().optional(),
  choices: z.array(z.object({ id: z.string(), text: z.string() })),
  matchingLeft: z.array(z.string()).optional(),
  matchingRightPool: z.array(z.string()).optional(),
  orderPool: z.array(z.string()).optional(),
});
export type ExamQuestionClientDto = z.infer<typeof ExamQuestionClientDtoSchema>;

export const GraderJobRequestSchema = z.object({
  submissionId: IdSchema,
  templateId: IdSchema,
  templateVersion: z.number().int().min(1),
  snapshotJson: z.string().min(2),
  /** Authoritative private objectives supplied by the API server, NEVER trusted from learner client. */
  objectives: z.array(z.unknown()),
  timeoutMs: z.number().int().min(1000).max(30_000).default(10_000),
});
export type GraderJobRequest = z.infer<typeof GraderJobRequestSchema>;
