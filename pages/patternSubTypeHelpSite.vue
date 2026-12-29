<script setup>
import ImplementationGuide from "~/components/ImplementationGuide.vue";
import Navbar from "~/components/Navbar.vue";
import PatternHelpSidebar from "~/components/PatternHelpSidebar.vue";
// Generated at build time from pspTraces/ by modules/pspTraceVisualizations.ts
import traceVisualizations from "#build/psp-trace-visualizations.mjs";

const route = useRoute();
const pattern = String(route.query.pattern ?? '');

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

// shared holds what is the same for all traces of the pattern. The sidebar explains it, so a card only shows what is
// specific to its trace. Both are missing for patterns without traces.
const {shared, scopes: tracesOfPattern = {}} = traceVisualizations[pattern.toLowerCase()] ?? {};

function tracesFor(scope) {
  return tracesOfPattern[scope.value.toLowerCase()] ?? [];
}

// Not every sub-type applies to every pattern, so a trace only lists the verdicts it defines
function subTypesOf(trace) {
  return subTypes.filter(subType => subType in trace.verdicts);
}

// The filters, which the user sets in the sidebar
const selectedScopes = ref(scopes.map(scope => scope.value));
const onlyDiffering = ref(false);

// Filters scopes instead of using selectedScopes directly, which is in the order in which the user checked the boxes
const visibleScopes = computed(() => scopes.filter(scope => selectedScopes.value.includes(scope.value)));

// With a single sub-type there are no verdicts that could differ
const hasSeveralSubTypes = Object.values(tracesOfPattern).flat().some(trace => subTypesOf(trace).length > 1);

function verdictsDiffer(trace) {
  return new Set(Object.values(trace.verdicts)).size > 1;
}

function visibleTracesFor(scope) {
  return onlyDiffering.value ? tracesFor(scope).filter(verdictsDiffer) : tracesFor(scope);
}
</script>

