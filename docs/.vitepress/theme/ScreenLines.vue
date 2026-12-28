<script setup lang="ts">
import type { Part } from "~root/docs/.vitepress/theme/screens.ts";

defineProps<{ lines: Part[][]; waits?: boolean }>();
</script>

<template>
  <div class="lines">
    <p v-for="(line, row) in lines" :key="row" :style="{ '--row': row }">
      <template v-for="(part, index) in line" :key="index">
        <template v-if="typeof part === 'string'">{{ part }}</template>
        <span v-else :class="part[0]">{{ part[1] }}</span>
      </template>
      <span v-if="waits && row === lines.length - 1" class="cursor" />
    </p>
  </div>
</template>

<style scoped>
.lines {
  font-size: 13px;
  line-height: 1.65;
  color: #d0d0d0;
}

p {
  min-height: 1.65em;
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: break-word;
}

.dim {
  color: #8a8a8a;
}

.typed {
  color: #ffffff;
}

.added {
  color: #5faf5f;
}

.removed {
  color: #d75f5f;
}

.warning {
  color: #d7af00;
}

.pressed {
  padding: 1px 6px;
  border-radius: 3px;
  background: #35d491;
  color: #10131a;
  font-weight: 700;
}

.cursor {
  display: inline-block;
  width: 1ch;
  height: 1.2em;
  vertical-align: text-bottom;
  background: #35d491;
}

@media (max-width: 480px) {
  .lines {
    font-size: 12px;
  }
}
</style>
