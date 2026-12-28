<script setup lang="ts">
import { ref, useTemplateRef } from "vue";
import { withBase } from "vitepress";
import { docsLink } from "~root/docs/.vitepress/theme/docs-link.ts";
import ScreenLines from "~root/docs/.vitepress/theme/ScreenLines.vue";
import { SCREENS } from "~root/docs/.vitepress/theme/screens.ts";

const shown = ref(0);
const tabs = useTemplateRef<HTMLButtonElement[]>("tabs");

function step(by: number) {
  shown.value = (shown.value + by + SCREENS.length) % SCREENS.length;
  tabs.value?.[shown.value]?.focus();
}
</script>

<template>
  <section class="demo" aria-label="Examples">
    <div role="tablist" aria-label="Examples" @keydown.right.prevent="step(1)" @keydown.left.prevent="step(-1)">
      <button
        v-for="(screen, index) in SCREENS"
        :id="`tab-${screen.id}`"
        :key="screen.id"
        ref="tabs"
        type="button"
        role="tab"
        :aria-selected="shown === index"
        :aria-controls="`screen-${screen.id}`"
        :tabindex="shown === index ? 0 : -1"
        @click="shown = index"
      >
        {{ screen.name }}
      </button>
    </div>
    <div class="screens">
      <div
        v-for="(screen, index) in SCREENS"
        :id="`screen-${screen.id}`"
        :key="screen.id"
        role="tabpanel"
        :aria-labelledby="`tab-${screen.id}`"
        :class="{ shown: shown === index }"
      >
        <ScreenLines class="screen" :lines="screen.lines" waits />
        <p class="about">{{ screen.about }} <a :href="withBase(docsLink(screen.page))">more</a></p>
      </div>
    </div>
  </section>
</template>

<style scoped>
[role="tablist"] {
  display: flex;
  gap: 4px;
}

button {
  padding: 8px 14px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 8px 8px 0 0;
  font-size: 13px;
  color: var(--vp-c-text-2);
}

button:hover {
  color: var(--vp-c-text-1);
}

button[aria-selected="true"] {
  border-color: #2b3140;
  background: #161a23;
  color: #35d491;
}

.screens {
  display: grid;
}

[role="tabpanel"] {
  grid-area: 1 / 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  visibility: hidden;
}

[role="tabpanel"].shown {
  visibility: visible;
}

.screen {
  flex: 1;
  padding: 20px 18px;
  border: 1px solid #2b3140;
  border-radius: 0 8px 8px 8px;
  background: #161a23;
}

.shown .screen :deep(p) {
  animation: appear 0.01s linear calc(var(--row) * 0.09s) both;
}

.about {
  margin-top: 14px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--vp-c-text-2);
}

@keyframes appear {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .shown .screen :deep(p) {
    animation: none;
  }
}

@media (max-width: 480px) {
  button {
    padding: 8px 9px;
    font-size: 12px;
  }

  .screen {
    padding: 14px 12px;
  }
}
</style>