<template>
  <Navbar title="Choose an Implementation"></Navbar>
  <!-- The sidebar comes first, because it explains the charts: above them on narrow screens, on the right on wide ones.
       106rem fits the sidebar, three columns of cards and the edge of a fourth, which shows that the row scrolls. -->
  <div class="max-w-[106rem] mx-auto p-6 flex flex-col lg:flex-row lg:items-start gap-6">
    <!-- top-24 is where the sidebar starts (the line breaks in Navbar.vue plus p-6), so it keeps its distance to the fixed
         navbar while scrolling. 7.5rem is that plus the bottom padding, so the end of the page doesn't push it up. -->
    <PatternHelpSidebar v-model:selected-scopes="selectedScopes" v-model:only-differing="onlyDiffering"
                        :pattern="pattern" :shared="shared" :scopes="scopes" :has-several-sub-types="hasSeveralSubTypes"
                        class="lg:order-last lg:w-80 lg:shrink-0 lg:sticky lg:top-24 lg:max-h-[calc(100vh-7.5rem)] lg:overflow-y-auto"/>

    <!-- min-w-0 lets the rows of cards scroll sideways instead of widening the page -->
    <div class="flex flex-col gap-6 min-w-0 lg:flex-1">
      <!-- Answers the page's question. The traces below show the details -->
      <ImplementationGuide :pattern="pattern"/>

      <section v-for="scope in visibleScopes" :key="scope.value" :data-scope="scope.value">
        <UDivider :label="scope.label" :ui="{label: 'text-base font-semibold text-gray-900 dark:text-white'}"/>
        <div class="min-h-32 mt-4">
          <!-- Two rows, filled column by column, that scroll sideways. The padding keeps the cards' ring and
               shadow from being clipped by the scroll container and leaves room for the scrollbar. relative makes
               the rows clip the cards' absolutely positioned sr-only texts too, which would widen the page. -->
          <div v-if="visibleTracesFor(scope).length"
               class="relative grid grid-rows-[auto_auto] grid-flow-col auto-cols-[min(24.5rem,85vw)] gap-4 overflow-x-auto snap-x p-1 pb-3">
            <!-- 24.5rem: the 360px chart (CHART_WIDTH in modules/pspTraceVisualizations.ts) plus the body padding.
                 Nuxt UI merges this padding into its default, hence the sm: variant. The flex columns let the verdicts
                 sit at the bottom of the card, so that they line up next to cards with a note. -->
            <UCard v-for="trace in visibleTracesFor(scope)" :key="trace.id" class="snap-start"
                   :ui="{base: 'flex flex-col', body: {base: 'flex flex-col flex-1', padding: 'p-4 pb-3 sm:p-4 sm:pb-3'}}">
              <h3 class="mb-1 text-left text-sm font-medium text-gray-900 dark:text-white">{{ trace.title }}</h3>
              <!-- Trusted markup: rendered from the files in pspTraces/ at build time -->
              <div class="trace-svg" v-html="trace.svg"/>
              <!-- Recurrence only: the end of the trace is the only place where Basic and Liberal differ -->
              <p v-if="trace.endsInGap" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                The trace ends while P doesn't hold. Basic always fails then. Liberal accepts the end of the trace in place
                of P, as long as the gap is at most {{ shared.timeBounds[1] }} timesteps long.
              </p>
              <!-- Response Chain 1N only: Basic's mapping doesn't require T1 to come before R -->
              <p v-if="trace.lateT1" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                <span class="inline-block w-3 h-3 rounded-sm align-middle mr-1 border border-dashed border-gray-500"/>
                Basic only: only S must come before R, so T1 may still follow after R. Liberal and Conservative require the
                whole chain before R.
              </p>
              <!-- Response Chain N1 only: Basic's mapping only keeps R away before T1 and P, not together with them -->
              <p v-if="trace.inclusiveR" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                <span class="inline-block w-3 h-3 rounded-sm align-middle mr-1 border border-dashed border-gray-500"/>
                Basic only: R's own timestep still belongs to the time windows, so a T1 or P together with R counts. Liberal
                and Conservative only count events before R.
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
                Conservative only: P comes less than {{ shared.timeBounds[1] }} timesteps after the scope opens, so any S
                from the opening up to and including P is enough. Basic ignores this P.
              </p>
              <!-- Equal columns, so that each sub-type has the same place in every card. 6.75rem fits "Conservative" and three
                   columns next to each other. On phones, they wrap. Only the icons are colored, to keep the page calm. -->
              <div class="mt-auto pt-2 grid grid-cols-[repeat(auto-fit,minmax(6.75rem,1fr))] gap-2">
                <div v-for="subType in subTypesOf(trace)" :key="subType"
                     class="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs bg-gray-50 text-gray-700 dark:bg-gray-800/60 dark:text-gray-300">
                  <UIcon v-if="trace.verdicts[subType]" name="i-heroicons-check-circle-solid" class="w-4 h-4 shrink-0 text-green-700 dark:text-green-400"/>
                  <UIcon v-else name="i-heroicons-x-circle-solid" class="w-4 h-4 shrink-0 text-red-600 dark:text-red-400"/>
                  <span>{{ subType }}</span>
                  <span class="sr-only">{{ trace.verdicts[subType] ? 'satisfied' : 'violated' }}</span>
                </div>
              </div>
            </UCard>
          </div>
          <p v-else class="text-sm text-gray-500 dark:text-gray-400">
            <template v-if="tracesFor(scope).length">The sub-types have the same verdict in all traces of this scope.</template>
            <template v-else>No example traces for this scope yet.</template>
          </p>
        </div>
      </section>
      <p v-if="!visibleScopes.length" class="text-sm text-gray-500 dark:text-gray-400">
        No scope is selected in the filter.
      </p>
    </div>
  </div>
</template>

<style scoped>
.trace-svg :deep(svg) {
  width: 100%;
  height: auto;
}
</style>
