/** @type {import('tailwindcss').Config} */
module.exports = {
  // Hover styles only on devices with a real pointer: on phones a tapped button no longer
  // stays highlighted after the finger lifts (a classic "this is a website" tell).
  future: { hoverOnlyWhenSupported: true },
  darkMode: ["class", '[data-theme="dark"]'],
  content: ["./app/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // semantic tokens, defined as CSS variables in app/globals.css (light + dark)
        bg: "rgb(var(--bg) / <alpha-value>)",
        card: "rgb(var(--card) / <alpha-value>)",
        ink: "rgb(var(--fg) / <alpha-value>)",
        muted: "rgb(var(--muted) / <alpha-value>)",
        line: "rgb(var(--line) / <alpha-value>)",
        paper: "rgb(var(--paper) / <alpha-value>)",
        orange: { DEFAULT: "#F07C00", soft: "rgb(var(--orange-soft) / <alpha-value>)" },
        green: { DEFAULT: "#0A7A4A", deep: "rgb(var(--green-deep) / <alpha-value>)", soft: "rgb(var(--green-soft) / <alpha-value>)" },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "sans-serif"],
      },
    },
  },
  plugins: [],
};
