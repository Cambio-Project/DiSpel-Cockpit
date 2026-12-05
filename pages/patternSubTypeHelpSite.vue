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
const scopeEvents = [
  {key: 'Q', label: 'deployment started', swatch: 'bg-green-600/40'},
  {key: 'R', label: 'deployment ended', swatch: 'bg-purple-600/40'},
];

// Only scopes opened by Q measure their time bound from Q
function opensWithQ(scope) {
  return ['AfterQ', 'BetweenQandR', 'AfterQUntilR'].includes(scope.value);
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
          <div v-if="tracesFor(scope).length" class="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <UCard v-for="trace in tracesFor(scope)" :key="trace.id">
              <template #header>
                <h3 class="text-sm font-semibold text-gray-900 dark:text-white">{{ trace.title }}</h3>
              </template>
              <!-- Trusted markup: rendered from the files in pspTraces/ at build time -->
              <div class="trace-svg" v-html="trace.svg"/>
              <p class="mt-2 text-sm text-gray-500 dark:text-gray-400">
                <span class="inline-block w-2 h-2 rounded-full bg-red-600 align-middle mr-1"/>
                P holds: {{ trace.metric }} {{ trace.threshold.op }} {{ trace.threshold.value }}.
                Time bound: [{{ trace.timeBounds[0] }}, {{ trace.timeBounds[1] }}]<template v-if="trace.boundFromP"> after P becomes satisfied</template><template v-else-if="opensWithQ(scope)"> after Q</template>.
              </p>
              <p v-for="event in scopeEvents.filter(e => e.key in trace.events && trace.events[e.key].length)" :key="event.key"
                 class="mt-1 text-sm text-gray-500 dark:text-gray-400">
                <span :class="['inline-block w-3 h-3 rounded-sm align-middle mr-1', event.swatch]"/>
                {{ event.key }}: {{ event.label }} at t = {{ trace.events[event.key].join(', ') }}.
              </p>
              <div class="flex flex-wrap gap-6 mt-3">
                <div v-for="subType in subTypesOf(trace)" :key="subType" class="flex items-center gap-1.5 text-sm">
                  <UIcon v-if="trace.verdicts[subType]" name="i-heroicons-check-circle" class="w-5 h-5 text-green-600"/>
                  <UIcon v-else name="i-heroicons-x-circle" class="w-5 h-5 text-red-600"/>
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
