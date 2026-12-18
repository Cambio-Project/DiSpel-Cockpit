/**
 * Build-time generation of the example-trace charts shown on pages/patternSubTypeHelpSite.vue.
 *
 * Reads pspTraces/<pattern>/<pattern>_<scope>_<n>/ (see CLAUDE.md for the file formats), renders each
 * trace to an SVG string with ECharts' server-side renderer and exposes the result as the generated
 * module `#build/psp-trace-visualizations.mjs`. ECharts therefore never reaches the client bundle.
 *
 * Besides the metric, a trace CSV has one 0/1 column per scope event of its scope (see SCOPE_EVENT_COLUMNS):
 * `deployment_started` marks Q (opens the scope) and `deployment_ended` marks R (closes it). Occurrences are
 * optional, so a trace can also show a scope that never opens or never closes. Every occurrence is highlighted
 * with a background band, and the time bound is drawn relative to the opening of each scope instance (for
 * Minimum/Maximum Duration: to each timestep at which P becomes satisfied, see P_ANCHORED_PATTERNS). Bands and
 * windows extend half a timestep beyond the timesteps they include, since both are inclusive. A window
 * ends at the R that closes its instance (R's own timestep is outside the scope) and is not drawn at all if
 * that R comes before the window would open. For Before R, the Basic sub-type ignores an R before the lower
 * bound (`◇[lo,∞]R → …`), so when the first R comes before it, Basic's window is drawn as an extra dashed outline.
 * Likewise for Minimum/Maximum Duration, only Conservative constrains a P that already holds when the scope opens,
 * so its window from the opening is drawn as a dashed outline labelled "Conservative".
 * Bounded (Event) Existence bound how often P holds instead of when (see COUNT_PATTERNS): their traces give the
 * bound k in `<id>_count.txt` instead of a time bound, and the window spans each whole scope instance.
 * Response, Precedence and Until relate P to a second event S (see S_PATTERNS): their traces have the additional
 * column `instance_started`, whose occurrences are drawn as bands like Q and R. Their windows show where S must occur,
 * after each P for Response, before each P for Precedence and after the opening of the scope instance for Until.
 * For Until, P must also hold from the opening up to S. The chart doesn't show that, the page explains it instead.
 * Response Invariance has the same windows as Response, but S must hold throughout them (see CONTINUAL_S_PATTERNS). Its S
 * is therefore a state, given in the column `rate_limiting_active` instead of `instance_started`, and consecutive
 * timesteps at which it holds are drawn as one band. If P comes so close to R that the window would only open after R,
 * Basic still checks S there, outside the scope, so that window is drawn as a dashed outline labelled "Basic".
 */
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs'
import {join, relative, resolve, sep} from 'node:path'
import {addTemplate, defineNuxtModule, useLogger} from 'nuxt/kit'
import * as echarts from 'echarts'

const TEMPLATE_FILENAME = 'psp-trace-visualizations.mjs'
const TRACES_DIR = 'pspTraces'

// Same values as scopeOptions / occurrenceOptions / orderOptions in components/PSPWizard.vue, keyed lowercase
const SCOPES: Record<string, string> = {
    globally: 'Globally',
    beforer: 'Before R',
    afterq: 'After Q',
    betweenqandr: 'Between Q and R',
    afterquntilr: 'After Q Until R',
}
const PATTERNS: Record<string, string> = Object.fromEntries([
    'SteadyState', 'MinimumDuration', 'MaximumDuration', 'Recurrence', 'Universality', 'Absence', 'Existence',
    'BoundedEventExistence', 'BoundedExistence', 'TransientState',
    'Response', 'ResponseChain1N', 'ResponseChainN1', 'RelaxedResponseChain1N', 'RelaxedResponseChainN1',
    'ResponseInvariance', 'Precedence', 'PrecedenceChain1N', 'PrecedenceChainN1', 'RelaxedPrecedenceChain1N',
    'RelaxedPrecedenceChainN1', 'Until',
].map(p => [p.toLowerCase(), p]))
// Patterns whose time bound is measured from each timestep at which P becomes satisfied, not from the opening of
// the scope. Minimum Duration is mapped to ☐(P ∨ (¬P W ☐[lo,hi] P)), Maximum Duration to
// ☐(P ∨ (¬P W (P ∧ ◇[lo,hi] ¬P))).
const P_ANCHORED_PATTERNS = new Set(['minimumduration', 'maximumduration'])
// Patterns that bound how often P holds in a scope instance ("at most k times") instead of when. Their mappings
// ignore the time bound, so a trace gives k in <id>_count.txt instead of <id>_timebounds.txt, and its window spans
// the whole scope instance. Bounded Existence counts the blocks in which P holds, Bounded Event Existence every
// timestep at which P holds (see COUNTS_TIMESTEPS).
const COUNT_PATTERNS = new Set(['boundedexistence', 'boundedeventexistence'])
const COUNTS_TIMESTEPS = new Set(['boundedeventexistence'])
// Patterns that relate P to a second event S, with what the time bound for S is measured from. For Response, Response
// Invariance and Precedence that is every timestep at which P holds: Response is mapped to ☐(P → ◇[lo,hi] S), Response
// Invariance to ☐(P → ☐[lo,hi] S), Precedence to ☐(◇[hi,hi] P → ◇[0,hi-lo] S), i.e. S must occur in [P-hi, P-lo]. Until
// is mapped to P U[lo,hi] S, so its time bound is measured from the opening of the scope, like for the patterns without
// an S.
const S_PATTERNS: Record<string, 'afterP' | 'beforeP' | 'opening'> = {
    response: 'afterP',
    responseinvariance: 'afterP',
    precedence: 'beforeP',
    until: 'opening',
}
// The S_PATTERNS whose S must hold at every timestep of the window instead of occurring once in it. Their S is a state
// that lasts several timesteps, so it has its own CSV column (see sColumn).
const CONTINUAL_S_PATTERNS = new Set(['responseinvariance'])
const SUB_TYPES = ['Basic', 'Liberal', 'Conservative'] as const
type SubType = typeof SUB_TYPES[number]

