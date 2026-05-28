/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Codex 风:暖灰 / 米白
        canvas: {
          50: '#FAF9F6',
          100: '#F3F1EC',
          200: '#E8E5DE',
          300: '#D9D5CC',
          400: '#B7B1A4',
          500: '#857F71',
          700: '#3B362C',
          800: '#26221B',
          900: '#15120D',
        },
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', '"PingFang SC"', '"Microsoft YaHei"', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
