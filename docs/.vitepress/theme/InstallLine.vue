<script setup lang="ts">
import { onMounted, ref } from "vue";

const COMMAND = "curl -fsSL https://raw.githubusercontent.com/eznix86/slash/main/install.sh | sh";
const END = "install.sh | sh";
const BREAKABLE = COMMAND.slice(0, -END.length).split(/(?<=\/)(?!\/)/);

type Copy = { kind: "unavailable" } | { kind: "ready" } | { kind: "copied" } | { kind: "refused" };

const LABELS = {
  unavailable: "copy",
  ready: "copy",
  copied: "copied",
  refused: "select it",
} satisfies Record<Copy["kind"], string>;

const copy = ref<Copy>({ kind: "unavailable" });

onMounted(() => {
  if (navigator.clipboard) copy.value = { kind: "ready" };
});

async function copyCommand() {
  try {
    await navigator.clipboard.writeText(COMMAND);
    copy.value = { kind: "copied" };
  } catch {
    copy.value = { kind: "refused" };
  }
  setTimeout(() => (copy.value = { kind: "ready" }), 2000);
}
</script>

<template>
  <div class="install">
    <code
      ><span aria-hidden="true">$ </span
      ><template v-for="(part, index) in BREAKABLE" :key="index">{{ part }}<wbr /></template
      ><span class="end">{{ END }}</span></code
    >
    <button type="button" :class="{ hidden: copy.kind === 'unavailable' }" @click="copyCommand">
      <span aria-live="polite">{{ LABELS[copy.kind] }}</span>
    </button>
  </div>
</template>

<style scoped>
.install {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 12px 12px 16px;
  border: 1px solid var(--vp-c-border);
  border-radius: 6px;
  background: var(--vp-c-bg-soft);
}

code {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: break-word;
}

.end {
  white-space: nowrap;
}

button {
  flex: none;
  width: 11ch;
  padding: 4px 0;
  border: 1px solid var(--vp-c-border);
  border-radius: 4px;
  font-size: 12px;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg);
}

button:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

button:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.hidden {
  visibility: hidden;
}

@media (max-width: 480px) {
  .install {
    flex-direction: column;
    align-items: stretch;
  }

  button {
    align-self: flex-end;
  }
}
</style>
