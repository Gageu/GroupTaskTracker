import { useEffect, useMemo, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import * as echarts from 'echarts'
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth'
import { onValue, ref, set } from 'firebase/database'
import {
  AlertTriangle, ArrowRight, BookOpen, CalendarDays, Check, CheckCircle2,
  ChevronDown, ChevronRight, ClipboardCheck, Cloud, Download, ExternalLink, FileText,
  Filter, Flag, FolderOpen, GitBranch, LayoutDashboard, ListChecks, Lock, LogIn,
  LogOut, Menu, Search, ShieldAlert, Sparkles, Target, Users, X,
} from 'lucide-react'
import {
  auditFlags, changeCoverage, deliverables, missingInputs, scenarios, sourceById,
  sourceHref, sources, stages, tasks, team, type Citation, type Task,
} from './data'
import { auth, db } from './firebase'
import './App.css'

type View = 'overview' | 'deliverables' | 'plan' | 'traceability' | 'sources'
type Status = 'Not started' | 'In progress' | 'Blocked' | 'Done'
type TaskState = Record<string, { owner: string; status: Status }>
type SyncStatus = 'signed-out' | 'connecting' | 'synced' | 'error'

const statuses: Status[] = ['Not started', 'In progress', 'Blocked', 'Done']
const viewIds: View[] = ['overview', 'deliverables', 'plan', 'traceability', 'sources']
const navItems: { id: View; label: string; icon: typeof LayoutDashboard; note: string }[] = [
  { id: 'overview', label: 'Mission control', icon: LayoutDashboard, note: 'Start here' },
  { id: 'deliverables', label: 'Deliverable playbooks', icon: BookOpen, note: '5 graded outputs' },
  { id: 'plan', label: 'Team work plan', icon: ListChecks, note: `${tasks.length} actionable tasks` },
  { id: 'traceability', label: 'Coverage & tracing', icon: GitBranch, note: 'Requirements to demo' },
  { id: 'sources', label: 'Source library', icon: FolderOpen, note: `${sources.length} local documents` },
]

const viewFromHash = (): View => {
  const value = window.location.hash.replace('#/', '').split('?')[0] as View
  return viewIds.includes(value) ? value : 'overview'
}

const defaultTaskState = (): TaskState =>
  Object.fromEntries(tasks.map((task) => [task.id, { owner: task.lead, status: 'Not started' as Status }]))

const mergeRemoteTasks = (raw: unknown): TaskState => {
  const next = defaultTaskState()
  if (!raw || typeof raw !== 'object') return next
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!(id in next) || !entry || typeof entry !== 'object') continue
    const record = entry as { owner?: unknown; status?: unknown }
    if (typeof record.owner === 'string' && typeof record.status === 'string' && statuses.includes(record.status as Status)) {
      next[id] = { owner: record.owner, status: record.status as Status }
    }
  }
  return next
}

const authErrorMessage = (error: unknown): string => {
  const code = typeof error === 'object' && error && 'code' in error ? String((error as { code: unknown }).code) : ''
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Check with your project admin for your Firebase Auth credentials.'
    case 'auth/invalid-email':
      return 'Enter a valid email address.'
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Wait a moment and try again.'
    default:
      return error instanceof Error ? error.message : 'Unable to sign in.'
  }
}

function CitationLink({ citation }: { citation: Citation }) {
  const source = sourceById[citation.source]
  const location = citation.page ? `p. ${citation.page}` : citation.label
  return (
    <a className="citation" href={sourceHref(citation.source, citation.page)} target="_blank" rel="noreferrer" title={`${source.title}${location ? ` — ${location}` : ''}`}>
      [^{citation.source}^]{location ? <span> · {location}</span> : null}
    </a>
  )
}

function Citations({ items }: { items: Citation[] }) {
  return <span className="citation-list">{items.map((citation, index) => <CitationLink key={`${citation.source}-${index}`} citation={citation} />)}</span>
}

function WeightChart() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!ref.current) return
    const chart = echarts.init(ref.current)
    chart.setOption({
      animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      grid: { left: 12, right: 38, top: 8, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'none' }, formatter: '{b}: {c}%' },
      xAxis: { type: 'value', max: 35, show: false },
      yAxis: {
        type: 'category', inverse: true,
        data: deliverables.map((item) => item.short),
        axisLine: { show: false }, axisTick: { show: false },
        axisLabel: { color: '#35434a', fontFamily: 'Manrope Variable', fontSize: 13, fontWeight: 600 },
      },
      series: [{
        type: 'bar', barWidth: 16,
        data: deliverables.map((item) => ({ value: item.weight, itemStyle: { color: item.color, borderRadius: 3 } })),
        label: { show: true, position: 'right', formatter: '{c}%', color: '#24343c', fontFamily: 'Manrope Variable', fontWeight: 700 },
        showBackground: true, backgroundStyle: { color: '#e7e9e5', borderRadius: 3 },
      }],
    })
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(ref.current)
    return () => { observer.disconnect(); chart.dispose() }
  }, [])
  return <div className="weight-chart" ref={ref} role="img" aria-label="Deliverable weights: Plan 10%, Process 15%, Vision 15%, WRS 30%, Presentation and prototype 30%" />
}

