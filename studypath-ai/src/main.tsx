import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import gsap from 'gsap'
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bell, BookOpen, Bot, BrainCircuit, CalendarDays,
  Check, CheckCircle2, ChevronRight, CircleAlert, ClipboardCheck, Clock3, FileCheck2, FileText,
  Flag, GraduationCap, LayoutDashboard, LineChart as LineChartIcon, LockKeyhole, Menu, MoreHorizontal,
  Plus, RotateCcw, Route, Search, Send, Settings2, ShieldCheck, Sparkles, Trash2, Users, X,
} from 'lucide-react'
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { studyPathService } from './services/mockService'
import type { GatewaySettings, NotificationItem, RoadmapDraft, RoadmapTask, Role, Student, TaskKind, TaskStatus } from './types'
import type { Role as AuthRole } from './types/index'
import { permissions, useAuthStore } from './store/authStore'
import './styles.css'

type Page = string
type ToastState = { message: string; tone?: 'success' | 'error' } | null

const roleNames: Record<Role, string> = {
  student: 'Student', 'class-teacher': 'Class Teacher', 'subject-teacher': 'Subject Teacher', admin: 'Administrator',
}

const authToShellRole: Record<AuthRole, Role> = {
  student: 'student', class_teacher: 'class-teacher', subject_teacher: 'subject-teacher', admin: 'admin',
}

const shellToAuthRole: Record<Role, AuthRole> = {
  student: 'student', 'class-teacher': 'class_teacher', 'subject-teacher': 'subject_teacher', admin: 'admin',
}

const navigation: Record<Role, string[]> = {
  student: ['Dashboard', 'My Subjects', 'Performance', 'Predictions', 'AI Roadmap', 'Tasks', 'Learning Resources', 'Analytics', 'Notifications', 'Profile', 'Settings'],
  'class-teacher': ['Dashboard', 'Students', 'Subjects', 'Performance', 'Predictions', 'Roadmaps', 'Verification', 'Analytics', 'Reports', 'Notifications'],
  'subject-teacher': ['Dashboard', 'My Subjects', 'Students', 'Performance', 'Predictions', 'Roadmaps', 'Task Management', 'Verification', 'Analytics', 'Reports'],
  admin: ['Dashboard', 'Users', 'Students', 'Teachers', 'Classes', 'Branches', 'Semesters', 'Subjects', 'Prediction Analytics', 'Reports', 'Settings'],
}

const historyChart = [
  { month: 'May', score: 67 }, { month: 'Jun', score: 69 }, { month: 'Jul', score: 73 }, { month: 'Aug', score: 76 },
]

function pageIcon(label: string) {
  if (label === 'Dashboard') return <LayoutDashboard size={18} />
  if (label.includes('Roadmap')) return <Route size={18} />
  if (label.includes('Prediction') || label === 'Performance') return <LineChartIcon size={18} />
  if (label.includes('Verification')) return <ClipboardCheck size={18} />
  if (label.includes('Task')) return <FileCheck2 size={18} />
  if (label.includes('Resource') || label.includes('Subject')) return <BookOpen size={18} />
  if (label.includes('Notification')) return <Bell size={18} />
  if (label.includes('Setting')) return <Settings2 size={18} />
  if (label.includes('Student') || label.includes('Teacher') || label === 'Users') return <Users size={18} />
  if (label.includes('Report')) return <FileText size={18} />
  return <CalendarDays size={18} />
}

function useCountUp(target: number, duration = 850): number {
  const reduced = useReducedMotion()
  const [value, setValue] = useState(reduced ? target : 0)
  useEffect(() => {
    if (reduced) { setValue(target); return }
    let frame = 0
    const started = performance.now()
    const update = (time: number) => {
      const progress = Math.min((time - started) / duration, 1)
      setValue(Math.round(target * (1 - (1 - progress) ** 3)))
      if (progress < 1) frame = requestAnimationFrame(update)
    }
    frame = requestAnimationFrame(update)
    return () => cancelAnimationFrame(frame)
  }, [duration, reduced, target])
  return value
}

function useAsyncData<T>(loader: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const reload = async () => {
    setLoading(true)
    setError('')
    try { setData(await loader()) } catch { setError('We could not load this information. Please try again.') } finally { setLoading(false) }
  }
  useEffect(() => { void reload() }, [])
  return { data, loading, error, reload, setData }
}

function cn(...classes: Array<string | false | undefined>): string { return classes.filter(Boolean).join(' ') }

function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'green' | 'amber' | 'violet' | 'blue' | 'red' }) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

function Button({ children, className, variant = 'primary', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'quiet' | 'danger' }) {
  return <button className={cn('button', `button-${variant}`, className)} {...props}>{children}</button>
}

function Skeleton({ className }: { className?: string }) { return <span className={cn('skeleton', className)} /> }

function EmptyState({ icon = <CircleAlert size={24} />, title, detail, action }: { icon?: ReactNode; title: string; detail: string; action?: ReactNode }) {
  return <div className="empty-state"><div className="empty-icon">{icon}</div><strong>{title}</strong><p>{detail}</p>{action}</div>
}

function Toast({ toast }: { toast: ToastState }) {
  return <AnimatePresence>{toast && <motion.div className={cn('toast', toast.tone === 'error' && 'toast-error')} initial={{ opacity: 0, y: 20, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }} role="status">{toast.tone === 'error' ? <CircleAlert size={18} /> : <CheckCircle2 size={18} />}{toast.message}</motion.div>}</AnimatePresence>
}

function StatusBadge({ status }: { status: TaskStatus }) {
  const lookup: Record<TaskStatus, [string, 'slate' | 'green' | 'amber' | 'red']> = {
    'not-started': ['Not started', 'slate'], submitted: ['Awaiting verification', 'amber'], verified: ['Teacher verified', 'green'], 'needs-revision': ['Needs revision', 'red'],
  }
  const [label, tone] = lookup[status]
  return <Badge tone={tone}>{label}</Badge>
}

function Metric({ label, value, note, icon, tone = 'blue' }: { label: string; value: string; note: string; icon: ReactNode; tone?: 'blue' | 'violet' | 'green' | 'amber' }) {
  return <article className="metric-card"><div className={`metric-icon tone-${tone}`}>{icon}</div><span>{label}</span><strong>{value}</strong><small>{note}</small></article>
}

