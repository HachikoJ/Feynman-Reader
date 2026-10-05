export function readCookieValue(request: Request, name: string): string | null {
  const part = (request.headers.get('cookie') || '')
    .split(';')
    .map(value => value.trim())
    .find(value => value.startsWith(`${name}=`))
  if (!part) return null
  try {
    const value = decodeURIComponent(part.slice(name.length + 1))
    return value || null
  } catch {
    return null
  }
}
