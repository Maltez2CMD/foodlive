import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  define: {
    __FOODLIVE_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8')).version),
    __FOODLIVE_BUILD_ID__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    rollupOptions: {
      output: { manualChunks: { supabase: ['@supabase/supabase-js'] } },
    },
  },
  plugins: [{
    name: 'gastroflow-service-worker',
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle).filter(name => name.startsWith('assets/')).sort().map(name => '/' + name);
      const template = readFileSync(new URL('./src/sw.js',import.meta.url),'utf8');
      const version = createHash('sha256').update(template).update(JSON.stringify(assets)).digest('hex').slice(0,16);
      this.emitFile({
        type:'asset',
        fileName:'sw.js',
        source:template.replace('__CACHE_NAME__','gastroflow-shell-'+version).replace('__ASSET_FILES__',JSON.stringify(assets)),
      });
    },
  }],
});

