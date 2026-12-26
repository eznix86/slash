<script setup lang="ts">
const PROMPT = "/ why does the login accept everybody";
</script>

<template>
  <figure class="demo">
    <div class="screen">
      <p class="typed-line">
        <span class="dim">$ </span><span class="typed" :style="{ '--steps': PROMPT.length }">{{ PROMPT }}</span>
      </p>
      <p class="row dim" style="--at: 0">/ in ~/code/app · anthropic/claude-opus-5-6 · new session</p>
      <div class="row gap" style="--at: 1">
        <p>● Ran a command, read a file <span class="dim">✓</span></p>
        <p><span class="dim">├ </span>Ran <span class="muted">grep -rn checkPassword src</span></p>
        <p><span class="dim">└ </span>Read <span class="muted">src/auth.ts</span></p>
      </div>
      <p class="row gap" style="--at: 2">
        Because the password check is never awaited. In src/auth.ts, checkPassword returns a promise, and a promise
        always counts as true. Put await before the call.
      </p>
      <p class="row gap dim" style="--at: 3">4.2s · 18 MB · 1% CPU · opus-5-6 · 21K/1M · $0.05</p>
    </div>
    <figcaption>An example run.</figcaption>
  </figure>
</template>

<style scoped>
.demo {
  margin: 40px 0 0;
}

.screen {
  --typing: 1.4s;
  padding: 18px 16px;
  border: 1px solid #2b3140;
  border-radius: 8px;
  background: #10131a;
  color: #d0d0d0;
  font-size: 13px;
  line-height: 1.65;
  overflow-wrap: break-word;
}

.dark .screen {
  background: #161a23;
}

p {
  margin: 0;
}

.typed-line {
  color: #eeeeee;
}

.gap {
  margin-top: 1.65em;
}

.dim {
  color: #8a8a8a;
}

.muted {
  color: #bcbcbc;
}

.typed {
  display: inline-block;
  animation: type var(--typing) steps(var(--steps)) 0.4s both;
}

.row {
  animation: appear 0.01s linear calc(var(--typing) + 0.7s + var(--at) * 0.35s) both;
}

figcaption {
  margin-top: 8px;
  font-size: 12px;
  color: var(--vp-c-text-3);
}

@keyframes type {
  from {
    clip-path: inset(0 100% 0 0);
  }
  to {
    clip-path: inset(0 0 0 0);
  }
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
  .typed,
  .row {
    animation: none;
  }
}

@media (max-width: 480px) {
  .screen {
    padding: 14px 12px;
    font-size: 12px;
  }
}
</style>