function LandingPage({ onEnter }: { onEnter: (role: AuthRole) => void }) {
  const [section, setSection] = useState('Home')
  const [loginOpen, setLoginOpen] = useState(false)
  const [chosenRole, setChosenRole] = useState<AuthRole>('student')
  const copy: Record<string, string> = {
    Home: 'StudyPath AI brings verified academic data, teacher-reviewed roadmaps, and motivating daily action into one calm workspace.',
    About: 'Built around a clear boundary: the model predicts performance; the AI Gateway drafts learning paths for a teacher to review.',
    Features: 'Students get a focused path. Teachers get clear evidence, editable drafts, and verification controls.',
    Pricing: 'This prototype is ready for your academic team to explore with mock data and a session-only personal AI Gateway setting.',
    Contact: 'Enter the workspace to explore every student, teacher, subject-teacher, and administrator flow.',
  }
  return <main className="landing-shell">
    <section className="landing-frame">
      <header className="landing-nav"><button className="landing-brand" onClick={() => setSection('Home')}><span><GraduationCap size={17}/></span>StudyPath AI</button><nav>{Object.keys(copy).map((item) => <button className={cn(section === item && 'selected')} key={item} onClick={() => setSection(item)}>{item}</button>)}</nav><div><Button onClick={() => setLoginOpen(true)}>Get started</Button><span className="landing-avatar">AS</span></div></header>
      <section className="landing-hero"><p className="landing-kicker">{section === 'Home' ? 'Academic progress, made clear' : section}</p><h1>{section === 'Home' ? <>A clearer path to <em>better learning outcomes.</em></> : section}</h1><p>{copy[section]}</p><div className="landing-actions"><Button onClick={() => setLoginOpen(true)}>Explore workspace <ArrowRight size={16}/></Button><Button variant="secondary" onClick={() => setSection(section === 'Features' ? 'Home' : 'Features')}>{section === 'Features' ? 'Back to overview' : 'See how it works'}</Button></div><div className="landing-tools"><span><BrainCircuit size={15}/></span><span><Route size={15}/></span><span><Sparkles size={15}/></span><span><GraduationCap size={15}/></span></div></section>
      <section className="landing-preview" aria-label="StudyPath dashboard preview"><aside><div className="mini-brand"><span><GraduationCap size={13}/></span>StudyPath</div><small>WORKSPACE</small><b><LayoutDashboard size={15}/> Dashboard</b><span><Users size={15}/> Students</span><span><LineChartIcon size={15}/> Performance</span><span><Route size={15}/> Roadmaps</span><span><ClipboardCheck size={15}/> Verification</span><small>TOOLS</small><span><FileText size={15}/> Reports</span></aside><div className="preview-main"><header><div className="preview-person"><span>PI</span><div><strong>Good morning, Priya</strong><small>Thursday, 28 August 2026</small></div></div><div className="preview-search"><Search size={13}/> Search your workspace…</div><span className="preview-bell"><Bell size={14}/></span></header><div className="preview-message"><span><BrainCircuit size={17}/></span><div><strong>Today’s academic overview</strong><p>Four submissions are ready for verification and three roadmaps need your review.</p></div><button onClick={() => setLoginOpen(true)}>View detail</button></div><div className="preview-metrics"><div><small>Assigned Students</small><strong>42</strong><span>↑ 6 active today</span></div><div><small>Roadmaps in progress</small><strong>24</strong><span>Teacher reviewed</span></div><div><small>Tasks to verify</small><strong>4</strong><span>Awaiting action</span></div><div><small>Verified performance</small><strong>72%</strong><span>↑ 4.2 pts</span></div></div><div className="preview-lower"><article><div><strong>Student progress</strong><span>This week</span></div><p><b>Aanya Sharma</b><i><em style={{ width: '76%' }}/></i><strong>76%</strong></p><p><b>Rohan Mehta</b><i><em style={{ width: '64%' }}/></i><strong>64%</strong></p><p><b>Noor Khan</b><i><em style={{ width: '82%' }}/></i><strong>82%</strong></p></article><article className="mini-chart"><div><strong>Performance trend</strong><span>Verified data</span></div><svg viewBox="0 0 300 125" aria-label="Rising performance chart"><defs><linearGradient id="mini-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#8a82ff" stopOpacity=".32"/><stop offset="1" stopColor="#8a82ff" stopOpacity="0"/></linearGradient></defs><path d="M8 105 C36 94 48 102 70 84 S108 93 128 71 S164 68 183 79 S220 33 242 47 S272 22 294 28 L294 120 L8 120Z" fill="url(#mini-fill)"/><path d="M8 105 C36 94 48 102 70 84 S108 93 128 71 S164 68 183 79 S220 33 242 47 S272 22 294 28" fill="none" stroke="#635bff" strokeWidth="4" strokeLinecap="round"/></svg></article></div></div>
      </section>
    </section>
    <AnimatePresence>{loginOpen && <motion.div className="role-modal-layer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><motion.section className="role-modal" initial={{ opacity: 0, y: 22, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }} role="dialog" aria-modal="true" aria-label="Choose workspace role"><button className="modal-close" aria-label="Close role selector" onClick={() => setLoginOpen(false)}><X size={19}/></button><span className="eyebrow">DEMO WORKSPACE</span><h2>Choose your role</h2><p>Role selection is structured like authentication and can be replaced with a real credential check later.</p><div className="role-cards">{([{ role: 'student', label: 'Student', detail: 'See a simple path and your verified progress.', icon: <GraduationCap size={21}/> }, { role: 'class_teacher', label: 'Class Teacher', detail: 'Support a class and verify any subject task.', icon: <Users size={21}/> }, { role: 'subject_teacher', label: 'Subject Teacher', detail: 'Manage only your assigned subjects.', icon: <BookOpen size={21}/> }, { role: 'admin', label: 'Administrator', detail: 'Govern institution-wide academic operations.', icon: <ShieldCheck size={21}/> }] as Array<{ role: AuthRole; label: string; detail: string; icon: ReactNode }>).map((item) => <button className={cn('role-card', chosenRole === item.role && 'selected')} onClick={() => setChosenRole(item.role)} key={item.role}><span>{item.icon}</span><strong>{item.label}</strong><small>{item.detail}</small>{chosenRole === item.role && <CheckCircle2 size={17}/>}</button>)}</div><Button onClick={() => onEnter(chosenRole)}>Continue as {([{ role: 'student', label: 'Student' }, { role: 'class_teacher', label: 'Class Teacher' }, { role: 'subject_teacher', label: 'Subject Teacher' }, { role: 'admin', label: 'Administrator' }] as Array<{ role: AuthRole; label: string }>).find((item) => item.role === chosenRole)?.label}<ArrowRight size={16}/></Button></motion.section></motion.div>}</AnimatePresence>
  </main>
}

function App() {
  const [role, setRole] = useState<Role>('student')
  const [page, setPage] = useState<Page>('Dashboard')
  const [landing, setLanding] = useState(true)
  const setAuthenticatedRole = useAuthStore((state) => state.setRole)
  const [mobileNav, setMobileNav] = useState(false)
  const [toast, setToast] = useState<ToastState>(null)
  const [gatewaySettings, setGatewaySettings] = useState<GatewaySettings>(() => {
    const saved = sessionStorage.getItem('studypath-gateway-settings')
    if (!saved) return { provider: 'mock', apiKey: '', model: '' }
    try { return JSON.parse(saved) as GatewaySettings } catch { return { provider: 'mock', apiKey: '', model: '' } }
  })

  useEffect(() => { if (toast) { const timeout = window.setTimeout(() => setToast(null), 3500); return () => clearTimeout(timeout) } }, [toast])
  const switchRole = (nextRole: Role) => { setRole(nextRole); setAuthenticatedRole(shellToAuthRole[nextRole]); setPage('Dashboard'); setMobileNav(false) }
  const notify = (message: string, tone: 'success' | 'error' = 'success') => setToast({ message, tone })
  const navigate = (next: string) => { setPage(next); setMobileNav(false) }

  if (landing) return <LandingPage onEnter={(nextRole) => { setAuthenticatedRole(nextRole); setRole(authToShellRole[nextRole]); setPage('Dashboard'); setLanding(false) }} />

  return <div className="app-shell">
    <aside className={cn('sidebar', mobileNav && 'sidebar-open')} aria-label="Primary navigation">
      <div className="brand"><span className="brand-mark"><GraduationCap size={20} /></span><span>StudyPath <i>AI</i></span></div>
      <div className="workspace-label">WORKSPACE</div>
      <div className="role-switcher" aria-label="Choose demo role">
        {(Object.keys(roleNames) as Role[]).map((item) => <button key={item} className={cn(role === item && 'selected')} onClick={() => switchRole(item)}>{roleNames[item]}</button>)}
      </div>
      <nav>{navigation[role].map((item) => <button key={item} className={cn('nav-item', page === item && 'active')} onClick={() => navigate(item)}>{pageIcon(item)}<span>{item}</span>{item === 'Notifications' && role === 'student' && <b>2</b>}</button>)}</nav>
      <div className="sidebar-footer"><div className="avatar">AS</div><div><strong>Aanya Sharma</strong><small>{roleNames[role]}</small></div><MoreHorizontal size={18} /></div>
    </aside>
    {mobileNav && <button className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
    <section className="main-shell">
      <header className="topbar"><div className="topbar-left"><button className="mobile-menu" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Menu size={21} /></button><div className="crumb"><span>{roleNames[role]}</span><ChevronRight size={15} /><strong>{page}</strong></div></div><div className="topbar-actions"><button className="icon-button" aria-label="Search" onClick={() => navigate(role === 'student' ? 'Learning Resources' : 'Students')}><Search size={19} /></button><button className="icon-button notification-button" aria-label="Open notifications" onClick={() => navigate('Notifications')}><Bell size={19} />{role === 'student' && <i />}</button><div className="top-avatar">AS</div></div></header>
      <AnimatePresence mode="wait">
        <motion.main key={`${role}-${page}`} className="page" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: .22 }}>
          <PageRouter role={role} page={page} navigate={navigate} notify={notify} gatewaySettings={gatewaySettings} setGatewaySettings={setGatewaySettings} />
        </motion.main>
      </AnimatePresence>
    </section>
    <Toast toast={toast} />
  </div>
}

function PageRouter({ role, page, navigate, notify, gatewaySettings, setGatewaySettings }: { role: Role; page: Page; navigate: (page: string) => void; notify: (message: string, tone?: 'success' | 'error') => void; gatewaySettings: GatewaySettings; setGatewaySettings: (settings: GatewaySettings) => void }) {
  if (role === 'student') {
    if (page === 'Dashboard') return <StudentDashboard navigate={navigate} />
    if (page === 'Predictions' || page === 'Performance') return <PredictionsPage />
    if (page === 'AI Roadmap') return <RoadmapPage navigate={navigate} />
    if (page === 'Tasks') return <StudentTasks notify={notify} />
    if (page === 'Learning Resources' || page === 'My Subjects') return <ResourcesPage notify={notify} />
    if (page === 'Analytics') return <AnalyticsPage />
    if (page === 'Notifications') return <NotificationsPage />
    if (page === 'Profile') return <ProfilePage navigate={navigate} />
    if (page === 'Settings') return <GatewaySettingsPage settings={gatewaySettings} setSettings={setGatewaySettings} notify={notify} />
  }
  if (role === 'class-teacher' || role === 'subject-teacher') {
    if (page === 'Dashboard') return <TeacherDashboard navigate={navigate} />
    if (page === 'Students') return <StudentsPage navigate={navigate} />
    if (page === 'Roadmaps') return <RoadmapsHub settings={gatewaySettings} notify={notify} />
    if (page === 'Verification') return <VerificationQueue notify={notify} />
    if (page === 'Task Management') return <TaskManager notify={notify} />
    if (page === 'Analytics') return <AnalyticsPage teacher />
    if (page === 'Reports') return <ReportsPage notify={notify} />
    if (page === 'Notifications') return <NotificationsPage />
    return <TeacherDataPage page={page} navigate={navigate} />
  }
  if (role === 'admin') {
    if (page === 'Dashboard') return <AdminDashboard />
    if (page === 'Settings') return <GatewaySettingsPage settings={gatewaySettings} setSettings={setGatewaySettings} notify={notify} />
    if (page === 'Prediction Analytics') return <AnalyticsPage teacher />
    if (page === 'Reports') return <ReportsPage notify={notify} />
    return <AdminDataPage page={page} notify={notify} />
  }
  return <EmptyState title="This view is unavailable" detail="Choose an item available to your role from the navigation." />
}

