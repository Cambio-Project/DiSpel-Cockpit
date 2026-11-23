<script setup>
import Navbar from "~/components/Navbar.vue";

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
          <!-- Visualization of the selected pattern under this scope goes here -->
        </div>
      </section>
    </div>
  </div>
</template>
