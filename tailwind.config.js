/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{vue,js,ts,jsx,tsx}'],
  theme: {
    // 桥接全局语义令牌与同心圆角尺度，保留 Tailwind 内置色板与默认圆角类名兼容既有组件
    extend: {
      colors: {
        background: 'var(--mp-bg)',
        foreground: 'var(--mp-fg)',
        surface: 'var(--mp-surface)',
        card: {
          DEFAULT: 'var(--mp-card)',
          foreground: 'var(--mp-fg)',
        },
        muted: {
          DEFAULT: 'var(--mp-muted)',
          foreground: 'var(--mp-muted-fg)',
        },
        faint: 'var(--mp-faint)',
        popover: {
          DEFAULT: 'var(--mp-popover)',
          foreground: 'var(--mp-fg)',
        },
        border: 'var(--mp-border)',
        'border-subtle': 'var(--mp-border-subtle)',
        input: 'var(--mp-input)',
        ring: 'var(--mp-ring)',
        'on-media': 'var(--mp-on-media)',
        'on-media-muted': 'var(--mp-on-media-muted)',
      },
      borderRadius: {
        'mp-surface': 'var(--app-theme-surface-radius)',
        'mp-field': 'var(--app-field-radius)',
        'mp-control': 'var(--app-control-radius)',
        'mp-overlay': 'var(--app-overlay-radius)',
      },
      fontSize: {
        'mp-micro': ['var(--mp-text-micro)', { lineHeight: 'var(--mp-leading-tight)' }],
        'mp-caption': ['var(--mp-text-caption)', { lineHeight: 'var(--mp-leading-snug)' }],
        'mp-subbody': ['var(--mp-text-subbody)', { lineHeight: 'var(--mp-leading-snug)' }],
        'mp-body': ['var(--mp-text-body)', { lineHeight: 'var(--mp-leading-normal)' }],
        'mp-title': ['var(--mp-text-title)', { lineHeight: 'var(--mp-leading-snug)' }],
        'mp-heading': ['var(--mp-text-heading)', { lineHeight: 'var(--mp-leading-tight)' }],
        'mp-page-title': ['var(--mp-text-page-title)', { lineHeight: 'var(--mp-leading-tight)' }],
        'mp-display': ['var(--mp-text-display)', { lineHeight: 'var(--mp-leading-tight)' }],
        'mp-hero': ['var(--mp-text-hero)', { lineHeight: 'var(--mp-leading-none)' }],
      },
    },
  },
  future: {
    hoverOnlyWhenSupported: true,
  },
  corePlugins: {
    aspectRatio: false,
  },
  plugins: [
    require('@tailwindcss/aspect-ratio'),
    // ...
  ],
}
