import type {
  GatewaySettings,
  NotificationItem,
  Prediction,
  RoadmapDraft,
  RoadmapInput,
  RoadmapTask,
  Student,
  TaskKind,
  VerificationInput,
} from '../types'

const pause = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms))
const id = (prefix: string): string => `${prefix}-${Math.random().toString(36).slice(2, 9)}`
const today = new Date('2026-08-28T12:00:00')
const iso = (offset: number): string => new Date(today.getTime() + offset * 86_400_000).toISOString().slice(0, 10)

const predictionHistory: Prediction[] = [
  { id: 'p-1', date: '2026-08-25', percentage: 76, marks: 38, dataStatus: 'Teacher verified', subject: 'Mathematics' },
  { id: 'p-2', date: '2026-07-28', percentage: 73, marks: 36.5, dataStatus: 'Teacher verified', subject: 'Mathematics' },
  { id: 'p-3', date: '2026-06-26', percentage: 69, marks: 34.5, dataStatus: 'Teacher verified', subject: 'Mathematics' },
  { id: 'p-4', date: '2026-05-29', percentage: 67, marks: 33.5, dataStatus: 'Teacher verified', subject: 'Mathematics' },
]

const students: Student[] = [
  {
    id: 'student-aanya',
    name: 'Aanya Sharma',
    initials: 'AS',
    className: 'BCA · Section B',
    semester: 'Semester 4',
    prediction: predictionHistory[0],
    weakAreas: ['Calculus applications', 'Timed problem solving', 'Trigonometry'],
  },
  {
    id: 'student-rohan',
    name: 'Rohan Mehta',
    initials: 'RM',
    className: 'BCA · Section B',
    semester: 'Semester 4',
    prediction: { id: 'p-r', date: '2026-08-25', percentage: 64, marks: 32, dataStatus: 'Awaiting verification', subject: 'Mathematics' },
    weakAreas: ['Database joins', 'Query optimization'],
  },
  {
    id: 'student-noor',
    name: 'Noor Khan',
    initials: 'NK',
    className: 'BCA · Section B',
    semester: 'Semester 4',
    prediction: { id: 'p-n', date: '2026-08-25', percentage: 82, marks: 41, dataStatus: 'Teacher verified', subject: 'Mathematics' },
    weakAreas: ['Advanced problem sets'],
  },
]

let activeTasks: RoadmapTask[] = [
  { id: 'task-1', day: 1, title: 'Diagnose calculus gaps', description: 'Solve the 10-question diagnostic and note patterns in missed questions.', subject: 'Mathematics', type: 'Quiz', priority: 'High', estimatedMinutes: 25, dueDate: iso(0), resources: ['Calculus diagnostic', 'Formula sheet'], status: 'verified', marks: 9, submission: 'Diagnostic quiz submitted.' },
  { id: 'task-2', day: 2, title: 'Chain rule practice', description: 'Work through the guided examples, then solve five mixed questions.', subject: 'Mathematics', type: 'Practice', priority: 'High', estimatedMinutes: 35, dueDate: iso(1), resources: ['Guided examples', 'Mixed worksheet'], status: 'needs-revision', feedback: 'Show your working for questions 3–5, then resubmit.' },
  { id: 'task-3', day: 3, title: 'Timed applications set', description: 'Complete the applications set in one focused 30-minute session.', subject: 'Mathematics', type: 'Practice', priority: 'Medium', estimatedMinutes: 30, dueDate: iso(2), resources: ['Applications set'], status: 'submitted', submission: 'Completed all eight questions and attached my working.' },
  { id: 'task-4', day: 4, title: 'Revision notes', description: 'Create one-page revision notes for the formulas used this week.', subject: 'Mathematics', type: 'Study', priority: 'Medium', estimatedMinutes: 25, dueDate: iso(3), resources: ['Revision template'], status: 'not-started' },
  { id: 'task-5', day: 5, title: 'Weekly checkpoint', description: 'Take a short checkpoint quiz to consolidate the week.', subject: 'Mathematics', type: 'Quiz', priority: 'High', estimatedMinutes: 20, dueDate: iso(4), resources: ['Checkpoint quiz'], status: 'not-started' },
]

let drafts: RoadmapDraft[] = [{
  id: 'roadmap-1',
  title: 'Maths momentum · Week 1',
  studentId: 'student-aanya',
  subject: 'Mathematics',
  durationDays: 10,
  source: 'AI Gateway',
  state: 'published',
  tasks: activeTasks,
  createdAt: '2026-08-25',
}]

