<script setup>
// Example rows for components/PatternHelpSidebar.vue: each one shows an order of events on a small timeline and what follows
// from it.

defineProps({
  // {events, result, ok, muted}[]. events: [key, timestep][] in chronological order. ok: whether the pattern is satisfied, shown
  // as an icon before the result, undefined for none. muted: whether nothing follows from the events
  rows: {
    type: Array,
    required: true,
  },
});

const TIMESTEPS = 9;
const STEP = 15;
const WIDTH = TIMESTEPS * STEP;
// The room for the "+" between events at the same timestep
const PLUS = 9;
const HEIGHT = 18;
const MIDDLE = HEIGHT / 2;

// Same colors as COLORS.event in modules/pspTraceVisualizations.ts. P is a red point, like in the charts
const COLORS = {
  P: {block: 'fill-red-600/10'},
  S: {block: 'fill-amber-600/20', label: 'fill-amber-700 dark:fill-amber-400'},
  T1: {block: 'fill-pink-600/20', label: 'fill-pink-700 dark:fill-pink-400'},
};

// One group per timestep. The events of a group are drawn as one block with a "+" between them, so that they don't look like a
// sequence
function groupsOf(events) {
  const groups = [];
  for (const [key, timestep] of events) {
    const previous = groups.at(-1);
    if (previous?.timestep === timestep) previous.keys.push(key);
    else groups.push({timestep, keys: [key]});
  }
  return groups;
}

// The horizontal center of the i-th event of a group
function centerOf(i) {
  return i * (STEP + PLUS) + STEP / 2;
}

// The left and right edge of an event's part of the block. Neighbors meet in the middle of the "+", and the block has a small
// distance to the one of the next timestep
function edgesOf(i, count) {
  return [
    i === 0 ? 0.5 : centerOf(i) - (STEP + PLUS) / 2,
    i === count - 1 ? centerOf(i) + STEP / 2 - 0.5 : centerOf(i) + (STEP + PLUS) / 2,
  ];
}

function describe(events) {
  return groupsOf(events)
      .map(({keys}) => keys.length > 1 ? `${keys.join(' and ')} together` : keys[0])
      .join(', then ');
}
</script>

<template>
  <ul>
    <li v-for="row in rows" :key="describe(row.events) + row.result" class="flex h-[22px] items-center gap-2">
      <svg :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" class="w-[135px] h-[18px] shrink-0" role="img" :aria-label="describe(row.events)">
        <line x1="0" :x2="WIDTH" :y1="MIDDLE" :y2="MIDDLE" class="stroke-gray-200 dark:stroke-gray-700"/>
        <g v-for="{timestep, keys} in groupsOf(row.events)" :key="timestep" :transform="`translate(${timestep * STEP} 0)`">
          <!-- Hides the timeline behind the translucent blocks -->
          <rect v-if="keys.length > 1 || keys[0] !== 'P'" x="0.5" y="0" :width="edgesOf(keys.length - 1, keys.length)[1] - 0.5"
                :height="HEIGHT" class="fill-white dark:fill-gray-900"/>
          <g v-for="(key, i) in keys" :key="key">
            <rect v-if="keys.length > 1 || key !== 'P'" :x="edgesOf(i, keys.length)[0]" y="0"
                  :width="edgesOf(i, keys.length)[1] - edgesOf(i, keys.length)[0]" :height="HEIGHT" :class="COLORS[key].block"/>
            <circle v-if="key === 'P'" :cx="centerOf(i)" :cy="MIDDLE" r="4" class="fill-red-600"/>
            <text v-else :x="centerOf(i)" :y="MIDDLE" text-anchor="middle" dominant-baseline="central"
                  :class="['text-[11px] font-semibold', COLORS[key].label]">{{ key }}</text>
          </g>
          <text v-for="i in keys.length - 1" :key="`plus-${i}`" :x="centerOf(i - 0.5)" :y="MIDDLE" text-anchor="middle"
                dominant-baseline="central" class="text-[11px] fill-current">+</text>
        </g>
      </svg>
      <span :class="['flex items-center gap-1 text-xs', {'text-gray-500 dark:text-gray-400': row.muted}]">
        <template v-if="row.ok !== undefined">
          <UIcon v-if="row.ok" name="i-heroicons-check-circle-solid" class="w-4 h-4 shrink-0 text-green-700 dark:text-green-400"/>
          <UIcon v-else name="i-heroicons-x-circle-solid" class="w-4 h-4 shrink-0 text-red-600 dark:text-red-400"/>
          <span class="sr-only">{{ row.ok ? 'satisfied' : 'violated' }}:</span>
        </template>
        {{ row.result }}
      </span>
    </li>
  </ul>
</template>
