export interface MarkdownTableExport { headers: string[]; rows: string[][] }

/** Lightweight compatibility helper; the document exporters load on demand. */
export function markdownToWordHtml(markdown: string): string {
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const inline = (value: string) => escape(value)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/==([^=]+)==/g, '<mark>$1</mark>')
    .replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$)/g, '$1<em>$2</em>')
  const lines = markdown.split('\n'); const body: string[] = []; let list: 'ol' | 'ul' | null = null; const items: string[] = []
  const flush = () => { if (list && items.length) body.push(`<${list}>${items.join('')}</${list}>`); list = null; items.length = 0 }
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const heading = line.match(/^(#{1,4})\s+(.+)$/); if (heading) { flush(); body.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`); continue }
    const task = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+)$/); const ordered = line.match(/^\s*\d+[.)、]\s+(.+)$/); const unordered = line.match(/^\s*[-*•]\s+(.+)$/)
    if (task || ordered || unordered) { const next = ordered ? 'ol' : 'ul'; if (list && list !== next) flush(); list = next; items.push(task ? `<li class="task">${task[1].toLowerCase() === 'x' ? '&#9745;' : '&#9744;'} ${inline(task[2])}</li>` : `<li>${inline((ordered || unordered)?.[1] || '')}</li>`); continue }
    flush(); if (/^\s*>\s?/.test(line)) { body.push(`<blockquote>${inline(line.replace(/^\s*>\s?/, ''))}</blockquote>`); continue }
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) { body.push('<hr>'); continue }
    if (line.trim()) body.push(`<p>${inline(line)}</p>`)
  }
  flush(); return body.join('')
}

export async function downloadTableAsExcel(table: MarkdownTableExport, fileName = 'markdown-table.xlsx'): Promise<void> {
  const { downloadTableAsExcel: download } = await import('./markdownExportHeavy')
  return download(table, fileName)
}

export async function downloadMarkdownAsWord(markdown: string, fileName = 'ai-reply.docx'): Promise<void> {
  const { downloadMarkdownAsWord: download } = await import('./markdownExportHeavy')
  return download(markdown, fileName)
}