// CSV columns of the events: Q opens a scope, R closes it, S is the second event of S_PATTERNS (see sColumn)
const EVENT_COLUMNS = {deployment_started: 'Q', deployment_ended: 'R', instance_started: 'S', rate_limiting_active: 'S'} as const
type EventColumn = keyof typeof EVENT_COLUMNS
type TraceEvent = typeof EVENT_COLUMNS[EventColumn]
// Event bands and time-bound windows extend half a timestep past the timesteps they include, so a point
// on their edge is visibly inside. An event occurrence is thus drawn as a band one timestep wide, centred on it.
const HALF_TIMESTEP = 0.5
// The event columns a trace of each scope must have, no more and no fewer (plus sColumn for S_PATTERNS)
const SCOPE_EVENT_COLUMNS: Record<string, EventColumn[]> = {
    globally: [],
    beforer: ['deployment_ended'],
    afterq: ['deployment_started'],
    betweenqandr: ['deployment_started', 'deployment_ended'],
    afterquntilr: ['deployment_started', 'deployment_ended'],
}

/** The column that gives S, for S_PATTERNS only. */
function sColumn(pattern: string): EventColumn {
    return CONTINUAL_S_PATTERNS.has(pattern) ? 'rate_limiting_active' : 'instance_started'
}

type Operator = '>' | '>=' | '<' | '<=' | '=='
const OPERATORS: Record<Operator, (a: number, b: number) => boolean> = {
    '>': (a, b) => a > b,
    '>=': (a, b) => a >= b,
    '<': (a, b) => a < b,
    '<=': (a, b) => a <= b,
    '==': (a, b) => a === b,
}

interface Trace {
    id: string
    index: number
    /** Names the case the trace shows, shown above its chart. */
    title: string
    pattern: string
    scope: string
    metric: string
    points: [number, number][]
    /** Timesteps at which each event occurs (or holds, for the S of CONTINUAL_S_PATTERNS). S only occurs in S_PATTERNS. */
    events: Record<TraceEvent, number[]>
    /** Null for COUNT_PATTERNS, which have count instead. */
    timeBounds: [number, number] | null
    /** How often P may hold in a scope instance, for COUNT_PATTERNS only. */
    count: number | null
    threshold: { op: Operator, value: number }
    verdicts: Partial<Record<SubType, boolean>>
}

// The chart is shown at 1:1, so the card width in pages/patternSubTypeHelpSite.vue is CHART_WIDTH plus its padding
const CHART_WIDTH = 360
const CHART_HEIGHT = 200

const COLORS = {
    line: '#374151',
    point: '#374151',
    pointHolds: '#dc2626',
    axis: '#111827',
    guide: '#6b7280',
    window: 'rgba(59, 130, 246, 0.08)',
    event: {
        Q: {band: 'rgba(22, 163, 74, 0.22)', label: '#15803d'},
        R: {band: 'rgba(147, 51, 234, 0.22)', label: '#7e22ce'},
        S: {band: 'rgba(217, 119, 6, 0.22)', label: '#b45309'},
    } satisfies Record<TraceEvent, { band: string, label: string }>,
}

