<script setup>
// Says how the implementations (sub-types) of a pattern differ and when to choose which one. Part of
// pages/patternSubTypeHelpSite.vue. The texts are written by hand and must fit the verdicts in pspTraces/. There is no general
// text for all patterns on purpose, because the implementations differ in other ways for each one: Conservative isn't always
// the strictest, e.g. for Absence it accepts a trace that Basic doesn't.

// The same for most patterns: Liberal is the one that accepts the end of the trace
const RECORDING_MAY_STOP = 'Choose it if a recording may stop at any time.';

const response = liberalText => ({
  implementations: [
    {
      name: 'Basic',
      text: "S must really occur in time. If the trace ends while a P is still waiting for S, the pattern is violated. A scope that R closes before the lower bound isn't checked.",
      choice: 'Choose it if your traces are long enough to show every response.',
    },
    {name: 'Liberal', text: liberalText, choice: RECORDING_MAY_STOP},
    {
      name: 'Conservative',
      text: 'Like Basic, but a P in a scope that R closes before the lower bound is a violation.',
      choice: 'Choose it if no P may go unanswered, even in a very short scope.',
    },
  ],
});

// The relaxed chains differ from the normal ones in when T1 may occur, but not in their implementations
const responseChain1N = {
  implementations: [
    {
      name: 'Basic',
      text: 'Only S must come before R, T1 may still follow after it. If the trace ends before the chain is complete, the pattern is violated.',
      choice: 'Choose it if a chain may be completed after the scope.',
    },
    {
      name: 'Liberal',
      text: 'The whole chain must come before R, but the end of the trace is accepted in place of missing events.',
      choice: RECORDING_MAY_STOP,
    },
    {
      name: 'Conservative',
      text: 'The whole chain must come before R and before the end of the trace.',
      choice: 'Choose it if every chain must be completed within the scope.',
    },
  ],
};
const responseChainN1 = {
  implementations: [
    {
      name: 'Basic',
      text: 'T1 and P still count if they occur together with R. If the trace ends before P holds, the pattern is violated.',
      choice: "Choose it if R's own timestep should count.",
    },
    {
      name: 'Liberal',
      text: 'Only events before R count, but the end of the trace is accepted in place of P.',
      choice: RECORDING_MAY_STOP,
    },
    {
      name: 'Conservative',
      text: 'Only events before R count, and P must hold before the trace ends.',
      choice: 'Choose it if every chain must be answered within the scope.',
    },
  ],
};

// MoSIM has only one formula for each of them
const noVariants = {intro: 'This pattern has no variants. Choose Basic.', implementations: []};

// PSPWizard 1.3.0 has no mapping for these implementations, although the PSP Wizard page offers them
const NOT_AVAILABLE = 'Not available for this pattern.';

