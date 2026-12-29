import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

// 체험판: 다 만들어진 JS와 CSS를 HTML 한 파일에 넣는다
const inline = (): Plugin => ({
  name: 'inline', enforce: 'post',
  writeBundle({ dir }, bundle) {
    const at = (name: string) => join(dir!, name);
    let page = readFileSync(at('index.html'), 'utf8'), script = '', style = '';
    for (const name of Object.keys(bundle)) {
      if (name.endsWith('.js')) script += readFileSync(at(name), 'utf8');
      else if (name.endsWith('.css')) style += readFileSync(at(name), 'utf8');
      else continue;
      rmSync(at(name));
    }
    page = page.replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${style}</style>`).replace(/<script type="module"[^>]*><\/script>/, '');
    page = page.replace('</body>', () => `<script type="module">${script.replaceAll('</script', '<\\/script')}</script>\n</body>`);
    writeFileSync(at('index.html'), page);
  },
});

export default defineConfig(({ mode }) => {
  const solo = mode === 'solo';
  return {
    server: { proxy: { '/ws': { target: 'ws://localhost:8080', ws: true, changeOrigin: false } } },
    plugins: solo ? [inline()] : [],
    build: {
      chunkSizeWarningLimit: 1500,
      ...(solo ? { assetsInlineLimit: 10_000_000, modulePreload: false, rolldownOptions: { output: { codeSplitting: false } } } : {}),
    },
  };
});