class TraceError extends Error {
    constructor(file: string, reason: string) {
        super(`[pspTraceVisualizations] ${file}: ${reason}`)
    }
}

/** Non-empty, trimmed lines without `#` comments. */
function readLines(file: string): string[] {
    if (!existsSync(file)) throw new TraceError(file, 'file is missing')
    return readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .map(l => l.replace(/#.*$/, '').trim())
        .filter(Boolean)
}

function parseNumber(raw: string, file: string, what: string): number {
    const n = Number(raw.trim())
    if (raw.trim() === '' || !Number.isFinite(n)) throw new TraceError(file, `${what} "${raw.trim()}" is not a number`)
    return n
}

function parseCsv(file: string, eventColumns: EventColumn[]): Pick<Trace, 'metric' | 'points' | 'events'> {
    const [header, ...rows] = readLines(file)
    const columns = header?.split(',').map(c => c.trim()) ?? []
    if (columns.length < 2) throw new TraceError(file, 'header must be "timestep, <metric>[, <event column>...]"')
    const extra = columns.slice(2)
    const expected = eventColumns.length ? eventColumns.join(', ') : 'none'
    for (const column of extra) {
        if (!(eventColumns as string[]).includes(column)) {
            throw new TraceError(file, `unexpected column "${column}" for this pattern and scope (expected event columns: ${expected})`)
        }
    }
    const duplicate = extra.find((c, i) => extra.indexOf(c) !== i)
    if (duplicate) throw new TraceError(file, `column "${duplicate}" appears more than once`)
    const missing = eventColumns.filter(c => !extra.includes(c))
    if (missing.length) throw new TraceError(file, `missing event column ${missing.join(', ')} (expected event columns: ${expected})`)
    if (rows.length === 0) throw new TraceError(file, 'contains no data rows')

    const points: [number, number][] = []
    const events: Trace['events'] = {Q: [], R: [], S: []}
    rows.forEach((row, i) => {
        const cells = row.split(',').map(c => c.trim())
        if (cells.length !== columns.length) throw new TraceError(file, `row ${i + 2} must have exactly ${columns.length} columns`)
        const t = parseNumber(cells[0], file, `row ${i + 2} timestep`)
        points.push([t, parseNumber(cells[1], file, `row ${i + 2} value`)])
        extra.forEach((column, j) => {
            const cell = cells[j + 2]
            if (cell !== '0' && cell !== '1') throw new TraceError(file, `row ${i + 2} ${column} must be 0 or 1, got "${cell}"`)
            if (cell === '1') events[EVENT_COLUMNS[column as EventColumn]].push(t)
        })
    })
    for (let i = 1; i < points.length; i++) {
        if (points[i][0] <= points[i - 1][0]) throw new TraceError(file, `timesteps must be strictly increasing (row ${i + 2})`)
    }
    return {metric: columns[1], points, events}
}

function parseTitle(file: string): string {
    const lines = readLines(file)
    if (lines.length !== 1) throw new TraceError(file, 'expected a single line with the title')
    return lines[0]
}

function parseTimeBounds(file: string): [number, number] {
    const lines = readLines(file)
    const parts = lines[0]?.split(',') ?? []
    if (lines.length !== 1 || parts.length !== 2) throw new TraceError(file, 'expected a single line "<lower>, <upper>"')
    const lo = parseNumber(parts[0], file, 'lower bound')
    const hi = parseNumber(parts[1], file, 'upper bound')
    if (lo > hi) throw new TraceError(file, `lower bound ${lo} is greater than upper bound ${hi}`)
    return [lo, hi]
}

function parseCount(file: string): number {
    const lines = readLines(file)
    if (lines.length !== 1) throw new TraceError(file, 'expected a single line with the count')
    const count = parseNumber(lines[0], file, 'count')
    if (!Number.isInteger(count) || count < 1) throw new TraceError(file, `count ${count} is not a positive integer`)
    return count
}

function parseThreshold(file: string): Trace['threshold'] {
    const lines = readLines(file)
    const match = lines.length === 1 ? lines[0].match(/^(>=|<=|==|>|<)\s*(.+)$/) : null
    if (!match) throw new TraceError(file, `expected a single line "<operator> <value>" with operator one of ${Object.keys(OPERATORS).join(' ')}`)
    return {op: match[1] as Operator, value: parseNumber(match[2], file, 'threshold')}
}

function parseVerdicts(file: string): Trace['verdicts'] {
    const verdicts: Trace['verdicts'] = {}
    for (const line of readLines(file)) {
        const match = line.match(/^(\w+)\s*:\s*(true|false)$/i)
        if (!match) throw new TraceError(file, `line "${line}" must look like "<SubType>: true|false"`)
        const subType = SUB_TYPES.find(s => s.toLowerCase() === match[1].toLowerCase())
        if (!subType) throw new TraceError(file, `unknown sub-type "${match[1]}", expected one of ${SUB_TYPES.join(', ')}`)
        if (subType in verdicts) throw new TraceError(file, `duplicate verdict for ${subType}`)
        verdicts[subType] = match[2].toLowerCase() === 'true'
    }
    // Not every sub-type applies to every pattern, so only at least one verdict is required
    if (Object.keys(verdicts).length === 0) throw new TraceError(file, `expected at least one verdict line for ${SUB_TYPES.join(', ')}`)
    return verdicts
}

function subdirectories(dir: string): string[] {
    return readdirSync(dir).filter(name => statSync(join(dir, name)).isDirectory()).sort()
}

/** Invalid traces are passed to onInvalid, which either throws (build) or logs and skips them (dev). */
function collectTraces(tracesDir: string, warn: (msg: string) => void, onInvalid: (e: TraceError) => void): Trace[] {
    if (!existsSync(tracesDir)) return []
    const traces: Trace[] = []
    for (const patternDir of subdirectories(tracesDir)) {
        if (!(patternDir in PATTERNS)) {
            warn(`Skipping ${TRACES_DIR}/${patternDir}: unknown pattern (expected a lowercase PSPWizard pattern name)`)
            continue
        }
        for (const id of subdirectories(join(tracesDir, patternDir))) {
            try {
                const trace = readTrace(tracesDir, patternDir, id, warn)
                if (trace) traces.push(trace)
            } catch (e) {
                if (!(e instanceof TraceError)) throw e
                onInvalid(e)
            }
        }
    }
    return traces
}

function readTrace(tracesDir: string, patternDir: string, id: string, warn: (msg: string) => void): Trace | null {
    const dir = join(tracesDir, patternDir, id)
    const where = `${TRACES_DIR}/${patternDir}/${id}`
    const match = id.match(/^(.+)_([^_]+)_(\d+)$/)
    if (!match) throw new TraceError(where, 'directory name must be <pattern>_<scope>_<n>')
    const [, pattern, scope, index] = match
    if (pattern !== patternDir) throw new TraceError(where, `pattern "${pattern}" does not match its folder "${patternDir}"`)
    if (!(scope in SCOPES)) {
        warn(`Skipping ${where}: unknown scope "${scope}" (expected one of ${Object.keys(SCOPES).join(', ')})`)
        return null
    }
    const file = (suffix: string) => join(dir, `${id}${suffix}`)
    const counted = COUNT_PATTERNS.has(pattern)
    return {
        id,
        index: Number(index),
        title: parseTitle(file('_title.txt')),
        pattern,
        scope,
        ...parseCsv(file('.csv'), [...SCOPE_EVENT_COLUMNS[scope], ...(pattern in S_PATTERNS ? [sColumn(pattern)] : [])]),
        timeBounds: counted ? null : parseTimeBounds(file('_timebounds.txt')),
        count: counted ? parseCount(file('_count.txt')) : null,
        threshold: parseThreshold(file('_threshold.txt')),
        verdicts: parseVerdicts(file('_verdicts.txt')),
    }
}

interface ScopeInstance {
    /** Timestep at which the instance opens; its time bound is relative to it. */
    open: number
    /** Timestep of the R that closes the instance (exclusive: R's own timestep is outside the scope). */
    close?: number
}

/** The scope instances of a trace. Empty if the scope never opens (or, for Before R, never closes). */
function scopeInstances({pattern, scope, events: {Q, R}}: Trace): ScopeInstance[] {
    // A later Q inside an open scope adds nothing for these patterns, so its instance is merged into the open one:
    // COUNT_PATTERNS count from the first Q to the end of the scope (After Q: ☐¬Q ∨ (¬Q U (Q ∧ …))) and don't restart
    // the count, and Response, Response Invariance and Precedence measure their time bound from P, so each P has the same
    // window in both instances
    const mergesLaterQ = COUNT_PATTERNS.has(pattern) || measuredFromEachP(pattern)
    if (scope === 'globally') return [{open: 0}]
    // Before R only counts a scope that an R closes, like Between Q and R
    if (scope === 'beforer') return R.length ? [{open: 0, close: R[0]}] : []
    if (scope === 'afterq' && mergesLaterQ) return Q.length ? [{open: Q[0]}] : []
    // After Q is mapped to ☐(Q → …), so every Q opens its own instance and restarts the time bound. Existence is
    // mapped to ◇(Q ∧ …) instead, so one instance with P is enough, but each Q still opens its own window
    if (scope === 'afterq') return Q.map(open => ({open}))
    // Between Q and R / After Q Until R: like After Q, every Q opens its own instance (each Q triggers the
    // obligation), closed by the next later R
    const instances = Q.flatMap(open => {
        const close = R.find(r => r > open)
        // Between Q and R only counts scopes that are closed again, After Q Until R also counts open ones
        return close !== undefined || scope === 'afterquntilr' ? [{open, close}] : []
    })
    if (!mergesLaterQ) return instances
    return instances.filter((instance, i) => {
        const previous = instances[i - 1]
        return !previous || (previous.close !== undefined && instance.open >= previous.close)
    })
}

/**
 * The timesteps a scope instance's time bounds are measured from: its opening, for Response, Response Invariance and
 * Precedence every timestep inside it at which P holds, or for P_ANCHORED_PATTERNS every timestep inside it at which P
 * becomes satisfied. For the latter, a P that already holds when the instance opens doesn't count, because Basic doesn't
 * constrain it (the disjunct P holds there).
 */
function boundOrigins(trace: Trace, instance: ScopeInstance): number[] {
    const {open, close} = instance
    if (measuredFromEachP(trace.pattern)) return pTimesteps(trace, instance)
    if (!P_ANCHORED_PATTERNS.has(trace.pattern)) return [open]
    const {points} = trace
    return points
        .filter((p, i) => i > 0 && p[0] > open && (close === undefined || p[0] < close) && pHolds(trace, p) && !pHolds(trace, points[i - 1]))
        .map(([t]) => t)
}

/** Whether the time bound is measured from every timestep at which P holds (Response, Response Invariance and Precedence). */
function measuredFromEachP(pattern: string): boolean {
    return S_PATTERNS[pattern] === 'afterP' || S_PATTERNS[pattern] === 'beforeP'
}

function pHolds({threshold}: Trace, [, v]: [number, number]): boolean {
    return OPERATORS[threshold.op](v, threshold.value)
}

/** The timesteps inside a scope instance at which P holds. */
function pTimesteps(trace: Trace, {open, close}: ScopeInstance): number[] {
    return trace.points
        .filter(p => p[0] >= open && (close === undefined || p[0] < close) && pHolds(trace, p))
        .map(([t]) => t)
}

/**
 * The [start, end] of the time-bound window measured from origin, in a scope instance closed at close. The bounds
 * are inclusive, so a window extends half a timestep beyond each of them, like the scope event bands. A window
 * ends where the band of the R closing its instance begins, and at the end of the trace. Null if it would be empty.
 * COUNT_PATTERNS have no time bound, so their window spans the whole scope instance.
 */
function boundWindow({timeBounds}: Trace, origin: number, close: number | undefined, lastTimestep: number): [number, number] | null {
    const [lo, hi] = timeBounds ?? [0, Infinity]
    if (close !== undefined && origin + lo >= close) return null
    const start = Math.max(0, origin + lo - HALF_TIMESTEP)
    const end = Math.min(origin + hi + HALF_TIMESTEP, close !== undefined ? close - HALF_TIMESTEP : Infinity, lastTimestep)
    return start > end ? null : [start, end]
}

/**
 * Like boundWindow, but for Precedence, whose window [p-hi, p-lo] lies before the P at timestep p. Null if it would
 * start before the scope instance opens: Basic doesn't constrain such an early P (see conservativeOpeningWindows).
 */
function precedingWindow({timeBounds}: Trace, p: number, open: number, lastTimestep: number): [number, number] | null {
    const [lo, hi] = timeBounds!
    if (p - hi < open) return null
    return [Math.max(0, p - hi - HALF_TIMESTEP), Math.min(p - lo + HALF_TIMESTEP, lastTimestep)]
}

/** The time-bound windows of all scope instances (see boundOrigins, boundWindow and precedingWindow). */
function boundWindows(trace: Trace, lastTimestep: number): [number, number][] {
    return scopeInstances(trace).flatMap(instance => boundOrigins(trace, instance).flatMap(origin => {
        const window = S_PATTERNS[trace.pattern] === 'beforeP'
            ? precedingWindow(trace, origin, instance.open, lastTimestep)
            : boundWindow(trace, origin, instance.close, lastTimestep)
        return window ? [window] : []
    }))
}

/**
 * For P_ANCHORED_PATTERNS, Conservative also constrains a P that already holds when a scope instance opens
 * (`P → ☐[lo,hi](P ∧ …)` for Minimum Duration, `P → ◇[lo,hi](¬P ∨ …)` for Maximum Duration, at the opening),
 * which Basic and Liberal leave free. For Precedence, it also constrains a P less than hi timesteps after the opening
 * (`¬P W[0,hi] S` at the opening): S must occur before or together with the first such P. Returns those windows.
 */
function conservativeOpeningWindows(trace: Trace, lastTimestep: number): [number, number][] {
    if (S_PATTERNS[trace.pattern] === 'beforeP') {
        const hi = trace.timeBounds![1]
        return scopeInstances(trace).flatMap(instance => {
            const [p] = pTimesteps(trace, instance)
            if (p === undefined || p - hi >= instance.open) return []
            return [[Math.max(0, instance.open - HALF_TIMESTEP), Math.min(p + HALF_TIMESTEP, lastTimestep)]]
        })
    }
    if (!P_ANCHORED_PATTERNS.has(trace.pattern)) return []
    return scopeInstances(trace).flatMap(({open, close}) => {
        const point = trace.points.find(([t]) => t === open)
        const window = point && pHolds(trace, point) ? boundWindow(trace, open, close, lastTimestep) : null
        return window ? [window] : []
    })
}

/**
 * Before R's Basic sub-type is mapped to `◇[lo,∞]R → …`, so it ignores an R before the lower bound and its scope
 * ends at the first R at or after it. Conservative ends at the first R. Returns Basic's window only when it
 * differs from the one boundWindows draws, i.e. when the first R comes before the lower bound and a later R exists.
 */
function basicBeforeWindow({pattern, scope, timeBounds, events: {R}}: Trace, lastTimestep: number): [number, number] | null {
    // Basic's window is only known for time bounds measured from the opening of the scope. Until's are, but its Basic
    // doesn't wait for a later R: (P ∧ ¬R) U[lo,hi] (S ∨ R) can't get past an R before the lower bound
    if (scope !== 'beforer' || !timeBounds || P_ANCHORED_PATTERNS.has(pattern) || pattern in S_PATTERNS) return null
    const [lo, hi] = timeBounds
    if (!R.length || R[0] >= lo) return null
    const close = R.find(r => r >= lo)
    if (close === undefined || close === lo) return null
    const start = lo - HALF_TIMESTEP
    const end = Math.min(hi + HALF_TIMESTEP, close - HALF_TIMESTEP, lastTimestep)
    return start > end ? null : [start, end]
}

/**
 * For CONTINUAL_S_PATTERNS in the scopes closed by R, Basic is mapped to `(P → ☐[lo,hi](S ∧ ¬R)) U R`, which doesn't
 * require R to stay away until the window opens. So if P comes less than lo timesteps before R, Basic checks S in the
 * whole window after R, although it lies outside the scope. Liberal and Conservative always fail for such a P, because
 * they add `☐[0,lo]¬R`. Returns Basic's windows, which boundWindows leaves out. None if Basic ignores the scope, i.e.
 * if R comes before the lower bound of the scope itself.
 */
function basicPastCloseWindows(trace: Trace, lastTimestep: number): [number, number][] {
    if (!CONTINUAL_S_PATTERNS.has(trace.pattern)) return []
    const [lo, hi] = trace.timeBounds!
    return scopeInstances(trace).flatMap(instance => {
        const {open, close} = instance
        if (close === undefined) return []
        // Before R is guarded by ◇[lo,∞]R, so a later R is enough. The scopes opened by Q are guarded by ☐[0,lo]¬R at Q
        const ignored = trace.scope === 'beforer' ? !trace.events.R.some(r => r >= lo) : close <= open + lo
        if (ignored) return []
        return pTimesteps(trace, instance).filter(p => p + lo > close).flatMap(p => {
            const window = boundWindow(trace, p, undefined, lastTimestep)
            return window ? [window] : []
        })
    })
}

/** The occurrences of an event as [first, last] blocks: an S that lasts several timesteps is one block. */
function eventBlocks({pattern, events}: Trace, event: TraceEvent): [number, number][] {
    if (event !== 'S' || !CONTINUAL_S_PATTERNS.has(pattern)) return events[event].map(t => [t, t])
    const blocks: [number, number][] = []
    for (const t of events[event]) {
        const last = blocks[blocks.length - 1]
        if (last && t === last[1] + 1) last[1] = t
        else blocks.push([t, t])
    }
    return blocks
}

function renderSvg(trace: Trace): string {
    const {points, timeBounds, count, threshold} = trace
    const holds = OPERATORS[threshold.op]
    const lastTimestep = points[points.length - 1][0]
    // A tick every 5 timesteps, or every timestep if that would leave a trace with only the tick at 0
    const xInterval = lastTimestep < 5 ? 1 : 5
    const windows = boundWindows(trace, lastTimestep)
    const basicWindow = basicBeforeWindow(trace, lastTimestep)
    const scopeEvents = [...trace.events.Q, ...trace.events.R]
    // Windows that apply to a single sub-type only, drawn as a dashed outline labelled with it
    const subTypeWindows: { subType: SubType, window: [number, number] }[] = [
        ...(basicWindow ? [{subType: 'Basic' as const, window: basicWindow}] : []),
        ...basicPastCloseWindows(trace, lastTimestep).map(window => ({subType: 'Basic' as const, window})),
        ...conservativeOpeningWindows(trace, lastTimestep).map(window => ({subType: 'Conservative' as const, window})),
    ]
    const maxValue = Math.max(threshold.value, ...points.map(p => p[1]))
    const axisLine = {symbol: ['none', 'arrow'], symbolSize: [6, 8], lineStyle: {color: COLORS.axis}}
    const dashed = {color: COLORS.guide, type: 'dashed', width: 1}

    const chart = echarts.init(null, null, {renderer: 'svg', ssr: true, width: CHART_WIDTH, height: CHART_HEIGHT})
    chart.setOption({
        animation: false,
        textStyle: {fontFamily: 'ui-sans-serif, system-ui, sans-serif'},
        title: {
            text: `${PATTERNS[trace.pattern]} · ${SCOPES[trace.scope]} · ${timeBounds ? `[${timeBounds[0]}, ${timeBounds[1]}]` : `≤ ${count}`}`,
            left: 'center',
            textStyle: {fontSize: 12, fontWeight: 600, color: COLORS.axis},
        },
        grid: {left: 48, right: 36, top: 34, bottom: 34},
        xAxis: {
            type: 'value', min: 0, max: lastTimestep, interval: xInterval,
            name: 'timestep', nameLocation: 'middle', nameGap: 22,
            axisLine, axisTick: {show: true}, splitLine: {show: false},
            axisLabel: {showMaxLabel: lastTimestep % xInterval === 0},
        },
        yAxis: {
            type: 'value', min: 0, max: Math.max(100, Math.ceil(maxValue / 20) * 20),
            // Along the axis: at its top end the name would run into the centred title of the narrow chart
            name: trace.metric, nameLocation: 'middle', nameRotate: 90, nameGap: 32,
            nameTextStyle: {color: COLORS.axis},
            axisLine: {...axisLine, show: true}, axisTick: {show: true}, splitLine: {show: false},
        },
        series: [{
            type: 'line',
            silent: true,
            symbol: 'circle',
            showAllSymbol: true,
            lineStyle: {color: COLORS.line, width: 1.5},
            data: points.map(([t, v]) => holds(v, threshold.value)
                ? {value: [t, v], symbolSize: 6, itemStyle: {color: COLORS.pointHolds}}
                : {value: [t, v], symbolSize: 4, itemStyle: {color: COLORS.point}}),
            markLine: {
                silent: true,
                symbol: 'none',
                lineStyle: dashed,
                data: [
                    ...windows.flatMap(([start, end]) => [
                        {xAxis: start, label: {show: false}},
                        {xAxis: end, label: {show: false}},
                    ]),
                    {yAxis: threshold.value, label: {formatter: `${threshold.op} ${threshold.value}`, color: COLORS.guide}},
                ],
            },
            markArea: {
                silent: true,
                data: [
                    ...windows.map(([start, end]) => [{xAxis: start, itemStyle: {color: COLORS.window}}, {xAxis: end}]),
                    ...subTypeWindows.map(({subType, window: [start, end]}) => [{
                        xAxis: start,
                        itemStyle: {color: 'transparent', borderColor: COLORS.guide, borderType: 'dashed', borderWidth: 1},
                        // Left-aligned: a centred label would overlap the y-axis when a narrow window starts at 0
                        // For S_PATTERNS at the bottom: at the top it would cover the letters of the Q and S inside the window
                        label: {
                            show: true, position: trace.pattern in S_PATTERNS ? 'insideBottomLeft' : 'insideTopLeft',
                            formatter: subType, color: COLORS.guide,
                        },
                    }, {xAxis: end}]),
                    // One band per event occurrence, one timestep wide and centred on it (an S that lasts several
                    // timesteps is a single, wider band)
                    ...(Object.keys(trace.events) as TraceEvent[]).flatMap(event => eventBlocks(trace, event).map(([first, last]) => [{
                        xAxis: Math.max(0, first - HALF_TIMESTEP),
                        itemStyle: {color: COLORS.event[event].band},
                        label: {
                            show: true, position: 'insideTop', formatter: event, fontWeight: 600, color: COLORS.event[event].label,
                            // An S that shares a timestep with Q or R is labelled one line below them
                            ...(event === 'S' && scopeEvents.some(t => t >= first && t <= last) ? {distance: 19} : {}),
                        },
                    }, {xAxis: Math.min(lastTimestep, last + HALF_TIMESTEP)}])),
                ],
            },
        }],
    })
    // Several SVGs are inlined into one page, so element ids (e.g. clip paths "zr0-c0") must be unique per trace
    const svg = chart.renderToSVGString().replace(/\bzr\d+-/g, `${trace.id}-`)
    chart.dispose()
    return svg
}

/** What the time bound is measured from, so that the page can describe it. */
function boundFrom({pattern}: Trace): 'opening' | 'rise' | 'afterP' | 'beforeP' {
    return S_PATTERNS[pattern] ?? (P_ANCHORED_PATTERNS.has(pattern) ? 'rise' : 'opening')
}

function generateManifest(tracesDir: string, warn: (msg: string) => void, onInvalid: (e: TraceError) => void) {
    const manifest: Record<string, Record<string, unknown[]>> = {}
    const traces = collectTraces(tracesDir, warn, onInvalid).sort((a, b) => a.index - b.index)
    for (const trace of traces) {
        const byScope = manifest[trace.pattern] ??= {}
        ;(byScope[trace.scope] ??= []).push({
            id: trace.id,
            title: trace.title,
            svg: renderSvg(trace),
            metric: trace.metric,
            events: {Q: eventBlocks(trace, 'Q'), R: eventBlocks(trace, 'R'), S: eventBlocks(trace, 'S')},
            timeBounds: trace.timeBounds,
            boundFrom: boundFrom(trace),
            // The page then explains the dashed outline of a P that comes too early for its whole window
            earlyP: S_PATTERNS[trace.pattern] === 'beforeP'
                && conservativeOpeningWindows(trace, trace.points[trace.points.length - 1][0]).length > 0,
            // The page then explains that P must hold from the opening up to S, which the chart doesn't show
            untilS: S_PATTERNS[trace.pattern] === 'opening',
            // S is then a state with its own column, and the page says that it must hold throughout the window
            continualS: CONTINUAL_S_PATTERNS.has(trace.pattern),
            // The page then explains the dashed outline of a P that comes too late for its window to open before R
            lateP: basicPastCloseWindows(trace, trace.points[trace.points.length - 1][0]).length > 0,
            count: trace.count,
            // The page then says that every timestep at which P holds counts, not every block
            countsTimesteps: COUNTS_TIMESTEPS.has(trace.pattern),
            threshold: trace.threshold,
            verdicts: trace.verdicts,
        })
    }
    return `export default ${JSON.stringify(manifest)}\n`
}

export default defineNuxtModule({
    meta: {name: 'psp-trace-visualizations'},
    setup(_options, nuxt) {
        const logger = useLogger('psp-trace-visualizations')
        const tracesDir = resolve(nuxt.options.rootDir, TRACES_DIR)

        addTemplate({
            filename: TEMPLATE_FILENAME,
            // A broken trace fails `nuxt build`. In dev it is only logged and skipped: a failing template would
            // leave the dev server broken until a manual restart, even after the file is fixed.
            getContents: () => generateManifest(tracesDir, msg => logger.warn(msg), e => {
                if (!nuxt.options.dev) throw e
                logger.error(`${e.message} (trace skipped)`)
            }),
        })

        // In dev, regenerate the charts when a trace file changes. updateTemplates() alone only refreshes the
        // client: the dev SSR renderer keeps its cached copy of the template, so do a (soft) Nuxt restart instead.
        nuxt.hook('builder:watch', async (_event, path) => {
            const rel = relative(tracesDir, resolve(nuxt.options.srcDir, path))
            if (rel.startsWith('..') || rel.startsWith(sep)) return
            logger.info(`${TRACES_DIR}/${rel} changed, regenerating trace visualizations`)
            await nuxt.callHook('restart')
        })
    },
})
