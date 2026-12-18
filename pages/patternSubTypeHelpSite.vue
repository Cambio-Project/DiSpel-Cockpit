<script setup>
import Navbar from "~/components/Navbar.vue";
// Generated at build time from pspTraces/ by modules/pspTraceVisualizations.ts
import traceVisualizations from "#build/psp-trace-visualizations.mjs";

const route = useRoute();
const patternType = route.query.type;
const pattern = route.query.pattern;

// Same values and labels as scopeOptions / displayScopes in components/PSPWizard.vue
const scopes = [
  {value: 'Globally', label: 'Globally'},
  {value: 'BeforeR', label: 'Before R'},
  {value: 'AfterQ', label: 'After Q'},
  {value: 'BetweenQandR', label: 'Between Q and R'},
  {value: 'AfterQUntilR', label: 'After Q Until R'},
];

// Same values as patterSubTypeOptions in components/PSPWizard.vue
const subTypes = ['Basic', 'Liberal', 'Conservative'];

const tracesOfPattern = traceVisualizations[String(pattern ?? '').toLowerCase()] ?? {};

function tracesFor(scope) {
  return tracesOfPattern[scope.value.toLowerCase()] ?? [];
}

// Not every sub-type applies to every pattern, so a trace only lists the verdicts it defines
function subTypesOf(trace) {
  return subTypes.filter(subType => subType in trace.verdicts);
}

// Same colors as COLORS.event in modules/pspTraceVisualizations.ts
const traceEvents = [
  {key: 'Q', label: 'deployment started', swatch: 'bg-green-600/40'},
  {key: 'R', label: 'deployment ended', swatch: 'bg-purple-600/40'},
  {key: 'S', label: 'instance started', swatch: 'bg-amber-600/40'},
  {key: 'T1', label: 'instance ready', swatch: 'bg-pink-600/40'},
];

// Where S must hold throughout the window, it is a state instead of an event (see sColumn in modules/pspTraceVisualizations.ts)
function eventLabel(trace, event) {
  return event.key === 'S' && trace.continualS ? 'rate limiting active' : event.label;
}

// The [first, last] blocks of an event, e.g. "2, 10" or, if it lasts several timesteps, "7–11"
function eventTimesteps(trace, event) {
  return trace.events[event.key].map(([first, last]) => first === last ? first : `${first}–${last}`).join(', ');
}

// What the time bound is measured from, appended to it. Only scopes opened by Q measure it from Q.
function boundOrigin(trace, scope) {
  switch (trace.boundFrom) {
    case 'rise': return ' after P becomes satisfied';
    case 'afterP': return ' after each P';
    case 'beforeP': return ' before each P';
    default: return ['AfterQ', 'BetweenQandR', 'AfterQUntilR'].includes(scope.value) ? ' after Q' : '';
  }
}
</script>

