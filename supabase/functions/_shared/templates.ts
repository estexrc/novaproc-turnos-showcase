function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function renderTemplate(html: string, vars: Record<string, string>): string {
  let result = html

  for (const [key, value] of Object.entries(vars)) {
    result = result.replaceAll(`{{${key}}}`, escapeHtml(value))
  }

  const remaining = result.match(/\{\{[^}]+\}\}/g)
  if (remaining) {
    console.warn('[templates] Unreplaced placeholders:', remaining.join(', '))
  }

  return result
}
