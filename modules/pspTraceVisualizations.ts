/**
 * Build-time generation of the example-trace charts shown on pages/patternSubTypeHelpSite.vue.
 *
 * Reads pspTraces/<pattern>/<pattern>_<scope>_<n>/ (see .claude/rules/psp-traces.md for the file formats), renders each
 * trace to an SVG string with ECharts' server-side renderer and exposes the result as the generated
 * module `#build/psp-trace-visualizations.mjs`. ECharts therefore never reaches the client bundle.
 *
 * All traces of a pattern share their threshold and time bounds (see PatternSettings). These are given once in the
 * pattern's folder, and the page explains them once in its sidebar (components/PatternHelpSidebar.vue).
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
 * so its window from the opening is drawn as a dashed outline. A pattern only has outlines of one sub-type, which the
 * page's sidebar names: a label in the chart would cover the letters of the events (see outlinedSubType).
 * Bounded (Event) Existence bound how often P holds instead of when (see COUNT_PATTERNS): their folders give the
 * bound k in `<pattern>_count.txt` instead of a time bound, and the window spans each whole scope instance.
 * Recurrence bounds how long P may be missing anywhere in the scope (see PERIODIC_PATTERNS), so its window also spans each
 * whole scope instance, and the page's sidebar gives the longest gap allowed instead of the time bound.
 * Response, Precedence and Until relate P to a second event S (see S_PATTERNS): their traces have the additional
 * column `instance_started`, whose occurrences are drawn as bands like Q and R. Their windows show where S must occur,
 * after each P for Response, before each P for Precedence and after the opening of the scope instance for Until.
 * For Until, P must also hold from the opening up to S. The chart doesn't show that, the page explains it instead.
 * Response Invariance has the same windows as Response, but S must hold throughout them (see CONTINUAL_S_PATTERNS). Its S
 * is therefore a state, given in the column `rate_limiting_active` instead of `instance_started`, and consecutive
 * timesteps at which it holds are drawn as one band. If P comes so close to R that the window would only open after R,
 * Basic still checks S there, outside the scope, so that window is drawn as a dashed outline.
 * Response Chain 1N continues Response with a chained event T1 (see CHAIN_PATTERNS), given in the column `instance_ready`.
 * Its own time bound is given in `<pattern>_chain_timebounds.txt`, and its window is drawn after every S inside a window of S.
 * Basic lets T1 occur after R, so where R cuts that window, Basic's whole window is drawn as a dashed outline.
 * Response Chain N1 reverses the roles: S followed by T1 is the trigger and P the response. The window of T1 is drawn after
 * every S and the window of P after every T1 that completes a chain (see chainEnds). Basic still counts a T1 or P at R's own
 * timestep, so where R cuts one of the windows, Basic's window up to and including R is drawn as a dashed outline.
 * The Relaxed Response Chains are drawn like the normal ones, except that T1's window already starts at S's own timestep.
 * Constrained Response is drawn like Response, plus the constraint event Z (see CONSTRAINED_PATTERNS), given in the column
 * `request_failed`. Z must not occur from P up to the timestep before S. The chart doesn't show that range, the page explains it.
 * Below the charts of all patterns with a time bound, dimension lines show what each window is measured from and how far away
 * its bounds are (see boundLines). Like the windows, they include the half timestep on each side, so they end at the windows'
 * borders. For Recurrence, they show the gaps without P instead (see gapLines).
 */
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs'
import {join, relative, resolve, sep} from 'node:path'
import {addTemplate, defineNuxtModule, useLogger} from 'nuxt/kit'
import * as echarts from 'echarts'

const TEMPLATE_FILENAME = 'psp-trace-visualizations.mjs'
const TRACES_DIR = 'pspTraces'