function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="progress-wrap" aria-label={`${label}: ${value}%`}>
      <div className="progress-meta"><span>{label}</span><strong>{value}%</strong></div>
      <div className="progress-track"><span style={{ width: `${value}%` }} /></div>
    </div>
  )
}

function Overview({ taskState, user, syncStatus, navigate, onOpenSignIn }: { taskState: TaskState; user: User | null; syncStatus: SyncStatus; navigate: (view: View) => void; onOpenSignIn: () => void }) {
  const done = tasks.filter((task) => taskState[task.id]?.status === 'Done').length
  const progress = Math.round((done / tasks.length) * 100)
  return (
    <div className="view overview-view">
      <section className="hero">
        <div className="hero-copy">
          <div className="overline"><span className="pulse-dot" /> CPTS 484 · PHASE II · THEIA</div>
          <h1>Turn the assignment into<br /><em>a team operating plan.</em></h1>
          <p className="hero-lede">Phase II is a second, more formal requirements-engineering pass plus a scenario-driven functional prototype. This guide connects every work package to your Phase I baseline and the exact course document behind it.</p>
          <div className="hero-actions">
            <button className="button primary" onClick={() => navigate('plan')}>Open the work plan <ArrowRight size={17} /></button>
            <a className="button secondary" href={sourceHref(1, 2)} target="_blank" rel="noreferrer">Read assignment <ExternalLink size={16} /></a>
          </div>
          <div className="hero-footnote"><CheckCircle2 size={16} /> Sources bundled locally · PDF links open at the cited page</div>
        </div>
        <div className="hero-brief">
          <div className="brief-top"><span>THE SHORT VERSION</span><Target size={20} /></div>
          <p>Preserve the Phase I WRS. Add <strong>KAOS goal + responsibility models</strong> and an <strong>obstacle model</strong>. Model your <strong>team process</strong> in IDEF0. Bound the real demo as <strong>Release 1.0</strong>. Demonstrate something for <strong>all four scenarios</strong>.</p>
          <Citations items={[{ source: 1, page: 1 }, { source: 2, page: 3 }, { source: 7, page: 12 }]} />
        </div>
      </section>

      <section className="metric-strip" aria-label="Project summary">
        <div><strong>5</strong><span>graded deliverables</span></div>
        <div><strong>{tasks.length}</strong><span>coordinated tasks</span></div>
        <div><strong>4</strong><span>scenario demo slices</span></div>
        <div><strong>{done}/{tasks.length}</strong><span>marked complete here</span></div>
      </section>

      <div className="two-column overview-grid">
        <section className="section-block">
          <div className="section-heading"><div><span className="section-kicker">GRADE WEIGHTS</span><h2>Put effort where the points are.</h2></div><Citations items={[{ source: 1, page: 2 }]} /></div>
          <WeightChart />
          <p className="section-note">WRS and presentation/prototype together account for <strong>60%</strong>. Run them as linked workstreams: each demo slice should produce requirement, trace, and validation evidence.</p>
        </section>
        <section className="section-block progress-panel">
          <div className="section-heading"><div><span className="section-kicker">TEAM PROGRESS</span><h2>Your team’s working board.</h2></div></div>
          <ProgressBar value={progress} label={user ? `${done} tasks done` : 'Sign in to view live progress'} />
          <p>{user ? (syncStatus === 'error' ? 'Signed in, but Firebase could not sync task data. Check your database rules or connection.' : 'Live-synced across browsers with Firebase. Suggested coordinators are based on Phase I roles; the whole team remains responsible for coherent documents and code.') : 'Sign in with your team Firebase account to view live task progress and sync assignments across teammates.'}</p>
          {user ? <button className="text-link" onClick={() => navigate('plan')}>Review assignments <ArrowRight size={16} /></button> : <button className="text-link" onClick={onOpenSignIn}>Sign in to sync <ArrowRight size={16} /></button>}
          <Citations items={[{ source: 5, page: 8 }, { source: 18, page: 4 }]} />
        </section>
      </div>

      <section className="section-block sequence-section">
        <div className="section-heading"><div><span className="section-kicker">DEPENDENCY-AWARE SEQUENCE</span><h2>Work in loops, not isolated documents.</h2></div><Citations items={[{ source: 7, page: 12 }, { source: 12, page: 17 }]} /></div>
        <div className="sequence-grid">
          {[
            ['01', 'Align & baseline', 'Verify deadlines, recover instructor feedback, preserve Phase I IDs, assign coordinators.'],
            ['02', 'Decide & model', 'Resolve four new changes; draft Vision scope; build KAOS and IDEF0 from actual work.'],
            ['03', 'Build four slices', 'Implement real logic or explicit simulations for navigation, obstacles, setup, and emergency.'],
            ['04', 'Integrate evidence', 'Synchronize requirements, Release 1.0 scope, process diagrams, manual, and demo claims.'],
            ['05', 'Validate & rehearse', 'Run scenario/failure tests, repair trace links, rehearse Zoom, and package evidence.'],
          ].map(([number, title, copy]) => <div className="sequence-step" key={number}><span>{number}</span><h3>{title}</h3><p>{copy}</p></div>)}
        </div>
      </section>

      <div className="two-column meeting-grid">
        <section className="section-block meeting-agenda" id="meeting-agenda">
          <div className="section-heading"><div><span className="section-kicker">FIRST TEAM MEETING · 60 MINUTES</span><h2>Leave with decisions, not just tasks.</h2></div><CalendarDays size={24} /></div>
          <ol className="agenda-list">
            <li><span>10 min</span><div><strong>Confirm the target</strong><p>Read the five weights and agree that the demo covers all four scenarios at some level.</p></div></li>
            <li><span>15 min</span><div><strong>Resolve scope decisions</strong><p>Choose prototype platform, simulation boundaries, HIPAA-vs-disclaimer path, and Release 1.0 candidates.</p></div></li>
            <li><span>15 min</span><div><strong>Assign the work</strong><p>Accept or change every suggested owner; name a reviewer and demo captain for each scenario.</p></div></li>
            <li><span>10 min</span><div><strong>Set internal gates</strong><p>Schedule model review, four-slice integration, full-document consistency review, and rehearsal.</p></div></li>
            <li><span>10 min</span><div><strong>Surface blockers</strong><p>Retrieve the KAOS tutorial, Phase I feedback, current schedule, and tool access.</p></div></li>
          </ol>
        </section>
        <section className="section-block baseline-panel">
          <div className="section-heading"><div><span className="section-kicker">PHASE I STARTING POINT</span><h2>Build on what exists.</h2></div></div>
          <img src={`${import.meta.env.BASE_URL}theia-prototype.png`} alt="Phase I THEIA prototype mock-up showing indoor map navigation" className="prototype-image" />
          <p>The existing WRS already contains <strong>10 goals, 14 FRs, 9 NFRs, and 22 functional specifications</strong>. Phase II should improve this baseline and its evidence rather than restart.</p>
          <Citations items={[{ source: 3, page: 31 }, { source: 3, page: 38 }, { source: 3, page: 43 }, { source: 3, page: 47 }]} />
        </section>
      </div>

      <section className="section-block missing-section">
        <div className="section-heading"><div><span className="section-kicker">DO NOT GUESS</span><h2>Four inputs still need retrieval or confirmation.</h2></div><AlertTriangle size={24} /></div>
        <div className="missing-grid">
          {missingInputs.map((item) => <article key={item.title}><h3>{item.title}</h3><p>{item.why}</p><strong>{item.action}</strong></article>)}
        </div>
      </section>
    </div>
  )
}

