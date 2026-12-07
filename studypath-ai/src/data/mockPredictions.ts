import type { Prediction } from '../types/index'

export const demoPrediction: Prediction = {
  id: 'p_1',
  studentId: 's_rahul',
  predictedPct: 72.4,
  predictedMarks: 36.2,
  maxMarks: 50,
  modelVersion: 'E46_V1',
  featureSetVersion: 'v3',
  dataStatus: 'unverified',
  verifiedDataUsed: false,
  factors: {
    attendancePct: 84,
    assessmentAvg: 76,
    assignmentAvg: 81,
    quizAvg: 68,
    laboratory: 79,
    internalAssessment: 74,
  },
  createdAt: new Date('2026-08-28T09:00:00Z').toISOString(),
}
