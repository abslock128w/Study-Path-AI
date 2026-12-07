export type Role = 'student' | 'class-teacher' | 'subject-teacher' | 'admin'

export type DataStatus = 'Teacher verified' | 'Awaiting verification'
export type TaskStatus = 'not-started' | 'submitted' | 'verified' | 'needs-revision'
export type TaskKind = 'Study' | 'Quiz' | 'Assignment' | 'Practice'

export interface Prediction {
  id: string
  date: string
  percentage: number
  marks: number
  dataStatus: DataStatus
  subject: string
}

export interface Student {
  id: string
  name: string
  initials: string
  className: string
  semester: string
  prediction: Prediction
  weakAreas: string[]
}

export interface RoadmapTask {
  id: string
  day: number
  title: string
  description: string
  subject: string
  type: TaskKind
  priority: 'High' | 'Medium' | 'Low'
  estimatedMinutes: number
  dueDate: string
  resources: string[]
  status: TaskStatus
  feedback?: string
  marks?: number
  submission?: string
}

export interface RoadmapDraft {
  id: string
  title: string
  studentId: string
  subject: string
  durationDays: number
  source: 'AI Gateway' | 'Manual'
  state: 'draft' | 'published'
  tasks: RoadmapTask[]
  createdAt: string
}

export interface RoadmapInput {
  studentId: string
  subject: string
  prediction: number
  weakAreas: string[]
  minutesPerDay: number
  durationDays: number
}

export interface GatewaySettings {
  provider: 'mock' | 'openai' | 'anthropic'
  apiKey: string
  model: string
}

export interface NotificationItem {
  id: string
  title: string
  detail: string
  time: string
  unread: boolean
}

export interface VerificationInput {
  status: 'submitted' | 'verified' | 'needs-revision'
  feedback: string
  marks?: number
}