function PageHeading({ eyebrow, title, detail, action }: { eyebrow?: string; title: string; detail: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h1>{title}</h1><p>{detail}</p></div>{action && <div className="heading-action">{action}</div>}</div>
}

function StudentDashboard({ navigate }: { navigate: (page: string) => void }) {
  const student = useAsyncData(studyPathService.getStudent)
  const tasks = useAsyncData(studyPathService.getTasks)
  if (student.loading) return <DashboardSkeleton />
  if (student.error || !student.data) return <EmptyState title="Prediction data could not load" detail="Check your connection and retry this workspace." action={<Button onClick={student.reload}>Try again</Button>} />
  return <>
    <PageHeading eyebrow="Thursday, 28 August" title={`Good morning, ${student.data.name.split(' ')[0]}.`} detail="Here’s a clear view of your academic momentum today." action={<Button variant="secondary" onClick={() => navigate('AI Roadmap')}><Route size={17} /> View my roadmap</Button>} />
    <section className="student-hero">
      <div className="hero-glow" /><div className="hero-content"><span className="hero-kicker"><BrainCircuit size={16} /> ML PREDICTION · E46_V1</span><p>Predicted Final Performance</p><div className="prediction-number"><CountedScore value={student.data.prediction.percentage} /><span>%</span></div><div className="prediction-meta"><Badge tone="green"><ShieldCheck size={14} /> Teacher verified</Badge><span>{student.data.prediction.marks}/50 projected marks</span></div><small>This is the model’s numeric prediction, based on verified academic data.</small></div>
      <div className="hero-chart"><div className="hero-chart-title"><span>Performance trend</span><strong>+9 pts</strong></div><ResponsiveContainer width="100%" height={158}><AreaChart data={historyChart}><defs><linearGradient id="hero-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#a7f3d0" stopOpacity=".76"/><stop offset="100%" stopColor="#a7f3d0" stopOpacity="0"/></linearGradient></defs><Area type="monotone" dataKey="score" stroke="#e9fff4" strokeWidth={3} fill="url(#hero-area)" /></AreaChart></ResponsiveContainer><div className="chart-months"><span>May</span><span>Jun</span><span>Jul</span><span>Aug</span></div></div>
    </section>
    <section className="metric-grid three"><Metric label="Attendance" value="86%" note="Up 4% this month" icon={<CalendarDays size={20} />} /><Metric label="Assessment average" value="74%" note="3 assessments recorded" icon={<FileCheck2 size={20} />} tone="violet" /><Metric label="Tasks done" value={`${tasks.data?.filter((task) => task.status === 'verified').length ?? 0}/10`} note="2 due this week" icon={<CheckCircle2 size={20} />} tone="green" /></section>
    <section className="dashboard-bottom"><article className="surface-card ai-summary"><div className="card-title"><div><span className="eyebrow">AI GATEWAY SUMMARY</span><h2>Your next best moves</h2></div><span className="bot-orb"><Bot size={19} /></span></div><p>Keep your promising trajectory by practicing application-style questions under time pressure and showing full working on every solution.</p><div className="action-list"><button onClick={() => navigate('Tasks')}><span className="list-number">01</span><span><strong>Resubmit chain rule practice</strong><small>Your teacher gave feedback to guide the correction.</small></span><ChevronRight size={18} /></button><button onClick={() => navigate('AI Roadmap')}><span className="list-number">02</span><span><strong>Start today’s timed applications set</strong><small>30 minutes · Mathematics</small></span><ChevronRight size={18} /></button></div></article>
      <article className="surface-card focus-card"><span className="eyebrow">FOCUS THIS WEEK</span><h2>Calculus applications</h2><p>Your active roadmap is designed around the skills that will most lift your assessed performance.</p><div className="progress-label"><span>Roadmap progress</span><strong>2 of 10</strong></div><div className="progress"><i style={{ width: '20%' }} /></div><Button onClick={() => navigate('AI Roadmap')}>Continue path <ArrowRight size={17} /></Button></article>
    </section>
  </>
}

function CountedScore({ value }: { value: number }) { return <strong>{useCountUp(value)}</strong> }

function DashboardSkeleton() { return <div><div className="skeleton-heading"><Skeleton /><Skeleton className="wide" /></div><div className="skeleton-hero"><Skeleton /><Skeleton /></div><div className="metric-grid three">{[1, 2, 3].map((item) => <Skeleton className="skeleton-card" key={item} />)}</div></div> }

function PredictionsPage() {
  const history = useAsyncData(studyPathService.getPredictionHistory)
  const [tab, setTab] = useState<'current' | 'history'>('current')
  if (history.loading) return <DashboardSkeleton />
  if (history.error) return <EmptyState title="Prediction history is unavailable" detail="Retry when your connection is restored." action={<Button onClick={history.reload}>Try again</Button>} />
  const current = history.data?.[0]
  if (!current) return <><PageHeading title="Predictions" detail="Your verified model outputs are saved as a history." /><EmptyState icon={<BrainCircuit size={25} />} title="No prediction yet" detail="Your teacher can add verified academic data to create your first prediction." /></>
  return <>
    <PageHeading eyebrow="Model output" title="Performance predictions" detail="Model-generated marks and percentages are clearly separate from AI Gateway learning guidance." />
    <div className="tabs"><button className={cn(tab === 'current' && 'active')} onClick={() => setTab('current')}>Current prediction</button><button className={cn(tab === 'history' && 'active')} onClick={() => setTab('history')}>Prediction history</button></div>
    {tab === 'current' ? <section className="prediction-layout"><article className="surface-card prediction-detail"><div className="card-title"><div><span className="eyebrow">ML PREDICTION</span><h2>Mathematics final performance</h2></div><Badge tone="violet">E46_V1</Badge></div><div className="large-score"><strong>{current.percentage}%</strong><span>{current.marks}/50 projected marks</span></div><div className="data-status"><ShieldCheck size={18} /><span><strong>{current.dataStatus}</strong><small>Assessment and attendance inputs reviewed on {current.date}.</small></span></div><p className="boundary-note">This percentage is produced by the performance model. It is not AI-generated.</p></article><FactorList /></section> : <PredictionHistoryTable history={history.data ?? []} />}
  </>
}

function FactorList() { const factors = [['Attendance', '86%', 'positive'], ['Assessment Average', '74%', 'steady'], ['Assignment Average', '78%', 'positive'], ['Quiz Average', '69%', 'focus'], ['Laboratory', '82%', 'positive'], ['Internal Assessment', '71%', 'steady']]; return <article className="surface-card factors-card"><div className="card-title"><div><span className="eyebrow">VERIFIED FACTORS</span><h2>Performance inputs</h2></div><Badge>Friendly labels</Badge></div><div className="factor-list">{factors.map(([label, value, state]) => <div key={label}><span>{label}</span><strong>{value}</strong><i className={`factor-${state}`} /></div>)}</div></article> }

function PredictionHistoryTable({ history }: { history: Student['prediction'][] }) { return <section className="history-layout"><article className="surface-card chart-card"><div className="card-title"><div><span className="eyebrow">TREND</span><h2>Prediction history</h2></div><Badge tone="green">Improving</Badge></div><ResponsiveContainer width="100%" height={260}><LineChart data={history.slice().reverse().map((item) => ({ date: item.date.slice(5).replace('-', '/'), score: item.percentage }))}><CartesianGrid vertical={false} stroke="#edf0f5" /><XAxis dataKey="date" axisLine={false} tickLine={false} /><YAxis domain={[55, 90]} axisLine={false} tickLine={false} /><Tooltip /><Line type="monotone" dataKey="score" stroke="#635bff" strokeWidth={3} dot={{ r: 5, fill: '#635bff', strokeWidth: 3, stroke: '#fff' }} /></LineChart></ResponsiveContainer></article><article className="surface-card table-card"><div className="card-title"><div><span className="eyebrow">SAVED OUTPUTS</span><h2>Every prediction is retained</h2></div></div><div className="table-wrap"><table><thead><tr><th>Date</th><th>Prediction</th><th>Marks</th><th>Data status</th></tr></thead><tbody>{history.map((item) => <tr key={item.id}><td>{item.date}</td><td><strong>{item.percentage}%</strong></td><td>{item.marks}/50</td><td><Badge tone={item.dataStatus === 'Teacher verified' ? 'green' : 'amber'}>{item.dataStatus}</Badge></td></tr>)}</tbody></table></div></article></section> }

function RoadmapPage({ navigate }: { navigate: (page: string) => void }) {
  const taskState = useAsyncData(studyPathService.getTasks)
  const reduced = useReducedMotion()
  const pathRef = useRef<SVGPathElement>(null)
  useLayoutEffect(() => { const path = pathRef.current; if (!path || reduced) return; const length = path.getTotalLength(); gsap.set(path, { strokeDasharray: length, strokeDashoffset: length }); const animation = gsap.to(path, { strokeDashoffset: 0, duration: 1.25, ease: 'power2.out' }); return () => { animation.kill() } }, [reduced])
  if (taskState.loading) return <DashboardSkeleton />
  const tasks = taskState.data ?? []
  const completed = tasks.filter((task) => task.status === 'verified').length
  return <>
    <PageHeading eyebrow="YOUR LEARNING JOURNEY" title="Maths momentum" detail="A teacher-reviewed pathway, designed to make progress feel simple and achievable." action={<div className="play-counters"><span>🔥 4 day streak</span><span>✦ 280 points</span></div>} />
    <section className="roadmap-hero"><div><Badge tone="violet">ML prediction · 76%</Badge><h2>Priority focus: <em>Calculus applications</em></h2><p>Your AI Gateway roadmap was reviewed and published by Ms. Iyer. Complete today’s focused session to unlock the next step.</p></div><div className="today-card"><span>Today’s mission</span><strong>{tasks.find((task) => task.status === 'submitted')?.title ?? 'No new task today'}</strong><small>30 min · +40 points</small><Button onClick={() => navigate('Tasks')}>Open task <ArrowRight size={16} /></Button></div></section>
    <section className="journey-card"><div className="journey-head"><div><span className="eyebrow">DAY-BY-DAY PATH</span><h2>{completed}/10 complete</h2></div><div className="roadmap-progress"><i style={{ width: `${completed * 10}%` }} /></div></div>{tasks.length === 0 ? <EmptyState icon={<Route size={24} />} title="Roadmap not published" detail="Your teacher has not published a roadmap yet. We’ll let you know when it is ready." /> : <div className="journey-path"><svg viewBox="0 0 400 880" preserveAspectRatio="none" aria-hidden="true"><path ref={pathRef} d="M205 44 C80 116 330 162 200 242 S70 370 205 430 S335 538 202 606 S82 724 204 824" /></svg>{tasks.slice(0, 5).map((task, index) => <motion.button key={task.id} className={cn('path-node', `node-${task.status}`, index % 2 ? 'node-right' : 'node-left')} initial={reduced ? false : { opacity: 0, scale: .45 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 1.05 + index * .1, type: 'spring', stiffness: 290, damping: 16 }} onClick={() => navigate('Tasks')}><span>{task.status === 'verified' ? <Check size={20} /> : task.day}</span><div><small>DAY {task.day}</small><strong>{task.title}</strong><em>{task.status === 'submitted' ? 'Ready for review' : task.status === 'needs-revision' ? 'Revise and resubmit' : task.status === 'not-started' ? 'Locked until current step' : 'Completed'}</em></div></motion.button>)}</div>}</section>
  </>
}

function StudentTasks({ notify }: { notify: (message: string, tone?: 'success' | 'error') => void }) {
  const taskState = useAsyncData(studyPathService.getTasks)
  const [selected, setSelected] = useState<RoadmapTask | null>(null)
  const [filter, setFilter] = useState<'all' | 'open' | 'review'>('all')
  const updateTask = (task: RoadmapTask) => taskState.setData((taskState.data ?? []).map((item) => item.id === task.id ? task : item))
  if (taskState.loading) return <DashboardSkeleton />
  const visibleTasks = (taskState.data ?? []).filter((task) => filter === 'all' || (filter === 'open' && (task.status === 'not-started' || task.status === 'needs-revision')) || (filter === 'review' && task.status === 'submitted'))
  return <>
    <PageHeading eyebrow="DAILY ACTIONS" title="Your task path" detail="Submit completed work; your teacher verifies it before it counts as complete." />
    <div className="task-filter"><button className={cn(filter === 'all' && 'active')} onClick={() => setFilter('all')}>All tasks</button><button className={cn(filter === 'open' && 'active')} onClick={() => setFilter('open')}>Open</button><button className={cn(filter === 'review' && 'active')} onClick={() => setFilter('review')}>Awaiting verification</button></div>
    {visibleTasks.length ? <section className="task-grid">{visibleTasks.map((task) => <article className={cn('task-card', `task-${task.status}`)} key={task.id}><div className="task-card-head"><span className="task-day">DAY {task.day}</span><StatusBadge status={task.status} /></div><h2>{task.title}</h2><p>{task.description}</p><div className="task-meta"><span><Clock3 size={15} /> {task.estimatedMinutes} min</span><span><BookOpen size={15} /> {task.type}</span></div>{task.status === 'needs-revision' && <div className="feedback-box"><Flag size={16} /><span><strong>Teacher feedback</strong>{task.feedback}</span></div>}<Button variant={task.status === 'verified' ? 'secondary' : 'primary'} onClick={() => setSelected(task)}>{task.status === 'verified' ? 'View verified work' : task.status === 'submitted' ? 'View submission' : task.status === 'needs-revision' ? 'Revise & resubmit' : 'Start task'}<ArrowRight size={16} /></Button></article>)}</section> : <EmptyState icon={<ClipboardCheck size={24}/>} title="No tasks in this view" detail="Choose All tasks to see your complete roadmap." />}
    <TaskSubmissionModal task={selected} onClose={() => setSelected(null)} onUpdated={(task) => { updateTask(task); setSelected(null); notify(task.status === 'submitted' ? 'Task submitted for teacher verification.' : 'Task details updated.') }} />
  </>
}

function TaskSubmissionModal({ task, onClose, onUpdated }: { task: RoadmapTask | null; onClose: () => void; onUpdated: (task: RoadmapTask) => void }) {
  const [submission, setSubmission] = useState('I completed the worksheet and attached my reasoning for each answer.')
  const [saving, setSaving] = useState(false)
  const submit = async () => { if (!task || !submission.trim()) return; setSaving(true); try { onUpdated(await studyPathService.submitTask(task.id, submission.trim())) } finally { setSaving(false) } }
  return <AnimatePresence>{task && <motion.div className="modal-layer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><motion.div className="modal" initial={{ opacity: 0, y: 18, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12 }} role="dialog" aria-modal="true" aria-label="Task details"><button className="modal-close" aria-label="Close" onClick={onClose}><X size={19} /></button><span className="eyebrow">DAY {task.day} · {task.type}</span><h2>{task.title}</h2><p>{task.description}</p><div className="resource-chips">{task.resources.map((resource) => <span key={resource}><BookOpen size={14} /> {resource}</span>)}</div>{task.status === 'verified' ? <div className="verified-panel"><CheckCircle2 size={23} /><strong>Teacher verified · {task.marks ?? '—'} marks</strong><p>{task.feedback || 'Great work. This task is now part of your completed progress.'}</p></div> : task.status === 'submitted' ? <div className="submitted-panel"><Clock3 size={22} /><strong>Submitted and awaiting teacher verification</strong><p>{task.submission}</p></div> : <><label className="field-label">Your submission<textarea value={submission} onChange={(event) => setSubmission(event.target.value)} placeholder="Explain what you completed or add a resource link." /></label><Button disabled={saving || !submission.trim()} onClick={() => void submit()}>{saving ? 'Submitting…' : 'Submit for verification'} <Send size={16} /></Button></>}</motion.div></motion.div>}</AnimatePresence>
}

function ResourcesPage({ notify }: { notify: (message: string) => void }) { const [search, setSearch] = useState(''); const resources = [['Calculus applications', 'Teacher-curated worksheet', 'Practice'], ['Formula recall cards', 'Interactive revision deck', 'Study'], ['Timed problem-solving', '30-minute challenge', 'Quiz'], ['Show your working', 'Worked solution examples', 'Study']].filter((item) => item[0].toLowerCase().includes(search.toLowerCase())); return <><PageHeading eyebrow="LEARNING LIBRARY" title="Resources that meet you where you are" detail="Each resource is aligned to your active, teacher-approved roadmap." action={<div className="search-box"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search resources" /></div>} />{resources.length ? <section className="resource-grid">{resources.map(([title, detail, kind]) => <article className="resource-card" key={title}><div className="resource-art"><BookOpen size={27} /></div><Badge tone="violet">{kind}</Badge><h2>{title}</h2><p>{detail}</p><Button variant="secondary" onClick={() => notify(`${title} opened in this study session.`)}>Open resource <ArrowRight size={16} /></Button></article>)}</section> : <EmptyState icon={<Search size={24} />} title="No matching resources" detail="Try a different topic or check back when your teacher adds material." />}</> }

function AnalyticsPage({ teacher = false }: { teacher?: boolean }) { return <><PageHeading eyebrow={teacher ? 'COHORT VIEW' : 'PERSONAL VIEW'} title={teacher ? 'Learning progress analytics' : 'Your momentum, clearly shown'} detail={teacher ? 'Compare progress across your assigned class without exposing model internals.' : 'Simple signals to help you learn from your progress, not worry about it.'} /><section className="metric-grid three"><Metric label={teacher ? 'Class average' : 'Current prediction'} value={teacher ? '72%' : '76%'} note="Across verified records" icon={<LineChartIcon size={20} />} /><Metric label="Assessment lift" value="+9 pts" note="Since May" icon={<ArrowUp size={20} />} tone="green" /><Metric label={teacher ? 'Active roadmaps' : 'Study consistency'} value={teacher ? '24' : '4 days'} note="In the last 7 days" icon={<Route size={20} />} tone="violet" /></section><section className="analytics-grid"><article className="surface-card chart-card"><div className="card-title"><div><span className="eyebrow">PERFORMANCE</span><h2>Verified prediction trend</h2></div><Badge tone="green">+9 pts</Badge></div><ResponsiveContainer width="100%" height={290}><AreaChart data={historyChart}><defs><linearGradient id="analytics-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#635bff" stopOpacity=".2"/><stop offset="1" stopColor="#635bff" stopOpacity="0"/></linearGradient></defs><CartesianGrid vertical={false} stroke="#eef0f5"/><XAxis dataKey="month" axisLine={false} tickLine={false}/><YAxis axisLine={false} tickLine={false} domain={[50, 90]}/><Tooltip/><Area type="monotone" dataKey="score" stroke="#635bff" strokeWidth={3} fill="url(#analytics-fill)"/></AreaChart></ResponsiveContainer></article><article className="surface-card insight-stack"><span className="eyebrow">WHAT TO DO NEXT</span><h2>Protect your progress</h2><div><Sparkles size={17} /><p>Continue one timed session each week. It is the clearest current growth opportunity.</p></div><div><CheckCircle2 size={17} /><p>Your attendance and assignment work are reliably supporting the model prediction.</p></div></article></section></> }

function NotificationsPage() { const notices = useAsyncData(studyPathService.getNotifications); const markRead = async () => { await studyPathService.markNotificationsRead(); await notices.reload() }; if (notices.loading) return <DashboardSkeleton />; return <><PageHeading eyebrow="UPDATES" title="Notifications" detail="Everything that needs your attention, in one calm place." action={<Button variant="secondary" onClick={() => void markRead()}>Mark all as read</Button>} /><section className="notification-list">{(notices.data ?? []).map((notice) => <article className={cn('notification-row', notice.unread && 'unread')} key={notice.id}><span className="notice-icon">{notice.unread ? <Bell size={18} /> : <Check size={18} />}</span><div><strong>{notice.title}</strong><p>{notice.detail}</p></div><time>{notice.time}</time></article>)}</section></> }

function ProfilePage({ navigate }: { navigate: (page: string) => void }) { return <><PageHeading eyebrow="YOUR PROFILE" title="Aanya Sharma" detail="BCA · Section B · Semester 4" /><section className="profile-layout"><article className="surface-card profile-card"><div className="profile-avatar">AS</div><h2>Aanya Sharma</h2><p>Student ID · BCA24-118</p><div className="profile-stat"><span>Current predicted performance</span><strong>76% <small>· 38/50</small></strong></div><Button onClick={() => navigate('AI Roadmap')}>View active roadmap <ArrowRight size={16} /></Button></article><article className="surface-card profile-summary"><span className="eyebrow">CURRENT SNAPSHOT</span><h2>Strong foundations, one focused opportunity.</h2><div className="snapshot-rows"><div><span>Attendance</span><strong>86%</strong></div><div><span>Assessment average</span><strong>74%</strong></div><div><span>Roadmap progress</span><strong>2/10</strong></div></div><div className="quick-links"><button onClick={() => navigate('Predictions')}>Prediction history <ArrowRight size={16} /></button><button onClick={() => navigate('Analytics')}>Learning analytics <ArrowRight size={16} /></button></div></article></section></> }

function GatewaySettingsPage({ settings, setSettings, notify }: { settings: GatewaySettings; setSettings: (settings: GatewaySettings) => void; notify: (message: string) => void }) { const [draft, setDraft] = useState(settings); const save = () => { setSettings(draft); sessionStorage.setItem('studypath-gateway-settings', JSON.stringify(draft)); notify(draft.provider === 'mock' ? 'Mock roadmap generator is active.' : 'Personal gateway settings saved for this session only.') }; return <><PageHeading eyebrow="AI GATEWAY" title="Roadmap generation settings" detail="Keys are session-only in this browser. A production app sends generation requests through a secure backend; no key is embedded here." /><section className="settings-layout"><article className="surface-card settings-card"><div className="card-title"><div><span className="eyebrow">CONNECTION</span><h2>Personal AI Gateway</h2></div><LockKeyhole size={20} /></div><label className="field-label">Provider<select value={draft.provider} onChange={(event) => setDraft({ ...draft, provider: event.target.value as GatewaySettings['provider'] })}><option value="mock">Built-in mock generator</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option></select></label>{draft.provider !== 'mock' && <><label className="field-label">API key<input type="password" value={draft.apiKey} onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })} placeholder="Paste your personal key" autoComplete="off" /></label><label className="field-label">Model<input value={draft.model} onChange={(event) => setDraft({ ...draft, model: event.target.value })} placeholder={draft.provider === 'openai' ? 'gpt-4o-mini' : 'claude-3-5-haiku-latest'} /></label></>}<Button onClick={save}>Save for this session <Check size={16} /></Button></article><article className="surface-card security-note"><ShieldCheck size={24} /><h2>Clear boundaries</h2><p>The AI Gateway generates roadmap drafts and explanations only. Numeric predictions come from the E46_V1 model and are never represented as AI-generated.</p><p>Teacher review is always required before an AI Gateway draft can publish.</p></article></section></> }

function TeacherDashboard({ navigate }: { navigate: (page: string) => void }) {
  return <>
    <PageHeading eyebrow="ACADEMIC OVERVIEW" title="Good morning, Priya." detail="Your BCA Section B cohort is making steady progress this week." action={<Button onClick={() => navigate('Roadmaps')}><Sparkles size={17} /> Generate roadmap</Button>} />
    <section className="metric-grid four"><Metric label="Assigned students" value="42" note="Across 2 sections" icon={<Users size={20} />} /><Metric label="Need attention" value="6" note="Verified performance below 65%" icon={<CircleAlert size={20} />} tone="amber" /><Metric label="Roadmap drafts" value="3" note="Awaiting your review" icon={<Route size={20} />} tone="violet" /><Metric label="To verify" value="4" note="Task submissions" icon={<ClipboardCheck size={20} />} tone="green" /></section>
    <section className="teacher-dashboard-grid"><article className="surface-card roster-card"><div className="card-title"><div><span className="eyebrow">STUDENTS TO SUPPORT</span><h2>Signals that need your attention</h2></div><Button variant="quiet" onClick={() => navigate('Students')}>View all <ArrowRight size={16} /></Button></div>{[['Rohan Mehta', '64%', 'Awaiting verification'], ['Aanya Sharma', '76%', 'Teacher verified'], ['Vihaan Patel', '61%', 'Teacher verified']].map(([name, prediction, status]) => <button className="student-row" onClick={() => navigate('Students')} key={name}><span className="initial-avatar">{name.split(' ').map((part) => part[0]).join('')}</span><span><strong>{name}</strong><small>BCA · Section B</small></span><b>{prediction}</b><Badge tone={status === 'Teacher verified' ? 'green' : 'amber'}>{status}</Badge><ChevronRight size={17} /></button>)}</article><article className="surface-card review-card"><span className="eyebrow">REVIEW QUEUE</span><h2>4 submissions are ready for a teacher decision.</h2><p>Provide a mark and simple feedback to keep students moving through their paths.</p><Button onClick={() => navigate('Verification')}>Open verification queue <ClipboardCheck size={16} /></Button><div className="review-dots"><i/><i/><i/><i/></div></article></section>
  </>
}

function StudentsPage({ navigate }: { navigate: (page: string) => void }) {
  const state = useAsyncData(studyPathService.getStudents)
  const [query, setQuery] = useState('')
  const authRole = useAuthStore((store) => store.role)
  const studentScope = authRole ? permissions(authRole, 'view_students') : null
  const scopedStudents = studentScope === 'subject' ? (state.data ?? []).filter((student) => student.id === 'student-aanya') : (state.data ?? [])
  const rows = scopedStudents.filter((student) => student.name.toLowerCase().includes(query.toLowerCase()))
  if (state.loading) return <DashboardSkeleton />
  if (!studentScope) return <EmptyState icon={<LockKeyhole size={24}/>} title="Unauthorized resource" detail="Your current role does not have access to student records." />
  return <><PageHeading eyebrow="YOUR COHORT" title="Students" detail={`Review verified performance signals and learning-path progress for your ${studentScope === 'class' ? 'assigned class' : 'assigned subject'}.`} action={<div className="search-box"><Search size={17}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a student" /></div>} /><section className="surface-card table-card"><div className="card-title"><div><h2>BCA · Section B</h2><p className="micro-copy">{studentScope === 'class' ? '42 assigned students · Semester 4' : 'Data Structures · subject-only access'}</p></div><Button variant="secondary" onClick={() => navigate('Roadmaps')}>Create roadmap <Plus size={16} /></Button></div><div className="table-wrap"><table><thead><tr><th>Student</th><th>Prediction</th><th>Data status</th><th>Focus area</th><th>Roadmap</th><th /></tr></thead><tbody>{rows.map((student) => <tr key={student.id}><td><span className="table-person"><b>{student.initials}</b><span><strong>{student.name}</strong><small>{student.className}</small></span></span></td><td><strong>{student.prediction.percentage}%</strong><small>{student.prediction.marks}/50 projected</small></td><td><Badge tone={student.prediction.dataStatus === 'Teacher verified' ? 'green' : 'amber'}>{student.prediction.dataStatus}</Badge></td><td>{student.weakAreas[0]}</td><td><span className="inline-progress"><i style={{ width: student.id === 'student-aanya' ? '20%' : '0%' }}/></span></td><td><Button variant="quiet" aria-label={`Review ${student.name}`} onClick={() => navigate('Roadmaps')}><ChevronRight size={18}/></Button></td></tr>)}</tbody></table></div></section></>
}

type RoadmapTab = 'My Roadmaps' | 'Create Roadmap' | 'Generate with AI' | 'Task Management' | 'Student Progress' | 'Verification'

function RoadmapsHub({ settings, notify }: { settings: GatewaySettings; notify: (message: string, tone?: 'success' | 'error') => void }) {
  const [tab, setTab] = useState<RoadmapTab>('My Roadmaps')
  return <><PageHeading eyebrow="LEARNING PATHS" title="Roadmaps" detail="Build, review, and publish plans. AI Gateway output always remains a draft until you approve it." /><div className="hub-tabs">{(['My Roadmaps', 'Create Roadmap', 'Generate with AI', 'Task Management', 'Student Progress', 'Verification'] as RoadmapTab[]).map((item) => <button key={item} className={cn(tab === item && 'active')} onClick={() => setTab(item)}>{item}</button>)}</div>{tab === 'My Roadmaps' && <MyRoadmaps onSelect={(next) => setTab(next)} />}{tab === 'Create Roadmap' && <ManualRoadmap notify={notify} />}{tab === 'Generate with AI' && <GenerateRoadmap settings={settings} notify={notify} />}{tab === 'Task Management' && <TaskManager notify={notify} />}{tab === 'Student Progress' && <StudentProgress />}{tab === 'Verification' && <VerificationQueue notify={notify} />}</>
}

function MyRoadmaps({ onSelect }: { onSelect: (tab: RoadmapTab) => void }) {
  const state = useAsyncData(studyPathService.getRoadmaps)
  if (state.loading) return <div className="roadmap-list"><Skeleton className="skeleton-card"/><Skeleton className="skeleton-card"/></div>
  if (!(state.data?.length)) return <EmptyState icon={<Route size={25}/>} title="No roadmaps yet" detail="Create a manual plan or generate a teacher-reviewable AI draft to begin." action={<Button onClick={() => onSelect('Generate with AI')}>Generate with AI</Button>} />
  return <section className="roadmap-list">{state.data.map((roadmap) => <article className="surface-card teacher-roadmap-card" key={roadmap.id}><div><Badge tone={roadmap.state === 'published' ? 'green' : 'amber'}>{roadmap.state === 'published' ? 'Published' : 'Draft — review required'}</Badge><h2>{roadmap.title}</h2><p>For Aanya Sharma · {roadmap.subject} · {roadmap.durationDays} days</p></div><div className="roadmap-card-side"><span>{roadmap.tasks.length} tasks</span><Button variant="secondary" onClick={() => onSelect(roadmap.source === 'AI Gateway' ? 'Generate with AI' : 'Create Roadmap')}>Open <ArrowRight size={16} /></Button></div></article>)}</section>
}

function ManualRoadmap({ notify }: { notify: (message: string, tone?: 'success' | 'error') => void }) {
  const [title, setTitle] = useState('Mathematics practice plan')
  const [duration, setDuration] = useState(10)
  const [tasks, setTasks] = useState<RoadmapTask[]>([{ id: 'manual-1', day: 1, title: 'Formula retrieval practice', description: 'Use recall cards and five guided questions.', subject: 'Mathematics', type: 'Study', priority: 'High', estimatedMinutes: 30, dueDate: '2026-08-29', resources: ['Formula cards'], status: 'not-started' }])
  const [savedDraft, setSavedDraft] = useState<RoadmapDraft | null>(null)
  const update = (id: string, key: 'title' | 'description', value: string) => setTasks((items) => items.map((item) => item.id === id ? { ...item, [key]: value } : item))
  const addTask = () => setTasks((items) => [...items, { id: `manual-${Date.now()}`, day: items.length + 1, title: 'New learning activity', description: 'Add a clear student-facing instruction.', subject: 'Mathematics', type: 'Practice', priority: 'Medium', estimatedMinutes: 30, dueDate: '2026-09-01', resources: [], status: 'not-started' }])
  const reorder = (index: number, direction: -1 | 1) => { const target = index + direction; if (target < 0 || target >= tasks.length) return; const next = [...tasks]; [next[index], next[target]] = [next[target], next[index]]; setTasks(next.map((task, position) => ({ ...task, day: position + 1 }))) }
  const makeDraft = (): RoadmapDraft => ({ id: savedDraft?.id ?? `manual-${Date.now()}`, title, studentId: 'student-aanya', subject: 'Mathematics', durationDays: duration, source: 'Manual', state: savedDraft?.state ?? 'draft', tasks, createdAt: '2026-08-28' })
  const save = async () => { const draft = await studyPathService.saveDraft(makeDraft()); setSavedDraft(draft); notify('Manual roadmap saved as a draft.') }
  const publish = async () => { const draft = await studyPathService.saveDraft(makeDraft()); const published = await studyPathService.publishRoadmap(draft.id); setSavedDraft(published); notify('Roadmap published. Aanya can now begin the path.') }
  return <section className="manual-layout"><article className="surface-card manual-form"><div className="card-title"><div><span className="eyebrow">MANUAL DRAFT</span><h2>Build a roadmap</h2></div><Badge tone="amber">Not published</Badge></div><div className="form-grid"><label className="field-label">Student<select defaultValue="student-aanya"><option value="student-aanya">Aanya Sharma · BCA Section B</option><option>Rohan Mehta · BCA Section B</option></select></label><label className="field-label">Subject<select><option>Mathematics</option><option>Database Systems</option></select></label><label className="field-label full">Roadmap title<input value={title} onChange={(event) => setTitle(event.target.value)} /></label><label className="field-label">Duration (days)<input type="number" min="1" max="30" value={duration} onChange={(event) => setDuration(Number(event.target.value))} /></label><label className="field-label">Assign to<select><option>Selected student</option><option>Selected class</option></select></label></div><div className="manual-actions"><Button variant="secondary" onClick={() => void save()}>Save draft</Button><Button onClick={() => void publish()}><Sparkles size={16} /> Publish roadmap</Button></div>{savedDraft?.state === 'published' && <p className="publish-success"><CheckCircle2 size={16} /> Published after explicit teacher approval.</p>}</article><article className="surface-card task-builder"><div className="card-title"><div><span className="eyebrow">TASK LIST</span><h2>{tasks.length} planned activities</h2></div><Button variant="secondary" onClick={addTask}><Plus size={16}/> Add task</Button></div><div className="builder-list">{tasks.map((task, index) => <div className="builder-item" key={task.id}><span className="drag-day">{task.day}</span><div><input aria-label={`Task ${task.day} title`} value={task.title} onChange={(event) => update(task.id, 'title', event.target.value)} /><input aria-label={`Task ${task.day} description`} value={task.description} onChange={(event) => update(task.id, 'description', event.target.value)} /></div><div className="reorder-buttons"><button aria-label="Move task up" disabled={index === 0} onClick={() => reorder(index, -1)}><ArrowUp size={15}/></button><button aria-label="Move task down" disabled={index === tasks.length - 1} onClick={() => reorder(index, 1)}><ArrowDown size={15}/></button><button aria-label="Delete task" onClick={() => setTasks((items) => items.filter((item) => item.id !== task.id).map((item, position) => ({ ...item, day: position + 1 })))}><Trash2 size={15}/></button></div></div>)}</div></article></section>
}

function GenerateRoadmap({ settings, notify }: { settings: GatewaySettings; notify: (message: string, tone?: 'success' | 'error') => void }) {
  const [minutes, setMinutes] = useState(30)
  const [duration, setDuration] = useState(10)
  const [generating, setGenerating] = useState(false)
  const [stage, setStage] = useState(0)
  const [draft, setDraft] = useState<RoadmapDraft | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [accepted, setAccepted] = useState(false)
  const reduced = useReducedMotion()
  const pathRef = useRef<SVGPathElement>(null)
  useLayoutEffect(() => { const path = pathRef.current; if (!generating || !path || reduced) return; const length = path.getTotalLength(); gsap.set(path, { strokeDasharray: length, strokeDashoffset: length }); const tween = gsap.to(path, { strokeDashoffset: 0, duration: 1.2, ease: 'power1.inOut' }); return () => { tween.kill() } }, [generating, reduced])
  const generate = async () => {
    setError(''); setDraft(null); setAccepted(false); setGenerating(true); setStage(0)
    const interval = window.setInterval(() => setStage((current) => (current + 1) % 3), 500)
    try { const created = await studyPathService.generateRoadmapDraft({ studentId: 'student-aanya', subject: 'Mathematics', prediction: 76, weakAreas: ['Calculus applications', 'Timed problem solving', 'Trigonometry'], minutesPerDay: minutes, durationDays: duration }, settings); setDraft(created) } catch (caught) { setError(caught instanceof Error ? caught.message : 'The AI Gateway could not create a roadmap draft.') } finally { window.clearInterval(interval); setGenerating(false) }
  }
  const updateDraftTask = (id: string, title: string) => setDraft((current) => current ? { ...current, tasks: current.tasks.map((task) => task.id === id ? { ...task, title } : task) } : current)
  const saveEdits = async () => { if (!draft) return; const saved = await studyPathService.saveDraft(draft); setDraft(saved); setEditing(null); notify('Draft changes saved. It is still awaiting teacher approval.') }
  const accept = () => { setAccepted(true); notify('Draft accepted for review. Publish is still a separate teacher action.') }
  const publish = async () => { if (!draft || !accepted) return; const published = await studyPathService.publishRoadmap(draft.id); setDraft(published); notify('Roadmap published and shared with Aanya.') }
  const discard = async () => { if (draft) await studyPathService.discardRoadmap(draft.id); setDraft(null); setAccepted(false); notify('Draft discarded.') }
  const phases = ['Reading performance data…', 'Identifying weak areas…', 'Drafting daily tasks…']
  return <section className="generate-panel">
    <AnimatePresence mode="wait">{!generating && !draft && !error && <motion.div className="surface-card generator-form" key="form" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }}><div className="generator-heading"><span className="ai-spark"><Sparkles size={21}/></span><div><span className="eyebrow">AI GATEWAY</span><h2>Generate personalized roadmap</h2><p>The result will be a draft that needs your review before it can publish.</p></div></div><div className="form-grid three-form"><label className="field-label">Student<select><option>Aanya Sharma · BCA Section B</option></select></label><label className="field-label">Subject<select><option>Mathematics</option><option>Database Systems</option></select></label><label className="field-label">Read-only prediction<div className="read-only-field">76% <Badge tone="green">Teacher verified</Badge></div></label><label className="field-label span-two">Weak areas<div className="chip-input"><span>Calculus applications</span><span>Timed problem solving</span><span>Trigonometry</span></div></label><label className="field-label">Available time / day<select value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}><option value="20">20 minutes</option><option value="30">30 minutes</option><option value="45">45 minutes</option></select></label><label className="field-label">Duration<select value={duration} onChange={(event) => setDuration(Number(event.target.value))}><option value="5">5 days</option><option value="10">10 days</option><option value="14">14 days</option></select></label></div><div className="gateway-hint"><Bot size={17}/><span>{settings.provider === 'mock' ? 'Using the built-in mock generator. Add a personal provider key in Settings to test a live gateway.' : `Using your ${settings.provider} key for this session.`}</span></div><Button onClick={() => void generate()}><Sparkles size={17}/> Generate with AI Gateway</Button></motion.div>}
      {generating && <motion.div className="surface-card generation-state" key="generating" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><svg viewBox="0 0 600 180" aria-hidden="true"><path ref={pathRef} d="M28 124 C108 8 194 176 292 80 S444 20 564 102"/></svg><div className="generation-copy"><span className="ai-spark"><Sparkles size={21}/></span><div><span className="eyebrow">AI GATEWAY AT WORK</span><h2>{phases[stage]}</h2><p>Creating a teacher-reviewable sequence of daily tasks.</p></div></div><div className="generation-steps">{phases.map((phase, index) => <span className={cn(index <= stage && 'done')} key={phase}>{index < stage ? <Check size={15}/> : <i/>}{phase}</span>)}</div></motion.div>}
      {error && <motion.div className="surface-card gateway-error" key="error" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}><CircleAlert size={25}/><div><h2>We couldn’t parse a usable roadmap draft.</h2><p>{error}</p><Button onClick={() => { setError(''); void generate() }}><RotateCcw size={16}/> Try generation again</Button></div></motion.div>}
      {draft && <motion.div className="draft-result" key="draft" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}><article className="draft-banner"><div><Badge tone={draft.state === 'published' ? 'green' : 'amber'}>{draft.state === 'published' ? 'Published' : 'AI Gateway draft — review required'}</Badge><h2>{draft.title}</h2><p>For Aanya Sharma · {draft.subject} · {draft.durationDays} days</p></div><div className="draft-actions">{draft.state !== 'published' && <><Button variant="secondary" onClick={() => void discard()}><Trash2 size={16}/> Discard</Button><Button variant="secondary" onClick={() => { setDraft(null); setAccepted(false) }}><RotateCcw size={16}/> Regenerate</Button><Button variant="secondary" onClick={accept}><Check size={16}/> {accepted ? 'Accepted for publish' : 'Accept draft'}</Button><Button disabled={!accepted} onClick={() => void publish()}><Sparkles size={16}/> Publish</Button></>}</div></article><div className="draft-node-list">{draft.tasks.map((task, index) => <motion.article className="draft-task" key={task.id} initial={reduced ? false : { opacity: 0, scale: .8, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ delay: index * .1, type: 'spring', stiffness: 280, damping: 18 }}><span>{task.day}</span><div>{editing === task.id ? <input value={task.title} onChange={(event) => updateDraftTask(task.id, event.target.value)} /> : <><small>DAY {task.day} · {task.type}</small><strong>{task.title}</strong><p>{task.description}</p></>}</div>{editing === task.id ? <Button variant="secondary" onClick={() => void saveEdits()}>Save</Button> : draft.state !== 'published' && <Button variant="quiet" onClick={() => setEditing(task.id)}>Edit</Button>}</motion.article>)}</div><p className="draft-boundary"><ShieldCheck size={16}/> This roadmap is AI Gateway output. {draft.state === 'published' ? 'It was explicitly approved and published by a teacher.' : 'It cannot reach students until a teacher accepts and publishes it.'}</p></motion.div>}</AnimatePresence>
  </section>
}

