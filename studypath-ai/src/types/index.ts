export type Role = 'student' | 'class_teacher' | 'subject_teacher' | 'admin'

export interface PerformanceFactors {
  attendancePct: number
  assessmentAvg: number
  assignmentAvg: number
  quizAvg: number
  laboratory: number
  internalAssessment: number
}

export interface Prediction {
  id: string
  studentId: string
  predictedPct: number
  predictedMarks: number
  maxMarks: number
  modelVersion: 'E46_V1'
  featureSetVersion: string
  dataStatus: 'verified' | 'unverified'
  verifiedDataUsed: boolean
  factors: PerformanceFactors
  createdAt: string
}

export type TaskStatus = 'not_started' | 'submitted' | 'verified' | 'needs_revision'

export interface RoadmapTask {
  id: string
  title: string
  description?: string
  subject: string
  type: 'study' | 'quiz' | 'assignment' | 'practice'
  priority: 'low' | 'medium' | 'high'
  estimatedMinutes: number
  dueDate?: string
  resources?: string[]
  assignTo: { scope: 'student' | 'selected' | 'class'; ids: string[] }
  status: TaskStatus
  teacherFeedback?: string
  marks?: { awarded: number; outOf: number }
}

export interface RoadmapDay {
  id: string
  dayNumber: number
  title: string
  tasks: RoadmapTask[]
}

export interface RoadmapDraft {
  id: string
  studentId: string
  subject: string
  predictionId: string
  priorityFocus: string
  durationDays: number
  days: RoadmapDay[]
  status: 'draft' | 'published'
  source: 'manual' | 'ai_generated'
  createdAt: string
}
