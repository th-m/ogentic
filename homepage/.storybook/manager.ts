import { addons } from "storybook/manager-api";
import { create } from "storybook/theming";

addons.setConfig({
  theme: create({
    base: "dark",
    brandTitle: "Ogentic Design System",
    brandUrl: "/",
    brandTarget: "_self",
    colorPrimary: "#a9d2f7",
    colorSecondary: "#a9d2f7",
    appBg: "#101720",
    appContentBg: "#141f2b",
    appBorderColor: "#2c4055",
    barBg: "#141f2b",
  }),
});
