<script setup lang="ts">
import { withBase } from "vitepress";
import Demo from "~root/docs/.vitepress/theme/Demo.vue";
import { docsLink } from "~root/docs/.vitepress/theme/docs-link.ts";
import InstallLine from "~root/docs/.vitepress/theme/InstallLine.vue";

const REPOSITORY = "https://github.com/eznix86/slash";

const docs = (page?: string) => withBase(docsLink(page));

const FEATURES = [
  { title: "Undo", text: "Take back a run, and what its shell commands changed.", page: "undo" },
  { title: "Production", text: "Mark a machine, and slash asks before each command there.", page: "production" },
  { title: "Keeps running", text: "Close the terminal. The work goes on.", page: "working#close-the-terminal" },
];
</script>

<template>
  <div class="home">
    <header>
      <p class="name"><img :src="withBase('/logo.svg')" width="36" height="36" alt="" />slash</p>
      <h1>Type <span class="slash">/</span> and get it done.</h1>
      <p class="lead">An open source agent for your shell and your servers.</p>
    </header>

    <InstallLine />
    <p class="note">macOS and Linux · <a :href="docs()">quick start</a></p>

    <Demo />

    <div class="words">
      <p>slash runs like a command. It does one task, then you are back in your shell.</p>
      <p>It works in the current folder, and on any machine that you reach with SSH.</p>
      <p>It uses your own <a :href="docs('providers')">subscription, API key or Ollama</a>.</p>
    </div>

    <dl>
      <div v-for="feature in FEATURES" :key="feature.title">
        <dt>
          <a :href="docs(feature.page)">{{ feature.title }}</a>
        </dt>
        <dd>{{ feature.text }}</dd>
      </div>
    </dl>

    <footer>
      <nav aria-label="Footer">
        <a :href="docs()">docs</a>
        <a :href="`${REPOSITORY}/releases`">releases</a>
        <a :href="REPOSITORY">source</a>
        <a :href="`${REPOSITORY}/blob/main/LICENSE`">MIT license</a>
      </nav>
    </footer>
  </div>
</template>

<style scoped>
.home {
  box-sizing: content-box;
  max-width: 740px;
  margin: 0 auto;
  padding: 56px 20px 40px;
  line-height: 1.7;
}

.name {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 20px;
  font-weight: 700;
}

h1 {
  margin-top: 28px;
  font-size: 40px;
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: -0.02em;
  text-wrap: balance;
}

.slash {
  color: var(--vp-c-brand-1);
}

.lead {
  margin: 10px 0 32px;
  font-size: 16px;
  color: var(--vp-c-text-2);
  text-wrap: pretty;
}

.note {
  margin-top: 12px;
  font-size: 12px;
  color: var(--vp-c-text-3);
}

.home :deep(a) {
  color: var(--vp-c-brand-1);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.home :deep(a:hover) {
  color: var(--vp-c-brand-2);
}

.demo {
  margin-top: 44px;
}

.words {
  margin-top: 52px;
  color: var(--vp-c-text-2);
}

.words p + p {
  margin-top: 14px;
}

dl {
  margin-top: 44px;
}

dl > div {
  display: grid;
  grid-template-columns: 18ch 1fr;
}

dl > div + div {
  margin-top: 12px;
}

dd {
  margin: 0;
  color: var(--vp-c-text-2);
}

footer {
  margin-top: 72px;
  padding-top: 24px;
  border-top: 1px solid var(--vp-c-divider);
  font-size: 13px;
}

footer nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
}

@media (max-width: 640px) {
  .home {
    padding-top: 32px;
  }

  h1 {
    font-size: 30px;
  }

  dl > div {
    grid-template-columns: 1fr;
  }
}
</style>
