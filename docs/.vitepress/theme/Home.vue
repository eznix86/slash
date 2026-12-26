<script setup lang="ts">
import { withBase } from "vitepress";
import { CURRENT, docsPath } from "~root/docs/.vitepress/versions.ts";
import Demo from "~root/docs/.vitepress/theme/Demo.vue";
import { FEATURES } from "~root/docs/.vitepress/theme/features.ts";
import InstallLine from "~root/docs/.vitepress/theme/InstallLine.vue";

const REPOSITORY = "https://github.com/eznix86/slash";

const docs = (page = "index") => {
  const [slug, anchor] = page.split("#");
  return withBase(docsPath(CURRENT, slug)) + (anchor ? `#${anchor}` : "");
};
</script>

<template>
  <div class="home">
    <header>
      <img :src="withBase('/logo.svg')" width="60" height="60" alt="slash logo" />
      <h1>A coding agent behind one key.</h1>
      <p class="lead">Type <kbd>/</kbd> and what you want done, in the folder where you work.</p>
    </header>

    <section id="install" aria-label="Install">
      <InstallLine />
      <p class="note">
        Status: release candidate, see <a :href="`${REPOSITORY}/releases`">releases</a>. For macOS and Linux.
      </p>
      <p class="note">
        Uses your own subscription or API key, or Ollama. See <a :href="docs('providers')">providers</a>.
      </p>
      <p class="note">To include release candidates, end the line with <code>| PRERELEASE=true sh</code>.</p>
      <p class="note">
        <a :href="docs()">Quick start</a> · <a :href="docs('installation#install-script')">What the script changes</a>
      </p>
    </section>

    <Demo />

    <section v-for="feature in FEATURES" :key="feature.title" class="feature">
      <h2>{{ feature.title }}</h2>
      <p>{{ feature.text }}</p>
      <pre><code>{{ feature.example }}</code></pre>
      <p class="more">
        <a v-for="[label, page] in feature.links" :key="page" :href="docs(page)">{{ label }} →</a>
      </p>
    </section>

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
  max-width: 640px;
  margin: 0 auto;
  padding: 64px 20px 40px;
  line-height: 1.7;
}

img {
  margin-bottom: 28px;
}

h1 {
  font-size: 34px;
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: -0.02em;
  text-wrap: balance;
}

.lead {
  margin: 16px 0 32px;
  font-size: 16px;
  color: var(--vp-c-text-2);
}

kbd {
  padding: 1px 8px;
  border: 1px solid var(--vp-c-border);
  border-bottom-width: 2px;
  border-radius: 4px;
  font-family: var(--mono);
  color: var(--vp-c-brand-1);
}

.note {
  margin-top: 10px;
  font-size: 12px;
  color: var(--vp-c-text-3);
}

.note code {
  white-space: nowrap;
}

a {
  color: var(--vp-c-brand-1);
  text-decoration: underline;
  text-underline-offset: 3px;
}

a:hover {
  color: var(--vp-c-brand-2);
}

.feature {
  margin-top: 56px;
}

h2 {
  font-size: 16px;
  font-weight: 700;
  line-height: 1.5;
}

.feature > p {
  margin-top: 8px;
  color: var(--vp-c-text-2);
}

pre {
  margin-top: 14px;
  padding: 12px 16px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  background: var(--vp-c-bg-soft);
  font-size: 12.5px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: break-word;
}

.more {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 20px;
  font-size: 13px;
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

@media (max-width: 480px) {
  .home {
    padding-top: 36px;
  }

  h1 {
    font-size: 28px;
  }
}
</style>