function TaskManager({ notify }: { notify: (message: string, tone?: 'success' | 'error') => void }) {
  const state = useAsyncData(studyPathService.getTasks)
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [taskType, setTaskType] = useState<TaskKind>('Study')
  const move = async (id: string, direction: -1 | 1) => state.setData(await studyPathService.reorderTask(id, direction))
  const create = async () => { if (!title.trim()) return; const task = await studyPathService.createTask({ title, description: 'Teacher-created task. Add instructions and supporting resources.', subject: 'Mathematics', type: taskType, priority: 'Medium', estimatedMinutes: 30, dueDate: '2026-09-05', resources: ['Teacher notes'] }); state.setData([...(state.data ?? []), task]); setTitle(''); setCreating(false); notify('Task created and added to the roadmap.') }
  if (state.loading) return <DashboardSkeleton />
  return <section className="surface-card task-management"><div className="card-title"><div><span className="eyebrow">TASK MANAGEMENT</span><h2>Maths momentum · Week 1</h2><p className="micro-copy">Drag-style ordering controls keep daily tasks clear for Aanya.</p></div><Button onClick={() => setCreating((value) => !value)}><Plus size={16}/> Create task</Button></div>{creating && <div className="create-task-inline"><input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Task title"/><select value={taskType} onChange={(event) => setTaskType(event.target.value as TaskKind)}><option>Study</option><option>Quiz</option><option>Assignment</option><option>Practice</option></select><Button onClick={() => void create()} disabled={!title.trim()}>Add</Button><Button variant="quiet" onClick={() => setCreating(false)}>Cancel</Button></div>}<div className="management-rows">{(state.data ?? []).map((task, index, list) => <div key={task.id}><span className="row-order">{task.day}</span><span className="row-copy"><strong>{task.title}</strong><small>{task.type} · {task.estimatedMinutes} min · Due {task.dueDate}</small></span><StatusBadge status={task.status}/><button aria-label="Move task up" disabled={index === 0} onClick={() => void move(task.id, -1)}><ArrowUp size={16}/></button><button aria-label="Move task down" disabled={index === list.length - 1} onClick={() => void move(task.id, 1)}><ArrowDown size={16}/></button></div>)}</div></section>
}

function StudentProgress() { const students = useAsyncData(studyPathService.getStudents); if (students.loading) return <DashboardSkeleton />; return <section className="progress-roster">{(students.data ?? []).map((student, index) => <article className="surface-card" key={student.id}><span className="initial-avatar">{student.initials}</span><div><h2>{student.name}</h2><p>{student.weakAreas[0]} · {student.prediction.percentage}% predicted performance</p><div className="student-progress"><i style={{ width: `${[20, 0, 55][index]}%` }}/></div><small>{[2, 0, 5][index]}/10 roadmap tasks verified</small></div><Badge tone={student.prediction.dataStatus === 'Teacher verified' ? 'green' : 'amber'}>{student.prediction.dataStatus}</Badge></article>)}</section> }

function VerificationQueue({ notify }: { notify: (message: string, tone?: 'success' | 'error') => void }) {
  const state = useAsyncData(studyPathService.getTasks)
  const [reviewing, setReviewing] = useState<RoadmapTask | null>(null)
  if (state.loading) return <DashboardSkeleton />
  const queue = (state.data ?? []).filter((task) => task.status === 'submitted' || task.status === 'needs-revision')
  const receive = (task: RoadmapTask) => { state.setData((state.data ?? []).map((item) => item.id === task.id ? task : item)); setReviewing(null); notify(task.status === 'verified' ? 'Task verified and marks saved.' : 'Revision request sent to Aanya.') }
  return <><section className="verification-heading"><PageHeading eyebrow="TEACHER DECISION" title="Verification queue" detail="Review student work, then save a clear verification decision and feedback." /></section>{queue.length === 0 ? <EmptyState icon={<CheckCircle2 size={25}/>} title="No tasks awaiting verification" detail="You’re up to date. New submissions will appear here." /> : <section className="surface-card table-card"><div className="table-wrap"><table><thead><tr><th>Student</th><th>Task</th><th>Submitted</th><th>Status</th><th /></tr></thead><tbody>{queue.map((task) => <tr key={task.id}><td><strong>Aanya Sharma</strong><small>BCA · Section B</small></td><td>{task.title}</td><td>{task.submission ? 'Today, 10:42 AM' : '—'}</td><td><StatusBadge status={task.status}/></td><td><Button onClick={() => setReviewing(task)}>{task.status === 'submitted' ? 'Verify' : 'Review'}</Button></td></tr>)}</tbody></table></div></section>}<ReviewModal task={reviewing} onClose={() => setReviewing(null)} onSaved={receive}/></>
}

function ReviewModal({ task, onClose, onSaved }: { task: RoadmapTask | null; onClose: () => void; onSaved: (task: RoadmapTask) => void }) {
  const [status, setStatus] = useState<'submitted' | 'verified' | 'needs-revision'>('verified')
  const [feedback, setFeedback] = useState('Clear method and strong effort. Keep showing your working in the final two questions.')
  const [marks, setMarks] = useState('8')
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (task) { setStatus(task.status === 'needs-revision' ? 'needs-revision' : 'verified'); setFeedback(task.feedback ?? 'Clear method and strong effort. Keep showing your working in the final two questions.'); setMarks(String(task.marks ?? 8)) } }, [task])
  const save = async () => { if (!task || !feedback.trim()) return; setSaving(true); try { onSaved(await studyPathService.verifyTask(task.id, { status, feedback, marks: status === 'verified' ? Number(marks) : undefined })) } finally { setSaving(false) } }
  return <AnimatePresence>{task && <motion.div className="modal-layer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><motion.div className="modal review-modal" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 15 }} role="dialog" aria-modal="true" aria-label="Review submission"><button className="modal-close" aria-label="Close review" onClick={onClose}><X size={19}/></button><span className="eyebrow">REVIEW SUBMISSION</span><h2>{task.title}</h2><div className="submission-view"><strong>Aanya’s submission</strong><p>{task.submission || 'No attachment text was included with this submission.'}</p></div><div className="suggestion-note"><Bot size={17}/><span><strong>AI Gateway suggestion only</strong> The response appears complete, but verify the method and accuracy yourself.</span></div><label className="field-label">Teacher feedback<textarea value={feedback} onChange={(event) => setFeedback(event.target.value)} /></label><div className="review-controls"><label className="field-label">Marks / 10<input type="number" min="0" max="10" value={marks} onChange={(event) => setMarks(event.target.value)} disabled={status !== 'verified'} /></label><fieldset><legend>Decision</legend><label><input type="radio" checked={status === 'submitted'} onChange={() => setStatus('submitted')}/> Pending</label><label><input type="radio" checked={status === 'verified'} onChange={() => setStatus('verified')}/> Verified</label><label><input type="radio" checked={status === 'needs-revision'} onChange={() => setStatus('needs-revision')}/> Needs revision</label></fieldset></div><Button disabled={saving || !feedback.trim()} onClick={() => void save()}>{saving ? 'Saving…' : 'Save verification'} <Check size={16}/></Button></motion.div></motion.div>}</AnimatePresence>
}

