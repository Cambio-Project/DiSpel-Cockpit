<script setup>
// A small dimension line for the legend in components/PatternHelpSidebar.vue. It must look like the lines below the charts
// (boundLineGraphics in modules/pspTraceVisualizations.ts).

const props = defineProps({
  // blue, or pink for the time window of T1
  color: {
    type: String,
    default: 'blue',
  },
  // Whether a thin part leads to the time window, i.e. whether the lower bound is above 0
  lead: {
    type: Boolean,
    default: false,
  },
  // Whether the line runs backwards, so that the thin part is at its end (Precedence)
  backwards: {
    type: Boolean,
    default: false,
  },
  // Whether the end of the bar is red (gaps of Recurrence that are too long)
  excess: {
    type: Boolean,
    default: false,
  },
  // Whether "//" cuts the line off
  cut: {
    type: Boolean,
    default: false,
  },
});

const START = 2;
const END = 34;
const LEAD = 12;

// The line ends earlier if it is cut off, to leave room for the "//"
const lineEnd = computed(() => props.cut ? END - 4 : END);
const barStart = computed(() => props.lead && !props.backwards ? START + LEAD : START);
const barEnd = computed(() => props.lead && props.backwards ? lineEnd.value - LEAD : lineEnd.value);
const excessStart = computed(() => barEnd.value - 10);
</script>

<template>
  <svg viewBox="0 0 36 20" class="w-9 h-5 shrink-0" fill="none" aria-hidden="true">
    <g class="stroke-gray-500">
      <line :x1="START" :x2="lineEnd" y1="10" y2="10"/>
      <line :x1="START" :x2="START" y1="5" y2="15"/>
      <template v-if="cut">
        <line v-for="x in [lineEnd - 1, lineEnd + 2]" :key="x" :x1="x" :x2="x + 3" y1="14" y2="6"/>
      </template>
      <line v-else :x1="END" :x2="END" y1="5" y2="15"/>
    </g>
    <line :x1="barStart" :x2="barEnd" y1="10" y2="10" stroke-width="4" :class="color === 'pink' ? 'stroke-pink-600' : 'stroke-blue-500'"/>
    <line v-if="excess" :x1="excessStart" :x2="barEnd" y1="10" y2="10" stroke-width="4" class="stroke-red-600"/>
  </svg>
</template>
