<script setup>
import BoundLineIcon from "~/components/BoundLineIcon.vue";
import ExampleRows from "~/components/ExampleRows.vue";
import ScopeDiagram from "~/components/ScopeDiagram.vue";

// Describes the pattern, explains everything that is the same for all its example traces on
// pages/patternSubTypeHelpSite.vue, and holds the controls that filter them. The page applies the filters. The texts are
// short, so that the sidebar needs little or no scrolling in a page area about 750px high. The Response chains need more
// space, because their texts replace example traces.

// What each pattern means, for any number of chained events. The charts only show chains of S and T1. Steady State and
// Transient State have no description on purpose.
const DESCRIPTIONS = {
  MinimumDuration: 'Once P becomes satisfied, it must remain so for at least a given time.',
  MaximumDuration: 'Once P becomes satisfied, it must stop holding within a given time.',
  Recurrence: 'P must hold repeatedly. The number of consecutive timesteps without P must not exceed a given limit.',
  Universality: 'P must hold at every timestep of the time window.',
  Absence: 'P must not hold at any timestep of the time window.',
  Existence: 'P must hold at least once in the time window.',
  BoundedEventExistence: 'P may hold at only a limited number of timesteps, whether they are consecutive or not.',
  BoundedExistence: "P may hold only a limited number of separate times. How long it holds each time doesn't matter.",
  Response: 'Whenever P holds, S must follow within the time bound.',
  ConstrainedResponse: 'Whenever P holds, S must follow within the time bound, and Z must not occur in between.',
  ResponseChain1N: 'Whenever P holds, the chain S, T1, …, Tn must occur in response. Each event of the chain must come later than the previous one.',
  ResponseChainN1: 'Whenever the chain S, T1, …, Tn occurs, P must hold in response. Each event of the chain must come later than the previous one.',
  RelaxedResponseChain1N: 'Whenever P holds, the chain S, T1, …, Tn must occur in response. Consecutive events of the chain may also occur together.',
  RelaxedResponseChainN1: 'Whenever the chain S, T1, …, Tn occurs, P must hold in response. Consecutive events of the chain may also occur together.',
  ResponseInvariance: 'Whenever P holds, S must hold at every timestep of the time window that follows.',
  Precedence: 'Whenever P holds, S must have occurred before it, within the time bound.',
  PrecedenceChain1N: 'Whenever the chain S, T1, …, Tn occurs, P must have held before S. Each event of the chain must come later than the previous one.',
  PrecedenceChainN1: 'Whenever P holds, the chain S, T1, …, Tn must have occurred before it. Each event of the chain must come later than the previous one.',
  RelaxedPrecedenceChain1N: 'Whenever the chain S, T1, …, Tn occurs, P must have held before S. Consecutive events of the chain may also occur together.',
  RelaxedPrecedenceChainN1: 'Whenever P holds, the chain S, T1, …, Tn must have occurred before it. Consecutive events of the chain may also occur together.',
  Until: 'P must hold from the opening of the scope until S occurs. S must occur within the time bound.',
};

const props = defineProps({
  pattern: {
    type: String,
    required: true,
  },
  // See sharedProperties in modules/pspTraceVisualizations.ts. Missing for patterns without example traces.
  shared: {
    type: Object,
    default: null,
  },
  // All scopes that can be selected, as {value, label}
  scopes: {
    type: Array,
    required: true,
  },
  // Whether the verdicts of a trace can differ at all
  hasSeveralSubTypes: {
    type: Boolean,
    default: false,
  },
});

// The values of the scopes to show
const selectedScopes = defineModel('selectedScopes', {type: Array, required: true});
// Whether to show only the traces for which the verdicts of the sub-types differ
const onlyDiffering = defineModel('onlyDiffering', {type: Boolean, required: true});

// Nuxt UI merges these into its defaults. They make the labels look like the other texts in the sidebar.
const checkboxUi = {inner: 'ms-1.5', label: 'font-normal dark:text-gray-300'};

