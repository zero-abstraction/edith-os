import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      fontFamily: {
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Monaco", "Consolas", "monospace"],
      },
      colors: {
        edith: {
          bg: "#040814",
          panel: "rgba(7, 15, 31, 0.78)",
          cyan: "#22d3ee",
          amber: "#f59e0b",
        },
      },
    },
  },
  plugins: [],
};

export default config;