function TeacherDataPage({ page, navigate }: { page: string; navigate: (page: string) => void }) {
  const labels: Record<string, [string, string]> = {
    'My Subjects': ['My subjects', 'The assigned subjects where you can create and review learning roadmaps.'],
    Subjects: ['Subjects', 'Subject performance records for your current cohort.'],
    Performance: ['Performance', 'Verified academic signals from assessments, attendance, and task activity.'],
    Predictions: ['Predictions', 'Current model outputs and their verification status.'],
  }
  const [title, detail] = labels[page] ?? ['Assigned data', 'Your current role has access to this academic view.']
  return <><PageHeading eyebrow="ACADEMIC DATA" title={title} detail={detail} action={<Button variant="secondary" onClick={() => navigate('Roadmaps')}>Create roadmap <Route size={16}/></Button>} /><section className="metric-grid three"><Metric label="Mathematics" value="72%" note="Verified cohort average" icon={<BookOpen size={20}/>} /><Metric label="Assessment completion" value="91%" note="Last 30 days" icon={<FileCheck2 size={20}/>} tone="green"/><Metric label="Review status" value="4" note="Items awaiting action" icon={<ClipboardCheck size={20}/>} tone="amber"/></section><section className="surface-card table-card simple-data"><div className="card-title"><div><span className="eyebrow">CURRENT TERM</span><h2>Visible academic records</h2></div><Badge tone="blue">Your assigned cohort</Badge></div><div className="table-wrap"><table><thead><tr><th>Student</th><th>Subject</th><th>Assessment average</th><th>Prediction</th><th>Data status</th></tr></thead><tbody><tr><td>Aanya Sharma</td><td>Mathematics</td><td>74%</td><td>76%</td><td><Badge tone="green">Teacher verified</Badge></td></tr><tr><td>Rohan Mehta</td><td>Mathematics</td><td>63%</td><td>64%</td><td><Badge tone="amber">Awaiting verification</Badge></td></tr></tbody></table></div></section></>
}