// Same names as in displayOccurrenceOptions / displayOrderOptions in components/PSPWizard.vue, e.g. "Response Chain 1N"
const patternName = computed(() => props.pattern.replace(/([a-z])([A-Z0-9])/g, '$1 $2'));

// Same colors as COLORS.event in modules/pspTraceVisualizations.ts
const events = computed(() => [
  {key: 'Q', label: 'deployment started', swatch: 'bg-green-600/40'},
  {key: 'R', label: 'deployment ended', swatch: 'bg-purple-600/40'},
  // Where S must hold throughout the window, it is a state instead of an event (see sColumn in the same module)
  ...(props.shared.hasS
      ? [{key: 'S', label: props.shared.continualS ? 'rate limiting active' : 'instance started', swatch: 'bg-amber-600/40'}]
      : []),
  ...(props.shared.hasT1 ? [{key: 'T1', label: 'instance ready', swatch: 'bg-pink-600/40'}] : []),
  ...(props.shared.hasZ ? [{key: 'Z', label: 'request failed', swatch: 'bg-slate-600/40'}] : []),
]);

const description = computed(() => DESCRIPTIONS[props.pattern]);

// "response_time" in the trace files
const metricName = computed(() => props.shared.metric.replaceAll('_', ' '));

// These patterns limit how often P holds or how long it is missing, and their windows span the whole scope
const hasLimit = computed(() => props.shared.count != null || props.shared.periodic);

// Minimum and Maximum Duration have the same window, but P must hold throughout it or stop inside it
const isMinimumDuration = computed(() => props.pattern.toLowerCase() === 'minimumduration');

// In Response Chain N1, S followed by T1 is what requires P. In Response Chain 1N, it is what P requires.
const chainIsStimulus = computed(() => props.shared.boundFrom === 'afterChain');

// In the Relaxed Response Chains, T1 may occur together with S. In the normal ones, it must come at least one timestep later
const chainIsRelaxed = computed(() => props.shared.chainTimeBounds[0] === 0);

// The bound entered in the PSP Wizard. For the normal chains, it counts from the timestep after S, so it is one less than the
// one the charts show
const chainBoundHint = computed(() => {
  const upper = props.shared.chainTimeBounds[1];
  return `"within ${chainIsRelaxed.value ? upper : upper - 1}" in the PSP Wizard`;
});

// Response chains: the examples for ExampleRows. They stand for a rule each and hold for every sub-type. The timesteps must fit
// the time bounds in pspTraces/, for the normal and the relaxed chains
const stimulusRows = computed(() => chainIsStimulus.value
    ? [
      {events: [['S', 1], ['T1', 3]], result: 'P needed'},
      chainIsRelaxed.value
          ? {events: [['S', 1], ['T1', 1]], result: 'P needed'}
          : {events: [['S', 1], ['T1', 1]], result: 'no P needed', muted: true},
      {events: [['S', 1], ['T1', 8]], result: 'too late: no P needed', muted: true},
      {events: [['T1', 1], ['S', 4]], result: 'no P needed', muted: true},
      {events: [['S', 1]], result: 'no P needed', muted: true},
    ]
    : [
      {events: [['P', 1]], result: 'S and T1 needed'},
      {events: [['S', 3], ['T1', 5]], result: 'nothing needed', muted: true},
    ]);
