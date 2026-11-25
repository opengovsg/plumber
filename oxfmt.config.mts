import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  trailingComma: "all",
  tabWidth: 2,
  semi: false,
  singleQuote: true,
  printWidth: 80,
  sortPackageJson: false,
  sortImports: true,
  ignorePatterns: [
    ...ultracite.ignorePatterns,
    "**/.build",
    "**/build",
    "**/dist",
    "**/coverage",
    "**/graphql/__generated__",
    "**/assets/**/*.json",
    "**/fta/**/report.json",
    "**/__snapshots__",
  ],
});
