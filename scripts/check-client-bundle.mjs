import { readFileSync } from 'node:fs'

const manifestPath = '.next/server/app/page_client-reference-manifest.js'
const manifest = readFileSync(manifestPath, 'utf8')
const match = manifest.match(/src\/app\/reader\/ReaderWorkspace\.tsx":\{"id":\d+,"name":"\*","chunks":\[([^\]]*)\]/)
if (!match) throw new Error('ReaderWorkspace entry is missing from the client reference manifest.')

const entryChunks = match[1]
const forbiddenInitialChunks = ['openai', 'pdfjs']
for (const name of forbiddenInitialChunks) {
  if (entryChunks.toLowerCase().includes(name)) throw new Error(`${name} is still listed in the reader entry chunks.`)
}

const lightweightExport = readFileSync('src/lib/markdownExport.ts', 'utf8')
for (const dependency of ["from 'docx'", "from 'jszip'", "from './mathRendering'"]) {
  if (lightweightExport.includes(dependency)) throw new Error(`首屏导出入口仍静态依赖 ${dependency}`)
}

console.log(`Reader entry chunks verified: ${entryChunks}`)
