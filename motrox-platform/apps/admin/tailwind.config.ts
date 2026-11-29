import type { Config } from 'tailwindcss';

// Design tokens taken from the website (assets/css/site.css :root). Read only; the website is untouched.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        red: { DEFAULT: '#C60C20', signal: '#FF4A55', deep: '#8E0816' },
        carbon: '#0E0E0F',
        graphite: '#1C1D20',
        steel: '#2C2E33',
        alloy: '#8A8D93',
        gunmetal: '#5C5F66',
        concrete: '#E9E9EB',
        paper: '#F6F6F4',
      },
      fontFamily: {
        display: ['Archivo', 'Arial Narrow', 'system-ui', 'sans-serif'],
        body: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      transitionTimingFunction: { site: 'cubic-bezier(.22,1,.36,1)' },
    },
  },
  plugins: [],
} satisfies Config;
