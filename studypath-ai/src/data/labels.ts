import type { PerformanceFactors } from '../types/index'

export const factorLabels: Record<keyof PerformanceFactors, string> = {
  attendancePct: 'Attendance',
  assessmentAvg: 'Assessment Average',
  assignmentAvg: 'Assignment Average',
  quizAvg: 'Quiz Average',
  laboratory: 'Laboratory',
  internalAssessment: 'Internal Assessment',
}