const responseRows = computed(() => chainIsStimulus.value
    ? [
      {events: [['S', 1], ['T1', 3], ['P', 7]], result: 'P after T1', ok: true},
      {events: [['S', 1], ['T1', 3], ['P', 3]], result: 'P together with T1', ok: true},
      {events: [['S', 1], ['P', 2], ['T1', 4]], result: 'P before T1', ok: false},
      {events: [['S', 0], ['S', 2], ['T1', 3], ['P', 7]], result: 'several S, one P', ok: true},
      {events: [['S', 1], ['T1', 2], ['P', 3], ['T1', 4]], result: 'P after one T1', ok: true},
    ]
    : [
      {events: [['P', 1], ['S', 4], ['T1', 6]], result: 'S, then T1', ok: true},
      {events: [['P', 1], ['S', 1], ['T1', 4]], result: 'S together with P', ok: true},
      {events: [['P', 1], ['S', 4], ['T1', 4]], result: 'S and T1 together', ok: chainIsRelaxed.value},
      {events: [['P', 1], ['T1', 3], ['S', 5]], result: 'T1 before S', ok: false},
      {events: [['P', 1], ['S', 4]], result: 'no T1', ok: false},
      {events: [['P', 0], ['S', 1], ['S', 5], ['T1', 7]], result: 'T1 after one S', ok: true},
      {events: [['P', 0], ['P', 2], ['S', 4], ['T1', 6]], result: 'several P, one chain', ok: true},
    ]);

// The blue window. Only the chains also have a second one, for T1
const mainWindowLabel = computed(() => {
  if (hasLimit.value) return 'The scope';
  if (!props.shared.hasT1) return 'Time window, including both bounds';
  return `Time window for ${chainIsStimulus.value ? 'P' : 'S'}`;
});

// The kinds of dimension lines below the charts, as a label and the props of BoundLineIcon. Bounded (Event) Existence have no
// time bound and thus no lines
const boundLines = computed(() => {
  const {timeBounds, chainTimeBounds, periodic, hasT1, boundFrom} = props.shared;
  if (!timeBounds) return [];
  // Recurrence: the bound applies at every timestep, so the lines show the gaps instead of measuring from an event
  if (periodic) return [{label: 'Gap without P, red beyond the limit', icon: {excess: true}}];
  const lead = timeBounds[0] > 0;
  if (hasT1) {
    const chainLine = {label: 'Bounds for T1, from each S', icon: {color: 'pink', lead: chainTimeBounds[0] > 0}};
    return chainIsStimulus.value
        ? [chainLine, {label: 'Bounds for P, from each T1', icon: {lead}}]
        : [{label: 'Bounds for S, from each P', icon: {lead}}, chainLine];
  }
  return [{
    label: {
      afterP: 'Time bounds from each P',
      beforeP: 'Time bounds back from each P',
      rise: 'Time bounds from each start of P',
      opening: 'Time bounds from scope opening',
    }[boundFrom],
    icon: {lead, backwards: boundFrom === 'beforeP'},
  }];
});

// What "//" at the end of a line means, null if the lines are never cut off. Precedence's run backwards from P, so neither R
// nor the end of the trace can cut them off
const cutLabel = computed(() => {
  if (!boundLines.value.length || props.shared.boundFrom === 'beforeP') return null;
  return props.shared.periodic ? 'Ended by R or the end of the trace' : 'Cut off by R or the end of the trace';
});

function range([lower, upper]) {
  return `[${lower}, ${upper}]`;
}
</script>

