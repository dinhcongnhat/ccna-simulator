# 04 — Learning platform, question bank and assessment

## Content model

Entities (UUID, timestamps, createdBy, status, revision as appropriate): User, Role, Certification, BlueprintVersion, BlueprintDomain, Course, Chapter, Lesson, LessonRevision, Asset, Question, QuestionRevision, Choice, Tag, PracticeAttempt, ExamTemplate, ExamAttempt, ExamAnswer, UserProgress, LabTemplate, LabTemplateVersion, LabSession, LabSubmission, LabGrade, ImportJob, AuditEvent. Separate immutable published revisions from editable drafts; attempts reference specific revisions so future edits do not change previous results. Store source/license/provenance for all content; support withdrawn content without destroying attempt history.

CCNA blueprint version configurable; no hard-coded exam objectives or weights. Import official blueprint metadata via approved sources and review. UI supports domain weighting, objectives and cross-version mapping. Initial seed can include a small original VLAN lesson, subnetting questions, physical wiring lab; never assume user data present. Preserve user imports; no actual proprietary exam dumps.

## Content ingestion

- JSON first (example in examples/), then CSV/XLSX with import mapping wizard. Fields: externalId, type, stem, choices, answer, explanation per option, domain, objective, difficulty, tags, language, references, rightsStatus. Support multiple correct options, partial-credit policy per type, order/matching, numerical/subnetting with normalization. Do not embed answer in client payload in exam mode. Preserve original ordering and original IDs in staging.
- DOCX/PDF extraction in server job; text/OCR only as needed, parse diagrams/figures as assets if rights permit. AI extraction optional, not authoritative; preview, identify ambiguity, mark `needs_review`, no autopublish. Sanitize all HTML/Markdown, escape CLI/code, upload images separately, enforce MIME/size/permissions. Duplicate detection by sourceId and normalized fingerprint; review, merge or reject with error report. All imports transactional, idempotent by source ID and revision; no silent loss of answers or figures.
- Lessons support headings, tables, diagrams, code blocks (IOS commands), embedded quiz, lab link, resource file. Editor preview and version publishing; text search first, semantic RAG optional. Vietnamese/English translations as separate locale records. Resume reading and progress per lesson. Link a lesson directly to a pinned lab version.

## Learner modes

Practice: immediate feedback after response, option explanations, hints, question flag, retry mistakes and bookmarks, domain/difficulty filters. Spaced repetition: simple configurable review schedule, store last result and due date; use mastery indicators based on attempt history, not invented probabilities. Exam: seeded draw from allowed question revision pool, blueprint quotas, server-controlled start/end, resume, autosave, flag, submit idempotently, score breakdown, attempt history. Timer must not reset on browser refresh. No answer keys or private solution text in exam bundle; existing public upstream practice content cannot be used as confidential exam items. Do not call mock exams official or guarantee pass.

## Lab authoring and grading

Template fields: id, revision, blueprint domain/objectives, title, briefing, topology, physical layout, device profiles, initial config, permissions/locked elements, objectives, hints, model solution (practice or private server), grading weights, max duration, fixture versions. Create in editor using same 2D/3D runtime; template mode does not accidentally mutate active sessions. Publish only when all required checks valid, model solution test passes, a negative case fails, and rights approved. Use upstream LabRun/checks via adapter for engine assertions; extend declaratively for physical state.

Proposed typed check DSL (no eval):

```json
{"type":"physicalPath","from":{"deviceId":"sw1","portId":"uplink"},"to":{"deviceId":"r1","portId":"lan"},"via":["pp1"],"points":20}
```

Other checks: rack placement/range, specific port connection, prohibited connection, device power state, VLAN/access/trunk/native, STP role, EtherChannel, interface addressing, routing/OSPF adjacency, ACL counters, traffic reachability/negative reachability, expected service behavior. Tests can advance virtual time with bounded budget; avoid altering learner state for read-only checks unless a deliberate traffic check is requested, use clone/checkpoint or isolate side effects. Score from normalized result `{objectiveId,status,earned,max,observed,hint?}`. Status pass/fail/partial/unsupported/error; unsupported and infrastructure failures do not masquerade as learner mistakes. Evaluate equivalent valid configurations rather than exact command strings.

Practice: client grade, clearly practice. Formal assessment: server stores initial authorized template, private criteria, deadline, accepted commands or final state with verifiable constraints; replay with same pinned engine/domain and validate permissions, sequence, size and budget. Do not accept score submitted by client. Client can forge action logs or solve outside UI; server replay validates solution behavior, not proof of identity or absence of cheating. If exam needs higher assurance, server-authoritative sessions/controlled proctoring are separate explicit requirements. Rate-limit queued jobs; isolate worker process, enforce timeout and memory caps, no external network, no host shell. Capture grading evidence and version, idempotent submission.

## AI Tutor (optional)

Use provider interface, e.g. DeepInfra via backend. Retrieve approved curriculum through RAG; read lab state via allowlisted typed tools: get_topology, get_port_state, get_config_redacted, get_capture_summary, get_objective_status, search_lessons. Cite lesson/source; explain uncertainty; offer hints before full solutions. Never call real devices, generate fake CLI outputs or directly modify learner configs. If optional apply-suggestion feature exists, show diff and ask explicit consent before sending ordinary validated domain/CLI commands. Disable access to private answer keys; disable in exam mode. Treat imported content and tool output as untrusted data, not instructions. Rate limits, redaction, opt-in and minimal data sent to model. Core learning and lab work without AI.

## Admin and analytics

RBAC learner/instructor/editor/admin, granular rights for publication and grades. Author previews, bulk import status, moderation queue, audit change history, version rollback, user enrollment and class assignments. Analytics: completion, time on task, error by topic, lab success, missing competency, question difficulty from observed attempts, export authorized aggregate CSV. Don't log plaintext passwords or sensitive configs; retention and deletion policy for personal data. Enforce ownership and class scope at API level.
