import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';

/**
 * YouTube等が html { font-size: 10px } を設定している影響で
 * Shadow DOM 内の Tailwind (rem単位) が極小化するのを防ぐため、
 * ビルド時にすべての rem を 16px 基準の px へ変換する PostCSS プラグイン
 */
const remToPxPlugin = () => ({
  postcssPlugin: 'syncwatch-rem-to-px',
  Declaration(decl) {
    if (decl.value && decl.value.includes('rem')) {
      decl.value = decl.value.replace(/(-?\d*\.?\d+)rem\b/g, (_, num) => {
        const px = Number.parseFloat(num) * 16;
        return `${Number(px.toFixed(3))}px`;
      });
    }
  },
});
remToPxPlugin.postcss = true;

export default {
  plugins: [tailwindcss(), autoprefixer(), remToPxPlugin()],
};
