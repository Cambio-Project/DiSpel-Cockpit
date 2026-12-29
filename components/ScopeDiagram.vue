<script setup>
// Shows which timesteps belong to each scope, on one example timeline with the events Q and R. Part of
// components/PatternHelpSidebar.vue.

defineProps({
  // The scopes to show, as {value, label}
  scopes: {
    type: Array,
    required: true,
  },
});

const TIMESTEPS = 12;
// Same colors as COLORS.event in modules/pspTraceVisualizations.ts. No R follows the second Q, because this is the only
// case in which Between Q and R and After Q Until R differ.
const EVENTS = [
  {key: 'Q', timestep: 2, band: 'fill-green-600/20', label: 'fill-green-700 dark:fill-green-400'},
  {key: 'R', timestep: 6, band: 'fill-purple-600/20', label: 'fill-purple-700 dark:fill-purple-400'},
  {key: 'Q', timestep: 9, band: 'fill-green-600/20', label: 'fill-green-700 dark:fill-green-400'},
];
// The timesteps [start, end) of each scope for these events. Q's own timestep belongs to the scope, R's doesn't
const BARS = {
  Globally: [[0, TIMESTEPS]],
  BeforeR: [[0, 6]],
  AfterQ: [[2, TIMESTEPS]],
  BetweenQandR: [[2, 6]],
  AfterQUntilR: [[2, 6], [9, TIMESTEPS]],
};

// 288px is the width of the sidebar (lg:w-80) without its padding
const WIDTH = 288;
const LABEL_WIDTH = 108;
const STEP = (WIDTH - LABEL_WIDTH) / TIMESTEPS;
const HEADER = 20;
const ROW = 24;
const BAR = 12;

// The left edge of a timestep. Like in the charts, a band is one timestep wide, so a bar covers Q's band and ends where R's
// begins
function toX(timestep) {
  return LABEL_WIDTH + timestep * STEP;
}

// The vertical center of a scope's row
function toY(index) {
  return HEADER + (index + 0.5) * ROW;
}
</script>

<template>
  <svg :viewBox="`0 0 ${WIDTH} ${HEADER + scopes.length * ROW}`" class="block w-full max-w-[18rem]" role="img"
       aria-label="Globally: the whole trace. Before R: from the start of the trace to the first R. After Q: from Q to the end of the trace. Between Q and R: from each Q to the next R. After Q Until R: from each Q to the next R, or to the end of the trace if no R follows. Q's own timestep belongs to the scope, R's doesn't.">
    <g v-for="(scope, index) in scopes" :key="scope.value">
      <text x="0" :y="toY(index)" dominant-baseline="central" class="text-[13px] fill-current">{{ scope.label }}</text>
      <line :x1="toX(0)" :x2="toX(TIMESTEPS)" :y1="toY(index)" :y2="toY(index)" class="stroke-gray-200 dark:stroke-gray-700"/>
      <rect v-for="[start, end] in BARS[scope.value]" :key="start" :x="toX(start)" :y="toY(index) - BAR / 2"
            :width="(end - start) * STEP" :height="BAR" rx="2" class="fill-slate-300 dark:fill-slate-600"/>
    </g>
    <!-- On top of the bars, so that the bands show through -->
    <g v-for="event in EVENTS" :key="event.timestep">
      <rect :x="toX(event.timestep)" y="0" :width="STEP" :height="HEADER + scopes.length * ROW" :class="event.band"/>
      <text :x="toX(event.timestep + 0.5)" y="14" text-anchor="middle" :class="['text-xs font-semibold', event.label]">
        {{ event.key }}
      </text>
    </g>
  </svg>
</template>
