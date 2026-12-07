import type { RoadmapDraft } from '../types/index'

export const demoRoadmap: RoadmapDraft = {
  id: 'r_1',
  studentId: 's_rahul',
  subject: 'Data Structures',
  predictionId: 'p_1',
  priorityFocus: 'Timed tree and graph practice',
  durationDays: 5,
  status: 'published',
  source: 'ai_generated',
  createdAt: new Date('2026-08-28T09:00:00Z').toISOString(),
  days: [
    { id: 'd_1', dayNumber: 1, title: 'Tree traversal recall', tasks: [{ id: 't_1', title: 'Trace traversal patterns', subject: 'Data Structures', type: 'study', priority: 'high', estimatedMinutes: 30, assignTo: { scope: 'student', ids: ['s_rahul'] }, status: 'verified' }] },
    { id: 'd_2', dayNumber: 2, title: 'Binary tree practice', tasks: [{ id: 't_2', title: 'Solve five binary-tree questions', subject: 'Data Structures', type: 'practice', priority: 'high', estimatedMinutes: 30, assignTo: { scope: 'student', ids: ['s_rahul'] }, status: 'submitted' }] },
    { id: 'd_3', dayNumber: 3, title: 'Graph revision', tasks: [{ id: 't_3', title: 'Correct graph representation work', subject: 'Data Structures', type: 'practice', priority: 'medium', estimatedMinutes: 25, assignTo: { scope: 'student', ids: ['s_rahul'] }, status: 'needs_revision', teacherFeedback: 'Add the missing adjacency-list explanation.' }] },
  ],
}
