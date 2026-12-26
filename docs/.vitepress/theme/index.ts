import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme-without-fonts";
import Home from "~root/docs/.vitepress/theme/Home.vue";
import VersionLabel from "~root/docs/.vitepress/theme/VersionLabel.vue";
import "~root/docs/.vitepress/theme/style.css";

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component("Home", Home);
    app.component("VersionLabel", VersionLabel);
  },
} satisfies Theme;
