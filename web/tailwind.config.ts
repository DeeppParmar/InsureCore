import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        paper: '#F7F4EE',
        surface: '#FDFBF7',
        raised: '#EFE9DF',
        sidebar: '#EFEBE2',
        ink: '#1F1B16',
        'ink-secondary': '#5E554A',
        'ink-muted': '#6E655A',
        accent: '#0F5C4D',
        'accent-hover': '#0B463A',
        'accent-soft': '#E7F2EE',
        positive: '#166534',
        warning: '#9A5B13',
        negative: '#B91C1C',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'monospace'],
      },
      transitionTimingFunction: {
        unslop: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    },
  },
  plugins: [],
};

export default config;