function ReportsPage({ notify }: { notify: (message: string) => void }) { const [range, setRange] = useState('This semester'); return <><PageHeading eyebrow="REPORTING" title="Academic reports" detail="Export a concise, presentation-ready snapshot for your assigned academic scope." action={<Button onClick={() => notify(`Your ${range.toLowerCase()} report is ready to download.`)}><FileText size={16}/> Export report</Button>} /><section className="surface-card report-builder"><div><span className="eyebrow">REPORT SCOPE</span><h2>Performance & roadmap engagement</h2><p>Includes verified prediction outcomes, task verification activity, and progress signals.</p></div><label className="field-label">Time period<select value={range} onChange={(event) => setRange(event.target.value)}><option>This semester</option><option>Last 30 days</option><option>Previous semester</option></select></label></section><section className="report-preview"><article><strong>72%</strong><span>Verified average performance</span></article><article><strong>83%</strong><span>Roadmap task completion</span></article><article><strong>94%</strong><span>Data verification rate</span></article></section></> }

function AdminDashboard() { return <><PageHeading eyebrow="SYSTEM OVERVIEW" title="Academic intelligence, safely governed." detail="A high-level view of activity across your institution. Model artifacts and raw internal features are not available in this workspace." /><section className="metric-grid four"><Metric label="Active students" value="1,248" note="Across 8 branches" icon={<Users size={20}/>} /><Metric label="Teachers" value="96" note="Class and subject roles" icon={<GraduationCap size={20}/>} tone="violet"/><Metric label="Verified records" value="91%" note="Current semester" icon={<ShieldCheck size={20}/>} tone="green"/><Metric label="Published roadmaps" value="338" note="Teacher approved" icon={<Route size={20}/>} tone="blue"/></section><section className="analytics-grid"><article className="surface-card chart-card"><div className="card-title"><div><span className="eyebrow">PREDICTION ANALYTICS</span><h2>Institutional performance trend</h2></div><Badge tone="green">+4.2 pts</Badge></div><ResponsiveContainer width="100%" height={280}><AreaChart data={historyChart.map((point) => ({ ...point, score: point.score - 4 }))}><defs><linearGradient id="admin-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#14b8a6" stopOpacity=".25"/><stop offset="1" stopColor="#14b8a6" stopOpacity="0"/></linearGradient></defs><CartesianGrid vertical={false} stroke="#eef0f5"/><XAxis dataKey="month" axisLine={false} tickLine={false}/><YAxis axisLine={false} tickLine={false}/><Tooltip/><Area type="monotone" dataKey="score" stroke="#0f9688" strokeWidth={3} fill="url(#admin-fill)"/></AreaChart></ResponsiveContainer></article><article className="surface-card governance-card"><LockKeyhole size={24}/><span className="eyebrow">ACCESS CONTROL</span><h2>Model internals stay protected.</h2><p>Admins can review outcomes and governance signals but cannot access raw model artifacts, feature identifiers, or personal gateway keys.</p></article></section></> }