// Same values as occurrenceOptions / orderOptions in components/PSPWizard.vue, lowercase. Only ConstrainedResponse is not one
// of them: it is Response with a constraint event, which the wizard's openSubTypeHelp tells apart
const PATTERNS = new Set([
    'SteadyState', 'MinimumDuration', 'MaximumDuration', 'Recurrence', 'Universality', 'Absence', 'Existence',
    'BoundedEventExistence', 'BoundedExistence', 'TransientState',
    'Response', 'ConstrainedResponse', 'ResponseChain1N', 'ResponseChainN1', 'RelaxedResponseChain1N', 'RelaxedResponseChainN1',
    'ResponseInvariance', 'Precedence', 'PrecedenceChain1N', 'PrecedenceChainN1', 'RelaxedPrecedenceChain1N',
    'RelaxedPrecedenceChainN1', 'Until',
].map(p => p.toLowerCase()))
// Patterns whose time bound is measured from each timestep at which P becomes satisfied, not from the opening of
// the scope. Minimum Duration is mapped to ☐(P ∨ (¬P W ☐[lo,hi] P)), Maximum Duration to
// ☐(P ∨ (¬P W (P ∧ ◇[lo,hi] ¬P))).
const P_ANCHORED_PATTERNS = new Set(['minimumduration', 'maximumduration'])
// Patterns that bound how often P holds in a scope instance ("at most k times") instead of when. Their mappings
// ignore the time bound, so their folder has k in <pattern>_count.txt instead of <pattern>_timebounds.txt, and a window
// spans the whole scope instance. Bounded Existence counts the blocks in which P holds, Bounded Event Existence every
// timestep at which P holds (see COUNTS_TIMESTEPS).
const COUNT_PATTERNS = new Set(['boundedexistence', 'boundedeventexistence'])
const COUNTS_TIMESTEPS = new Set(['boundedeventexistence'])
// Patterns whose time bound [0, c] applies at every timestep of the scope instead of once after its opening. Recurrence is
// mapped to ☐(◇[0,c] P), so P may be missing for at most c timesteps in a row (the bound is inclusive: for c = 2, P may hold
// at every third timestep). Their window spans the whole scope instance.
const PERIODIC_PATTERNS = new Set(['recurrence'])
// Patterns that relate P to a second event S, with what the time bound is measured from. The time bound applies to S, except
// for Response Chain N1, where it applies to P and is measured from every T1 that completes a chain (see CHAIN_PATTERNS). For
// Response (also constrained), Response Invariance and Precedence, it is measured from every timestep at which P holds: Response is mapped to
// ☐(P → ◇[lo,hi] S), Response Invariance to ☐(P → ☐[lo,hi] S), Precedence to ☐(◇[hi,hi] P → ◇[0,hi-lo] S), i.e. S must
// occur in [P-hi, P-lo]. Until is mapped to P U[lo,hi] S, so its time bound is measured from the opening of the scope, like
// for the patterns without an S.
const S_PATTERNS: Record<string, 'afterP' | 'beforeP' | 'opening' | 'afterChain'> = {
    response: 'afterP',
    constrainedresponse: 'afterP',
    responseinvariance: 'afterP',
    responsechain1n: 'afterP',
    responsechainn1: 'afterChain',
    relaxedresponsechain1n: 'afterP',
    relaxedresponsechainn1: 'afterChain',
    precedence: 'beforeP',
    until: 'opening',
}
// The S_PATTERNS whose S must hold at every timestep of the window instead of occurring once in it. Their S is a state
// that lasts several timesteps, so it has its own CSV column (see sColumn).
const CONTINUAL_S_PATTERNS = new Set(['responseinvariance'])
// The S_PATTERNS in which S is followed by a chained event T1 with its own time bound. In Response Chain 1N, the chain is the
// response: it is mapped to ☐(P → ◇[0,hi](S ∧ ○◇[0,t] T1)). In Response Chain N1, it is the trigger, so an S without a T1
// requires nothing: ☐((S ∧ ○◇[0,t] T1) → (S ∧ ○◇[0,t](T1 ∧ ◇[0,hi] P))). Because of the ○, T1 must occur in [S+1, S+t+1],
// which is given as "1, t+1" in <pattern>_chain_timebounds.txt. The mappings of the Relaxed Response Chains are the same
// without the ○, so T1 must occur in [S, S+t], given as "0, t". The pattern catalog defines only upper bounds for the
// Response chains, so the lower bounds are fixed: the one of S (or P) is 0, and the values here are the ones of T1.
const CHAIN_PATTERNS: Record<string, 0 | 1> = {
    responsechain1n: 1,
    responsechainn1: 1,
    relaxedresponsechain1n: 0,
    relaxedresponsechainn1: 0,
}
// The S_PATTERNS with a constraint event Z, which must not occur between P and S. Constrained Response is mapped to
// ☐(P → ¬Z U[lo,hi] S), so Z is forbidden from P's own timestep up to the one before S, also before the window opens.
const CONSTRAINED_PATTERNS = new Set(['constrainedresponse'])
const SUB_TYPES = ['Basic', 'Liberal', 'Conservative'] as const
type SubType = typeof SUB_TYPES[number]

// CSV columns of the events: Q opens a scope, R closes it, S is the second event of S_PATTERNS (see sColumn), T1 the
// chained event of CHAIN_PATTERNS, Z the constraint event of CONSTRAINED_PATTERNS
const EVENT_COLUMNS = {
    deployment_started: 'Q',
    deployment_ended: 'R',
    instance_started: 'S',
    rate_limiting_active: 'S',
    instance_ready: 'T1',
    request_failed: 'Z',
} as const
type EventColumn = keyof typeof EVENT_COLUMNS
type TraceEvent = typeof EVENT_COLUMNS[EventColumn]
// Event bands and time-bound windows extend half a timestep past the timesteps they include, so a point
// on their edge is visibly inside. An event occurrence is thus drawn as a band one timestep wide, centred on it.
const HALF_TIMESTEP = 0.5
// The event columns a trace of each scope must have, no more and no fewer (plus patternEventColumns). The scopes are the
// values of scopeOptions in components/PSPWizard.vue, lowercase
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

/** The event columns a trace of a pattern must have in every scope. */
function patternEventColumns(pattern: string): EventColumn[] {
    return [
        ...(pattern in S_PATTERNS ? [sColumn(pattern)] : []),
        ...(pattern in CHAIN_PATTERNS ? ['instance_ready' as const] : []),
        ...(CONSTRAINED_PATTERNS.has(pattern) ? ['request_failed' as const] : []),
    ]
}

type Operator = '>' | '>=' | '<' | '<=' | '=='
const OPERATORS: Record<Operator, (a: number, b: number) => boolean> = {
    '>': (a, b) => a > b,
    '>=': (a, b) => a >= b,
    '<': (a, b) => a < b,
    '<=': (a, b) => a <= b,
    '==': (a, b) => a === b,
}

/** What all traces of a pattern share. Given once per pattern, in files in the pattern's folder. */
interface PatternSettings {
    threshold: { op: Operator, value: number }
    /** Null for COUNT_PATTERNS, which have count instead. */
    timeBounds: [number, number] | null
    /** The time bound of T1, measured from S, for CHAIN_PATTERNS only. */
    chainTimeBounds: [number, number] | null
    /** How often P may hold in a scope instance, for COUNT_PATTERNS only. */
    count: number | null
}
// The files of PatternSettings, prefixed with the pattern
const SETTINGS_SUFFIXES = {
    threshold: '_threshold.txt',
    timeBounds: '_timebounds.txt',
    chainTimeBounds: '_chain_timebounds.txt',
    count: '_count.txt',
} satisfies Record<keyof PatternSettings, string>

