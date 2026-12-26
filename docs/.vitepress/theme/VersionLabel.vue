<script setup lang="ts">
import { useData, withBase } from "vitepress";
import { computed } from "vue";
import { docsPath } from "~root/docs/.vitepress/versions.ts";

const props = defineProps<{ versions: string[] }>();
const { page } = useData();

const shown = computed(
  () => props.versions.find((name) => page.value.relativePath.startsWith(`${name}/`)) ?? props.versions.at(-1),
);
</script>

<template>
  <details v-if="versions.length > 1" class="version">
    <summary :aria-label="`Version ${shown}, choose another`">{{ shown }}</summary>
    <ul>
      <li v-for="name in versions" :key="name">
        <a :href="withBase(docsPath(name))" :aria-current="name === shown || undefined">{{ name }}</a>
      </li>
    </ul>
  </details>
  <span v-else class="version"><span class="visually-hidden">Version </span>{{ shown }}</span>
</template>

<style scoped>
.version {
  position: relative;
  align-self: center;
  margin: 0 8px;
  padding: 0 6px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 4px;
  font-size: 12px;
  line-height: 20px;
  color: var(--vp-c-text-2);
}

summary {
  cursor: pointer;
  list-style: none;
}

ul {
  position: absolute;
  top: 100%;
  right: 0;
  margin-top: 6px;
  padding: 4px 12px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 4px;
  background: var(--vp-c-bg-elv);
}

a[aria-current] {
  color: var(--vp-c-brand-1);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