function AdminDataPage({ page, notify }: { page: string; notify: (message: string) => void }) { const info: Record<string, [string, string, string]> = { Users: ['Users', 'Manage user access across all academic roles.', '1,344'], Students: ['Students', 'Maintain enrolled student records and role assignments.', '1,248'], Teachers: ['Teachers', 'Manage class and subject teacher permissions.', '96'], Classes: ['Classes', 'Maintain class sections and their assigned teachers.', '42'], Branches: ['Branches', 'Manage institution branches and departments.', '8'], Semesters: ['Semesters', 'Set current semester structures and dates.', '6'], Subjects: ['Subjects', 'Maintain approved academic subjects and mappings.', '34'] }; const [title, detail, value] = info[page] ?? ['Academic data', 'Manage institution records in one secure place.', '—']; const [query, setQuery] = useState(''); const rows = useMemo(() => ['BCA Section B', 'BCA Section A', 'Computer Science', 'Mathematics'].filter((row) => row.toLowerCase().includes(query.toLowerCase())), [query]); return <><PageHeading eyebrow="ADMINISTRATION" title={title} detail={detail} action={<Button onClick={() => notify(`New ${title.slice(0, -1).toLowerCase() || 'record'} workflow opened.`)}><Plus size={16}/> Add {title.slice(0, -1)}</Button>} /><section className="admin-data-top"><Metric label={`Total ${title.toLowerCase()}`} value={value} note="Current active records" icon={<Users size={20}/>} /><div className="search-box"><Search size={17}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${title.toLowerCase()}`} /></div></section><section className="surface-card table-card"><div className="table-wrap"><table><thead><tr><th>Name</th><th>Status</th><th>Updated</th><th /></tr></thead><tbody>{rows.map((row, index) => <tr key={row}><td><strong>{row}</strong></td><td><Badge tone="green">Active</Badge></td><td>{index + 1} day{index ? 's' : ''} ago</td><td><Button variant="quiet" onClick={() => notify(`${row} is ready to edit.`)}>Manage <ChevronRight size={16}/></Button></td></tr>)}</tbody></table></div></section></> }

const root = document.getElementById('root')
if (!root) throw new Error('StudyPath AI could not find the app root.')

createRoot(root).render(<App />)
