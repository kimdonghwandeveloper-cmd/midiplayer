/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src_ui/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        'retro-accent': '#ff0055', // Example accent color
      }
    },
  },
  plugins: [],
}
