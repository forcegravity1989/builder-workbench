import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
const root = import.meta.dirname
const repo = resolve(root, '../../../..')
export default {
  root,
  plugins: [tailwindcss()],
  server: { fs: { allow: [repo] } },
  resolve: {
    alias: [
      {
        find: /^@\/(components\/rail-page\/RailPageSearch|lib\/clipboard\/clipboard-file-path|store\/index|components\/app-rail\/app-rail-layout|i18n\/(use-translate|i18n))$/,
        replacement: resolve(root, 'mock.js')
      },
      { find: '@', replacement: resolve(repo, 'src/renderer/src') }
    ]
  }
}
