<script setup>
// Explains everything that is the same for all example traces of a pattern on pages/patternSubTypeHelpSite.vue, and
// holds the controls that filter them. The page applies the filters. The sidebar should fit a page area about 750px high
// without scrolling, so the texts are short.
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
  {key: 'Q', label: 'deployment started, opens the scope', swatch: 'bg-green-600/40'},
  {key: 'R', label: 'deployment ended, closes the scope', swatch: 'bg-purple-600/40'},
  // Where S must hold throughout the window, it is a state instead of an event (see sColumn in the same module)
  ...(props.shared.hasS
      ? [{key: 'S', label: props.shared.continualS ? 'rate limiting active' : 'instance started', swatch: 'bg-amber-600/40'}]
      : []),
  ...(props.shared.hasT1 ? [{key: 'T1', label: 'instance ready', swatch: 'bg-pink-600/40'}] : []),
]);

// "response_time" in the trace files
const metricName = computed(() => props.shared.metric.replaceAll('_', ' '));

// These patterns limit how often P holds or how long it is missing, and their windows span the whole scope
const hasLimit = computed(() => props.shared.count != null || props.shared.periodic);

// The blue window. Only the chains also have a second one, for T1
const mainWindowLabel = computed(() => {
  if (hasLimit.value) return 'The scope';
  if (!props.shared.hasT1) return 'Time window';
  return props.shared.boundFrom === 'afterChain' ? 'Time window for P' : 'Time window for S';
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

    <div v-if="shared" class="mt-2 flex flex-col gap-3">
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

      <section>
        <h3 class="font-semibold text-gray-900 dark:text-white">{{ hasLimit ? 'Limit' : 'Time bound' }}</h3>
        <div class="mt-1 flex flex-col gap-2">
          <!-- Bounded (Event) Existence bound how often P holds instead of when -->
          <p v-if="shared.count != null">
            P may hold at most {{ shared.count }} times in the scope.
            <template v-if="shared.countsTimesteps">Every timestep at which P holds counts.</template>
            <template v-else>A block of consecutive timesteps at which P holds counts once.</template>
          </p>
          <!-- Recurrence: the bound applies at every timestep of the scope, not once after its opening -->
          <p v-else-if="shared.periodic">
            At most {{ shared.timeBounds[1] }} timesteps in a row may be without P ("every {{ shared.timeBounds[1] }}" in the
            PSP Wizard).
          </p>
          <!-- Response Chain N1: S followed by T1 requires P, not the other way round -->
          <template v-else-if="shared.boundFrom === 'afterChain'">
            <p>
              If T1 occurs {{ range(shared.chainTimeBounds) }} timesteps after S ("within
              {{ shared.chainTimeBounds[1] - 1 }}" in the PSP Wizard, which counts from the timestep after S), P must hold at
              least once <span class="whitespace-nowrap">{{ range(shared.timeBounds) }}</span> timesteps after T1.
            </p>
            <p>If several T1 follow an S, P after one of them is enough.</p>
          </template>
          <!-- Response Chain 1N: S and the chained event T1 have their own time bounds. The mapping measures T1's from the
               timestep after S (○◇[0,t] T1) -->
          <template v-else-if="shared.chainTimeBounds">
            <p>S must occur {{ range(shared.timeBounds) }} timesteps after each P.</p>
            <p>
              T1 must occur {{ range(shared.chainTimeBounds) }} timesteps after S ("within
              {{ shared.chainTimeBounds[1] - 1 }}" in the PSP Wizard, which counts from the timestep after S).
            </p>
          </template>
          <p v-else-if="shared.boundFrom === 'rise'">{{ range(shared.timeBounds) }} timesteps after P becomes satisfied.</p>
          <p v-else-if="shared.boundFrom === 'beforeP'">S must occur {{ range(shared.timeBounds) }} timesteps before each P.</p>
          <!-- Response Invariance: unlike for Response, one S inside the window is not enough -->
          <p v-else-if="shared.continualS">
            S must hold at every timestep in the window {{ range(shared.timeBounds) }} after each P.
          </p>
          <p v-else-if="shared.boundFrom === 'afterP'">S must occur {{ range(shared.timeBounds) }} timesteps after each P.</p>
          <template v-else>
            <p>
              <template v-if="shared.untilS">S must occur </template>{{ range(shared.timeBounds) }} timesteps after the scope
              opens (at Q or timestep 0).
            </p>
            <!-- Until: the window just shows where S must occur, not where P must hold -->
            <template v-if="shared.untilS">
              <p>P must hold from the scope's opening up to the timestep before S.</p>
              <p>If R ends the scope inside the window, S is no longer needed.</p>
            </template>
          </template>
        </div>
      </section>

      <section>
        <h3 class="font-semibold text-gray-900 dark:text-white">In the charts</h3>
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
            <span class="flex w-3 h-5 shrink-0 items-center"><span class="w-3 border-t border-dashed border-gray-500"/></span>
            <span>Threshold for P</span>
          </li>
          <li class="flex gap-2">
            <span class="flex w-3 h-5 shrink-0 items-center"><span class="w-3 h-3 rounded-sm bg-blue-500/20"/></span>
            <span>{{ mainWindowLabel }}</span>
          </li>
          <li v-if="shared.hasT1" class="flex gap-2">
            <span class="flex w-3 h-5 shrink-0 items-center"><span class="w-3 h-3 rounded-sm bg-pink-600/15"/></span>
            <span>Time window for T1</span>
          </li>
          <li v-if="shared.outlinedSubType" class="flex gap-2">
            <span class="flex w-3 h-5 shrink-0 items-center"><span class="w-3 h-3 rounded-sm border border-dashed border-gray-500"/></span>
            <span>Time window that only applies to {{ shared.outlinedSubType }}</span>
          </li>
        </ul>
      </section>

      <section>
        <h3 class="font-semibold text-gray-900 dark:text-white">Below the charts</h3>
        <ul class="mt-1 flex gap-4">
          <li class="flex items-center gap-1">
            <UIcon name="i-heroicons-check-circle" class="w-4 h-4 shrink-0 text-green-600"/>
            Satisfied
          </li>
          <li class="flex items-center gap-1">
            <UIcon name="i-heroicons-x-circle" class="w-4 h-4 shrink-0 text-red-600"/>
            Violated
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