<template>
  <aside class="text-left text-sm text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-900 rounded-lg shadow ring-1 ring-gray-200 dark:ring-gray-800 px-4 py-3">
    <h2 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
      {{ patternName }}
    </h2>
    <p v-if="description" class="mt-1">{{ description }}</p>

    <div v-if="shared" class="mt-2 flex flex-col gap-3">
      <section>
        <h3 class="font-semibold text-gray-900 dark:text-white">Scope</h3>
        <ScopeDiagram :scopes="scopes" class="mt-1"/>
      </section>

      <section>
        <h3 class="font-semibold text-gray-900 dark:text-white">Events</h3>
        <ul class="mt-1 flex flex-col gap-1">
          <li class="flex gap-2">
            <span class="flex w-3 h-5 shrink-0 items-center justify-center"><span class="w-2 h-2 rounded-full bg-red-600"/></span>
            <span>P: holds when <span class="whitespace-nowrap">{{ metricName }} {{ shared.threshold.op }} {{ shared.threshold.value }}</span></span>
          </li>
          <li v-for="event in events" :key="event.key" class="flex gap-2">
            <span class="flex w-3 h-5 shrink-0 items-center"><span :class="['w-3 h-3 rounded-sm', event.swatch]"/></span>
            <span>{{ event.key }}: {{ event.label }}</span>
          </li>
        </ul>
      </section>

      <!-- Response chains: explains how the chain and the stimulus work, instead of showing it with traces in every scope -->
      <template v-if="shared.chainTimeBounds">
        <section>
          <h3 class="font-semibold text-gray-900 dark:text-white">Stimulus</h3>
          <!-- Response Chain N1: S followed by T1 requires P, not the other way round -->
          <p v-if="chainIsStimulus" class="mt-1">
            T1 must come <span class="whitespace-nowrap">{{ range(shared.chainTimeBounds) }}</span> timesteps after S, in the same
            scope ({{ chainBoundHint }}).
          </p>
          <ExampleRows :rows="stimulusRows" class="mt-1"/>
        </section>

        <section>
          <h3 class="font-semibold text-gray-900 dark:text-white">Response</h3>
          <p class="mt-1">
            <template v-if="chainIsStimulus">
              P must hold <span class="whitespace-nowrap">{{ range(shared.timeBounds) }}</span> timesteps after T1.
            </template>
            <template v-else>
              S must occur <span class="whitespace-nowrap">{{ range(shared.timeBounds) }}</span> timesteps after P, and T1
              <span class="whitespace-nowrap">{{ range(shared.chainTimeBounds) }}</span> timesteps after S ({{ chainBoundHint }}).
            </template>
          </p>
          <ExampleRows :rows="responseRows" class="mt-1"/>
        </section>
      </template>

      <section v-else>
        <h3 class="font-semibold text-gray-900 dark:text-white">{{ hasLimit ? 'Limit' : 'Time bound' }}</h3>
        <div class="mt-1 flex flex-col gap-2">
          <!-- Bounded (Event) Existence bound how often P holds instead of when -->
          <p v-if="shared.count != null">
            <template v-if="shared.countsTimesteps">P may hold at no more than {{ shared.count }} timesteps in the scope.</template>
            <template v-else>P may hold at most {{ shared.count }} separate times in the scope.</template>
          </p>
          <!-- Recurrence: the bound applies at every timestep of the scope, not once after its opening -->
          <p v-else-if="shared.periodic">
            At most {{ shared.timeBounds[1] }} timesteps in a row may be without P ("every {{ shared.timeBounds[1] }}" in the
            PSP Wizard).
          </p>
          <!-- Minimum/Maximum Duration: the bound is inclusive, so P holds at one timestep more than the upper bound if it holds
               throughout the window -->
          <p v-else-if="shared.boundFrom === 'rise'">
            <template v-if="isMinimumDuration">
              P must hold for at least {{ shared.timeBounds[1] + 1 }} timesteps in a row, i.e. throughout the window
              <span class="whitespace-nowrap">{{ range(shared.timeBounds) }}</span> after it becomes satisfied.
            </template>
            <template v-else>
              P may hold for at most {{ shared.timeBounds[1] }} timesteps in a row, i.e. it must stop inside the window
              <span class="whitespace-nowrap">{{ range(shared.timeBounds) }}</span> after it becomes satisfied.
            </template>
          </p>
          <p v-else-if="shared.boundFrom === 'beforeP'">S must occur {{ range(shared.timeBounds) }} timesteps before each P.</p>
          <!-- Response Invariance: unlike for Response, one S inside the window is not enough -->
          <p v-else-if="shared.continualS">
            S must hold at every timestep in the window {{ range(shared.timeBounds) }} after each P.
          </p>
          <template v-else-if="shared.boundFrom === 'afterP'">
            <p>S must occur {{ range(shared.timeBounds) }} timesteps after each P.</p>
            <!-- Constrained Response: the window just shows where S must occur, not where Z is forbidden -->
            <p v-if="shared.hasZ">
              Z must not occur from P up to the timestep before S, not even before the window opens. Z together with S is
              allowed.
            </p>
          </template>
          <template v-else>
            <p>
              <template v-if="shared.untilS">S must occur </template>{{ range(shared.timeBounds) }} timesteps after the scope
              opens.
            </p>
            <!-- Until: the window just shows where S must occur. The description says where P must hold -->
            <template v-if="shared.untilS">
              <p>P doesn't need to hold at S's own timestep.</p>
              <p>If R ends the scope inside the window, S is no longer needed.</p>
            </template>
          </template>
        </div>
      </section>

      <section>
        <h3 class="font-semibold text-gray-900 dark:text-white">Reading the charts</h3>
        <ul class="mt-1 flex flex-col gap-1">
          <li class="flex flex-wrap gap-x-4">
            <span class="flex gap-2">
              <span class="flex w-3 h-5 shrink-0 items-center"><UIcon name="i-heroicons-arrow-long-right" class="w-3 h-3"/></span>
              <span><span class="sr-only">Horizontal axis: </span>timestep</span>
            </span>
            <span class="flex gap-2">
              <span class="flex w-3 h-5 shrink-0 items-center"><UIcon name="i-heroicons-arrow-long-up" class="w-3 h-3"/></span>
              <span><span class="sr-only">Vertical axis: </span>{{ metricName }}</span>
            </span>
          </li>
          <li class="flex gap-2">
            <span class="flex w-9 h-5 shrink-0 items-center"><span class="w-9 border-t border-dashed border-gray-500"/></span>
            <span>Threshold for P</span>
          </li>
          <li class="flex gap-2">
            <span class="flex w-9 h-5 shrink-0 items-center"><span class="w-9 h-4 bg-blue-500/20"/></span>
            <span>{{ mainWindowLabel }}</span>
          </li>
          <li v-if="shared.hasT1" class="flex gap-2">
            <span class="flex w-9 h-5 shrink-0 items-center"><span class="w-9 h-4 bg-pink-600/15"/></span>
            <span>Time window for T1</span>
          </li>
          <li v-if="shared.outlinedSubType" class="flex gap-2">
            <span class="flex w-9 h-5 shrink-0 items-center"><span class="w-9 h-4 border border-dashed border-gray-500"/></span>
            <span>Time window for {{ shared.outlinedSubType }} only</span>
          </li>
          <!-- The dimension lines below the charts -->
          <li v-for="line in boundLines" :key="line.label" class="flex gap-2">
            <BoundLineIcon v-bind="line.icon"/>
            <span>{{ line.label }}</span>
          </li>
          <li v-if="cutLabel" class="flex gap-2">
            <BoundLineIcon cut/>
            <span>{{ cutLabel }}</span>
          </li>
          <li class="flex gap-4">
            <span class="flex items-center gap-1">
              <UIcon name="i-heroicons-check-circle-solid" class="w-4 h-4 shrink-0 text-green-700 dark:text-green-400"/>
              Satisfied
            </span>
            <span class="flex items-center gap-1">
              <UIcon name="i-heroicons-x-circle-solid" class="w-4 h-4 shrink-0 text-red-600 dark:text-red-400"/>
              Violated
            </span>
          </li>
        </ul>
      </section>

      <section>
        <h3 class="font-semibold text-gray-900 dark:text-white">Filter</h3>
        <fieldset class="mt-1">
          <legend class="sr-only">Scopes</legend>
          <div class="flex flex-wrap gap-x-3 gap-y-1">
            <UCheckbox v-for="scope in scopes" :key="scope.value" v-model="selectedScopes" :value="scope.value"
                       :label="scope.label" name="scopes" :ui="checkboxUi"/>
          </div>
        </fieldset>
        <UCheckbox v-if="hasSeveralSubTypes" v-model="onlyDiffering" label="Only traces where the verdicts differ"
                   name="onlyDiffering" :ui="checkboxUi" class="mt-1"/>
      </section>
    </div>
  </aside>
</template>