function DeliverablesView({ navigate }: { navigate: (view: View) => void }) {
  const [open, setOpen] = useState<string[]>(deliverables.map((item) => item.id))
  const toggle = (id: string) => setOpen((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id])
  return (
    <div className="view">
      <header className="page-intro">
        <span className="section-kicker">ASSIGNMENT → FINISHED ARTIFACT</span>
        <h1>Five deliverable playbooks</h1>
        <p>Use these as acceptance criteria while drafting. “Required” distinguishes explicit course expectations from optional modeling choices and team recommendations.</p>
      </header>
      <div className="deliverable-list">
        {deliverables.map((item) => {
          const expanded = open.includes(item.id)
          const itemTasks = tasks.filter((task) => task.deliverable === item.id)
          return (
            <section className="deliverable" key={item.id} style={{ '--deliverable-color': item.color } as React.CSSProperties}>
              <button className="deliverable-header" onClick={() => toggle(item.id)} aria-expanded={expanded} aria-controls={`deliverable-${item.id}`}>
                <span className="deliverable-weight">{item.weight}<small>%</small></span>
                <span className="deliverable-title"><span>{item.short}</span><strong>{item.title}</strong></span>
                <span className="deliverable-count">{itemTasks.length} linked tasks</span>
                <ChevronDown className={expanded ? 'rotated' : ''} size={22} />
              </button>
              {expanded && <div className="deliverable-body" id={`deliverable-${item.id}`}>
                <p className="deliverable-summary">{item.summary} <Citations items={item.citations} /></p>
                <div className="deliverable-columns">
                  <div><h3>Produce this</h3><ul>{item.mustProduce.map((entry) => <li key={entry}><FileText size={16} />{entry}</li>)}</ul></div>
                  <div><h3>Definition of done</h3><ul>{item.doneWhen.map((entry) => <li key={entry}><Check size={16} />{entry}</li>)}</ul></div>
                </div>
                <div className="avoid-note"><ShieldAlert size={19} /><div><strong>Common failure mode</strong><p>{item.avoid}</p></div></div>
                <button className="text-link" onClick={() => navigate('plan')}>Open {item.short} tasks <ArrowRight size={15} /></button>
              </div>}
            </section>
          )
        })}
      </div>
      <section className="rule-callout"><Sparkles size={22} /><div><h2>One document should never quietly contradict another.</h2><p>When scope or behavior changes, record the decision and update the plan, WRS, Vision, prototype, manual, and presentation together. Change impact analysis is part of the work, not administrative overhead.</p><Citations items={[{ source: 12, page: 12 }, { source: 12, page: 17 }]} /></div></section>
    </div>
  )
}