let notifications: NotificationItem[] = [
  { id: 'notice-1', title: 'Chain rule practice needs revision', detail: 'Your teacher left clear guidance so you can resubmit with your working.', time: '18 min ago', unread: true },
  { id: 'notice-2', title: 'Your prediction data is verified', detail: 'Mathematics assessment data was checked by Ms. Iyer.', time: 'Yesterday', unread: true },
  { id: 'notice-3', title: 'New roadmap task unlocked', detail: 'Timed applications set is ready when you are.', time: '2 days ago', unread: false },
]

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T

function buildTasks(input: RoadmapInput): RoadmapTask[] {
  const concepts = ['Understand the foundation', 'Guided practice', 'Retrieval sprint', 'Mixed problem set', 'Weekly checkpoint', 'Reflect and reinforce', 'Targeted correction', 'Exam-style practice', 'Confidence review', 'Final consolidation']
  return Array.from({ length: Math.min(input.durationDays, 10) }, (_, index) => ({
    id: id('task'),
    day: index + 1,
    title: `${concepts[index]} · ${input.weakAreas[index % input.weakAreas.length] ?? input.subject}`,
    description: `A focused ${input.minutesPerDay}-minute session designed around ${input.weakAreas[index % input.weakAreas.length] ?? input.subject}.`,
    subject: input.subject,
    type: (['Study', 'Practice', 'Practice', 'Quiz'][index % 4] as TaskKind),
    priority: index < 3 ? 'High' : index < 7 ? 'Medium' : 'Low',
    estimatedMinutes: input.minutesPerDay,
    dueDate: iso(index),
    resources: ['Teacher-curated guide', 'Practice worksheet'],
    status: 'not-started',
  }))
}

function parseGatewayDraft(raw: string, input: RoadmapInput): RoadmapDraft {
  const cleaned = raw.replace(/```json|```/gi, '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('The AI response did not contain the expected roadmap JSON.')
  const candidate: unknown = JSON.parse(cleaned.slice(start, end + 1))
  if (!candidate || typeof candidate !== 'object') throw new Error('The AI response was not a roadmap object.')
  const record = candidate as { title?: unknown; tasks?: unknown }
  if (!Array.isArray(record.tasks) || record.tasks.length === 0) throw new Error('The AI response did not include any usable tasks.')
  const tasks = record.tasks.slice(0, 10).map((task, index): RoadmapTask => {
    if (!task || typeof task !== 'object') throw new Error('One of the generated tasks was not valid.')
    const item = task as { title?: unknown; description?: unknown; type?: unknown; priority?: unknown; estimatedMinutes?: unknown; resources?: unknown }
    if (typeof item.title !== 'string' || typeof item.description !== 'string') throw new Error('A generated task is missing a title or description.')
    const type: TaskKind = ['Study', 'Quiz', 'Assignment', 'Practice'].includes(String(item.type)) ? item.type as TaskKind : 'Study'
    const priority = ['High', 'Medium', 'Low'].includes(String(item.priority)) ? item.priority as 'High' | 'Medium' | 'Low' : 'Medium'
    return {
      id: id('task'), day: index + 1, title: item.title, description: item.description, subject: input.subject,
      type, priority, estimatedMinutes: typeof item.estimatedMinutes === 'number' ? item.estimatedMinutes : input.minutesPerDay,
      dueDate: iso(index), resources: Array.isArray(item.resources) ? item.resources.filter((resource): resource is string => typeof resource === 'string') : [], status: 'not-started',
    }
  })
  return { id: id('draft'), title: typeof record.title === 'string' ? record.title : `${input.subject} practice roadmap`, studentId: input.studentId, subject: input.subject, durationDays: input.durationDays, source: 'AI Gateway', state: 'draft', tasks, createdAt: iso(0) }
}

async function callPersonalGateway(input: RoadmapInput, settings: GatewaySettings): Promise<RoadmapDraft> {
  const format = '{"title":"string","tasks":[{"title":"string","description":"string","type":"Study|Quiz|Assignment|Practice","priority":"High|Medium|Low","estimatedMinutes":30,"resources":["string"]}]}'
  const prompt = `Return JSON only matching ${format}. Create a ${input.durationDays}-day ${input.subject} roadmap for a student predicted at ${input.prediction}%. Focus on: ${input.weakAreas.join(', ')}. Each session lasts ${input.minutesPerDay} minutes.`
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  let url = ''
  let body: Record<string, unknown> = {}
  if (settings.provider === 'openai') {
    url = 'https://api.openai.com/v1/chat/completions'
    headers.Authorization = `Bearer ${settings.apiKey}`
    body = { model: settings.model || 'gpt-4o-mini', temperature: 0.4, messages: [{ role: 'user', content: prompt }] }
  } else {
    url = 'https://api.anthropic.com/v1/messages'
    headers['x-api-key'] = settings.apiKey
    headers['anthropic-version'] = '2023-06-01'
    body = { model: settings.model || 'claude-3-5-haiku-latest', max_tokens: 1600, messages: [{ role: 'user', content: prompt }] }
  }
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) })
  const payload: unknown = await response.json()
  if (!response.ok) throw new Error('The AI Gateway could not create a draft. Check your provider, key, model, and browser network access.')
  const text = settings.provider === 'openai'
    ? ((payload as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0]?.message?.content)
    : ((payload as { content?: Array<{ text?: unknown }> }).content?.[0]?.text)
  if (typeof text !== 'string') throw new Error('The AI Gateway returned an unexpected response format.')
  return parseGatewayDraft(text, input)
}

