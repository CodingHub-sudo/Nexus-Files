/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Rajdhani', 'Segoe UI', 'sans-serif'],
        display: ['Chakra Petch', 'Rajdhani', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      colors: {
        'nexus-cyan': '#00d9ff',
        'nexus-purple': '#a855f7',
        'nexus-metal': '#151922',
      },
    },
  },
  plugins: [],
}
