import fsd from "@feature-sliced/steiger-plugin";
import { defineConfig } from "steiger";

export default defineConfig([
  ...fsd.configs.recommended,
  {
    // Single-use MVP slices (e.g. one-page widgets/features) are kept separate for FSD clarity.
    rules: {
      "fsd/insignificant-slice": "off",
    },
  },
]);
