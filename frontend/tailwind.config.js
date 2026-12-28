/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          950: '#070b14',
          900: '#0d1424',
          800: '#141e35',
          700: '#1e2c4a',
        },
      },
    },
  },
  plugins: [],
}
