import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: { extend: { colors: { accent: '#2563EB', path: '#7C3AED' } } },
  plugins: [],
} satisfies Config
