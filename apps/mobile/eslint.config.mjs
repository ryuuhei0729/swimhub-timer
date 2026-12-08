import eslintConfigExpo from "eslint-config-expo/flat.js";

export default [
  ...eslintConfigExpo,
  {
    files: ["app/**/*.{ts,tsx}", "lib/**/*.ts"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
      "import/no-named-as-default-member": "off",
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    // eslint-config-expo 58 (eslint-plugin-react-hooks 7) が足した React Compiler 向けの規則。
    // このアプリは React Compiler を使っておらず (app.config.js に experiments.reactCompiler が無い)、
    // 既存コードが違反になる。コンパイラを有効にするときに直す。
    files: ["**/*.{ts,tsx}"],
    rules: {
      "react-hooks/refs": "off",
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/immutability": "off",
      "react-hooks/preserve-manual-memoization": "off",
      "react-hooks/purity": "off",
    },
  },
  {
    files: ["jest.setup.js"],
    languageOptions: { globals: { jest: "readonly" } },
  },
];
