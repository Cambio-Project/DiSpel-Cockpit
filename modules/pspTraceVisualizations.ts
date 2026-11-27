/**
 * Build-time generation of the example-trace charts shown on pages/patternSubTypeHelpSite.vue.
 *
 * Reads pspTraces/<pattern>/<pattern>_<scope>_<n>/ (see CLAUDE.md for the file formats), renders each
 * trace to an SVG string with ECharts' server-side renderer and exposes the result as the generated
 * module `#build/psp-trace-visualizations.mjs`. ECharts therefore never reaches the client bundle.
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
const SUB_TYPES = ['Basic', 'Liberal', 'Conservative'] as const
type SubType = typeof SUB_TYPES[number]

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
    pattern: string
    scope: string
    metric: string
    points: [number, number][]
    timeBounds: [number, number]
    threshold: { op: Operator, value: number }
    verdicts: Partial<Record<SubType, boolean>>
}

const COLORS = {
    line: '#374151',
    point: '#374151',
    pointHolds: '#dc2626',
    axis: '#111827',
    guide: '#6b7280',
    window: 'rgba(59, 130, 246, 0.08)',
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

function parseCsv(file: string): { metric: string, points: [number, number][] } {
    const [header, ...rows] = readLines(file)
    const columns = header?.split(',').map(c => c.trim()) ?? []
    if (columns.length !== 2) throw new TraceError(file, 'header must be "timestep, <metric>"')
    if (rows.length === 0) throw new TraceError(file, 'contains no data rows')
    const points = rows.map((row, i) => {
        const cells = row.split(',')
        if (cells.length !== 2) throw new TraceError(file, `row ${i + 2} must have exactly 2 columns`)
        return [parseNumber(cells[0], file, `row ${i + 2} timestep`), parseNumber(cells[1], file, `row ${i + 2} value`)] as [number, number]
    })
    for (let i = 1; i < points.length; i++) {
        if (points[i][0] <= points[i - 1][0]) throw new TraceError(file, `timesteps must be strictly increasing (row ${i + 2})`)
    }
    return {metric: columns[1], points}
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
    return {
        id,
        index: Number(index),
        pattern,
        scope,
        ...parseCsv(file('.csv')),
        timeBounds: parseTimeBounds(file('_timebounds.txt')),
        threshold: parseThreshold(file('_threshold.txt')),
        verdicts: parseVerdicts(file('_verdicts.txt')),
    }
}

function renderSvg(trace: Trace): string {
    const {points, timeBounds: [lo, hi], threshold} = trace
    const holds = OPERATORS[threshold.op]
    const lastTimestep = points[points.length - 1][0]
    const maxValue = Math.max(threshold.value, ...points.map(p => p[1]))
    const axisLine = {symbol: ['none', 'arrow'], symbolSize: [7, 10], lineStyle: {color: COLORS.axis}}
    const dashed = {color: COLORS.guide, type: 'dashed', width: 1}

    const chart = echarts.init(null, null, {renderer: 'svg', ssr: true, width: 640, height: 300})
    chart.setOption({
        animation: false,
        textStyle: {fontFamily: 'ui-sans-serif, system-ui, sans-serif'},
        title: {
            text: `${PATTERNS[trace.pattern]} · ${SCOPES[trace.scope]} · [${lo}, ${hi}]`,
            left: 'center',
            textStyle: {fontSize: 13, fontWeight: 600, color: COLORS.axis},
        },
        grid: {left: 56, right: 48, top: 48, bottom: 44},
        xAxis: {
            type: 'value', min: 0, max: lastTimestep, interval: 5,
            name: 'timestep', nameLocation: 'middle', nameGap: 26,
            axisLine, axisTick: {show: true}, splitLine: {show: false},
            axisLabel: {showMaxLabel: lastTimestep % 5 === 0},
        },
        yAxis: {
            type: 'value', min: 0, max: Math.max(100, Math.ceil(maxValue / 20) * 20),
            name: trace.metric, nameLocation: 'end', nameGap: 12,
            nameTextStyle: {align: 'left', color: COLORS.axis},
            axisLine: {...axisLine, show: true}, axisTick: {show: true}, splitLine: {show: false},
        },
        series: [{
            type: 'line',
            silent: true,
            symbol: 'circle',
            showAllSymbol: true,
            lineStyle: {color: COLORS.line, width: 1.5},
            data: points.map(([t, v]) => holds(v, threshold.value)
                ? {value: [t, v], symbolSize: 7, itemStyle: {color: COLORS.pointHolds}}
                : {value: [t, v], symbolSize: 5, itemStyle: {color: COLORS.point}}),
            markLine: {
                silent: true,
                symbol: 'none',
                lineStyle: dashed,
                data: [
                    {xAxis: lo, label: {show: false}},
                    {xAxis: hi, label: {show: false}},
                    {yAxis: threshold.value, label: {formatter: `${threshold.op} ${threshold.value}`, color: COLORS.guide}},
                ],
            },
            markArea: {
                silent: true,
                itemStyle: {color: COLORS.window},
                data: [[{xAxis: lo}, {xAxis: hi}]],
            },
        }],
    })
    // Several SVGs are inlined into one page, so element ids (e.g. clip paths "zr0-c0") must be unique per trace
    const svg = chart.renderToSVGString().replace(/\bzr\d+-/g, `${trace.id}-`)
    chart.dispose()
    return svg
}

function generateManifest(tracesDir: string, warn: (msg: string) => void, onInvalid: (e: TraceError) => void) {
    const manifest: Record<string, Record<string, unknown[]>> = {}
    const traces = collectTraces(tracesDir, warn, onInvalid).sort((a, b) => a.index - b.index)
    for (const trace of traces) {
        const byScope = manifest[trace.pattern] ??= {}
        ;(byScope[trace.scope] ??= []).push({
            id: trace.id,
            svg: renderSvg(trace),
            metric: trace.metric,
            timeBounds: trace.timeBounds,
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