// Keyed like DESCRIPTIONS in components/PatternHelpSidebar.vue. Patterns without example traces have no guide.
const GUIDES = {
  MinimumDuration: {
    implementations: [
      {
        name: 'Basic',
        text: "P must be seen to hold long enough. If R or the end of the trace cuts it short, the pattern is violated. A P that already holds when the scope opens isn't checked.",
        choice: 'Choose it if only complete periods of P count.',
      },
      {
        name: 'Liberal',
        text: 'Like Basic, but a P that is cut short by R or the end of the trace is accepted.',
        choice: 'Choose it if the scope or the recording may end while P holds.',
      },
      {
        name: 'Conservative',
        text: 'Like Basic, but a P that already holds when the scope opens must also hold long enough from there.',
        choice: 'Choose it if P may already hold when the scope opens and that matters.',
      },
    ],
  },
  MaximumDuration: {
    implementations: [
      {
        name: 'Basic',
        text: "P must be seen to stop in time. If the trace ends before that, the pattern is violated, even if the time isn't up yet. A P that already holds when the scope opens isn't checked.",
        choice: 'Choose it if your traces show the end of every P.',
      },
      {
        name: 'Liberal',
        text: 'Like Basic, but it is accepted if the trace ends before the time is up.',
        choice: RECORDING_MAY_STOP,
      },
      {
        name: 'Conservative',
        text: 'Like Liberal, but a P that already holds when the scope opens must also stop in time.',
        choice: 'Choose it if P may already hold when the scope opens and that matters.',
      },
    ],
  },
  Recurrence: {
    implementations: [
      {
        name: 'Basic',
        text: 'P must hold at the last timestep if the trace ends in an open scope. Any gap at the end is a violation.',
        choice: 'Choose it if your traces end with P.',
      },
      {
        name: 'Liberal',
        text: "A gap at the end of the trace is accepted as long as it doesn't exceed the limit.",
        choice: RECORDING_MAY_STOP,
      },
      {name: 'Conservative', text: NOT_AVAILABLE},
    ],
  },
  Universality: {
    implementations: [
      {
        name: 'Basic',
        text: "P must hold throughout the whole time window. If the trace ends before the window is over, the pattern is violated. A scope that R closes before the lower bound isn't checked.",
        choice: 'Choose it if your traces cover the whole window.',
      },
      {
        name: 'Liberal',
        text: 'Like Basic, but P only needs to hold until the trace ends.',
        choice: RECORDING_MAY_STOP,
      },
      {
        name: 'Conservative',
        text: 'Like Basic, but a scope that R closes before the lower bound is a violation.',
        choice: 'Choose it if every scope must reach the time window.',
      },
    ],
  },
  Absence: {
    intro: 'They only differ in Before R, if the first R comes before the lower bound and another R follows later.',
    implementations: [
      {
        name: 'Basic',
        text: 'The early R is ignored, so P is still forbidden in the time window.',
        choice: 'Choose it if P must stay absent although R came early.',
      },
      {
        name: 'Conservative',
        text: 'The early R ends the scope, so nothing is left to check.',
        choice: 'Choose it if only the time before the first R matters.',
      },
    ],
  },
  Existence: {
    implementations: [
      {
        name: 'Basic',
        text: "P must really occur in the time window. If the trace ends before that, the pattern is violated. A scope that R closes before the lower bound isn't checked.",
        choice: 'Choose it if your traces cover the whole window.',
      },
      {
        name: 'Liberal',
        text: 'Like Basic, but it is accepted if the trace ends before P occurs and before the window is over.',
        choice: RECORDING_MAY_STOP,
      },
      {
        name: 'Conservative',
        text: 'Like Basic, but a scope that R closes before the lower bound is a violation.',
        choice: 'Choose it if every scope must last long enough for P to occur.',
      },
    ],
  },
  BoundedEventExistence: noVariants,
  BoundedExistence: noVariants,
  Response: response('Like Basic, but a P that is still waiting for S when the trace ends is accepted.'),
  ConstrainedResponse: response("Like Basic, but a P that is still waiting for S when the trace ends is accepted, as long as Z hasn't occurred."),
  ResponseChain1N: responseChain1N,
  ResponseChainN1: responseChainN1,
  RelaxedResponseChain1N: responseChain1N,
  RelaxedResponseChainN1: responseChainN1,
  ResponseInvariance: {
    implementations: [
      {
        name: 'Basic',
        text: "S must hold throughout the whole window. If the trace ends before that, the pattern is violated. If P comes so late that its window opens after R, S is still checked there. A scope that R closes before the lower bound isn't checked.",
        choice: 'Choose it if S must also hold after the scope has ended.',
      },
      {
        name: 'Liberal',
        text: "The end of the trace is accepted if S held up to it. A P whose window would open after R is a violation, but a scope that R closes before the lower bound isn't checked.",
        choice: RECORDING_MAY_STOP,
      },
      {
        name: 'Conservative',
        text: 'Every P needs its whole window before R and before the end of the trace, even in a very short scope.',
        choice: 'Choose it if every P must be followed by S within its scope.',
      },
    ],
  },
  Precedence: {
    implementations: [
      {
        name: 'Basic',
        text: "A P that comes less than the upper bound after the scope opens isn't checked, because its window would begin before the scope.",
        choice: 'Choose it if S may have occurred before the scope.',
      },
      {name: 'Liberal', text: NOT_AVAILABLE},
      {
        name: 'Conservative',
        text: 'Like Basic, but such an early P also needs an S, anywhere from the opening up to P itself.',
        choice: 'Choose it if no P may occur without an S in the same scope.',
      },
    ],
  },
  Until: {
    implementations: [
      {
        name: 'Basic',
        text: "S must really occur in time. If the trace ends before that, the pattern is violated. A scope that R closes before the lower bound isn't checked.",
        choice: 'Choose it if your traces are long enough to show S.',
      },
      {
        name: 'Liberal',
        text: 'Like Basic, but the end of the trace is accepted in place of S if P held up to it.',
        choice: RECORDING_MAY_STOP,
      },
      {
        name: 'Conservative',
        text: 'Like Basic, but a scope that R closes before the lower bound is a violation, even if S still occurs in time.',
        choice: 'Choose it if every scope must reach the time window.',
      },
    ],
  },
};

const props = defineProps({
  pattern: {
    type: String,
    required: true,
  },
});

const guide = computed(() => GUIDES[props.pattern]);
</script>

<template>
  <section v-if="guide"
           class="text-left text-sm text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-900 rounded-lg shadow ring-1 ring-gray-200 dark:ring-gray-800 px-4 py-3">
    <h2 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">Which implementation?</h2>
    <p v-if="guide.intro" class="mt-1">{{ guide.intro }}</p>
    <p v-for="{name, text, choice} in guide.implementations" :key="name" class="mt-1.5">
      <span class="font-semibold text-gray-900 dark:text-white">{{ name }}:</span>
      {{ text }}
      <span v-if="choice" class="text-gray-900 dark:text-white font-medium">{{ choice }}</span>
    </p>
  </section>
</template>