<template>
  <Navbar title="Choose an Implementation"></Navbar>
  <div class="p-6">
    <p class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
      Selected pattern: {{ pattern }} ({{ patternType }})
    </p>

    <div class="flex flex-col gap-6 mt-6">
      <section v-for="scope in scopes" :key="scope.value" :data-scope="scope.value">
        <UDivider :label="scope.label"/>
        <div class="min-h-32 mt-4">
          <!-- Two rows, filled column by column, that scroll sideways. The padding keeps the cards' ring and
               shadow from being clipped by the scroll container and leaves room for the scrollbar. -->
          <div v-if="tracesFor(scope).length"
               class="grid grid-rows-[auto_auto] grid-flow-col auto-cols-[min(24.5rem,85vw)] gap-4 overflow-x-auto snap-x p-1 pb-3">
            <!-- 24.5rem: the 360px chart (CHART_WIDTH in modules/pspTraceVisualizations.ts) plus the body padding.
                 Nuxt UI merges these paddings into its defaults, hence the sm: variants. -->
            <UCard v-for="trace in tracesFor(scope)" :key="trace.id" class="snap-start"
                   :ui="{header: {padding: 'px-4 py-3 sm:px-4'}, body: {padding: 'p-4 sm:p-4'}}">
              <template #header>
                <h3 class="text-sm font-semibold text-gray-900 dark:text-white">{{ trace.title }}</h3>
              </template>
              <!-- Trusted markup: rendered from the files in pspTraces/ at build time -->
              <div class="trace-svg" v-html="trace.svg"/>
              <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
                <span class="inline-block w-2 h-2 rounded-full bg-red-600 align-middle mr-1"/>
                P holds: {{ trace.metric }} {{ trace.threshold.op }} {{ trace.threshold.value }}.
                <!-- Bounded (Event) Existence bound how often P holds instead of when -->
                <template v-if="trace.count != null">
                  At most {{ trace.count }} times in the scope.<template v-if="trace.countsTimesteps"> Every timestep at which P holds counts.</template><template v-else> A block of consecutive timesteps at which P holds counts once.</template>
                </template>
                <!-- Recurrence: the bound applies at every timestep of the scope, not once after its opening -->
                <template v-else-if="trace.periodic">
                  At most {{ trace.timeBounds[1] }} timesteps in a row may be without P ("every {{ trace.timeBounds[1] }}" in
                  the PSP Wizard).
                </template>
                <!-- Response Chain 1N: S and the chained event T1 have their own time bounds -->
                <template v-else-if="trace.chainTimeBounds">
                  Time bounds: S in [{{ trace.timeBounds[0] }}, {{ trace.timeBounds[1] }}]{{ boundOrigin(trace, scope) }}, T1 in
                  [{{ trace.chainTimeBounds[0] }}, {{ trace.chainTimeBounds[1] }}] after S.
                </template>
                <template v-else>
                  Time bound: [{{ trace.timeBounds[0] }}, {{ trace.timeBounds[1] }}]{{ boundOrigin(trace, scope) }}.
                </template>
              </p>
              <!-- Recurrence only: the end of the trace is the only place where Basic and Liberal differ -->
              <p v-if="trace.endsInGap" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                The trace ends while P doesn't hold. Basic always fails then. Liberal accepts the end of the trace in place
                of P, as long as the gap is at most {{ trace.timeBounds[1] }} timesteps long.
              </p>
              <!-- Until only: the window just shows where S must occur, not where P must hold -->
              <p v-if="trace.untilS" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                P must hold at every timestep from the opening of the scope up to the one before S, also before the
                window. S must occur inside the window.<template v-if="trace.events.R.length"> If R ends the scope inside the window, S is no longer needed.</template>
              </p>
              <!-- Response Chain 1N only: the mapping measures T1's bound from the timestep after S (○◇[0,t] T1) -->
              <p v-if="trace.chainTimeBounds" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                T1 must come after S. Its bound counts from the timestep after S, so "within
                {{ trace.chainTimeBounds[1] - 1 }}" in the PSP Wizard allows T1 up to {{ trace.chainTimeBounds[1] }} timesteps
                after S.
              </p>
              <!-- Response Chain 1N only: Basic's mapping doesn't require T1 to come before R -->
              <p v-if="trace.lateT1" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                <span class="inline-block w-3 h-3 rounded-sm align-middle mr-1 border border-dashed border-gray-500"/>
                Basic only: only S must come before R, so T1 may still follow after R. Liberal and Conservative require the
                whole chain before R.
              </p>
              <!-- Response Invariance only: unlike for Response, one S inside the window is not enough -->
              <p v-if="trace.continualS" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                S must hold at every timestep inside the window.
              </p>
              <!-- Response Invariance only: Basic's mapping doesn't require the window to open before R -->
              <p v-if="trace.lateP" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                <span class="inline-block w-3 h-3 rounded-sm align-middle mr-1 border border-dashed border-gray-500"/>
                Basic only: the window of this P opens after R, outside the scope. Basic still checks S there, because it
                only requires that no R occurs inside the window. Liberal and Conservative fail, because they also require
                that no R occurs between P and the window.
              </p>
              <!-- Precedence only: Conservative's mapping has no lower bound here, so its outline reaches up to P -->
              <p v-if="trace.earlyP" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                <span class="inline-block w-3 h-3 rounded-sm align-middle mr-1 border border-dashed border-gray-500"/>
                Conservative only: P comes less than {{ trace.timeBounds[1] }} timesteps after the scope opens, so any S
                from the opening up to and including P is enough. Basic ignores this P.
              </p>
              <p v-for="event in traceEvents.filter(e => e.key in trace.events && trace.events[e.key].length)" :key="event.key"
                 class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                <span :class="['inline-block w-3 h-3 rounded-sm align-middle mr-1', event.swatch]"/>
                {{ event.key }}: {{ eventLabel(trace, event) }} at t = {{ eventTimesteps(trace, event) }}.
              </p>
              <div class="flex flex-wrap gap-4 mt-3">
                <div v-for="subType in subTypesOf(trace)" :key="subType" class="flex items-center gap-1.5 text-xs">
                  <UIcon v-if="trace.verdicts[subType]" name="i-heroicons-check-circle" class="w-4 h-4 text-green-600"/>
                  <UIcon v-else name="i-heroicons-x-circle" class="w-4 h-4 text-red-600"/>
                  <span class="text-gray-900 dark:text-white">{{ subType }}</span>
                  <span class="sr-only">{{ trace.verdicts[subType] ? 'satisfied' : 'violated' }}</span>
                </div>
              </div>
            </UCard>
          </div>
          <p v-else class="text-sm text-gray-500 dark:text-gray-400">
            No example traces for this scope yet.
          </p>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.trace-svg :deep(svg) {
  width: 100%;
  height: auto;
}
</style>