interface Trace extends PatternSettings {
    id: string
    index: number
    /** Names the case the trace shows, shown above its chart. */
    title: string
    pattern: string
    scope: string
    metric: string
    points: [number, number][]
    /** Timesteps at which each event occurs (or holds, for the S of CONTINUAL_S_PATTERNS). S only occurs in S_PATTERNS, T1 in CHAIN_PATTERNS, Z in CONSTRAINED_PATTERNS. */
    events: Record<TraceEvent, number[]>
    verdicts: Partial<Record<SubType, boolean>>
}

// The chart is shown at 1:1, so the card width in pages/patternSubTypeHelpSite.vue is CHART_WIDTH plus its padding
const CHART_WIDTH = 360
const CHART_HEIGHT = 200
const GRID = {left: 32, right: 36, top: 14, bottom: 22}
const FONT_FAMILY = 'ui-sans-serif, system-ui, sans-serif'
// The dimension lines below the chart (see boundLineGraphics). Each takes one row, which holds the distance to the lower bound
// and the window in its upper half and the distance to the upper bound in its lower half
const BOUND_LINE_ROW = 30
const BOUND_LINE_HALF = 11

const COLORS = {
    line: '#374151',
    point: '#374151',
    pointHolds: '#dc2626',
    axis: '#111827',
    guide: '#6b7280',
    window: 'rgba(59, 130, 246, 0.08)',
    chainWindow: 'rgba(219, 39, 119, 0.07)',
    chainGuide: '#db2777',
    boundLineWindow: '#3b82f6',
    // The part of a gap of PERIODIC_PATTERNS that exceeds the limit, in the color of the violated verdicts
    gapExcess: '#dc2626',
    connector: '#d1d5db',
    event: {
        Q: {band: 'rgba(22, 163, 74, 0.22)', label: '#15803d'},
        R: {band: 'rgba(147, 51, 234, 0.22)', label: '#7e22ce'},
        S: {band: 'rgba(217, 119, 6, 0.22)', label: '#b45309'},
        T1: {band: 'rgba(219, 39, 119, 0.22)', label: '#be185d'},
        Z: {band: 'rgba(51, 65, 85, 0.28)', label: '#334155'},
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
    const events: Trace['events'] = {Q: [], R: [], S: [], T1: [], Z: []}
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

/**
 * The time bounds of CHAIN_PATTERNS and PERIODIC_PATTERNS. Their mappings have no lower bound, so giving one would show
 * wrong windows.
 */
function parseUpperTimeBounds(file: string, lower: 0 | 1): [number, number] {
    const bounds = parseTimeBounds(file)
    if (bounds[0] !== lower) throw new TraceError(file, `lower bound must be ${lower}, because this pattern only has upper bounds`)
    return bounds
}

function parseCount(file: string): number {
    const lines = readLines(file)
    if (lines.length !== 1) throw new TraceError(file, 'expected a single line with the count')
    const count = parseNumber(lines[0], file, 'count')
    if (!Number.isInteger(count) || count < 1) throw new TraceError(file, `count ${count} is not a positive integer`)
    return count
}

function parseThreshold(file: string): PatternSettings['threshold'] {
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

/**
 * Invalid traces are passed to onInvalid, which either throws (build) or logs and skips them (dev). Without valid
 * settings, all traces of the pattern are skipped.
 */
function collectTraces(tracesDir: string, warn: (msg: string) => void, onInvalid: (e: TraceError) => void): Trace[] {
    if (!existsSync(tracesDir)) return []
    const attempt = <T>(read: () => T): T | null => {
        try {
            return read()
        } catch (e) {
            if (!(e instanceof TraceError)) throw e
            onInvalid(e)
            return null
        }
    }
    const traces: Trace[] = []
    for (const patternDir of subdirectories(tracesDir)) {
        if (!PATTERNS.has(patternDir)) {
            warn(`Skipping ${TRACES_DIR}/${patternDir}: unknown pattern (expected a lowercase PSPWizard pattern name)`)
            continue
        }
        const settings = attempt(() => readPatternSettings(join(tracesDir, patternDir), patternDir))
        if (!settings) continue
        let metric: string | undefined
        for (const id of subdirectories(join(tracesDir, patternDir))) {
            const trace = attempt(() => readTrace(tracesDir, patternDir, id, settings, metric, warn))
            if (!trace) continue
            metric ??= trace.metric
            traces.push(trace)
        }
    }
    return traces
}

function readPatternSettings(dir: string, pattern: string): PatternSettings {
    const file = (setting: keyof PatternSettings) => join(dir, `${pattern}${SETTINGS_SUFFIXES[setting]}`)
    const counted = COUNT_PATTERNS.has(pattern)
    const chained = pattern in CHAIN_PATTERNS
    const onlyUpper = chained || PERIODIC_PATTERNS.has(pattern)
    return {
        threshold: parseThreshold(file('threshold')),
        timeBounds: counted ? null : onlyUpper ? parseUpperTimeBounds(file('timeBounds'), 0) : parseTimeBounds(file('timeBounds')),
        chainTimeBounds: chained ? parseUpperTimeBounds(file('chainTimeBounds'), CHAIN_PATTERNS[pattern]) : null,
        count: counted ? parseCount(file('count')) : null,
    }
}

/** expectedMetric is the metric of the pattern's other traces, undefined for its first trace. */
function readTrace(
    tracesDir: string, patternDir: string, id: string, settings: PatternSettings, expectedMetric: string | undefined,
    warn: (msg: string) => void,
): Trace | null {
    const dir = join(tracesDir, patternDir, id)
    const where = `${TRACES_DIR}/${patternDir}/${id}`
    const match = id.match(/^(.+)_([^_]+)_(\d+)$/)
    if (!match) throw new TraceError(where, 'directory name must be <pattern>_<scope>_<n>')
    const [, pattern, scope, index] = match
    if (pattern !== patternDir) throw new TraceError(where, `pattern "${pattern}" does not match its folder "${patternDir}"`)
    if (!(scope in SCOPE_EVENT_COLUMNS)) {
        warn(`Skipping ${where}: unknown scope "${scope}" (expected one of ${Object.keys(SCOPE_EVENT_COLUMNS).join(', ')})`)
        return null
    }
    const file = (suffix: string) => join(dir, `${id}${suffix}`)
    // A trace can't override the settings of its pattern, so such a file would be ignored silently
    for (const suffix of Object.values(SETTINGS_SUFFIXES)) {
        if (existsSync(file(suffix))) {
            throw new TraceError(file(suffix), `all traces of a pattern share this setting, give it in ${TRACES_DIR}/${pattern}/${pattern}${suffix} instead`)
        }
    }
    const csv = parseCsv(file('.csv'), [...SCOPE_EVENT_COLUMNS[scope], ...patternEventColumns(pattern)])
    // The threshold applies to the metric, and the page names both only once per pattern
    if (expectedMetric !== undefined && csv.metric !== expectedMetric) {
        throw new TraceError(file('.csv'), `metric "${csv.metric}" differs from "${expectedMetric}" in the other traces of this pattern`)
    }
    return {
        ...settings,
        id,
        index: Number(index),
        title: parseTitle(file('_title.txt')),
        pattern,
        scope,
        ...csv,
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
    // the count, PERIODIC_PATTERNS already constrain every timestep from the first Q on, and Response, Response Invariance
    // and Precedence measure their time bound from P (Response Chain N1: from T1), so each P has the same window in both
    // instances
    const mergesLaterQ = COUNT_PATTERNS.has(pattern) || PERIODIC_PATTERNS.has(pattern) || measuredFromEachP(pattern)
        || chainIsTrigger(pattern)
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
 * Precedence every timestep inside it at which P holds, for Response Chain N1 every T1 inside it that completes a chain, or
 * for P_ANCHORED_PATTERNS every timestep inside it at which P becomes satisfied. For the latter, a P that already holds when the instance opens doesn't count, because Basic doesn't
 * constrain it (the disjunct P holds there).
 */
function boundOrigins(trace: Trace, instance: ScopeInstance): number[] {
    const {open, close} = instance
    if (measuredFromEachP(trace.pattern)) return pTimesteps(trace, instance)
    if (chainIsTrigger(trace.pattern)) return chainEnds(trace, instance)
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

/** Whether S followed by T1 is what requires P (Response Chain N1), instead of what P requires (Response Chain 1N). */
function chainIsTrigger(pattern: string): boolean {
    return S_PATTERNS[pattern] === 'afterChain'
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
 * For Response Chain N1, the T1s that complete a chain inside a scope instance, i.e. that lie in the window of an S inside
 * it. With includeClose, a T1 at the R that closes the instance counts too (see basicThroughCloseWindows).
 */
function chainEnds({events: {S, T1}, chainTimeBounds}: Trace, {open, close}: ScopeInstance, includeClose = false): number[] {
    const [lo, hi] = chainTimeBounds!
    const starts = S.filter(s => s >= open && (close === undefined || s < close))
    return T1
        .filter(t => close === undefined || t < close || (includeClose && t === close))
        .filter(t => starts.some(s => t >= s + lo && t <= s + hi))
}

/**
 * The [start, end] of the time-bound window measured from origin, in a scope instance closed at close. The bounds
 * are inclusive, so a window extends half a timestep beyond each of them, like the scope event bands. A window
 * ends where the band of the R closing its instance begins, and at the end of the trace. Null if it would be empty.
 * Without time bounds, the window spans the whole scope instance: COUNT_PATTERNS have none, and for PERIODIC_PATTERNS
 * boundWindows leaves them out.
 */
function boundWindow({timeBounds}: Pick<Trace, 'timeBounds'>, origin: number, close: number | undefined, lastTimestep: number): [number, number] | null {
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
    const bounds = PERIODIC_PATTERNS.has(trace.pattern) ? {timeBounds: null} : trace
    return scopeInstances(trace).flatMap(instance => boundOrigins(trace, instance).flatMap(origin => {
        const window = S_PATTERNS[trace.pattern] === 'beforeP'
            ? precedingWindow(trace, origin, instance.open, lastTimestep)
            : boundWindow(bounds, origin, instance.close, lastTimestep)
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

/**
 * For CHAIN_PATTERNS, the windows of T1, cut at the R that closes the scope instance. An S at or after that R opens none.
 * Where R cuts a window, basic is Basic's window, otherwise it is undefined.
 * For Response Chain 1N, T1 must occur in the window, and only an S that lies in the window of a P opens one. In the scopes
 * closed by R, Basic is mapped to `¬R U[0,hi] (S ∧ ¬R ∧ ○◇[0,t] T1)`, which keeps R away only up to S, so T1 may also occur
 * after R and basic is the whole window.
 * For Response Chain N1, a T1 in the window completes the chain that requires P, and every S opens one. Basic's window
 * includes R's own timestep, but nothing after it (see basicThroughCloseWindows).
 */
function chainWindows(trace: Trace, lastTimestep: number): { origin: number, window: [number, number] | null, basic?: [number, number] }[] {
    if (!trace.chainTimeBounds || !trace.timeBounds) return []
    const [lo, hi] = trace.timeBounds
    const chain = {timeBounds: trace.chainTimeBounds}
    const isTrigger = chainIsTrigger(trace.pattern)
    return scopeInstances(trace).flatMap(instance => {
        const {open, close} = instance
        const ps = pTimesteps(trace, instance)
        return trace.events.S
            .filter(s => close === undefined || s < close)
            .filter(s => isTrigger ? s >= open : ps.some(p => s >= p + lo && s <= p + hi))
            .map(s => ({
                origin: s,
                window: boundWindow(chain, s, close, lastTimestep),
                basic: close !== undefined && s + chain.timeBounds[1] >= close
                    ? boundWindow(chain, s, isTrigger ? close + 1 : undefined, lastTimestep) ?? undefined
                    : undefined,
            }))
    })
}

/**
 * For Response Chain N1 in the scopes closed by R, Basic is mapped to `¬R U[0,t] (T1 ∧ (¬R U[0,hi] P))`, which keeps R away
 * only before T1 and P, so both may still occur at R's own timestep. Liberal and Conservative add `∧ ¬R` to them. Returns
 * Basic's windows of P where they differ from the ones boundWindows draws, i.e. where R cuts them. chainWindows does the
 * same for T1.
 */
function basicThroughCloseWindows(trace: Trace, lastTimestep: number): [number, number][] {
    if (!chainIsTrigger(trace.pattern)) return []
    const hi = trace.timeBounds![1]
    return scopeInstances(trace).flatMap(instance => {
        const {close} = instance
        if (close === undefined) return []
        return chainEnds(trace, instance, true).filter(t => t + hi >= close).flatMap(t => {
            const window = boundWindow(trace, t, close + 1, lastTimestep)
            return window ? [window] : []
        })
    })
}

/** The windows that apply to a single sub-type only, drawn as a dashed outline. */
function subTypeWindows(trace: Trace, lastTimestep: number): { subType: SubType, window: [number, number] }[] {
    const basicWindow = basicBeforeWindow(trace, lastTimestep)
    return [
        ...(basicWindow ? [{subType: 'Basic' as const, window: basicWindow}] : []),
        ...basicPastCloseWindows(trace, lastTimestep).map(window => ({subType: 'Basic' as const, window})),
        ...chainWindows(trace, lastTimestep).flatMap(({basic}) => basic ? [{subType: 'Basic' as const, window: basic}] : []),
        ...basicThroughCloseWindows(trace, lastTimestep).map(window => ({subType: 'Basic' as const, window})),
        ...conservativeOpeningWindows(trace, lastTimestep).map(window => ({subType: 'Conservative' as const, window})),
    ]
}

/**
 * For PERIODIC_PATTERNS, whether the trace ends during a gap: a scope instance is still open and P doesn't hold at the last
 * timestep. Basic always fails then, whereas Liberal accepts the end of the trace in place of P (◇[0,c](P ∨ $END)).
 */
function endsInGap(trace: Trace): boolean {
    return PERIODIC_PATTERNS.has(trace.pattern)
        && !pHolds(trace, trace.points[trace.points.length - 1])
        && scopeInstances(trace).some(({close}) => close === undefined)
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

/**
 * The line an event's label is drawn on, counted from the top: events that share a timestep are labelled below each
 * other, S below Q and R, and T1 or Z below all of them. No pattern has both T1 and Z.
 */
function labelLine({events}: Trace, event: TraceEvent, [first, last]: [number, number]): number {
    const shares = (timesteps: number[]) => timesteps.some(t => t >= first && t <= last)
    const belowS = event === 'T1' || event === 'Z'
    const belowScopeEvents = (event === 'S' || belowS) && shares([...events.Q, ...events.R]) ? 1 : 0
    return belowScopeEvents + (belowS && shares(events.S) ? 1 : 0)
}

/** A time bound measured from one origin (or a gap, see gapLines), drawn as dimension lines below the chart. */
interface BoundLine {
    /** The event at the origin, null if the scope opens at timestep 0 without one, and for gaps. */
    from: 'Q' | 'P' | 'S' | 'T1' | null
    /** Whether the line runs backwards, i.e. the origin is at its end instead of its start (Precedence). */
    backwards: boolean
    /** The borders of the line. The origin's own timestep is included, like in the band of an event there. */
    start: number
    end: number
    /** The borders of the window, null if the line is cut off before it. For a gap, the whole gap. */
    window: [number, number] | null
    /** The distance from the origin to the window, not drawn if it is 0. */
    lower: number
    /** The number given for the whole line: the upper bound, or the length of a gap. */
    upper: number
    /** Whether R or the end of the trace cuts the line off. */
    cut: boolean
    /** For gaps only: where the part that exceeds the limit starts, undefined if the gap isn't too long. */
    excessStart?: number
}

/**
 * The dimension lines: one per origin of a window, plus one per S that opens a window of T1. Unlike a window, a line is also
 * drawn if R or the end of the trace comes before the lower bound, because it then shows why there is no window. The
 * windows of a single sub-type (see subTypeWindows) have no line. COUNT_PATTERNS have no time bound and thus no lines.
 */
function boundLines(trace: Trace, lastTimestep: number): BoundLine[] {
    const {pattern, scope, timeBounds, chainTimeBounds} = trace
    if (!timeBounds) return []
    if (PERIODIC_PATTERNS.has(pattern)) return gapLines(trace, lastTimestep)
    const instances = scopeInstances(trace)
    if (S_PATTERNS[pattern] === 'beforeP') {
        return instances.flatMap(instance => boundOrigins(trace, instance).flatMap(p => {
            const window = precedingWindow(trace, p, instance.open, lastTimestep)
            if (!window) return []
            const [lower, upper] = timeBounds
            const end = Math.min(p + HALF_TIMESTEP, lastTimestep)
            return [{from: 'P' as const, backwards: true, start: window[0], end, window, lower, upper, cut: false}]
        }))
    }
    const line = (from: BoundLine['from'], origin: number, [lower, upper]: [number, number], close: number | undefined): BoundLine => {
        // Same limits as in boundWindow, so that the line ends at the borders of the window
        const limit = Math.min(close !== undefined ? close - HALF_TIMESTEP : Infinity, lastTimestep)
        const end = Math.min(origin + upper + HALF_TIMESTEP, limit)
        return {
            from,
            backwards: false,
            start: Math.max(0, origin - HALF_TIMESTEP),
            end,
            window: origin + lower > limit ? null : [Math.max(0, origin + lower - HALF_TIMESTEP), end],
            lower,
            upper,
            cut: origin + upper > limit,
        }
    }
    const opening = scope === 'globally' || scope === 'beforer' ? null : 'Q'
    const from = chainIsTrigger(pattern) ? 'T1' : measuredFromEachP(pattern) || P_ANCHORED_PATTERNS.has(pattern) ? 'P' : opening
    const lines = instances.flatMap(instance => boundOrigins(trace, instance)
        .map(origin => line(from, origin, timeBounds, instance.close)))
    const chainLines = chainWindows(trace, lastTimestep).map(({origin}) => {
        const instance = instances.find(({open, close}) => origin >= open && (close === undefined || origin < close))
        return line('S', origin, chainTimeBounds!, instance?.close)
    })
    // The order for lines with the same start: the trigger comes first
    const ordered = chainIsTrigger(pattern) ? [...chainLines, ...lines] : [...lines, ...chainLines]
    return ordered.sort((a, b) => a.start - b.start)
}

/**
 * For PERIODIC_PATTERNS, the gaps without P in the scope instances. Their bound applies at every timestep, so there is no
 * single origin to measure it from. A gap may be at most as long as the upper bound. It is cut off if R or the end of the
 * trace ends it instead of a P.
 */
function gapLines(trace: Trace, lastTimestep: number): BoundLine[] {
    const limit = trace.timeBounds![1]
    return scopeInstances(trace).flatMap(({open, close}) => {
        const points = trace.points.filter(([t]) => t >= open && (close === undefined || t < close))
        const lines: BoundLine[] = []
        let first: number | undefined
        points.forEach((point, i) => {
            if (pHolds(trace, point)) {
                first = undefined
                return
            }
            const [t] = point
            first ??= t
            const isLast = i === points.length - 1
            if (!isLast && !pHolds(trace, points[i + 1])) return
            const length = t - first + 1
            const start = Math.max(0, first - HALF_TIMESTEP)
            const end = Math.min(t + HALF_TIMESTEP, lastTimestep)
            lines.push({
                from: null, backwards: false, start, end, window: [start, end], lower: 0, upper: length, cut: isLast,
                excessStart: length > limit ? first + limit - HALF_TIMESTEP : undefined,
            })
        })
        return lines
    })
}

/** Distributes the lines over as few rows as possible, so that the lines in a row don't touch each other. */
function boundLineRows(lines: BoundLine[]): BoundLine[][] {
    const rows: BoundLine[][] = []
    for (const line of lines) {
        // Leaves room for the name of the event next to the line. Gaps have none and are only one timestep apart
        const space = line.from ? 1.5 : 1
        const row = rows.find(row => row[row.length - 1].end + space <= line.start)
        if (row) row.push(line)
        else rows.push([line])
    }
    return rows
}

/** The ECharts graphic elements of the dimension lines. toX converts a timestep to its pixel position. */
function boundLineGraphics(rows: BoundLine[][], toX: (timestep: number) => number) {
    const elements: object[] = []
    // Drawn first, because the ones of a lower row cross the rows above it
    const connectors: object[] = []
    const stroke = (x1: number, y1: number, x2: number, y2: number, style: object = {}, target = elements) => target.push({
        type: 'line', silent: true, shape: {x1, y1, x2, y2}, style: {stroke: COLORS.guide, lineWidth: 1, ...style},
    })
    const text = (value: string | number, x: number, y: number, style: object = {}) => elements.push({
        type: 'text', silent: true, x, y,
        style: {text: String(value), font: `10px ${FONT_FAMILY}`, fill: COLORS.line, align: 'center', verticalAlign: 'middle', ...style},
    })
    const tick = (x: number, y: number) => stroke(x, y - 4, x, y + 4)
    // Two slashes, as on a broken dimension line
    const cutMark = (x: number, y: number) => [0, 3].forEach(dx => stroke(x + dx - 1, y + 4, x + dx + 2, y - 4))
    // A line with its length in an opening in the middle. If it is too short for that, only the length, or behind the cut mark
    const dimension = (x1: number, x2: number, y: number, length: number, cut: boolean) => {
        const halfOpening = String(length).length * 3 + 2
        const middle = (x1 + x2) / 2
        if (x2 - x1 < 2 * halfOpening) {
            if (cut) {
                stroke(x1, y, x2, y)
                text(length, x2 + 7, y, {align: 'left'})
            } else {
                text(length, middle, y)
            }
            return
        }
        stroke(x1, y, middle - halfOpening, y)
        stroke(middle + halfOpening, y, x2, y)
        text(length, middle, y)
    }
    const bar = (x1: number, x2: number, y: number, color: string) => stroke(x1, y, x2, y, {stroke: color, lineWidth: 4})

    rows.forEach((row, i) => {
        const upperY = CHART_HEIGHT + 8 + i * BOUND_LINE_ROW
        const lowerY = upperY + BOUND_LINE_HALF
        for (const {from, backwards, window, lower, upper, cut, excessStart, ...line} of row) {
            const start = toX(line.start)
            const end = toX(line.end)
            // The border of the window that faces the origin
            const facing = window && toX(window[backwards ? 1 : 0])
            // They connect the line to the time axis. They start below the axis labels
            for (const x of new Set([start, ...(facing === null ? [] : [facing]), ...(cut ? [] : [end])])) {
                stroke(x, CHART_HEIGHT - 3, x, upperY - 4, {stroke: COLORS.connector, lineDash: [2, 2]}, connectors)
            }
            if (lower > 0) {
                if (backwards) dimension(facing ?? start, end, upperY, lower, cut)
                else dimension(start, facing ?? end, upperY, lower, cut)
            }
            if (window && facing !== null) {
                const windowEnd = toX(window[1])
                const barEnd = excessStart === undefined ? windowEnd : toX(excessStart)
                bar(toX(window[0]), barEnd, upperY, from === 'S' ? COLORS.chainGuide : COLORS.boundLineWindow)
                if (excessStart !== undefined) bar(barEnd, windowEnd, upperY, COLORS.gapExcess)
                tick(facing, upperY)
            }
            dimension(start, end, lowerY, upper, cut)
            stroke(start, upperY - 4, start, lowerY + 4)
            if (cut) [upperY, lowerY].forEach(y => cutMark(end, y))
            else stroke(end, upperY - 4, end, lowerY + 4)
            if (from) {
                text(from, backwards ? end + 4 : start - 4, (upperY + lowerY) / 2, {
                    align: backwards ? 'left' : 'right',
                    font: `600 11px ${FONT_FAMILY}`,
                    fill: from === 'P' ? COLORS.pointHolds : COLORS.event[from].label,
                })
            }
        }
    })
    return [...connectors, ...elements]
}

/** reservedRows is how many rows of dimension lines the chart has room for, so that charts next to each other are equally high. */
function renderSvg(trace: Trace, reservedRows: number): string {
    const {points, threshold} = trace
    const holds = OPERATORS[threshold.op]
    const lastTimestep = points[points.length - 1][0]
    // A tick every 5 timesteps, or every timestep if that would leave a trace with only the tick at 0
    const xInterval = lastTimestep < 5 ? 1 : 5
    const windows = boundWindows(trace, lastTimestep)
    const t1Windows = chainWindows(trace, lastTimestep).flatMap(({window}) => window ? [window] : [])
    const maxValue = Math.max(threshold.value, ...points.map(p => p[1]))
    const axisLine = {symbol: ['none', 'arrow'], symbolSize: [6, 8], lineStyle: {color: COLORS.axis}}
    const dashed = {color: COLORS.guide, type: 'dashed', width: 1}

    const linesHeight = reservedRows * BOUND_LINE_ROW

    const chart = echarts.init(null, null, {renderer: 'svg', ssr: true, width: CHART_WIDTH, height: CHART_HEIGHT + linesHeight})
    chart.setOption({
        animation: false,
        textStyle: {fontFamily: FONT_FAMILY},
        grid: {...GRID, bottom: GRID.bottom + linesHeight},
        // The axes have no names: they are the same in every chart, so the page's sidebar gives them once
        xAxis: {
            type: 'value', min: 0, max: lastTimestep, interval: xInterval,
            axisLine, axisTick: {show: true}, splitLine: {show: false},
            axisLabel: {showMaxLabel: lastTimestep % xInterval === 0},
        },
        yAxis: {
            type: 'value', min: 0, max: Math.max(100, Math.ceil(maxValue / 20) * 20),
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
                // The page's sidebar gives the threshold and the time bounds
                label: {show: false},
                data: [
                    ...windows.flatMap(([start, end]) => [{xAxis: start}, {xAxis: end}]),
                    ...t1Windows.flat().map(xAxis => ({xAxis, lineStyle: {...dashed, color: COLORS.chainGuide}})),
                    {yAxis: threshold.value},
                ],
            },
            markArea: {
                silent: true,
                data: [
                    ...windows.map(([start, end]) => [{xAxis: start, itemStyle: {color: COLORS.window}}, {xAxis: end}]),
                    ...t1Windows.map(([start, end]) => [{xAxis: start, itemStyle: {color: COLORS.chainWindow}}, {xAxis: end}]),
                    ...subTypeWindows(trace, lastTimestep).map(({window: [start, end]}) => [{
                        xAxis: start,
                        itemStyle: {color: 'transparent', borderColor: COLORS.guide, borderType: 'dashed', borderWidth: 1},
                    }, {xAxis: end}]),
                    // One band per event occurrence, one timestep wide and centred on it (an S that lasts several
                    // timesteps is a single, wider band)
                    ...(Object.keys(trace.events) as TraceEvent[]).flatMap(event => eventBlocks(trace, event).map(([first, last]) => [{
                        xAxis: Math.max(0, first - HALF_TIMESTEP),
                        itemStyle: {color: COLORS.event[event].band},
                        label: {
                            show: true, position: 'insideTop', formatter: event, fontWeight: 600, color: COLORS.event[event].label,
                            // 5 is ECharts' default, and a line is 14 high
                            distance: 5 + 14 * labelLine(trace, event, [first, last]),
                        },
                    }, {xAxis: Math.min(lastTimestep, last + HALF_TIMESTEP)}])),
                ],
            },
        }],
    })
    // Only the rendered chart can convert timesteps to pixels
    chart.setOption({graphic: boundLineGraphics(
        boundLineRows(boundLines(trace, lastTimestep)), t => chart.convertToPixel({xAxisIndex: 0}, t),
    )})
    // Several SVGs are inlined into one page, so element ids (e.g. clip paths "zr0-c0") must be unique per trace
    const svg = chart.renderToSVGString().replace(/\bzr\d+-/g, `${trace.id}-`)
    chart.dispose()
    return svg
}

/** What the time bound is measured from, so that the page can describe it. */
function boundFrom({pattern}: Trace): 'opening' | 'rise' | 'afterP' | 'beforeP' | 'afterChain' {
    return S_PATTERNS[pattern] ?? (P_ANCHORED_PATTERNS.has(pattern) ? 'rise' : 'opening')
}

/**
 * The sub-type that the dashed outlines of a pattern apply to, null if it has none. The charts don't name it, so outlines
 * of two sub-types couldn't be told apart.
 */
function outlinedSubType(traces: Trace[]): SubType | null {
    const subTypes = new Set(traces.flatMap(t => subTypeWindows(t, t.points[t.points.length - 1][0]).map(({subType}) => subType)))
    if (subTypes.size > 1) {
        throw new Error(`[pspTraceVisualizations] ${traces[0].pattern} has outlines of several sub-types (${[...subTypes].join(', ')}), but the sidebar can only name one`)
    }
    return [...subTypes][0] ?? null
}

/** What the page's sidebar explains once for all traces of a pattern (see components/PatternHelpSidebar.vue). */
function sharedProperties(traces: Trace[]) {
    const [trace] = traces
    const {pattern, metric, threshold, timeBounds, chainTimeBounds, count} = trace
    return {
        metric,
        threshold,
        timeBounds,
        chainTimeBounds,
        count,
        boundFrom: boundFrom(trace),
        // Every timestep at which P holds counts, not every block
        countsTimesteps: COUNTS_TIMESTEPS.has(pattern),
        // The sidebar says how long a gap without P may be instead of giving a time bound
        periodic: PERIODIC_PATTERNS.has(pattern),
        // P must hold from the opening up to S, which the charts don't show
        untilS: S_PATTERNS[pattern] === 'opening',
        // S is a state with its own column that must hold throughout the window
        continualS: CONTINUAL_S_PATTERNS.has(pattern),
        hasS: pattern in S_PATTERNS,
        hasT1: pattern in CHAIN_PATTERNS,
        // Z must not occur between P and S, which the charts don't show
        hasZ: CONSTRAINED_PATTERNS.has(pattern),
        outlinedSubType: outlinedSubType(traces),
    }
}

/** Keyed by lowercase pattern. Everything that isn't in shared belongs to a single trace and is shown on its card. */
function generateManifest(tracesDir: string, warn: (msg: string) => void, onInvalid: (e: TraceError) => void) {
    const manifest: Record<string, { shared: ReturnType<typeof sharedProperties>, scopes: Record<string, unknown[]> }> = {}
    const traces = collectTraces(tracesDir, warn, onInvalid).sort((a, b) => a.index - b.index)
    const rowsOf = (t: Trace) => boundLineRows(boundLines(t, t.points[t.points.length - 1][0])).length
    for (const trace of traces) {
        const lastTimestep = trace.points[trace.points.length - 1][0]
        const reservedRows = Math.max(...traces.filter(t => t.pattern === trace.pattern && t.scope === trace.scope).map(rowsOf))
        const {scopes} = manifest[trace.pattern] ??= {
            shared: sharedProperties(traces.filter(t => t.pattern === trace.pattern)),
            scopes: {},
        }
        ;(scopes[trace.scope] ??= []).push({
            id: trace.id,
            title: trace.title,
            svg: renderSvg(trace, reservedRows),
            // The page then explains the dashed outline of a P that comes too early for its whole window
            earlyP: S_PATTERNS[trace.pattern] === 'beforeP' && conservativeOpeningWindows(trace, lastTimestep).length > 0,
            // The page then explains the dashed outline of a P that comes too late for its window to open before R
            lateP: basicPastCloseWindows(trace, lastTimestep).length > 0,
            // The page then explains the dashed outline of a T1 window that R cuts
            lateT1: !chainIsTrigger(trace.pattern) && chainWindows(trace, lastTimestep).some(({basic}) => basic),
            // The page then explains the dashed outlines that include R's own timestep
            inclusiveR: chainIsTrigger(trace.pattern) && subTypeWindows(trace, lastTimestep).length > 0,
            // The page then explains why Basic fails and when Liberal doesn't
            endsInGap: endsInGap(trace),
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
            // A broken trace or pattern setting fails `nuxt build`. In dev it is only logged and skipped: a failing template would
            // leave the dev server broken until a manual restart, even after the file is fixed.
            getContents: () => generateManifest(tracesDir, msg => logger.warn(msg), e => {
                if (!nuxt.options.dev) throw e
                logger.error(`${e.message} (skipped)`)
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