function TaskDialog({ task, state, updateTask }: { task: Task; state: TaskState; updateTask: (id: string, patch: Partial<{ owner: string; status: Status }>) => void }) {
  const deliverable = deliverables.find((item) => item.id === task.deliverable)!
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild><button className="task-title-button">{task.title}</button></Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="task-dialog">
          <div className="dialog-topline"><span style={{ color: deliverable.color }}>{deliverable.title}</span><Dialog.Close className="icon-button" aria-label="Close task details"><X size={20} /></Dialog.Close></div>
          <Dialog.Title>{task.id} · {task.title}</Dialog.Title>
          <Dialog.Description>{task.detail}</Dialog.Description>
          <div className="dialog-output"><span>EXPECTED OUTPUT</span><strong>{task.output}</strong></div>
          <div className="dialog-grid">
            <div><span>Stage</span><strong>{task.stage}</strong></div>
            <div><span>Relative effort</span><strong>{task.effort === 'S' ? 'Small' : task.effort === 'M' ? 'Medium' : 'Large'}</strong></div>
            <div><span>Suggested reviewer</span><strong>{task.reviewer}</strong></div>
            <div><span>Dependencies</span><strong>{task.dependsOn.length ? task.dependsOn.join(', ') : 'None'}</strong></div>
          </div>
          <div className="dialog-controls">
            <label>Coordinator<select value={state[task.id]?.owner ?? task.lead} onChange={(event) => updateTask(task.id, { owner: event.target.value })}>{team.map((name) => <option key={name}>{name}</option>)}</select></label>
            <label>Status<select value={state[task.id]?.status ?? 'Not started'} onChange={(event) => updateTask(task.id, { status: event.target.value as Status })}>{statuses.map((status) => <option key={status}>{status}</option>)}</select></label>
          </div>
          <div className="dialog-sources"><span>Evidence for this task</span><Citations items={task.citations} /></div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function SignInDialog({ open, onOpenChange, onSuccess }: { open: boolean; onOpenChange: (open: boolean) => void; onSuccess: (email: string) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setPassword('')
      setError('')
    }
    onOpenChange(nextOpen)
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!email.trim() || !password) {
      setError('Enter both email and password.')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password)
      setPassword('')
      onOpenChange(false)
      onSuccess(credential.user.email ?? email.trim())
    } catch (err) {
      setError(authErrorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="task-dialog auth-dialog">
          <div className="dialog-topline"><span>TEAM SYNC · FIREBASE AUTH</span><Dialog.Close className="icon-button" aria-label="Close sign in dialog"><X size={20} /></Dialog.Close></div>
          <Dialog.Title>Team sign in</Dialog.Title>
          <Dialog.Description>Sign in with an Email/Password account registered in Firebase Authentication to load and update shared task assignments.</Dialog.Description>
          <form className="auth-form" onSubmit={handleSubmit}>
            <label>
              <span>Team email</span>
              <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="teammate@example.com" autoComplete="email" required />
            </label>
            <label>
              <span>Password</span>
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter password" autoComplete="current-password" required />
            </label>
            {error && <p className="auth-error" role="alert">{error}</p>}
            <div className="auth-actions">
              <Dialog.Close asChild><button type="button" className="button secondary">Cancel</button></Dialog.Close>
              <button type="submit" className="button primary" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'}</button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function WorkPlan({
  taskState,
  updateTask,
  announce,
  user,
  authReady,
  syncStatus,
  syncError,
  onOpenSignIn,
}: {
  taskState: TaskState
  updateTask: (id: string, patch: Partial<{ owner: string; status: Status }>) => void
  announce: (message: string) => void
  user: User | null
  authReady: boolean
  syncStatus: SyncStatus
  syncError: string
  onOpenSignIn: () => void
}) {
  const [query, setQuery] = useState('')
  const [deliverable, setDeliverable] = useState('all')
  const [owner, setOwner] = useState('all')
  const [status, setStatus] = useState('all')
  const [stage, setStage] = useState('all')
  const filtered = useMemo(() => tasks.filter((task) => {
    const current = taskState[task.id]
    const haystack = `${task.id} ${task.title} ${task.detail} ${task.output}`.toLowerCase()
    return (!query || haystack.includes(query.toLowerCase()))
      && (deliverable === 'all' || task.deliverable === deliverable)
      && (owner === 'all' || current?.owner === owner)
      && (status === 'all' || current?.status === status)
      && (stage === 'all' || task.stage === stage)
  }), [query, deliverable, owner, status, stage, taskState])
  const done = tasks.filter((task) => taskState[task.id]?.status === 'Done').length
  const progress = Math.round((done / tasks.length) * 100)
  const hasFilters = query || deliverable !== 'all' || owner !== 'all' || status !== 'all' || stage !== 'all'
  const reset = () => { setQuery(''); setDeliverable('all'); setOwner('all'); setStatus('all'); setStage('all') }
  const exportCsv = () => {
    const escape = (value: string) => `"${value.replaceAll('"', '""')}"`
    const rows = [['ID', 'Deliverable', 'Stage', 'Task', 'Expected output', 'Coordinator', 'Reviewer', 'Status', 'Effort', 'Dependencies'], ...tasks.map((task) => [task.id, deliverables.find((item) => item.id === task.deliverable)?.title ?? '', task.stage, task.title, task.output, taskState[task.id]?.owner ?? task.lead, task.reviewer, taskState[task.id]?.status ?? 'Not started', task.effort, task.dependsOn.join('; ')])]
    const blob = new Blob([rows.map((row) => row.map(escape).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'theia-phase2-work-plan.csv'; anchor.click(); URL.revokeObjectURL(url)
    announce('Work plan exported as CSV.')
  }
  return (
    <div className="view work-plan-view">
      <header className="page-intro plan-intro">
        <div><span className="section-kicker">ASSIGNABLE · SEARCHABLE · LIVE TEAM SYNC</span><h1>Team work plan</h1><p>Suggested coordinators reflect existing team roles, not fixed commitments. Change them together. Dependencies are sequencing guidance; parallel work is expected.</p></div>
        <button className="button secondary" onClick={exportCsv}><Download size={16} /> Export CSV</button>
      </header>
      {authReady && !user && (
        <div className="sync-banner" role="region" aria-label="Team sign in prompt">
          <div>
            <Lock size={18} />
            <div><strong>Read-only mode</strong><p>Sign in with your team Firebase account to view live task progress and save updates for everyone.</p></div>
          </div>
          <button className="button primary" onClick={onOpenSignIn}><LogIn size={16} /> Team sign in</button>
        </div>
      )}
      {syncStatus === 'error' && (
        <div className="sync-banner sync-banner-error" role="alert">
          <div>
            <AlertTriangle size={18} />
            <div><strong>Firebase sync failed</strong><p>{syncError || 'Permission denied or network unavailable.'}</p></div>
          </div>
        </div>
      )}
      <section className="plan-summary">
        <ProgressBar value={progress} label={`${done} of ${tasks.length} tasks complete`} />
        <div className="role-legend"><span><strong>Emily</strong> PM / integration</span><span><strong>Ingrid</strong> liaison / validation</span><span><strong>Ian</strong> records / manual</span><span><strong>Gage</strong> technical / requirements</span></div>
        <Citations items={[{ source: 5, page: 8 }]} />
      </section>
      <section className="task-controls" aria-label="Task filters">
        <label className="search-field"><Search size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tasks, IDs, outputs…" aria-label="Search tasks" />{query && <button onClick={() => setQuery('')} aria-label="Clear search"><X size={16} /></button>}</label>
        <label><span>Deliverable</span><select value={deliverable} onChange={(event) => setDeliverable(event.target.value)}><option value="all">All deliverables</option>{deliverables.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>
        <label><span>Coordinator</span><select value={owner} onChange={(event) => setOwner(event.target.value)}><option value="all">Anyone</option>{team.slice(1).map((name) => <option key={name}>{name}</option>)}</select></label>
        <label><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">Any status</option>{statuses.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label><span>Stage</span><select value={stage} onChange={(event) => setStage(event.target.value)}><option value="all">All stages</option>{stages.map((item) => <option key={item}>{item}</option>)}</select></label>
      </section>
      <div className="filter-result-line"><span><Filter size={15} /> Showing <strong>{filtered.length}</strong> of {tasks.length} tasks</span>{hasFilters && <button onClick={reset}>Reset filters</button>}</div>
      {filtered.length ? <div className="task-table-wrap"><table className="task-table"><thead><tr><th>ID / stage</th><th>Task and expected output</th><th>Deliverable</th><th>Coordinator</th><th>Status</th></tr></thead><tbody>
        {filtered.map((task) => {
          const item = deliverables.find((entry) => entry.id === task.deliverable)!
          const current = taskState[task.id] ?? { owner: task.lead, status: 'Not started' as Status }
          return <tr key={task.id} className={`status-row-${current.status.toLowerCase().replaceAll(' ', '-')}`}>
            <td><strong className="task-id">{task.id}</strong><span className="task-stage">{task.stage}</span></td>
            <td><TaskDialog task={task} state={taskState} updateTask={updateTask} /><p>{task.output}</p><span className="dependency-label">{task.dependsOn.length ? `After ${task.dependsOn.join(', ')}` : 'Can start now'} · {task.effort} effort</span></td>
            <td><span className="deliverable-pill" style={{ '--pill-color': item.color } as React.CSSProperties}>{item.short}</span></td>
            <td><select className="inline-select" aria-label={`Coordinator for ${task.id}`} value={current.owner} onChange={(event) => updateTask(task.id, { owner: event.target.value })}>{team.map((name) => <option key={name}>{name}</option>)}</select></td>
            <td><select className={`status-select status-${current.status.toLowerCase().replaceAll(' ', '-')}`} aria-label={`Status for ${task.id}`} value={current.status} onChange={(event) => updateTask(task.id, { status: event.target.value as Status })}>{statuses.map((entry) => <option key={entry}>{entry}</option>)}</select></td>
          </tr>
        })}
      </tbody></table></div> : <div className="empty-state"><Search size={30} /><h2>No tasks match these filters.</h2><p>Reset the filters to return to the full project plan.</p><button className="button secondary" onClick={reset}>Reset filters</button></div>}
      <p className="storage-note">
        {syncStatus === 'error'
          ? <><AlertTriangle size={15} /> Sync error: {syncError || 'Check Firebase connection and rules.'}</>
          : user
            ? <><Cloud size={15} /> Changes sync in real time across teammates via Firebase ({user.email ?? 'signed in'}).</>
            : <><Lock size={15} /> Signed out. Sign in with a team account to sync assignments and statuses across browsers.</>}
      </p>
    </div>
  )
}

function TraceabilityView() {
  return (
    <div className="view">
      <header className="page-intro"><span className="section-kicker">PHASE I BASELINE → PHASE II EVIDENCE</span><h1>Coverage & traceability</h1><p>Use this view to prevent orphaned requirements, unsupported demo claims, and four new Phase II changes that stop at a paragraph instead of flowing into models and validation.</p></header>
      <section className="section-block trace-chain-section">
        <div className="section-heading"><div><span className="section-kicker">THE WRS CHAIN</span><h2>Every change should travel both ways.</h2></div><Citations items={[{ source: 18, page: 3 }, { source: 14, page: 3 }]} /></div>
        <div className="trace-chain">
          {['Problem', 'Goal', 'Objective', 'Requirement', 'Specification', 'Prototype + test'].map((label, index) => <div key={label} className="trace-node"><span>{index + 1}</span><strong>{label}</strong>{index < 5 && <ChevronRight size={20} />}</div>)}
        </div>
        <p className="section-note">Trace backward to justify why a requirement exists and forward to show where it is specified, implemented, and verified. NFRs can trace through related functional requirements as proxies.</p><Citations items={[{ source: 14, page: 6 }, { source: 14, page: 8 }]} />
      </section>
      <section className="section-block">
        <div className="section-heading"><div><span className="section-kicker">MANDATORY NEW COVERAGE</span><h2>Four changes, four evidence trails.</h2></div><Citations items={[{ source: 1, page: 1 }]} /></div>
        <div className="change-list">{changeCoverage.map((item) => <article key={item.change}><div className="change-title"><Flag size={18} /><h3>{item.change}</h3></div><div><span>Already in Phase I</span><p>{item.baseline}</p></div><div><span>Phase II work</span><p>{item.next}</p></div><div><span>Evidence to produce</span><p>{item.evidence}</p></div><Citations items={item.citations} /></article>)}</div>
      </section>
      <section className="section-block">
        <div className="section-heading"><div><span className="section-kicker">FINAL DEMO COVERAGE</span><h2>One runnable slice per TO-BE scenario.</h2></div><Citations items={[{ source: 2, page: 3 }]} /></div>
        <div className="scenario-grid">{scenarios.map((scenario) => <article key={scenario.id}><div className="scenario-top"><span>{scenario.id}</span><a href={sourceHref(4, scenario.page)} target="_blank" rel="noreferrer" aria-label={`Open ${scenario.title} source at page ${scenario.page}`}><ExternalLink size={17} /></a></div><h3>{scenario.title}</h3><strong className="scenario-person">{scenario.person}</strong><p>{scenario.baseline}</p><div className="scenario-demo"><span>DEMO PATH</span><p>{scenario.demo}</p></div><small>{scenario.links}</small></article>)}</div>
      </section>
      <section className="section-block audit-section">
        <div className="section-heading"><div><span className="section-kicker">BASELINE AUDIT</span><h2>Specific issues to review before modeling.</h2></div><ClipboardCheck size={24} /></div>
        <p className="section-intro">These are targeted review findings, not claims that Phase I failed. Resolve them through the team’s normal issue/options/trade-off/decision format.</p>
        <div className="audit-list">{auditFlags.map((flag) => <details key={flag.title}><summary><span className={`severity severity-${flag.severity.toLowerCase()}`}>{flag.severity}</span><strong>{flag.title}</strong><ChevronDown size={18} /></summary><div><p>{flag.detail}</p><Citations items={flag.citations} /></div></details>)}</div>
      </section>
      <section className="rule-callout"><Users size={22} /><div><h2>Validation is a team activity.</h2><p>Run normal scenarios and relevant exceptions, retain rejected requirements and rationale, and use categorical status rather than a vague “90% complete.” Prototype feedback should trigger requirements revision when it reveals a missing or infeasible expectation.</p><Citations items={[{ source: 13, page: 7 }, { source: 12, page: 12 }, { source: 17, label: 'All' }]} /></div></section>
    </div>
  )
}

function SourcesView() {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const categories = ['Authoritative', 'Team baseline', 'Lecture', 'Template / sample', 'Secondary']
  const filtered = sources.filter((source) => (!query || `${source.title} ${source.short} ${source.note}`.toLowerCase().includes(query.toLowerCase())) && (category === 'all' || source.category === category))
  return (
    <div className="view">
      <header className="page-intro"><span className="section-kicker">CLICK THROUGH TO THE EVIDENCE</span><h1>Source library</h1><p>All cited documents below are bundled with this guide. PDF links throughout the site open at the referenced page; Word documents open or download through your local application.</p></header>
      <section className="source-precedence"><BookOpen size={23} /><div><h2>Source precedence</h2><p><strong>Phase II v3.0 + Phase II FAQ</strong> govern the assignment. Original slides govern lecture details. Templates/samples guide structure. The Gemini lecture synthesis is a secondary discovery aid; older specifications are historical context.</p></div></section>
      <section className="source-controls"><label className="search-field"><Search size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search titles, topics, notes…" aria-label="Search sources" />{query && <button onClick={() => setQuery('')} aria-label="Clear source search"><X size={16} /></button>}</label><label><span>Category</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option value="all">All categories</option>{categories.map((item) => <option key={item}>{item}</option>)}</select></label></section>
      <div className="source-count">{filtered.length} documents shown</div>
      <div className="source-list">{filtered.map((source) => <article key={source.id}><div className={`source-icon source-${source.category.toLowerCase().replaceAll(' ', '-').replaceAll('/', '')}`}><FileText size={21} /></div><div className="source-copy"><div><span className="source-id">[^{source.id}^]</span><span className="source-category">{source.category}</span></div><h2>{source.title}</h2><p>{source.note}</p></div><a className="button source-open" href={sourceHref(source.id)} target="_blank" rel="noreferrer">Open <ExternalLink size={15} /></a></article>)}</div>
      {!filtered.length && <div className="empty-state"><Search size={30} /><h2>No sources found.</h2><button className="button secondary" onClick={() => { setQuery(''); setCategory('all') }}>Reset source filters</button></div>}
      <section className="section-block external-resources">
        <div className="section-heading"><div><span className="section-kicker">TOOLS & TEAM LINKS</span><h2>External resources named by the course files.</h2></div></div>
        <div className="external-grid">
          <a href="https://github.com/OrdinaryHyphen/KAOS-modeling-editor" target="_blank" rel="noreferrer"><GitBranch size={21} /><div><strong>KAOS Modeling Editor</strong><p>Current Phase II recommendation; Objectiver is obsolete.</p></div><ExternalLink size={16} /></a>
          <a href="https://support.microsoft.com/en-us/office/create-idef0-diagrams-ea7a9289-96e0-4df8-bb26-a62ea86417fc" target="_blank" rel="noreferrer"><GitBranch size={21} /><div><strong>Microsoft IDEF0 guide</strong><p>Linked from the saved Phase II Canvas document page.</p></div><ExternalLink size={16} /></a>
          <a href="https://docs.google.com/document/d/1DpAGPdDv3tjsPnKtMMqAbelNuUbS5D0KEF4WAhosHXA/edit?usp=sharing" target="_blank" rel="noreferrer"><Users size={21} /><div><strong>Team meeting notes</strong><p>Link found in the Phase I submission README.</p></div><ExternalLink size={16} /></a>
          <a href="https://drive.google.com/file/d/1TsiQ5QQafOyBn2AhHApYW8H9E1LAuAzY/view?usp=sharing" target="_blank" rel="noreferrer"><FileText size={21} /><div><strong>Phase I recorded presentation</strong><p>Team Drive link preserved from the submission folder.</p></div><ExternalLink size={16} /></a>
        </div>
        <Citations items={[{ source: 26, label: 'Saved page' }, { source: 2, page: 3 }]} />
      </section>
      <p className="sharing-note"><strong>Sharing later:</strong> upload the <code>public/sources</code> folder alongside the site or replace these relative links with your group’s Google Drive URLs. The local guide works without Google Drive access.</p>
    </div>
  )
}

export default function App() {
  const [view, setView] = useState<View>(viewFromHash)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [taskState, setTaskState] = useState<TaskState>(defaultTaskState)
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('signed-out')
  const [syncError, setSyncError] = useState('')
  const [authDialogOpen, setAuthDialogOpen] = useState(false)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    const handler = () => setView(viewFromHash())
    window.addEventListener('hashchange', handler)
    if (!window.location.hash) window.history.replaceState(null, '', '#/overview')
    return () => window.removeEventListener('hashchange', handler)
  }, [])
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser)
      setAuthReady(true)
      if (nextUser) {
        setSyncStatus('connecting')
      } else {
        setTaskState(defaultTaskState())
        setSyncStatus('signed-out')
        setSyncError('')
      }
    })
    return () => unsubscribe()
  }, [])
  useEffect(() => {
    if (!user) return
    const tasksRef = ref(db, 'tasks')
    const unsubscribe = onValue(
      tasksRef,
      (snapshot) => {
        setTaskState(mergeRemoteTasks(snapshot.val()))
        setSyncStatus('synced')
        setSyncError('')
      },
      (error) => {
        setSyncStatus('error')
        setSyncError(error.message)
      },
    )
    return () => unsubscribe()
  }, [user])
  useEffect(() => { document.title = `${navItems.find((item) => item.id === view)?.label} · THEIA Phase II`; window.scrollTo({ top: 0, behavior: 'instant' }) }, [view])
  useEffect(() => {
    const handler = (event: KeyboardEvent) => { if (event.key === 'Escape') setMobileOpen(false) }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  const navigate = (next: View) => { window.location.hash = `/${next}`; setView(next); setMobileOpen(false) }
  const updateTask = (id: string, patch: Partial<{ owner: string; status: Status }>) => {
    if (!user) {
      setAuthDialogOpen(true)
      setNotice('Sign in with your team account to update tasks.')
      return
    }
    const fallbackTask = tasks.find((task) => task.id === id)
    const previous = taskState[id] ?? { owner: fallbackTask?.lead ?? 'Unassigned', status: 'Not started' as Status }
    const nextEntry = { owner: patch.owner ?? previous.owner, status: patch.status ?? previous.status }
    setTaskState((current) => ({ ...current, [id]: nextEntry }))
    void set(ref(db, `tasks/${id}`), nextEntry)
      .then(() => {
        setNotice(`${id} synced to team board.`)
      })
      .catch((error: unknown) => {
        setTaskState((current) => ({ ...current, [id]: previous }))
        const message = error instanceof Error ? error.message : 'Unable to save.'
        setNotice(`Could not save ${id}: ${message}`)
      })
  }
  const handleSignOut = () => {
    void signOut(auth).then(() => setNotice('Signed out.'))
  }
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(''), 2600); return () => clearTimeout(timer) }, [notice])
  const active = navItems.find((item) => item.id === view)!
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="mobile-header"><button className="icon-button" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu size={22} /></button><button className="mobile-brand" onClick={() => navigate('overview')}>THEIA <span>FIELD GUIDE</span></button><span className="mobile-phase">P2</span></header>
      {mobileOpen && <button className="mobile-backdrop" onClick={() => setMobileOpen(false)} aria-label="Close navigation overlay" />}
      <aside className={`sidebar ${mobileOpen ? 'mobile-open' : ''}`} aria-label="Main navigation">
        <div className="brand"><button onClick={() => navigate('overview')} aria-label="THEIA field guide home"><span className="brand-mark">T</span><span><strong>THEIA</strong><small>PHASE II FIELD GUIDE</small></span></button><button className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label="Close navigation"><X size={20} /></button></div>
        <div className="sidebar-context"><span>CPTS 484</span><p>Requirements engineering,<br />made actionable.</p></div>
        <nav>{navItems.map((item) => { const Icon = item.icon; return <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => navigate(item.id)} aria-current={view === item.id ? 'page' : undefined}><Icon size={19} /><span><strong>{item.label}</strong><small>{item.note}</small></span><ChevronRight size={15} /></button> })}</nav>
        <div className="sidebar-bottom">
          <div className="team-label"><Users size={17} /><span>TEAM THEIA</span></div>
          <p>Emily · Ingrid · Ian · Gage</p>
          <a href={sourceHref(5, 8)} target="_blank" rel="noreferrer">Phase I roles <ExternalLink size={13} /></a>
          <div className="sidebar-auth">
            {user ? (
              <>
                <span className="sidebar-user" title={user.email ?? undefined}>{user.email ?? 'Signed in'}</span>
                <button type="button" className="sidebar-auth-button" onClick={handleSignOut}><LogOut size={13} /> Sign out</button>
              </>
            ) : (
              <button type="button" className="sidebar-auth-button" onClick={() => { setMobileOpen(false); setAuthDialogOpen(true) }}><LogIn size={13} /> Sign in to sync</button>
            )}
          </div>
        </div>
      </aside>
      <main id="main-content" className="main-content">
        <div className="topbar">
          <div><active.icon size={17} /><span>{active.label}</span></div>
          <div className="topbar-sync">
            {user ? (
              <>
                <span className={`sync-pill ${syncStatus === 'error' ? 'error' : 'synced'}`}>
                  {syncStatus === 'error' ? <AlertTriangle size={13} /> : <Cloud size={13} />}
                  {syncStatus === 'connecting' ? 'Syncing…' : syncStatus === 'error' ? 'Sync error' : 'Live sync'} · {user.email}
                </span>
                <button type="button" className="sync-action" onClick={handleSignOut}><LogOut size={13} /> Sign out</button>
              </>
            ) : (
              <>
                <span className="sync-pill"><Lock size={13} /> Read-only</span>
                <button type="button" className="sync-action primary" onClick={() => setAuthDialogOpen(true)}><LogIn size={13} /> Team sign in</button>
              </>
            )}
          </div>
        </div>
        {view === 'overview' && <Overview taskState={taskState} user={user} syncStatus={syncStatus} navigate={navigate} onOpenSignIn={() => setAuthDialogOpen(true)} />}
        {view === 'deliverables' && <DeliverablesView navigate={navigate} />}
        {view === 'plan' && <WorkPlan taskState={taskState} updateTask={updateTask} announce={setNotice} user={user} authReady={authReady} syncStatus={syncStatus} syncError={syncError} onOpenSignIn={() => setAuthDialogOpen(true)} />}
        {view === 'traceability' && <TraceabilityView />}
        {view === 'sources' && <SourcesView />}
        <footer><span>THEIA · CPTS 484 · PHASE II</span><p>Built from the team’s local project knowledge folder. Verify current deadlines and submission instructions on Canvas.</p></footer>
      </main>
      <SignInDialog open={authDialogOpen} onOpenChange={setAuthDialogOpen} onSuccess={(email) => setNotice(`Signed in as ${email}.`)} />
      {notice && <div className="toast" role="status"><CheckCircle2 size={18} />{notice}</div>}
    </div>
  )
}