export const studyPathService = {
  async getStudent(): Promise<Student> { await pause(220); return clone(students[0]) },
  async getStudents(): Promise<Student[]> { await pause(240); return clone(students) },
  async getPredictionHistory(): Promise<Prediction[]> { await pause(260); return clone(predictionHistory) },
  async getTasks(): Promise<RoadmapTask[]> { await pause(180); return clone(activeTasks) },
  async getRoadmaps(): Promise<RoadmapDraft[]> { await pause(200); return clone(drafts) },
  async getNotifications(): Promise<NotificationItem[]> { await pause(150); return clone(notifications) },
  async markNotificationsRead(): Promise<void> { notifications = notifications.map((notice) => ({ ...notice, unread: false })); await pause(120) },
  async generateRoadmapDraft(input: RoadmapInput, settings: GatewaySettings): Promise<RoadmapDraft> {
    await pause(950)
    const draft = settings.provider === 'mock' || !settings.apiKey ? { id: id('draft'), title: `${input.subject} recovery roadmap`, studentId: input.studentId, subject: input.subject, durationDays: input.durationDays, source: 'AI Gateway' as const, state: 'draft' as const, tasks: buildTasks(input), createdAt: iso(0) } : await callPersonalGateway(input, settings)
    drafts = [draft, ...drafts]
    return clone(draft)
  },
  async saveDraft(draft: RoadmapDraft): Promise<RoadmapDraft> { const index = drafts.findIndex((item) => item.id === draft.id); if (index >= 0) drafts[index] = clone(draft); else drafts = [clone(draft), ...drafts]; await pause(250); return clone(draft) },
  async publishRoadmap(idToPublish: string): Promise<RoadmapDraft> { const draft = drafts.find((item) => item.id === idToPublish); if (!draft) throw new Error('This draft is no longer available.'); draft.state = 'published'; activeTasks = clone(draft.tasks); notifications = [{ id: id('notice'), title: 'A new roadmap is ready', detail: 'Your teacher published a reviewed learning roadmap.', time: 'Now', unread: true }, ...notifications]; await pause(300); return clone(draft) },
  async discardRoadmap(idToDiscard: string): Promise<void> { drafts = drafts.filter((item) => item.id !== idToDiscard); await pause(170) },
  async createTask(task: Omit<RoadmapTask, 'id' | 'day' | 'status'>): Promise<RoadmapTask> { const newTask: RoadmapTask = { ...task, id: id('task'), day: activeTasks.length + 1, status: 'not-started' }; activeTasks = [...activeTasks, newTask]; await pause(180); return clone(newTask) },
  async updateTask(task: RoadmapTask): Promise<RoadmapTask> { activeTasks = activeTasks.map((item) => item.id === task.id ? clone(task) : item); drafts = drafts.map((roadmap) => ({ ...roadmap, tasks: roadmap.tasks.map((item) => item.id === task.id ? clone(task) : item) })); await pause(170); return clone(task) },
  async reorderTask(taskId: string, direction: -1 | 1): Promise<RoadmapTask[]> { const index = activeTasks.findIndex((task) => task.id === taskId); const target = index + direction; if (index < 0 || target < 0 || target >= activeTasks.length) return clone(activeTasks); const next = [...activeTasks]; [next[index], next[target]] = [next[target], next[index]]; activeTasks = next.map((task, order) => ({ ...task, day: order + 1 })); await pause(130); return clone(activeTasks) },
  async submitTask(taskId: string, submission: string): Promise<RoadmapTask> { const task = activeTasks.find((item) => item.id === taskId); if (!task) throw new Error('The task could not be found.'); task.status = 'submitted'; task.submission = submission; task.feedback = undefined; await pause(250); return clone(task) },
  async verifyTask(taskId: string, input: VerificationInput): Promise<RoadmapTask> { const task = activeTasks.find((item) => item.id === taskId); if (!task) throw new Error('The task could not be found.'); task.status = input.status; task.feedback = input.feedback; task.marks = input.marks; await pause(260); return clone(task) },
}
